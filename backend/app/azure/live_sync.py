import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from uuid import UUID

import httpx
from sqlalchemy.orm import Session

from app.azure.client import AzureClientFactory
from app.models.entities import (
    AlertEvent,
    AzureConnection,
    AzureResource,
    Certificate,
    ConfigurationChange,
    CostRecord,
    SecurityFinding,
)

logger = logging.getLogger("aaiop.azure.live_sync")


def _parse_dt(raw: Optional[str], fallback: Optional[datetime] = None) -> datetime:
    if raw:
        try:
            cleaned = str(raw).replace("Z", "+00:00")
            dt = datetime.fromisoformat(cleaned)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            pass
    return fallback or datetime.now(timezone.utc)


def _arm_get_all(client: httpx.Client, url: str, headers: dict[str, str], max_pages: int = 3) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    next_url: Optional[str] = url
    pages = 0
    while next_url and pages < max_pages:
        resp = client.get(next_url, headers=headers)
        if resp.status_code >= 400:
            raise ValueError(f"ARM HTTP {resp.status_code}: {resp.text[:200]}")
        payload = resp.json()
        items.extend(payload.get("value") or [])
        next_url = payload.get("nextLink")
        pages += 1
    return items


def _map_health(avail_state: str) -> str:
    s = (avail_state or "").strip().lower()
    if s == "available":
        return "Healthy"
    if s == "degraded":
        return "Degraded"
    if s == "unavailable":
        return "Unhealthy"
    return "Warning"


def _map_alert_sev(sev: str) -> str:
    s = (sev or "").strip().lower()
    if s in ("sev0", "sev1", "critical", "error"):
        return "Critical"
    if s in ("sev2", "warning"):
        return "Warning"
    return "Informational"


def _sync_resource_health(
    client: httpx.Client,
    headers: dict[str, str],
    sub_id: str,
    res_by_arm_id: dict[str, AzureResource],
) -> int:
    url = f"https://management.azure.com/subscriptions/{sub_id}/providers/Microsoft.ResourceHealth/availabilityStatuses?api-version=2022-10-01"
    updated = 0
    for row in _arm_get_all(client, url, headers):
        rid = str(row.get("id") or "")
        # Availability status resource id ends with /providers/Microsoft.ResourceHealth/availabilityStatuses/current
        target_id = rid.split("/providers/Microsoft.ResourceHealth")[0].lower()
        res = res_by_arm_id.get(target_id)
        if res:
            state = (row.get("properties") or {}).get("availabilityState") or ""
            res.health_status = _map_health(state)
            updated += 1
    return updated


def _sync_monitor_alerts(
    db: Session,
    client: httpx.Client,
    headers: dict[str, str],
    tenant_id: UUID,
    sub_id: str,
    res_by_arm_id: dict[str, AzureResource],
) -> int:
    url = f"https://management.azure.com/subscriptions/{sub_id}/providers/Microsoft.AlertsManagement/alerts?api-version=2019-03-01"
    rows = _arm_get_all(client, url, headers, max_pages=2)
    count = 0
    for row in rows[:100]:
        props = row.get("properties") or {}
        ess = props.get("essentials") or {}
        title = str(row.get("name") or ess.get("alertRule") or "Azure Monitor Alert")[:255]
        state = str(ess.get("monitorCondition") or "Fired")
        mapped_status = "Resolved" if state.lower() == "resolved" else ("Acknowledged" if str(ess.get("alertState", "")).lower() == "acknowledged" else "Fired")
        target_arm = str(ess.get("targetResource") or "").lower()
        res = res_by_arm_id.get(target_arm)
        triggered_at = _parse_dt(ess.get("startDateTime"))
        db.add(
            AlertEvent(
                tenant_id=tenant_id,
                resource_id=res.id if res else None,
                title=title,
                description=str(ess.get("description") or f"Azure Monitor alert on {ess.get('targetResourceName') or sub_id}"),
                source="azure_monitor",
                severity=_map_alert_sev(str(ess.get("severity") or "Sev2")),
                status=mapped_status,
                triggered_at=triggered_at,
                is_demo=False,
            )
        )
        count += 1
    return count


