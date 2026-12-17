import hashlib
import json
import time
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.azure.client import AzureClientFactory
from app.azure.demo_catalog import DEMO_RESOURCES
from app.discovery.classifier import classify_resource_type, get_supported_metrics_for_type
from app.models.entities import (
    Application,
    ApplicationResourceMapping,
    AzureConnection,
    AzureResource,
    ConfigurationChange,
    DiscoveryJob,
    DiscoveryJobResult,
    ResourceConfiguration,
    ResourceDependency,
)


def _compute_config_hash(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _extract_arm_sections(raw: dict[str, Any]) -> tuple[dict, dict, dict, dict]:
    props = raw.get("properties") or {}
    arm_cfg = {
        "sku": raw.get("sku"),
        "location": raw.get("location"),
        "provisioning_state": raw.get("provisioning_state", "Succeeded"),
        "properties": props,
    }
    net_cfg = {
        k: props[k]
        for k in ("virtualNetworkType", "vnetSubnetId", "addressSpace", "subnets", "openRules", "publicIp", "privateLinkTarget", "publicNetworkAccess")
        if k in props
    }
    sec_cfg = {
        k: props[k]
        for k in ("httpsOnly", "minTlsVersion", "minimumTlsVersion", "enableRbacAuthorization", "tdeStatus", "wafEnabled", "allowBlobPublicAccess", "supportsHttpsTrafficOnly")
        if k in props
    }
    mon_cfg = {
        "monitoring_configured": raw.get("monitoring_configured", True),
        "workspaceResourceId": props.get("workspaceResourceId"),
        "appInsightsKey": bool((props.get("appSettings") or {}).get("APPINSIGHTS_INSTRUMENTATIONKEY")),
        "retentionInDays": props.get("retentionInDays"),
    }
    return arm_cfg, net_cfg, sec_cfg, mon_cfg


def run_discovery_job(
    db: Session,
    *,
    tenant_id: UUID,
    subscription_ids: list[str],
    resource_groups: list[str],
    connection: Optional[AzureConnection] = None,
    application_id: Optional[UUID] = None,
) -> DiscoveryJob:
    started_ts = time.perf_counter()
    is_demo = connection is None or connection.is_demo or connection.auth_method == "demo"

    job = DiscoveryJob(
        tenant_id=tenant_id,
        application_id=application_id,
        connection_id=connection.id if connection else None,
        subscription_ids=subscription_ids,
        resource_groups=resource_groups,
        status="running",
        started_at=datetime.now(timezone.utc),
        is_demo=is_demo,
    )
    db.add(job)
    db.flush()

    raw_resources: list[dict[str, Any]] = []
    failed_count = 0
    error_messages: list[str] = []

    try:
        if is_demo:
            rg_set = {rg.lower() for rg in resource_groups}
            sub_set = {s.lower() for s in subscription_ids}
            for item in DEMO_RESOURCES:
                if sub_set and item["subscription_id"].lower() not in sub_set:
                    continue
                if rg_set and item["resource_group"].lower() not in rg_set:
                    continue
                raw_resources.append(item)
        else:
            assert connection is not None
            raw_rows = AzureClientFactory.query_resource_graph(connection, subscription_ids, resource_groups)
            for row in raw_rows:
                rid = row.get("id") or ""
                rname = row.get("name") or (rid.split("/")[-1] if rid else "unknown")
                rtype = row.get("type") or "Unknown"
                rsub = row.get("subscriptionId") or (subscription_ids[0] if subscription_ids else "")
                rrg = row.get("resourceGroup") or ""
                rloc = row.get("location") or "global"
                try:
                    detail = AzureClientFactory.fetch_arm_resource_detail(
                        connection,
                        rsub,
                        rid,
                    )
                    sku_obj = detail.get("sku") or row.get("sku") or {}
                    sku_name = sku_obj.get("name") if isinstance(sku_obj, dict) else str(sku_obj or "")
                    raw_resources.append(
                        {
                            "azure_resource_id": rid,
                            "name": rname,
                            "resource_type": rtype,
                            "subscription_id": rsub,
                            "resource_group": rrg,
                            "location": rloc,
                            "sku": sku_name,
                            "provisioning_state": (detail.get("properties") or {}).get("provisioningState", "Succeeded"),
                            "health_status": "Healthy",
                            "monitoring_configured": True,
                            "tags": detail.get("tags") or row.get("tags") or {},
                            "properties": detail.get("properties") or row.get("properties") or {},
                        }
                    )
                except Exception as arm_exc:
                    failed_count += 1
                    error_messages.append(f"{rname}: {arm_exc}")
                    raw_resources.append(
                        {
                            "azure_resource_id": rid,
                            "name": rname,
                            "resource_type": rtype,
                            "subscription_id": rsub,
                            "resource_group": rrg,
                            "location": rloc,
                            "sku": str((row.get("sku") or {}).get("name", "")) if isinstance(row.get("sku"), dict) else None,
                            "provisioning_state": "Succeeded",
                            "health_status": "Unknown",
                            "monitoring_configured": False,
                            "tags": row.get("tags") or {},
                            "properties": row.get("properties") or {},
                        }
                    )
    except Exception as exc:
        job.status = "failed"
        job.error_message = str(exc)
        job.completed_at = datetime.now(timezone.utc)
        job.duration_seconds = round(time.perf_counter() - started_ts, 3)
        db.flush()
        return job

    category_breakdown: dict[str, int] = {}
    analysed_count = 0
    seen_resource_ids: set[str] = set()
    persisted_by_name: dict[str, AzureResource] = {}

    for raw in raw_resources:
        category = classify_resource_type(raw["resource_type"])
        category_breakdown[category] = category_breakdown.get(category, 0) + 1
        supported_metrics = get_supported_metrics_for_type(raw["resource_type"])

        existing = (
            db.query(AzureResource)
            .filter(
                AzureResource.tenant_id == tenant_id,
                AzureResource.azure_resource_id == raw["azure_resource_id"],
            )
            .first()
        )
        seen_resource_ids.add(raw["azure_resource_id"])
        now = datetime.now(timezone.utc)

        if existing is None:
            resource = AzureResource(
                tenant_id=tenant_id,
                azure_resource_id=raw["azure_resource_id"],
                name=raw["name"],
                resource_type=raw["resource_type"],
                category=category,
                subscription_id=raw["subscription_id"],
                resource_group=raw["resource_group"],
                location=raw["location"],
                sku=raw.get("sku"),
                provisioning_state=raw.get("provisioning_state", "Succeeded"),
                health_status=raw.get("health_status", "Healthy"),
                monitoring_configured=raw.get("monitoring_configured", bool(supported_metrics)),
                tags=raw.get("tags") or {},
                properties=raw.get("properties") or {},
                available_metrics=supported_metrics,
                is_demo=is_demo,
                is_deleted=False,
                last_seen_at=now,
            )
            db.add(resource)
            db.flush()
            change_type = "new"
        else:
            existing.name = raw["name"]
            existing.resource_type = raw["resource_type"]
            existing.category = category
            existing.location = raw["location"]
            existing.sku = raw.get("sku")
            existing.provisioning_state = raw.get("provisioning_state", "Succeeded")
            existing.health_status = raw.get("health_status", existing.health_status)
            existing.monitoring_configured = raw.get("monitoring_configured", bool(supported_metrics))
            existing.tags = raw.get("tags") or {}
            existing.properties = raw.get("properties") or {}
            existing.available_metrics = supported_metrics
            existing.is_deleted = False
            existing.last_seen_at = now
            resource = existing
            change_type = "unchanged"

        persisted_by_name[resource.name.lower()] = resource

        arm_cfg, net_cfg, sec_cfg, mon_cfg = _extract_arm_sections(raw)
        cfg_hash = _compute_config_hash({"arm": arm_cfg, "net": net_cfg, "sec": sec_cfg, "mon": mon_cfg, "tags": resource.tags})

        prev_cfg = (
            db.query(ResourceConfiguration)
            .filter(ResourceConfiguration.resource_id == resource.id)
            .order_by(ResourceConfiguration.captured_at.desc())
            .first()
        )
        if prev_cfg is None or prev_cfg.config_hash != cfg_hash:
            if prev_cfg is not None:
                change_type = "updated"
                db.add(
                    ConfigurationChange(
                        tenant_id=tenant_id,
                        application_id=application_id,
                        resource_id=resource.id,
                        resource_name=resource.name,
                        change_type="modified",
                        field_path="arm_configuration",
                        previous_value=prev_cfg.config_hash[:12],
                        new_value=cfg_hash[:12],
                        changed_by="Azure Discovery Sync",
                        is_unexpected=True,
                        is_demo=is_demo,
                    )
                )
            elif change_type == "new":
                db.add(
                    ConfigurationChange(
                        tenant_id=tenant_id,
                        application_id=application_id,
                        resource_id=resource.id,
                        resource_name=resource.name,
                        change_type="added",
                        field_path="resource",
                        previous_value=None,
                        new_value=f"{resource.resource_type} ({resource.sku or 'Standard'})",
                        changed_by="Azure Discovery Sync",
                        is_unexpected=False,
                        is_demo=is_demo,
                    )
                )

            db.add(
                ResourceConfiguration(
                    tenant_id=tenant_id,
                    resource_id=resource.id,
                    discovery_job_id=job.id,
                    config_hash=cfg_hash,
                    arm_configuration=arm_cfg,
                    network_configuration=net_cfg,
                    security_configuration=sec_cfg,
                    monitoring_configuration=mon_cfg,
                )
            )

        db.add(
            DiscoveryJobResult(
                tenant_id=tenant_id,
                discovery_job_id=job.id,
                resource_id=resource.id,
                status="analysed",
                change_type=change_type,
                analysis_notes=f"Classified as {category}; {len(supported_metrics)} supported Azure Monitor metrics identified.",
            )
        )
        analysed_count += 1

    # Extract confirmed ARM dependency references among discovered resources
    all_tenant_resources = {
        r.name.lower(): r
        for r in db.query(AzureResource).filter(AzureResource.tenant_id == tenant_id, AzureResource.is_deleted.is_(False)).all()
    }
    for src_res in persisted_by_name.values():
        props = src_res.properties or {}
        targets: list[tuple[str, str, str]] = []
        for dep_name in props.get("dependsOn") or []:
            targets.append((str(dep_name), "connects_to", "confirmed"))
        for target_name in props.get("backendTargets") or []:
            targets.append((str(target_name), "routes_to", "confirmed"))
        if props.get("workspaceResourceId"):
            targets.append((str(props["workspaceResourceId"]), "monitored_by", "confirmed"))
        if props.get("privateLinkTarget"):
            targets.append((str(props["privateLinkTarget"]), "connects_to", "confirmed"))
        app_settings = props.get("appSettings") or {}
        if app_settings.get("APPINSIGHTS_INSTRUMENTATIONKEY"):
            targets.append((str(app_settings["APPINSIGHTS_INSTRUMENTATIONKEY"]), "monitored_by", "confirmed"))

        for target_key, rel_type, confidence in targets:
            tgt_res = all_tenant_resources.get(target_key.lower())
            if not tgt_res or tgt_res.id == src_res.id:
                continue
            exists_dep = (
                db.query(ResourceDependency)
                .filter(
                    ResourceDependency.tenant_id == tenant_id,
                    ResourceDependency.source_resource_id == src_res.id,
                    ResourceDependency.target_resource_id == tgt_res.id,
                    ResourceDependency.relationship_type == rel_type,
                )
                .first()
            )
            if not exists_dep:
                db.add(
                    ResourceDependency(
                        tenant_id=tenant_id,
                        application_id=application_id,
                        source_resource_id=src_res.id,
                        target_resource_id=tgt_res.id,
                        relationship_type=rel_type,
                        confidence=confidence,
                        evidence=f"ARM property reference from {src_res.name} -> {tgt_res.name}",
                        is_manual=False,
                    )
                )

    # Note: Do NOT treat failed API responses as confirmed deletions (Section 20 requirement).
    if failed_count == 0 and not error_messages and resource_groups:
        rg_lower = {rg.lower() for rg in resource_groups}
        existing_in_scope = (
            db.query(AzureResource)
            .filter(
                AzureResource.tenant_id == tenant_id,
                AzureResource.subscription_id.in_(subscription_ids),
                AzureResource.is_demo == is_demo,
                AzureResource.is_deleted.is_(False),
            )
            .all()
        )
        for cand in existing_in_scope:
            if cand.resource_group.lower() in rg_lower and cand.azure_resource_id not in seen_resource_ids:
                cand.is_deleted = True
                db.add(
                    ConfigurationChange(
                        tenant_id=tenant_id,
                        application_id=application_id,
                        resource_id=cand.id,
                        resource_name=cand.name,
                        change_type="deleted",
                        field_path="resource",
                        previous_value=cand.azure_resource_id,
                        new_value=None,
                        changed_by="Azure Discovery Sync",
                        is_unexpected=True,
                        is_demo=is_demo,
                    )
                )

    job.total_resources = len(raw_resources)
    job.discovered_resources = len(raw_resources)
    job.analysed_resources = analysed_count
    job.failed_resources = failed_count
    job.category_breakdown = category_breakdown
    job.status = "partial" if failed_count > 0 else "completed"
    job.error_message = "; ".join(error_messages) if error_messages else None
    job.completed_at = datetime.now(timezone.utc)
    job.duration_seconds = round(time.perf_counter() - started_ts, 3)

    if application_id:
        app = db.query(Application).filter(Application.id == application_id).first()
        if app:
            app.last_discovery_at = job.completed_at

    db.flush()
    return job
