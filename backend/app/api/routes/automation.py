from __future__ import annotations

import csv
import io
import shutil
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.automation.ansible_engine import (
    TOOL_CATALOG,
    ensure_fleet_seeded,
    execute_ansible_job,
    generate_ansible_inventory,
    generate_ansible_playbook_yaml,
    resolve_os_install_plan,
)
from app.core.database import get_db
from app.core.mock_state import is_mock_data_enabled
from app.core.scope_filter import get_disabled_scope, is_sub_rg_enabled
from app.core.security import (
    WRITE_ROLES,
    CurrentUser,
    get_current_user,
    parse_uuid,
    record_audit_log,
    require_roles,
)
from app.models.entities import AnsibleExecutionJob, FleetServer

router = APIRouter(prefix="/automation", tags=["Ansible Fleet Automation"])


class FleetHostCreate(BaseModel):
    hostname: str = Field(..., min_length=2, max_length=180)
    ip_address: str = Field(..., min_length=3, max_length=80)
    os_family: str = Field(..., pattern="^(linux|windows)$")
    os_distribution: str = Field(..., min_length=2, max_length=64)
    os_version: str = Field(..., min_length=1, max_length=64)
    connection_protocol: Optional[str] = None
    port: Optional[int] = None
    ansible_user: Optional[str] = None
    subscription_id: Optional[str] = None
    resource_group: Optional[str] = None
    location: str = "eastus"
    environment: str = "production"


class FleetCsvImportRequest(BaseModel):
    csv_content: str = Field(..., min_length=3)
    update_existing: bool = True
    default_subscription_id: Optional[str] = None
    default_resource_group: Optional[str] = None
    default_location: str = "eastus"
    default_environment: str = "production"


class CustomToolSpec(BaseModel):
    name: str
    debian_package: str = ""
    rhel_package: str = ""
    windows_package: str = ""


class AutomationPreviewRequest(BaseModel):
    host_ids: list[str] = Field(default_factory=list)
    tool_ids: list[str] = Field(default_factory=list)
    serial_batch: str = "100%"
    custom_tool: Optional[CustomToolSpec] = None


class AutomationExecuteRequest(BaseModel):
    job_name: Optional[str] = None
    host_ids: list[str] = Field(default_factory=list)
    tool_ids: list[str] = Field(default_factory=list)
    execution_mode: str = Field(default="managed_simulation", pattern="^(managed_simulation|dry_run|live_ansible)$")
    forks: int = Field(default=20, ge=1, le=100)
    serial_batch: str = "100%"
    custom_tool: Optional[CustomToolSpec] = None


def _host_to_dict(h: FleetServer) -> dict:
    return {
        "id": str(h.id),
        "hostname": h.hostname,
        "ip_address": h.ip_address,
        "os_family": h.os_family,
        "os_distribution": h.os_distribution,
        "os_version": h.os_version,
        "architecture": h.architecture,
        "connection_protocol": h.connection_protocol,
        "port": h.port,
        "ansible_user": h.ansible_user,
        "subscription_id": h.subscription_id,
        "resource_group": h.resource_group,
        "location": h.location,
        "environment": h.environment,
        "status": h.status,
        "installed_tools": h.installed_tools or [],
        "tags": h.tags or {},
        "is_demo": h.is_demo,
    }


def _job_to_dict(j: AnsibleExecutionJob) -> dict:
    return {
        "id": str(j.id),
        "job_name": j.job_name,
        "tool_ids": j.tool_ids or [],
        "target_host_ids": j.target_host_ids or [],
        "execution_mode": j.execution_mode,
        "forks": j.forks,
        "serial_batch": j.serial_batch,
        "inventory_ini": j.inventory_ini,
        "playbook_yaml": j.playbook_yaml,
        "status": j.status,
        "total_hosts": j.total_hosts,
        "succeeded_hosts": j.succeeded_hosts,
        "changed_hosts": j.changed_hosts,
        "failed_hosts": j.failed_hosts,
        "duration_seconds": j.duration_seconds,
        "host_results": j.host_results or [],
        "triggered_by": j.triggered_by,
        "started_at": j.started_at.isoformat() if j.started_at else None,
        "completed_at": j.completed_at.isoformat() if j.completed_at else None,
        "is_demo": j.is_demo,
    }


