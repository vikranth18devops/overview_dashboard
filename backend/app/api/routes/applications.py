from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.mock_state import is_mock_data_enabled
from app.core.scope_filter import get_disabled_scope, is_application_in_enabled_scope, is_resource_enabled, is_sub_rg_enabled
from app.core.security import (
    WRITE_ROLES,
    CurrentUser,
    get_current_user,
    parse_uuid,
    record_audit_log,
    require_roles,
)
from app.dashboards.engine import generate_application_dashboard
from app.mapping.engine import COMPONENT_TYPES, suggest_application_mappings
from app.models.entities import (
    AlertEvent,
    Application,
    ApplicationComponent,
    ApplicationEnvironment,
    ApplicationResourceMapping,
    AzureResource,
    CostRecord,
    Dashboard,
    ResourceDependency,
    SecurityFinding,
    SloDefinition,
)
from app.schemas.common import (
    ApplicationOnboardRequest,
    ApplicationUpdateRequest,
    DependencyCreateRequest,
    MappingSuggestRequest,
    MappingUpdateRequest,
)

router = APIRouter(tags=["Applications & Mapping"])


def _application_summary(db: Session, app: Application) -> dict:
    disabled_subs, disabled_rgs = get_disabled_scope(db, app.tenant_id)
    mappings = (
        db.query(ApplicationResourceMapping)
        .filter(
            ApplicationResourceMapping.application_id == app.id,
            ApplicationResourceMapping.mapping_status.in_(["approved", "suggested"]),
        )
        .all()
    )
    res_ids = [m.resource_id for m in mappings]
    resources = (
        db.query(AzureResource)
        .filter(AzureResource.id.in_(res_ids), AzureResource.is_deleted.is_(False))
        .all()
        if res_ids
        else []
    )
    resources = [r for r in resources if is_resource_enabled(r, disabled_subs, disabled_rgs)]
    enabled_res_ids = {r.id for r in resources}
    envs = db.query(ApplicationEnvironment).filter(ApplicationEnvironment.application_id == app.id).all()
    sub_set = {r.subscription_id for r in resources}
    rg_set = {r.resource_group for r in resources}
    for env in envs:
        for sid in (env.subscription_ids or []):
            if sid.lower() not in disabled_subs:
                sub_set.add(sid)
        for rg_name in (env.resource_group_names or []):
            if any(is_sub_rg_enabled(sid, rg_name, disabled_subs, disabled_rgs) for sid in (env.subscription_ids or []) if sid.lower() not in disabled_subs):
                rg_set.add(rg_name)

    alerts = (
        db.query(AlertEvent)
        .filter(AlertEvent.application_id == app.id, AlertEvent.status != "Resolved")
        .all()
    )
    active_alerts = sum(1 for a in alerts if a.resource_id is None or a.resource_id in enabled_res_ids)
    findings = (
        db.query(SecurityFinding)
        .filter(SecurityFinding.application_id == app.id, SecurityFinding.status == "Open")
        .all()
    )
    open_findings = sum(1 for f in findings if f.resource_id is None or f.resource_id in enabled_res_ids)
    costs = [
        c for c in db.query(CostRecord).filter(CostRecord.application_id == app.id).all()
        if is_sub_rg_enabled(c.subscription_id, c.resource_group, disabled_subs, disabled_rgs)
    ]
    monthly_cost = round(sum(c.amount for c in costs), 2)
    # Extrapolate 30d run-rate if <=14 days recorded
    if costs:
        dates = {c.usage_date.date() for c in costs}
        if 0 < len(dates) < 28:
            monthly_cost = round((monthly_cost / len(dates)) * 30.0, 2)

    default_dash = (
        db.query(Dashboard)
        .filter(Dashboard.application_id == app.id, Dashboard.is_deleted.is_(False))
        .order_by(Dashboard.is_default.desc(), Dashboard.created_at.asc())
        .first()
    )

    unhealthy = any(r.health_status.lower() in ("unhealthy", "critical") for r in resources)
    degraded = any(r.health_status.lower() in ("degraded", "warning") for r in resources)
    health = "Unhealthy" if unhealthy else ("Degraded" if degraded else app.health_status)

    return {
        "id": str(app.id),
        "app_code": app.app_code,
        "name": app.name,
        "description": app.description,
        "business_owner": app.business_owner,
        "technical_owner": app.technical_owner,
        "support_team": app.support_team,
        "environment": app.environment,
        "business_criticality": app.business_criticality,
        "business_unit": app.business_unit,
        "application_url": app.application_url,
        "sla_target": app.sla_target,
        "tags": app.tags,
        "health_status": health,
        "is_enabled": app.is_enabled,
        "subscription_count": len(sub_set),
        "resource_group_count": len(rg_set),
        "total_resources": len(resources),
        "active_alerts": active_alerts,
        "security_findings": open_findings,
        "monthly_cost_usd": monthly_cost,
        "default_dashboard_id": str(default_dash.id) if default_dash else None,
        "last_discovery_at": app.last_discovery_at.isoformat() if app.last_discovery_at else None,
        "periodic_discovery_enabled": app.periodic_discovery_enabled,
        "discovery_interval_minutes": app.discovery_interval_minutes,
        "is_demo": app.is_demo,
        "created_at": app.created_at.isoformat(),
    }