def _sync_activity_logs(
    db: Session,
    client: httpx.Client,
    headers: dict[str, str],
    tenant_id: UUID,
    sub_id: str,
    res_by_arm_id: dict[str, AzureResource],
) -> int:
    since = (datetime.now(timezone.utc) - timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%SZ")
    url = (
        f"https://management.azure.com/subscriptions/{sub_id}/providers/microsoft.insights/"
        f"eventtypes/management/values?api-version=2015-04-01&$filter=eventTimestamp ge '{since}'"
    )
    rows = _arm_get_all(client, url, headers, max_pages=1)
    count = 0
    for row in rows[:60]:
        rid = str(row.get("resourceId") or "").lower()
        res = res_by_arm_id.get(rid)
        op_name = ((row.get("operationName") or {}).get("localizedValue") or (row.get("operationName") or {}).get("value") or "Azure Activity")[:255]
        res_name = (res.name if res else (rid.split("/")[-1] if rid else sub_id))[:255]
        status_val = ((row.get("status") or {}).get("value") or "Succeeded")
        level = str(row.get("level") or "Informational")
        caller = str(row.get("caller") or "Azure Portal")[:200]
        ts = _parse_dt(row.get("eventTimestamp"))
        db.add(
            ConfigurationChange(
                tenant_id=tenant_id,
                resource_id=res.id if res else None,
                resource_name=res_name,
                change_type="activity_log",
                field_path=op_name,
                previous_value=level,
                new_value=status_val,
                changed_by=caller,
                is_unexpected=level.lower() in ("error", "critical", "warning") or status_val.lower() == "failed",
                detected_at=ts,
                is_demo=False,
            )
        )
        count += 1
    return count


def _sync_defender_and_arm_security(
    db: Session,
    client: httpx.Client,
    headers: dict[str, str],
    tenant_id: UUID,
    sub_id: str,
    res_by_arm_id: dict[str, AzureResource],
    warnings: list[str],
) -> int:
    count = 0
    try:
        url = f"https://management.azure.com/subscriptions/{sub_id}/providers/Microsoft.Security/assessments?api-version=2021-06-01"
        for row in _arm_get_all(client, url, headers, max_pages=2):
            props = row.get("properties") or {}
            status_code = ((props.get("status") or {}).get("code") or "").lower()
            if status_code != "unhealthy":
                continue
            meta = props.get("metadata") or {}
            sev_raw = str(meta.get("severity") or "Medium").capitalize()
            sev = sev_raw if sev_raw in ("Critical", "High", "Medium", "Low") else "Medium"
            res_details = props.get("resourceDetails") or {}
            target_id = str(res_details.get("Id") or "").lower()
            res = res_by_arm_id.get(target_id)
            title = str(props.get("displayName") or meta.get("displayName") or "Defender Security Finding")[:255]
            db.add(
                SecurityFinding(
                    tenant_id=tenant_id,
                    resource_id=res.id if res else None,
                    title=title,
                    description=str(meta.get("description") or (props.get("status") or {}).get("description") or ""),
                    severity=sev,
                    category=str((meta.get("categories") or ["Defender Recommendation"])[0])[:64],
                    compliance_standard="Microsoft Cloud Security Benchmark",
                    remediation=str(meta.get("remediationDescription") or ""),
                    status="Open",
                    is_public_exposure="public" in title.lower() or "internet" in title.lower(),
                    is_demo=False,
                )
            )
            count += 1
    except Exception as exc:
        warnings.append(f"Defender ({sub_id}): {exc}")

    # Supplement with deterministic ARM security posture analysis from discovered live resources
    sub_resources = [r for r in res_by_arm_id.values() if r.subscription_id == sub_id]
    for res in sub_resources:
        props = res.properties or {}
        rtype = res.resource_type.lower()
        if "storageaccounts" in rtype and props.get("allowBlobPublicAccess") is True:
            db.add(
                SecurityFinding(
                    tenant_id=tenant_id,
                    resource_id=res.id,
                    title=f"Storage account '{res.name}' allows public blob access",
                    description="ARM property allowBlobPublicAccess is enabled on this live Azure Storage account.",
                    severity="High",
                    category="Public Exposure",
                    compliance_standard="CIS Microsoft Azure Benchmark",
                    remediation="Set allowBlobPublicAccess=false in Storage Account configuration.",
                    status="Open",
                    is_public_exposure=True,
                    is_demo=False,
                )
            )
            count += 1
        if "storageaccounts" in rtype and props.get("supportsHttpsTrafficOnly") is False:
            db.add(
                SecurityFinding(
                    tenant_id=tenant_id,
                    resource_id=res.id,
                    title=f"Storage account '{res.name}' does not enforce HTTPS-only transfer",
                    description="supportsHttpsTrafficOnly is disabled on this storage account.",
                    severity="High",
                    category="Encryption in Transit",
                    compliance_standard="CIS Microsoft Azure Benchmark",
                    remediation="Enable secure transfer required (supportsHttpsTrafficOnly=true).",
                    status="Open",
                    is_public_exposure=False,
                    is_demo=False,
                )
            )
            count += 1
        if "microsoft.web/sites" in rtype and props.get("httpsOnly") is False:
            db.add(
                SecurityFinding(
                    tenant_id=tenant_id,
                    resource_id=res.id,
                    title=f"App Service '{res.name}' does not enforce HTTPS Only",
                    description="httpsOnly is set to false on this App Service.",
                    severity="High",
                    category="Encryption in Transit",
                    compliance_standard="Microsoft Cloud Security Benchmark",
                    remediation="Enable HTTPS Only in App Service TLS/SSL settings.",
                    status="Open",
                    is_public_exposure=True,
                    is_demo=False,
                )
            )
            count += 1
    return count


def _sync_cost_management(
    db: Session,
    client: httpx.Client,
    headers: dict[str, str],
    tenant_id: UUID,
    sub_id: str,
) -> int:
    now = datetime.now(timezone.utc)
    start = (now - timedelta(days=14)).strftime("%Y-%m-%dT00:00:00Z")
    end = now.strftime("%Y-%m-%dT23:59:59Z")
    url = f"https://management.azure.com/subscriptions/{sub_id}/providers/Microsoft.CostManagement/query?api-version=2023-11-01"
    body = {
        "type": "ActualCost",
        "timeframe": "Custom",
        "timePeriod": {"from": start, "to": end},
        "dataset": {
            "granularity": "Daily",
            "aggregation": {"totalCost": {"name": "Cost", "function": "Sum"}},
            "grouping": [
                {"type": "Dimension", "name": "ResourceGroupName"},
                {"type": "Dimension", "name": "ServiceName"},
            ],
        },
    }
    resp = client.post(url, headers=headers, json=body)
    if resp.status_code >= 400:
        raise ValueError(f"Cost Management HTTP {resp.status_code}: {resp.text[:200]}")

    props = (resp.json() or {}).get("properties") or {}
    cols = [str(c.get("name") or "") for c in (props.get("columns") or [])]
    rows = props.get("rows") or []

    def _col_idx(name: str) -> Optional[int]:
        for idx, c in enumerate(cols):
            if c.lower() == name.lower():
                return idx
        return None

    idx_cost = _col_idx("Cost")
    idx_date = _col_idx("UsageDate")
    idx_rg = _col_idx("ResourceGroupName")
    idx_svc = _col_idx("ServiceName")
    idx_curr = _col_idx("Currency")
    if idx_cost is None or idx_date is None:
        return 0

    count = 0
    for r in rows:
        amount = float(r[idx_cost] or 0.0)
        raw_date = str(r[idx_date])
        try:
            usage_dt = datetime.strptime(raw_date[:8], "%Y%m%d").replace(tzinfo=timezone.utc)
        except Exception:
            usage_dt = _parse_dt(raw_date)
        rg_name = str(r[idx_rg] if idx_rg is not None and r[idx_rg] else "unassigned")[:200]
        svc_name = str(r[idx_svc] if idx_svc is not None and r[idx_svc] else "Azure Service")[:64]
        currency = str(r[idx_curr] if idx_curr is not None and r[idx_curr] else "USD")[:10]
        db.add(
            CostRecord(
                tenant_id=tenant_id,
                subscription_id=sub_id,
                resource_group=rg_name,
                component_type=svc_name,
                usage_date=usage_dt,
                amount=round(amount, 4),
                currency=currency,
                is_estimated_allocation=False,
                allocation_method="Azure Cost Management ActualCost",
                is_demo=False,
            )
        )
        count += 1
    return count


def _sync_web_certificates(
    db: Session,
    client: httpx.Client,
    headers: dict[str, str],
    tenant_id: UUID,
    sub_id: str,
    res_by_arm_id: dict[str, AzureResource],
) -> int:
    url = f"https://management.azure.com/subscriptions/{sub_id}/providers/Microsoft.Web/certificates?api-version=2023-12-01"
    rows = _arm_get_all(client, url, headers, max_pages=2)
    now = datetime.now(timezone.utc)
    count = 0
    for row in rows:
        props = row.get("properties") or {}
        expiry = _parse_dt(props.get("expirationDate"), now + timedelta(days=90))
        issued = _parse_dt(props.get("issueDate"), now - timedelta(days=90))
        days_left = (expiry - now).days
        cert_status = "Expired" if days_left < 0 else ("Expiring Soon" if days_left <= 30 else "Valid")
        rid = str(row.get("id") or "").lower()
        res = res_by_arm_id.get(rid)
        db.add(
            Certificate(
                tenant_id=tenant_id,
                resource_id=res.id if res else None,
                name=str(row.get("name") or props.get("subjectName") or "Azure Certificate")[:255],
                issuer=str(props.get("issuer") or "Azure App Service Certificate")[:255],
                thumbprint=str(props.get("thumbprint") or "N/A")[:128],
                valid_from=issued,
                expiry_date=expiry,
                source="Azure App Service",
                environment="production",
                status=cert_status,
                is_demo=False,
            )
        )
        count += 1
    return count


def sync_live_azure_intelligence(
    db: Session,
    *,
    tenant_id: UUID,
    connection: AzureConnection,
    subscription_ids: list[str],
) -> dict[str, Any]:
    """
    Pull live Azure Portal telemetry (Resource Health, Monitor Alerts, Activity Logs,
    Defender Security Findings, Cost Management, and Certificates) for a non-demo tenant.
    """
    summary: dict[str, Any] = {
        "health_updated": 0,
        "alerts_synced": 0,
        "activity_logs_synced": 0,
        "security_findings_synced": 0,
        "cost_records_synced": 0,
        "certificates_synced": 0,
        "warnings": [],
    }
    if not subscription_ids or connection.is_demo:
        return summary

    credential = AzureClientFactory.build_credential(connection)
    token = credential.get_token("https://management.azure.com/.default").token
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    live_resources = (
        db.query(AzureResource)
        .filter(AzureResource.tenant_id == tenant_id, AzureResource.is_demo.is_(False), AzureResource.is_deleted.is_(False))
        .all()
    )
    res_by_arm_id = {r.azure_resource_id.lower(): r for r in live_resources if r.azure_resource_id}

    # Replace previous non-demo synced snapshots cleanly for fresh live state
    db.query(AlertEvent).filter(AlertEvent.tenant_id == tenant_id, AlertEvent.is_demo.is_(False)).delete(synchronize_session=False)
    db.query(SecurityFinding).filter(SecurityFinding.tenant_id == tenant_id, SecurityFinding.is_demo.is_(False)).delete(synchronize_session=False)
    db.query(CostRecord).filter(CostRecord.tenant_id == tenant_id, CostRecord.is_demo.is_(False)).delete(synchronize_session=False)
    db.query(Certificate).filter(Certificate.tenant_id == tenant_id, Certificate.is_demo.is_(False)).delete(synchronize_session=False)
    db.query(ConfigurationChange).filter(
        ConfigurationChange.tenant_id == tenant_id,
        ConfigurationChange.is_demo.is_(False),
        ConfigurationChange.change_type == "activity_log",
    ).delete(synchronize_session=False)
    db.flush()

    with httpx.Client(timeout=20.0) as client:
        for sub_id in subscription_ids[:10]:
            try:
                summary["health_updated"] += _sync_resource_health(client, headers, sub_id, res_by_arm_id)
            except Exception as exc:
                summary["warnings"].append(f"Resource Health ({sub_id}): {exc}")

            try:
                summary["alerts_synced"] += _sync_monitor_alerts(db, client, headers, tenant_id, sub_id, res_by_arm_id)
            except Exception as exc:
                summary["warnings"].append(f"Monitor Alerts ({sub_id}): {exc}")

            try:
                summary["activity_logs_synced"] += _sync_activity_logs(db, client, headers, tenant_id, sub_id, res_by_arm_id)
            except Exception as exc:
                summary["warnings"].append(f"Activity Log ({sub_id}): {exc}")

            summary["security_findings_synced"] += _sync_defender_and_arm_security(
                db, client, headers, tenant_id, sub_id, res_by_arm_id, summary["warnings"]
            )

            try:
                summary["cost_records_synced"] += _sync_cost_management(db, client, headers, tenant_id, sub_id)
            except Exception as exc:
                summary["warnings"].append(f"Cost Management ({sub_id}): {exc}")

            try:
                summary["certificates_synced"] += _sync_web_certificates(db, client, headers, tenant_id, sub_id, res_by_arm_id)
            except Exception as exc:
                summary["warnings"].append(f"Certificates ({sub_id}): {exc}")

    db.flush()
    return summary
