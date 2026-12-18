from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.routes.auth import _AZURE_SYNC_LOCK

from app.azure.client import AzureClientFactory
from app.azure.live_sync import sync_live_azure_intelligence
from app.core.database import get_db
from app.core.mock_state import is_mock_data_enabled, set_mock_data_enabled
from app.core.scope_filter import get_disabled_scope, is_resource_enabled
from app.core.security import (
    ADMIN_ROLES,
    WRITE_ROLES,
    CurrentUser,
    encrypt_secret,
    get_current_user,
    parse_uuid,
    record_audit_log,
    require_roles,
)
from app.models.entities import (
    AzureConnection,
    AzureResource,
    ResourceConfiguration,
    ResourceGroup,
    Subscription,
    Tenant,
)
from app.schemas.common import AzureConnectionCreate, AzureConnectionOut

router = APIRouter(prefix="/azure", tags=["Azure Integration"])


def _to_connection_out(conn: AzureConnection) -> AzureConnectionOut:
    return AzureConnectionOut(
        id=conn.id,
        name=conn.name,
        auth_method=conn.auth_method,
        azure_tenant_id=conn.azure_tenant_id,
        client_id=conn.client_id,
        has_secret=bool(conn.encrypted_client_secret),
        status=conn.status,
        last_validated_at=conn.last_validated_at,
        last_error=conn.last_error,
        permissions_scope=conn.permissions_scope or [],
        is_demo=conn.is_demo,
    )