def _scoped_hosts(
    db: Session,
    tenant_id: UUID,
    subscription_id: str | None = None,
    resource_group: str | None = None,
    location: str | None = None,
    os_family: str | None = None,
) -> list[FleetServer]:
    mock_enabled = is_mock_data_enabled(db, tenant_id)
    ensure_fleet_seeded(db, tenant_id, mock_enabled)
    disabled_subs, disabled_rgs = get_disabled_scope(db, tenant_id)

    q = db.query(FleetServer).filter(FleetServer.tenant_id == tenant_id)
    if not mock_enabled:
        q = q.filter(FleetServer.is_demo.is_(False))
    hosts = q.order_by(FleetServer.os_family.asc(), FleetServer.os_distribution.asc(), FleetServer.hostname.asc()).all()

    filtered: list[FleetServer] = []
    for h in hosts:
        if h.subscription_id and not is_sub_rg_enabled(h.subscription_id, h.resource_group, disabled_subs, disabled_rgs):
            continue
        if subscription_id and h.subscription_id != subscription_id:
            continue
        if resource_group and (h.resource_group or "").lower() != resource_group.lower():
            continue
        if location and h.location.lower() != location.lower():
            continue
        if os_family and os_family != "all" and h.os_family.lower() != os_family.lower():
            continue
        filtered.append(h)
    return filtered


@router.get("/tools")
def list_automation_tools(user: CurrentUser = Depends(get_current_user)):
    return {
        "items": TOOL_CATALOG,
        "ansible_binary_available": shutil.which("ansible-playbook") is not None,
    }