@router.get("/applications")
def list_applications(
    search: Optional[str] = Query(default=None),
    environment: Optional[str] = Query(default=None),
    criticality: Optional[str] = Query(default=None),
    include_disabled: bool = Query(default=False),
    sort_by: str = Query(default="name"),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    q = db.query(Application).filter(Application.tenant_id == tid, Application.is_deleted.is_(False))
    if not is_mock_data_enabled(db, tid):
        q = q.filter(Application.is_demo.is_(False))
    if environment:
        q = q.filter(Application.environment == environment)
    if criticality:
        q = q.filter(Application.business_criticality == criticality)
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    apps = [
        a for a in q.all()
        if is_application_in_enabled_scope(db, a, disabled_subs, disabled_rgs, ignore_app_enabled=include_disabled)
    ]
    summaries = [_application_summary(db, a) for a in apps]
    if search:
        s_low = search.lower()
        summaries = [
            s for s in summaries
            if s_low in s["name"].lower() or s_low in s["app_code"].lower() or s_low in (s["business_unit"] or "").lower()
        ]
    if sort_by == "cost":
        summaries.sort(key=lambda x: x["monthly_cost_usd"], reverse=True)
    elif sort_by == "resources":
        summaries.sort(key=lambda x: x["total_resources"], reverse=True)
    elif sort_by == "alerts":
        summaries.sort(key=lambda x: x["active_alerts"], reverse=True)
    else:
        summaries.sort(key=lambda x: x["name"].lower())
    return {"items": summaries, "total": len(summaries)}


@router.post("/applications", status_code=status.HTTP_201_CREATED)
def onboard_application(
    payload: ApplicationOnboardRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")

    # Determine if selected subscriptions/resources are demo
    matched_resources = []
    if payload.mappings:
        r_ids = [parse_uuid(m["resource_id"], "resource_id") for m in payload.mappings if m.get("resource_id")]
        if r_ids:
            matched_resources = db.query(AzureResource).filter(AzureResource.id.in_(r_ids), AzureResource.tenant_id == tid).all()

    is_demo = any(r.is_demo for r in matched_resources) if matched_resources else True

    app = Application(
        tenant_id=tid,
        app_code=payload.app_code,
        name=payload.name,
        description=payload.description,
        business_owner=payload.business_owner,
        technical_owner=payload.technical_owner,
        support_team=payload.support_team,
        environment=payload.environment,
        business_criticality=payload.business_criticality,
        business_unit=payload.business_unit,
        application_url=payload.application_url,
        sla_target=payload.sla_target,
        tags=payload.tags,
        health_status="Healthy",
        discovery_interval_minutes=payload.discovery_interval_minutes,
        periodic_discovery_enabled=payload.periodic_discovery_enabled,
        last_discovery_at=datetime.now(timezone.utc),
        is_demo=is_demo,
    )
    db.add(app)
    db.flush()

    db.add(
        ApplicationEnvironment(
            tenant_id=tid,
            application_id=app.id,
            name=payload.environment,
            subscription_ids=payload.subscription_ids,
            resource_group_names=payload.resource_groups,
            is_primary=True,
        )
    )

    if payload.mappings:
        comps_by_type: dict[str, ApplicationComponent] = {}
        for item in payload.mappings:
            rid = parse_uuid(item["resource_id"], "resource_id")
            comp_type = item.get("component_type", "Backend")
            if comp_type not in comps_by_type:
                comp = ApplicationComponent(
                    tenant_id=tid,
                    application_id=app.id,
                    name=f"{app.name} {comp_type}",
                    component_type=comp_type,
                )
                db.add(comp)
                db.flush()
                comps_by_type[comp_type] = comp

            db.add(
                ApplicationResourceMapping(
                    tenant_id=tid,
                    application_id=app.id,
                    resource_id=rid,
                    component_id=comps_by_type[comp_type].id,
                    component_type=comp_type,
                    mapping_status=item.get("mapping_status", "approved"),
                    is_shared=bool(item.get("is_shared", False)),
                    shared_allocation_pct=float(item.get("shared_allocation_pct", 100.0)),
                    confidence_score=float(item.get("confidence_score", 0.9)),
                    evidence=item.get("evidence", ["Approved during onboarding"]),
                    reviewed_by=user.email,
                )
            )
    else:
        suggested = suggest_application_mappings(
            db,
            application=app,
            subscription_ids=payload.subscription_ids,
            resource_groups=payload.resource_groups,
            reviewed_by=user.email,
        )
        for m in suggested:
            m.mapping_status = "approved"

    # Link existing resource dependencies to this application
    mapped_res_ids = [
        m.resource_id
        for m in db.query(ApplicationResourceMapping).filter(ApplicationResourceMapping.application_id == app.id).all()
    ]
    if mapped_res_ids:
        deps = (
            db.query(ResourceDependency)
            .filter(
                ResourceDependency.tenant_id == tid,
                ResourceDependency.source_resource_id.in_(mapped_res_ids),
            )
            .all()
        )
        for d in deps:
            if d.application_id is None:
                d.application_id = app.id

    # Initialize default Availability SLO matching configured SLA target
    db.add(
        SloDefinition(
            tenant_id=tid,
            application_id=app.id,
            name=f"{app.name} Availability SLO",
            sli_type="availability",
            target_percentage=app.sla_target,
            window_days=30,
            current_sli_value=min(99.98, app.sla_target + 0.02),
            measurement_valid=True,
            is_demo=is_demo,
        )
    )

    dashboard = generate_application_dashboard(db, application=app, is_default=True)

    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="application.onboarded",
        entity_type="Application",
        entity_id=str(app.id),
        details={"app_code": app.app_code, "dashboard_id": str(dashboard.id), "resources": len(mapped_res_ids)},
    )
    db.commit()
    return {
        "application": _application_summary(db, app),
        "dashboard_id": str(dashboard.id),
    }


@router.get("/applications/{application_id}")
def get_application(
    application_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app = (
        db.query(Application)
        .filter(Application.id == application_id, Application.tenant_id == tid, Application.is_deleted.is_(False))
        .first()
    )
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    if not app or (app.is_demo and not is_mock_data_enabled(db, tid)) or not is_application_in_enabled_scope(db, app, disabled_subs, disabled_rgs):
        raise HTTPException(status_code=404, detail="Application not found")
    envs = db.query(ApplicationEnvironment).filter(ApplicationEnvironment.application_id == app.id).all()
    comps = db.query(ApplicationComponent).filter(ApplicationComponent.application_id == app.id).all()
    return {
        **_application_summary(db, app),
        "environments": [
            {"id": str(e.id), "name": e.name, "subscription_ids": e.subscription_ids, "resource_group_names": e.resource_group_names}
            for e in envs
        ],
        "components": [{"id": str(c.id), "name": c.name, "component_type": c.component_type} for c in comps],
    }


@router.put("/applications/{application_id}")
def update_application(
    application_id: UUID,
    payload: ApplicationUpdateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app = (
        db.query(Application)
        .filter(Application.id == application_id, Application.tenant_id == tid, Application.is_deleted.is_(False))
        .first()
    )
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    if not app or (app.is_demo and not is_mock_data_enabled(db, tid)) or not is_application_in_enabled_scope(db, app, disabled_subs, disabled_rgs):
        raise HTTPException(status_code=404, detail="Application not found")
    for field, val in payload.model_dump(exclude_unset=True).items():
        setattr(app, field, val)
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="application.updated",
        entity_type="Application",
        entity_id=str(app.id),
    )
    db.commit()
    return _application_summary(db, app)


@router.put("/applications/{application_id}/toggle")
def toggle_application(
    application_id: UUID,
    payload: dict,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app = (
        db.query(Application)
        .filter(Application.id == application_id, Application.tenant_id == tid, Application.is_deleted.is_(False))
        .first()
    )
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    app.is_enabled = bool(payload.get("is_enabled", True))
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="application.toggled",
        entity_type="Application",
        entity_id=str(app.id),
        details={"app_code": app.app_code, "is_enabled": app.is_enabled},
    )
    db.commit()
    return {"id": str(app.id), "is_enabled": app.is_enabled}


@router.delete("/applications/{application_id}")
def delete_application(
    application_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app = (
        db.query(Application)
        .filter(Application.id == application_id, Application.tenant_id == tid, Application.is_deleted.is_(False))
        .first()
    )
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    if not app or (app.is_demo and not is_mock_data_enabled(db, tid)) or not is_application_in_enabled_scope(db, app, disabled_subs, disabled_rgs):
        raise HTTPException(status_code=404, detail="Application not found")
    app.is_deleted = True
    app.deleted_at = datetime.now(timezone.utc)
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="application.deleted",
        entity_type="Application",
        entity_id=str(app.id),
    )
    db.commit()
    return {"deleted": True}


@router.get("/applications/{application_id}/mappings")
def get_application_mappings(
    application_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    rows = (
        db.query(ApplicationResourceMapping, AzureResource)
        .join(AzureResource, ApplicationResourceMapping.resource_id == AzureResource.id)
        .filter(
            ApplicationResourceMapping.application_id == application_id,
            ApplicationResourceMapping.tenant_id == tid,
            AzureResource.is_deleted.is_(False),
        )
        .all()
    )
    rows = [(m, r) for m, r in rows if is_resource_enabled(r, disabled_subs, disabled_rgs)]
    return {
        "component_types": COMPONENT_TYPES,
        "items": [
            {
                "id": str(m.id),
                "application_id": str(m.application_id),
                "resource_id": str(r.id),
                "resource_name": r.name,
                "resource_type": r.resource_type,
                "category": r.category,
                "subscription_id": r.subscription_id,
                "resource_group": r.resource_group,
                "location": r.location,
                "health_status": r.health_status,
                "component_type": m.component_type,
                "mapping_status": m.mapping_status,
                "is_shared": m.is_shared,
                "shared_allocation_pct": m.shared_allocation_pct,
                "confidence_score": m.confidence_score,
                "evidence": m.evidence,
                "reviewed_by": m.reviewed_by,
                "is_demo": r.is_demo,
            }
            for m, r in rows
        ],
    }


@router.post("/applications/{application_id}/mappings")
def create_or_suggest_mappings(
    application_id: UUID,
    payload: MappingSuggestRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app = (
        db.query(Application)
        .filter(Application.id == application_id, Application.tenant_id == tid, Application.is_deleted.is_(False))
        .first()
    )
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    if not app or (app.is_demo and not is_mock_data_enabled(db, tid)) or not is_application_in_enabled_scope(db, app, disabled_subs, disabled_rgs):
        raise HTTPException(status_code=404, detail="Application not found")

    if payload.manual_resource_id:
        res = db.query(AzureResource).filter(AzureResource.id == payload.manual_resource_id, AzureResource.tenant_id == tid).first()
        if not res:
            raise HTTPException(status_code=404, detail="Resource not found")
        comp_type = payload.component_type or "Backend"
        mapping = (
            db.query(ApplicationResourceMapping)
            .filter(
                ApplicationResourceMapping.application_id == app.id,
                ApplicationResourceMapping.resource_id == res.id,
            )
            .first()
        )
        if mapping is None:
            mapping = ApplicationResourceMapping(
                tenant_id=tid,
                application_id=app.id,
                resource_id=res.id,
                component_type=comp_type,
                mapping_status="approved",
                is_shared=payload.is_shared,
                shared_allocation_pct=50.0 if payload.is_shared else 100.0,
                confidence_score=1.0,
                evidence=["Manually mapped by operator"],
                reviewed_by=user.email,
            )
            db.add(mapping)
        else:
            mapping.component_type = comp_type
            mapping.mapping_status = "approved"
            mapping.is_shared = payload.is_shared
        db.commit()
        return {"mapping_id": str(mapping.id), "status": mapping.mapping_status}

    suggestions = suggest_application_mappings(
        db,
        application=app,
        subscription_ids=payload.subscription_ids,
        resource_groups=payload.resource_groups,
        reviewed_by=user.email,
    )
    db.commit()
    return {"suggested_count": len(suggestions)}


@router.post("/mapping/preview")
def preview_mappings_before_save(
    payload: dict,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    """Generates intelligent mapping suggestions during Onboarding Step 7 before saving the Application."""
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app_code = str(payload.get("app_code", "app"))
    name = str(payload.get("name", app_code))
    sub_ids = payload.get("subscription_ids") or []
    rgs = payload.get("resource_groups") or []

    q = db.query(AzureResource).filter(AzureResource.tenant_id == tid, AzureResource.is_deleted.is_(False))
    if sub_ids:
        q = q.filter(AzureResource.subscription_id.in_(sub_ids))
    resources = q.all()

    rg_set = {rg.lower() for rg in rgs}
    tokens = {t.lower() for t in [app_code, name.split()[0]] if t and len(t) >= 3}
    for t in list(tokens):
        for part in t.replace("_", "-").split("-"):
            if len(part) >= 3 and part not in {"prod", "dev", "uat", "app", "stg"}:
                tokens.add(part)

    from app.mapping.engine import _infer_component_type

    items = []
    for res in resources:
        if rg_set and res.resource_group.lower() not in rg_set:
            continue
        tags_lower = {str(k).lower(): str(v).lower() for k, v in (res.tags or {}).items()}
        score = 0.42
        evidence = []
        if any(t in tags_lower.get("application", "") for t in tokens):
            score += 0.35
            evidence.append(f"Tag application={tags_lower.get('application')} matches application ID")
        if any(t in res.name.lower() for t in tokens):
            score += 0.18
            evidence.append(f"Naming convention '{res.name}' matches application token")
        if any(t in res.resource_group.lower() for t in tokens):
            score += 0.10
            evidence.append(f"Located inside resource group '{res.resource_group}'")
        is_shared = tags_lower.get("shared") == "true" or "shared" in res.resource_group.lower() or "hub" in res.name.lower()
        if is_shared:
            evidence.append("Shared infrastructure candidate detected")
            score = min(score, 0.78)
        score = round(min(score, 0.99), 2)
        items.append({
            "resource_id": str(res.id),
            "resource_name": res.name,
            "resource_type": res.resource_type,
            "category": res.category,
            "subscription_id": res.subscription_id,
            "resource_group": res.resource_group,
            "location": res.location,
            "health_status": res.health_status,
            "component_type": _infer_component_type(res),
            "mapping_status": "approved" if score >= 0.85 else "suggested",
            "is_shared": is_shared,
            "shared_allocation_pct": 35.0 if is_shared else 100.0,
            "confidence_score": score,
            "evidence": evidence or ["Discovered inside selected resource group scope"],
            "is_demo": res.is_demo,
        })
    return {"component_types": COMPONENT_TYPES, "items": items}


@router.put("/mappings/{mapping_id}")
def update_mapping(
    mapping_id: UUID,
    payload: MappingUpdateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mapping = (
        db.query(ApplicationResourceMapping)
        .filter(ApplicationResourceMapping.id == mapping_id, ApplicationResourceMapping.tenant_id == tid)
        .first()
    )
    if not mapping:
        raise HTTPException(status_code=404, detail="Mapping not found")
    for field, val in payload.model_dump(exclude_unset=True).items():
        setattr(mapping, field, val)
    mapping.reviewed_by = user.email
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="mapping.updated",
        entity_type="ApplicationResourceMapping",
        entity_id=str(mapping.id),
        details={"status": mapping.mapping_status, "component_type": mapping.component_type},
    )
    db.commit()
    return {
        "id": str(mapping.id),
        "component_type": mapping.component_type,
        "mapping_status": mapping.mapping_status,
        "is_shared": mapping.is_shared,
        "shared_allocation_pct": mapping.shared_allocation_pct,
        "reviewed_by": mapping.reviewed_by,
    }


@router.get("/applications/{application_id}/topology")
def get_application_topology(
    application_id: UUID,
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    mappings = (
        db.query(ApplicationResourceMapping, AzureResource)
        .join(AzureResource, ApplicationResourceMapping.resource_id == AzureResource.id)
        .filter(
            ApplicationResourceMapping.application_id == application_id,
            ApplicationResourceMapping.tenant_id == tid,
            ApplicationResourceMapping.mapping_status.in_(["approved", "suggested"]),
            AzureResource.is_deleted.is_(False),
        )
        .all()
    )
    res_map = {
        r.id: (r, m)
        for m, r in mappings
        if is_resource_enabled(r, disabled_subs, disabled_rgs)
        and (not subscription_id or r.subscription_id == subscription_id)
        and (not resource_group or r.resource_group == resource_group)
    }
    res_ids = list(res_map.keys())

    deps = []
    if res_ids:
        deps = (
            db.query(ResourceDependency)
            .filter(
                ResourceDependency.tenant_id == tid,
                (ResourceDependency.source_resource_id.in_(res_ids)) | (ResourceDependency.target_resource_id.in_(res_ids)),
            )
            .all()
        )

    tier_order = {
        "Networking": 0,
        "Frontend": 1,
        "API": 2,
        "Backend": 3,
        "Messaging": 4,
        "Cache": 4,
        "Database": 5,
        "Storage": 5,
        "Security": 6,
        "Monitoring": 6,
        "Shared Infrastructure": 6,
    }
    tier_counts: dict[int, int] = {}
    nodes = []
    for res, mapping in res_map.values():
        col = tier_order.get(mapping.component_type, 3)
        row = tier_counts.get(col, 0)
        tier_counts[col] = row + 1
        nodes.append(
            {
                "id": str(res.id),
                "name": res.name,
                "resource_type": res.resource_type,
                "category": res.category,
                "component_type": mapping.component_type,
                "health_status": res.health_status,
                "is_shared": mapping.is_shared,
                "subscription_id": res.subscription_id,
                "resource_group": res.resource_group,
                "location": res.location,
                "position": {"x": col * 270 + 40, "y": row * 130 + 40},
            }
        )

    edges = [
        {
            "id": str(d.id),
            "source": str(d.source_resource_id),
            "target": str(d.target_resource_id),
            "relationship_type": d.relationship_type,
            "confidence": d.confidence,
            "evidence": d.evidence,
            "is_manual": d.is_manual,
        }
        for d in deps
        if d.source_resource_id in res_map and d.target_resource_id in res_map
    ]
    return {"nodes": nodes, "edges": edges}


@router.post("/applications/{application_id}/dependencies", status_code=status.HTTP_201_CREATED)
def add_manual_dependency(
    application_id: UUID,
    payload: DependencyCreateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dep = ResourceDependency(
        tenant_id=tid,
        application_id=application_id,
        source_resource_id=payload.source_resource_id,
        target_resource_id=payload.target_resource_id,
        relationship_type=payload.relationship_type,
        confidence="confirmed",
        evidence=payload.evidence or f"Manually added by {user.email}",
        is_manual=True,
    )
    db.add(dep)
    db.commit()
    return {"id": str(dep.id), "confidence": dep.confidence, "is_manual": True}