@router.get("/tenants")
def list_tenants(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tenants = db.query(Tenant).filter(Tenant.is_active.is_(True)).order_by(Tenant.created_at.asc()).all()
    return {
        "items": [
            {
                "id": str(t.id),
                "azure_tenant_id": t.azure_tenant_id,
                "name": t.name,
                "domain": t.domain,
                "is_demo": t.is_demo,
            }
            for t in tenants
        ]
    }


@router.get("/connections")
def list_connections(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    q = db.query(AzureConnection).filter(AzureConnection.tenant_id == tid, AzureConnection.is_deleted.is_(False))
    if not is_mock_data_enabled(db, tid):
        q = q.filter(AzureConnection.is_demo.is_(False))
    conns = q.order_by(AzureConnection.created_at.desc()).all()
    return {"items": [_to_connection_out(c).model_dump() for c in conns]}


@router.post("/connections", status_code=status.HTTP_201_CREATED)
def create_connection(
    payload: AzureConnectionCreate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    if payload.auth_method in ("service_principal", "entra_id") and (not payload.client_id or not payload.client_secret):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="client_id and client_secret are required for Service Principal / Entra ID connections.",
        )

    is_demo = payload.auth_method == "demo"
    conn = AzureConnection(
        tenant_id=tid,
        name=payload.name,
        auth_method=payload.auth_method,
        azure_tenant_id=payload.azure_tenant_id,
        client_id=payload.client_id,
        encrypted_client_secret=encrypt_secret(payload.client_secret),
        status="demo" if is_demo else "pending_validation",
        permissions_scope=["Demo Simulation"] if is_demo else ["Reader"],
        is_demo=is_demo,
    )
    db.add(conn)
    db.flush()

    # Validate live Azure connectivity immediately when not demo
    if not is_demo:
        try:
            validation = AzureClientFactory.validate_connection(conn)
            conn.status = "connected"
            conn.last_validated_at = datetime.now(timezone.utc)
            conn.last_error = None
            conn.permissions_scope = validation["permissions_scope"]
            for s in validation["subscriptions"]:
                existing_sub = (
                    db.query(Subscription)
                    .filter(Subscription.tenant_id == tid, Subscription.subscription_id == s["subscription_id"])
                    .first()
                )
                if not existing_sub:
                    db.add(
                        Subscription(
                            tenant_id=tid,
                            connection_id=conn.id,
                            subscription_id=s["subscription_id"],
                            display_name=s["display_name"],
                            azure_tenant_id=s["tenant_id"],
                            state=s["state"],
                            spending_limit=s.get("spending_limit"),
                            tags=s.get("tags", {}),
                            is_demo=False,
                        )
                    )
        except Exception as exc:
            conn.status = "error"
            conn.last_error = str(exc)

    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="azure_connection.created",
        entity_type="AzureConnection",
        entity_id=str(conn.id),
        details={"name": conn.name, "auth_method": conn.auth_method, "status": conn.status},
    )
    db.commit()
    db.refresh(conn)
    return _to_connection_out(conn).model_dump()


@router.post("/connections/{connection_id}/test")
@router.post("/connections/{connection_id}/reconnect")
def test_connection(
    connection_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    conn = (
        db.query(AzureConnection)
        .filter(AzureConnection.id == connection_id, AzureConnection.tenant_id == tid, AzureConnection.is_deleted.is_(False))
        .first()
    )
    if not conn:
        raise HTTPException(status_code=404, detail="Azure connection not found")

    if conn.is_demo or conn.auth_method == "demo":
        conn.status = "demo"
        conn.last_validated_at = datetime.now(timezone.utc)
        conn.last_error = None
        db.commit()
        return {"status": "demo", "message": "Demo Mode simulation connection is healthy.", "connection": _to_connection_out(conn).model_dump()}

    try:
        validation = AzureClientFactory.validate_connection(conn)
        conn.status = "connected"
        conn.last_validated_at = datetime.now(timezone.utc)
        conn.last_error = None
        conn.permissions_scope = validation["permissions_scope"]
        for s in validation["subscriptions"]:
            existing_sub = (
                db.query(Subscription)
                .filter(Subscription.tenant_id == tid, Subscription.subscription_id == s["subscription_id"])
                .first()
            )
            if not existing_sub:
                db.add(
                    Subscription(
                        tenant_id=tid,
                        connection_id=conn.id,
                        subscription_id=s["subscription_id"],
                        display_name=s["display_name"],
                        azure_tenant_id=s["tenant_id"],
                        state=s["state"],
                        spending_limit=s.get("spending_limit"),
                        tags=s.get("tags", {}),
                        is_demo=False,
                    )
                )
        db.commit()
        return {"status": "connected", "subscriptions_discovered": len(validation["subscriptions"]), "connection": _to_connection_out(conn).model_dump()}
    except Exception as exc:
        conn.status = "error"
        conn.last_error = str(exc)
        db.commit()
        return {"status": "error", "error": str(exc), "connection": _to_connection_out(conn).model_dump()}


@router.delete("/connections/{connection_id}")
def delete_connection(
    connection_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    conn = db.query(AzureConnection).filter(AzureConnection.id == connection_id, AzureConnection.tenant_id == tid).first()
    if not conn:
        raise HTTPException(status_code=404, detail="Azure connection not found")
    conn.is_deleted = True
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="azure_connection.deleted",
        entity_type="AzureConnection",
        entity_id=str(conn.id),
    )
    db.commit()
    return {"deleted": True}


class ToggleEnabledRequest(BaseModel):
    is_enabled: bool


@router.get("/subscriptions")
def list_subscriptions(
    search: Optional[str] = Query(default=None),
    include_demo: bool = Query(default=True),
    enabled_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    q = db.query(Subscription).filter(Subscription.tenant_id == tid)
    if not include_demo or not is_mock_data_enabled(db, tid):
        q = q.filter(Subscription.is_demo.is_(False))
    if enabled_only:
        q = q.filter(Subscription.is_enabled.is_(True))
    subs = q.order_by(Subscription.display_name.asc()).all()
    if search:
        s_low = search.lower()
        subs = [s for s in subs if s_low in s.display_name.lower() or s_low in s.subscription_id.lower()]
    return {
        "items": [
            {
                "id": str(s.id),
                "subscription_id": s.subscription_id,
                "display_name": s.display_name,
                "azure_tenant_id": s.azure_tenant_id,
                "state": s.state,
                "is_enabled": s.is_enabled,
                "spending_limit": s.spending_limit,
                "tags": s.tags,
                "is_demo": s.is_demo,
            }
            for s in subs
        ]
    }


@router.put("/subscriptions/{sub_row_id}/toggle")
def toggle_subscription(
    sub_row_id: UUID,
    payload: ToggleEnabledRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    sub = db.query(Subscription).filter(Subscription.id == sub_row_id, Subscription.tenant_id == tid).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")
    sub.is_enabled = payload.is_enabled
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="subscription.toggled",
        entity_type="Subscription",
        entity_id=str(sub.id),
        details={"subscription_id": sub.subscription_id, "is_enabled": sub.is_enabled},
    )
    db.commit()
    return {"id": str(sub.id), "subscription_id": sub.subscription_id, "is_enabled": sub.is_enabled}


@router.get("/resource-groups")
def list_resource_groups(
    subscription_ids: Optional[str] = Query(default=None, description="Comma-separated Azure subscription IDs"),
    search: Optional[str] = Query(default=None),
    refresh_live: bool = Query(default=False),
    enabled_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    sub_list = [s.strip() for s in subscription_ids.split(",") if s.strip()] if subscription_ids else []

    if refresh_live and sub_list:
        live_conn = (
            db.query(AzureConnection)
            .filter(
                AzureConnection.tenant_id == tid,
                AzureConnection.is_deleted.is_(False),
                AzureConnection.is_demo.is_(False),
                AzureConnection.status == "connected",
            )
            .first()
        )
        if live_conn:
            for sub_id in sub_list:
                sub_row = db.query(Subscription).filter(Subscription.tenant_id == tid, Subscription.subscription_id == sub_id).first()
                if not sub_row:
                    continue
                for rg in AzureClientFactory.list_resource_groups(live_conn, sub_id):
                    exists = (
                        db.query(ResourceGroup)
                        .filter(
                            ResourceGroup.tenant_id == tid,
                            ResourceGroup.azure_subscription_id == sub_id,
                            ResourceGroup.name == rg["name"],
                        )
                        .first()
                    )
                    if not exists:
                        db.add(
                            ResourceGroup(
                                tenant_id=tid,
                                subscription_id_fk=sub_row.id,
                                azure_subscription_id=sub_id,
                                name=rg["name"],
                                azure_id=rg["azure_id"],
                                location=rg["location"],
                                resource_count=rg.get("resource_count", 0),
                                tags=rg.get("tags", {}),
                                is_demo=False,
                            )
                        )
            db.commit()

    q = db.query(ResourceGroup).filter(ResourceGroup.tenant_id == tid)
    if not is_mock_data_enabled(db, tid):
        q = q.filter(ResourceGroup.is_demo.is_(False))
    if enabled_only:
        disabled_subs, _ = get_disabled_scope(db, tid)
        q = q.filter(ResourceGroup.is_enabled.is_(True))
    if sub_list:
        q = q.filter(ResourceGroup.azure_subscription_id.in_(sub_list))
    groups = q.order_by(ResourceGroup.name.asc()).all()
    if enabled_only:
        groups = [g for g in groups if g.azure_subscription_id.lower() not in disabled_subs]
    if search:
        s_low = search.lower()
        groups = [g for g in groups if s_low in g.name.lower() or s_low in g.location.lower()]

    return {
        "items": [
            {
                "id": str(g.id),
                "azure_subscription_id": g.azure_subscription_id,
                "name": g.name,
                "azure_id": g.azure_id,
                "location": g.location,
                "resource_count": g.resource_count,
                "is_enabled": g.is_enabled,
                "tags": g.tags,
                "is_demo": g.is_demo,
            }
            for g in groups
        ]
    }


@router.put("/resource-groups/{rg_id}/toggle")
def toggle_resource_group(
    rg_id: UUID,
    payload: ToggleEnabledRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    rg = db.query(ResourceGroup).filter(ResourceGroup.id == rg_id, ResourceGroup.tenant_id == tid).first()
    if not rg:
        raise HTTPException(status_code=404, detail="Resource group not found")
    rg.is_enabled = payload.is_enabled
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="resource_group.toggled",
        entity_type="ResourceGroup",
        entity_id=str(rg.id),
        details={"name": rg.name, "azure_subscription_id": rg.azure_subscription_id, "is_enabled": rg.is_enabled},
    )
    db.commit()
    return {"id": str(rg.id), "name": rg.name, "is_enabled": rg.is_enabled}


@router.post("/scope/enable-all")
def enable_all_scope(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    subs = db.query(Subscription).filter(Subscription.tenant_id == tid).all()
    for s in subs:
        s.is_enabled = True
    rgs = db.query(ResourceGroup).filter(ResourceGroup.tenant_id == tid).all()
    for g in rgs:
        g.is_enabled = True
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="scope.enabled_all",
        entity_type="Subscription",
        details={"subscriptions": len(subs), "resource_groups": len(rgs)},
    )
    db.commit()
    return {"subscriptions_enabled": len(subs), "resource_groups_enabled": len(rgs)}


@router.post("/sync-live")
def sync_live_azure_tenant(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    from app.discovery.engine import run_discovery_job

    tid = parse_uuid(user.tenant_id, "tenant_id")
    tenant = db.query(Tenant).filter(Tenant.id == tid).first()
    conn = (
        db.query(AzureConnection)
        .filter(
            AzureConnection.tenant_id == tid,
            AzureConnection.is_deleted.is_(False),
            AzureConnection.is_demo.is_(False),
        )
        .order_by(AzureConnection.last_validated_at.desc())
        .first()
    )
    if not conn:
        raise HTTPException(
            status_code=400,
            detail="No live Azure connection exists for this tenant. Sign in via /login or add an Azure connection first.",
        )

    try:
        validation = AzureClientFactory.validate_connection(conn)
    except Exception as exc:
        conn.status = "error"
        conn.last_error = str(exc)
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Live Azure sync failed (please re-authenticate on /login if token expired): {exc}",
        ) from exc

    conn.status = "connected"
    conn.last_validated_at = datetime.now(timezone.utc)
    conn.last_error = None
    conn.permissions_scope = validation.get("permissions_scope") or conn.permissions_scope

    synced_sub_ids: list[str] = []
    seen_sub_ids: set[str] = set()
    with _AZURE_SYNC_LOCK:
        for s in validation.get("subscriptions") or []:
            sub_id = str(s.get("subscription_id") or "").strip()
            if not sub_id or sub_id in seen_sub_ids:
                continue
            seen_sub_ids.add(sub_id)
            synced_sub_ids.append(sub_id)
            existing_sub = (
                db.query(Subscription)
                .filter(Subscription.tenant_id == tid, Subscription.subscription_id == sub_id)
                .first()
            )
            if not existing_sub:
                try:
                    with db.begin_nested():
                        db.add(
                            Subscription(
                                tenant_id=tid,
                                connection_id=conn.id,
                                subscription_id=sub_id,
                                display_name=s.get("display_name") or sub_id,
                                azure_tenant_id=s.get("tenant_id") or conn.azure_tenant_id,
                                state=s.get("state") or "Enabled",
                                is_enabled=True,
                                spending_limit=s.get("spending_limit"),
                                tags=s.get("tags") or {},
                                is_demo=False,
                            )
                        )
                        db.flush()
                except IntegrityError:
                    existing_sub = (
                        db.query(Subscription)
                        .filter(Subscription.tenant_id == tid, Subscription.subscription_id == sub_id)
                        .first()
                    )
            if existing_sub:
                existing_sub.connection_id = conn.id
                existing_sub.display_name = s.get("display_name") or existing_sub.display_name
                existing_sub.state = s.get("state") or existing_sub.state
                existing_sub.is_enabled = True
        db.flush()

    rg_count = 0
    resources_discovered = 0
    warnings: list[str] = []

    if synced_sub_ids:
        seen_rgs: set[tuple[str, str]] = set()
        for sub_id in synced_sub_ids[:10]:
            sub_row = db.query(Subscription).filter(Subscription.tenant_id == tid, Subscription.subscription_id == sub_id).first()
            if not sub_row:
                continue
            try:
                for rg in AzureClientFactory.list_resource_groups(conn, sub_id):
                    rg_name = str(rg.get("name") or "").strip()
                    if not rg_name or (sub_id, rg_name.lower()) in seen_rgs:
                        continue
                    seen_rgs.add((sub_id, rg_name.lower()))
                    exists = (
                        db.query(ResourceGroup)
                        .filter(ResourceGroup.tenant_id == tid, ResourceGroup.azure_subscription_id == sub_id, ResourceGroup.name == rg_name)
                        .first()
                    )
                    if not exists:
                        try:
                            with db.begin_nested():
                                db.add(
                                    ResourceGroup(
                                        tenant_id=tid,
                                        subscription_id_fk=sub_row.id,
                                        azure_subscription_id=sub_id,
                                        name=rg_name,
                                        azure_id=rg["azure_id"],
                                        location=rg["location"],
                                        resource_count=rg.get("resource_count", 0),
                                        is_enabled=True,
                                        tags=rg.get("tags", {}),
                                        is_demo=False,
                                    )
                                )
                                db.flush()
                        except IntegrityError:
                            pass
                    rg_count += 1
            except Exception as rg_exc:
                warnings.append(f"Resource groups ({sub_id}): {rg_exc}")
        db.flush()

        try:
            job = run_discovery_job(
                db,
                tenant_id=tid,
                subscription_ids=synced_sub_ids[:10],
                resource_groups=[],
                connection=conn,
            )
            resources_discovered = job.discovered_resources
            for rg_row in db.query(ResourceGroup).filter(ResourceGroup.tenant_id == tid).all():
                rg_row.resource_count = (
                    db.query(AzureResource)
                    .filter(
                        AzureResource.tenant_id == tid,
                        AzureResource.subscription_id == rg_row.azure_subscription_id,
                        AzureResource.resource_group == rg_row.name,
                        AzureResource.is_deleted.is_(False),
                    )
                    .count()
                )
        except Exception as disc_exc:
            warnings.append(f"Discovery: {disc_exc}")

        set_mock_data_enabled(db, tid, False)
        try:
            intel = sync_live_azure_intelligence(
                db,
                tenant_id=tid,
                connection=conn,
                subscription_ids=synced_sub_ids[:10],
            )
            warnings.extend(intel.get("warnings") or [])
        except Exception as intel_exc:
            warnings.append(f"Azure telemetry sync: {intel_exc}")

    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="azure.sync_live",
        entity_type="AzureConnection",
        entity_id=str(conn.id),
        details={"subscriptions": len(synced_sub_ids), "resource_groups": rg_count, "resources": resources_discovered},
    )
    db.commit()

    return {
        "status": "ok",
        "tenant_name": tenant.name if tenant else conn.name,
        "azure_tenant_id": conn.azure_tenant_id,
        "subscriptions_synced": len(synced_sub_ids),
        "resource_groups_synced": rg_count,
        "resources_discovered": resources_discovered,
        "warnings": warnings,
        "message": (
            f"Synced {len(synced_sub_ids)} subscriptions, {rg_count} resource groups, and {resources_discovered} resources."
            if synced_sub_ids
            else f"Connected to Azure directory '{tenant.name if tenant else conn.azure_tenant_id}' ({conn.azure_tenant_id}), and Azure Resource Manager returned 0 active subscriptions."
        ),
    }


@router.get("/resources")
def list_resources(
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=200, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    q = db.query(AzureResource).filter(AzureResource.tenant_id == tid, AzureResource.is_deleted.is_(False))
    if not is_mock_data_enabled(db, tid):
        q = q.filter(AzureResource.is_demo.is_(False))
    if subscription_id:
        q = q.filter(AzureResource.subscription_id == subscription_id)
    if resource_group:
        q = q.filter(AzureResource.resource_group == resource_group)
    if category:
        q = q.filter(AzureResource.category == category.upper())
    items = [r for r in q.order_by(AzureResource.name.asc()).all() if is_resource_enabled(r, disabled_subs, disabled_rgs)]
    if search:
        s_low = search.lower()
        items = [r for r in items if s_low in r.name.lower() or s_low in r.resource_type.lower() or s_low in r.resource_group.lower()]
    total = len(items)
    sliced = items[offset : offset + limit]
    return {
        "total": total,
        "items": [
            {
                "id": str(r.id),
                "azure_resource_id": r.azure_resource_id,
                "name": r.name,
                "resource_type": r.resource_type,
                "category": r.category,
                "subscription_id": r.subscription_id,
                "resource_group": r.resource_group,
                "location": r.location,
                "sku": r.sku,
                "provisioning_state": r.provisioning_state,
                "health_status": r.health_status,
                "monitoring_configured": r.monitoring_configured,
                "tags": r.tags,
                "properties": r.properties,
                "available_metrics": r.available_metrics,
                "is_demo": r.is_demo,
                "last_seen_at": r.last_seen_at.isoformat(),
            }
            for r in sliced
        ],
    }


@router.get("/resources/{resource_id}/configuration")
def get_resource_configuration(
    resource_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    res = db.query(AzureResource).filter(AzureResource.id == resource_id, AzureResource.tenant_id == tid).first()
    if not res:
        raise HTTPException(status_code=404, detail="Resource not found")
    cfg = (
        db.query(ResourceConfiguration)
        .filter(ResourceConfiguration.resource_id == res.id)
        .order_by(ResourceConfiguration.captured_at.desc())
        .first()
    )
    return {
        "resource": {
            "id": str(res.id),
            "name": res.name,
            "resource_type": res.resource_type,
            "category": res.category,
            "subscription_id": res.subscription_id,
            "resource_group": res.resource_group,
            "location": res.location,
            "sku": res.sku,
            "health_status": res.health_status,
            "monitoring_configured": res.monitoring_configured,
            "available_metrics": res.available_metrics,
            "is_demo": res.is_demo,
        },
        "configuration": {
            "config_hash": cfg.config_hash if cfg else None,
            "arm_configuration": cfg.arm_configuration if cfg else res.properties,
            "network_configuration": cfg.network_configuration if cfg else {},
            "security_configuration": cfg.security_configuration if cfg else {},
            "monitoring_configuration": cfg.monitoring_configuration if cfg else {},
            "captured_at": cfg.captured_at.isoformat() if cfg else None,
        },
    }


@router.get("/topology")
def get_scope_topology(
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    """Returns architecture nodes, warnings/errors, and integration edges filtered by Subscription, Resource Group & Location."""
    from app.models.entities import ApplicationResourceMapping, ResourceDependency
    from app.services.topology_builder import build_topology_response

    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    q = db.query(AzureResource).filter(AzureResource.tenant_id == tid, AzureResource.is_deleted.is_(False))
    if not is_mock_data_enabled(db, tid):
        q = q.filter(AzureResource.is_demo.is_(False))
    if subscription_id:
        q = q.filter(AzureResource.subscription_id == subscription_id)
    if resource_group:
        q = q.filter(AzureResource.resource_group == resource_group)
    if location:
        q = q.filter(AzureResource.location == location)
    resources = [r for r in q.all() if is_resource_enabled(r, disabled_subs, disabled_rgs)]
    res_ids = {r.id for r in resources}

    mapping_by_res = (
        {
            m.resource_id: m
            for m in db.query(ApplicationResourceMapping)
            .filter(ApplicationResourceMapping.tenant_id == tid, ApplicationResourceMapping.resource_id.in_(res_ids))
            .all()
        }
        if res_ids
        else {}
    )

    deps = (
        db.query(ResourceDependency)
        .filter(
            ResourceDependency.tenant_id == tid,
            ResourceDependency.source_resource_id.in_(res_ids),
            ResourceDependency.target_resource_id.in_(res_ids),
        )
        .all()
        if res_ids
        else []
    )
    return build_topology_response(
        db,
        tenant_id=tid,
        resources=resources,
        mapping_by_res=mapping_by_res,
        deps=deps,
    )