@router.get("/fleet")
def list_fleet_servers(
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    os_family: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")
    hosts = _scoped_hosts(
        db,
        tenant_uuid,
        subscription_id=subscription_id,
        resource_group=resource_group,
        location=location,
        os_family=os_family,
    )

    os_breakdown: dict[str, int] = {}
    for h in hosts:
        key = f"{h.os_distribution} {h.os_version}"
        os_breakdown[key] = os_breakdown.get(key, 0) + 1

    return {
        "items": [_host_to_dict(h) for h in hosts],
        "summary": {
            "total_servers": len(hosts),
            "linux_servers": sum(1 for h in hosts if h.os_family == "linux"),
            "windows_servers": sum(1 for h in hosts if h.os_family == "windows"),
            "online_servers": sum(1 for h in hosts if h.status == "online"),
            "os_breakdown": [{"os": k, "count": v} for k, v in os_breakdown.items()],
        },
        "ansible_binary_available": shutil.which("ansible-playbook") is not None,
        "is_demo": is_mock_data_enabled(db, tenant_uuid),
    }


@router.post("/fleet/hosts")
def register_fleet_host(
    payload: FleetHostCreate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")

    existing = (
        db.query(FleetServer)
        .filter(FleetServer.tenant_id == tenant_uuid, FleetServer.hostname == payload.hostname)
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail=f"Host '{payload.hostname}' already exists in fleet inventory.")

    is_win = payload.os_family == "windows"
    host = FleetServer(
        tenant_id=tenant_uuid,
        hostname=payload.hostname,
        ip_address=payload.ip_address,
        os_family=payload.os_family,
        os_distribution=payload.os_distribution,
        os_version=payload.os_version,
        connection_protocol=payload.connection_protocol or ("winrm" if is_win else "ssh"),
        port=payload.port or (5986 if is_win else 22),
        ansible_user=payload.ansible_user or ("azureadmin" if is_win else "azureuser"),
        subscription_id=payload.subscription_id,
        resource_group=payload.resource_group,
        location=payload.location,
        environment=payload.environment,
        status="online",
        installed_tools=[],
        tags={"registeredBy": user.email},
        is_demo=False,
    )
    db.add(host)
    record_audit_log(
        db,
        tenant_id=tenant_uuid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="automation.host.register",
        entity_type="fleet_server",
        entity_id=payload.hostname,
        details={"os": f"{payload.os_distribution} {payload.os_version}", "ip": payload.ip_address},
    )
    db.commit()
    db.refresh(host)
    return _host_to_dict(host)


CSV_TEMPLATE_TEXT = """hostname,ip_address,os_family,os_distribution,os_version,connection_protocol,port,ansible_user,subscription_id,resource_group,location,environment
srv-web-ubuntu-01,10.10.12.10,linux,Ubuntu,22.04,ssh,22,azureuser,,rg-checkout-prod-eus,eastus,production
srv-api-ubuntu-02,10.10.12.11,linux,Ubuntu,24.04,ssh,22,azureuser,,rg-checkout-prod-eus,eastus,production
srv-etl-rhel-01,10.20.14.20,linux,RHEL,9.4,ssh,22,cloud-user,,rg-aks-orders-weu,westeurope,production
srv-iis-win22-01,10.30.15.30,windows,Windows Server,2022,winrm,5986,azureadmin,,rg-billing-stg-eus,eastus,staging
srv-erp-win19-01,10.30.15.31,windows,Windows Server,2019,winrm,5985,Administrator,,rg-billing-stg-eus,eastus,production
"""


def _pick_col(row: dict[str, str], *aliases: str) -> str:
    lowered = {k.strip().lower().replace(" ", "_").replace("-", "_"): (v or "").strip() for k, v in row.items() if k}
    for alias in aliases:
        if alias in lowered and lowered[alias]:
            return lowered[alias]
    return ""


def _infer_os_fields(raw_family: str, raw_distro: str, raw_version: str) -> tuple[str, str, str]:
    combined = f"{raw_family} {raw_distro} {raw_version}".lower()
    if "win" in combined:
        os_family = "windows"
        os_distro = raw_distro or "Windows Server"
        if not raw_version:
            os_version = "2019" if "2019" in combined else ("2016" if "2016" in combined else "2022")
        else:
            os_version = raw_version
        return os_family, os_distro, os_version

    os_family = "linux"
    if "rhel" in combined or "red hat" in combined or "rocky" in combined or "alma" in combined or "centos" in combined:
        os_distro = raw_distro or ("Rocky" if "rocky" in combined else "RHEL")
        os_version = raw_version or ("8" if "8" in combined else "9.4")
    elif "debian" in combined:
        os_distro = raw_distro or "Debian"
        os_version = raw_version or ("11" if "11" in combined else "12")
    else:
        os_distro = raw_distro or "Ubuntu"
        os_version = raw_version or ("24.04" if "24" in combined else "22.04")
    return os_family, os_distro, os_version


@router.get("/fleet/csv-template")
def get_fleet_csv_template(user: CurrentUser = Depends(get_current_user)):
    return PlainTextResponse(
        content=CSV_TEMPLATE_TEXT,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="aaiop-servers-template.csv"'},
    )


@router.post("/fleet/import-csv")
def import_fleet_csv(
    payload: FleetCsvImportRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")
    cleaned = payload.csv_content.lstrip("\ufeff").strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="CSV file content is empty.")

    reader = csv.DictReader(io.StringIO(cleaned))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV header row is missing.")

    existing_map = {
        h.hostname.lower(): h
        for h in db.query(FleetServer).filter(FleetServer.tenant_id == tenant_uuid).all()
    }

    created_count = 0
    updated_count = 0
    skipped_count = 0
    errors: list[dict] = []
    imported_hosts: list[FleetServer] = []

    for row_idx, row in enumerate(reader, start=2):
        hostname = _pick_col(row, "hostname", "host", "server", "server_name", "vm_name", "name")
        ip_address = _pick_col(row, "ip_address", "ip", "private_ip", "host_ip", "management_ip")
        if not hostname:
            errors.append({"row": row_idx, "hostname": "", "reason": "Missing required hostname column."})
            continue
        if not ip_address:
            errors.append({"row": row_idx, "hostname": hostname, "reason": "Missing required ip_address column."})
            continue

        raw_family = _pick_col(row, "os_family", "os_type", "os")
        raw_distro = _pick_col(row, "os_distribution", "distribution", "distro", "os_name")
        raw_version = _pick_col(row, "os_version", "version", "release")
        os_family, os_distro, os_version = _infer_os_fields(raw_family, raw_distro, raw_version)

        is_win = os_family == "windows"
        protocol = (_pick_col(row, "connection_protocol", "protocol", "transport") or ("winrm" if is_win else "ssh")).lower()
        raw_port = _pick_col(row, "port", "ssh_port", "winrm_port")
        try:
            port = int(raw_port) if raw_port else (5986 if protocol == "winrm" or is_win else 22)
        except ValueError:
            port = 5986 if is_win else 22

        ansible_user = _pick_col(row, "ansible_user", "username", "user") or ("azureadmin" if is_win else "azureuser")
        sub_id = _pick_col(row, "subscription_id", "subscription") or payload.default_subscription_id
        rg = _pick_col(row, "resource_group", "rg") or payload.default_resource_group
        loc = _pick_col(row, "location", "region") or payload.default_location or "eastus"
        env = _pick_col(row, "environment", "env") or payload.default_environment or "production"

        existing = existing_map.get(hostname.lower())
        if existing:
            if not payload.update_existing:
                skipped_count += 1
                continue
            existing.ip_address = ip_address
            existing.os_family = os_family
            existing.os_distribution = os_distro
            existing.os_version = os_version
            existing.connection_protocol = protocol
            existing.port = port
            existing.ansible_user = ansible_user
            if sub_id:
                existing.subscription_id = sub_id
            if rg:
                existing.resource_group = rg
            existing.location = loc
            existing.environment = env
            existing.is_demo = False
            updated_count += 1
            imported_hosts.append(existing)
        else:
            host = FleetServer(
                tenant_id=tenant_uuid,
                hostname=hostname,
                ip_address=ip_address,
                os_family=os_family,
                os_distribution=os_distro,
                os_version=os_version,
                connection_protocol=protocol,
                port=port,
                ansible_user=ansible_user,
                subscription_id=sub_id,
                resource_group=rg,
                location=loc,
                environment=env,
                status="online",
                installed_tools=[],
                tags={"importedFrom": "csv", "importedBy": user.email},
                is_demo=False,
            )
            db.add(host)
            existing_map[hostname.lower()] = host
            created_count += 1
            imported_hosts.append(host)

    db.flush()
    record_audit_log(
        db,
        tenant_id=tenant_uuid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="automation.fleet.csv_import",
        entity_type="fleet_server",
        entity_id="csv_bulk_import",
        details={
            "created": created_count,
            "updated": updated_count,
            "skipped": skipped_count,
            "errors": len(errors),
        },
    )
    db.commit()
    for h in imported_hosts:
        db.refresh(h)

    return {
        "total_rows": created_count + updated_count + skipped_count + len(errors),
        "created_count": created_count,
        "updated_count": updated_count,
        "skipped_count": skipped_count,
        "error_count": len(errors),
        "errors": errors,
        "imported_host_ids": [str(h.id) for h in imported_hosts],
        "items": [_host_to_dict(h) for h in imported_hosts],
    }


@router.post("/preview")
def preview_playbook_and_inventory(
    payload: AutomationPreviewRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")
    all_hosts = _scoped_hosts(db, tenant_uuid)
    if payload.host_ids:
        target_set = set(payload.host_ids)
        hosts = [h for h in all_hosts if str(h.id) in target_set]
    else:
        hosts = all_hosts

    if not hosts:
        raise HTTPException(status_code=400, detail="No target servers found for preview.")
    if not payload.tool_ids:
        raise HTTPException(status_code=400, detail="Select at least one tool to generate Ansible playbook.")

    custom_dict = payload.custom_tool.model_dump() if payload.custom_tool else None
    inventory_ini = generate_ansible_inventory(hosts)
    playbook_yaml = generate_ansible_playbook_yaml(
        payload.tool_ids,
        hosts,
        serial_batch=payload.serial_batch,
        custom_tool=custom_dict,
    )

    compatibility_matrix = [
        {
            "host_id": str(h.id),
            "hostname": h.hostname,
            "os_family": h.os_family,
            "os_label": f"{h.os_distribution} {h.os_version}",
            "transport": f"{h.connection_protocol.upper()}:{h.port}",
            "plans": [resolve_os_install_plan(h, tid, custom_tool=custom_dict) for tid in payload.tool_ids],
        }
        for h in hosts
    ]

    return {
        "target_count": len(hosts),
        "inventory_ini": inventory_ini,
        "playbook_yaml": playbook_yaml,
        "compatibility_matrix": compatibility_matrix,
        "ansible_binary_available": shutil.which("ansible-playbook") is not None,
    }


@router.post("/execute")
def execute_fleet_provisioning(
    payload: AutomationExecuteRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")
    all_hosts = _scoped_hosts(db, tenant_uuid)
    if payload.host_ids:
        target_set = set(payload.host_ids)
        hosts = [h for h in all_hosts if str(h.id) in target_set]
    else:
        hosts = all_hosts

    if not hosts:
        raise HTTPException(status_code=400, detail="Select at least one target server.")
    if not payload.tool_ids:
        raise HTTPException(status_code=400, detail="Select at least one tool to install.")

    custom_dict = payload.custom_tool.model_dump() if payload.custom_tool else None
    job_label = payload.job_name or f"Install {', '.join(payload.tool_ids)} across {len(hosts)} servers"
    job = execute_ansible_job(
        db,
        tenant_id=tenant_uuid,
        hosts=hosts,
        tool_ids=payload.tool_ids,
        job_name=job_label,
        execution_mode=payload.execution_mode,
        forks=payload.forks,
        serial_batch=payload.serial_batch,
        triggered_by=user.email,
        custom_tool=custom_dict,
    )
    record_audit_log(
        db,
        tenant_id=tenant_uuid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="automation.playbook.execute",
        entity_type="ansible_job",
        entity_id=str(job.id),
        details={
            "mode": payload.execution_mode,
            "tools": payload.tool_ids,
            "total_hosts": job.total_hosts,
            "succeeded": job.succeeded_hosts,
            "failed": job.failed_hosts,
        },
    )
    db.commit()
    return _job_to_dict(job)


@router.get("/jobs")
def list_execution_jobs(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")
    jobs = (
        db.query(AnsibleExecutionJob)
        .filter(AnsibleExecutionJob.tenant_id == tenant_uuid)
        .order_by(AnsibleExecutionJob.started_at.desc())
        .limit(50)
        .all()
    )
    return {"items": [_job_to_dict(j) for j in jobs]}


@router.get("/jobs/{job_id}")
def get_execution_job(
    job_id: str,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tenant_uuid = parse_uuid(user.tenant_id, "tenant_id")
    job_uuid = parse_uuid(job_id, "job_id")
    job = (
        db.query(AnsibleExecutionJob)
        .filter(AnsibleExecutionJob.tenant_id == tenant_uuid, AnsibleExecutionJob.id == job_uuid)
        .first()
    )
    if not job:
        raise HTTPException(status_code=404, detail="Ansible execution job not found.")
    return _job_to_dict(job)
