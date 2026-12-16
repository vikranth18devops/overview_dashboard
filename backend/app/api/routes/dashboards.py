from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.mock_state import is_mock_data_enabled
from app.core.scope_filter import get_disabled_scope, is_application_in_enabled_scope, is_resource_enabled
from app.core.security import (
    WRITE_ROLES,
    CurrentUser,
    get_current_user,
    parse_uuid,
    record_audit_log,
    require_roles,
)
from app.dashboards.engine import ensure_builtin_templates, generate_application_dashboard
from app.discovery.classifier import RESOURCE_METRIC_CATALOG
from app.models.entities import (
    Application,
    ApplicationResourceMapping,
    AzureResource,
    Dashboard,
    DashboardAnnotation,
    DashboardPanel,
    DashboardTemplate,
    DashboardVariable,
)
from app.monitoring.engine import query_panel_telemetry
from app.schemas.common import (
    DashboardCreateRequest,
    DashboardUpdateRequest,
    MetricQueryRequest,
    PanelPayload,
)

router = APIRouter(tags=["Dashboards & Telemetry"])


def _serialize_panel(p: DashboardPanel) -> dict:
    return {
        "id": str(p.id),
        "dashboard_id": str(p.dashboard_id),
        "title": p.title,
        "description": p.description,
        "row_group": p.row_group,
        "data_source": p.data_source,
        "subscription_id": p.subscription_id,
        "resource_group": p.resource_group,
        "resource_id": str(p.resource_id) if p.resource_id else None,
        "component_type": p.component_type,
        "metric_namespace": p.metric_namespace,
        "metric_name": p.metric_name,
        "aggregation": p.aggregation,
        "time_grain": p.time_grain,
        "visualization": p.visualization,
        "unit": p.unit,
        "thresholds": p.thresholds,
        "legend_config": p.legend_config,
        "refresh_interval": p.refresh_interval,
        "grid_x": p.grid_x,
        "grid_y": p.grid_y,
        "grid_w": p.grid_w,
        "grid_h": p.grid_h,
    }


def _serialize_dashboard(db: Session, d: Dashboard) -> dict:
    panels = (
        db.query(DashboardPanel)
        .filter(DashboardPanel.dashboard_id == d.id)
        .order_by(DashboardPanel.grid_y.asc(), DashboardPanel.grid_x.asc())
        .all()
    )
    variables = db.query(DashboardVariable).filter(DashboardVariable.dashboard_id == d.id).all()
    annotations = (
        db.query(DashboardAnnotation)
        .filter(DashboardAnnotation.dashboard_id == d.id)
        .order_by(DashboardAnnotation.annotated_at.desc())
        .limit(10)
        .all()
    )
    return {
        "id": str(d.id),
        "application_id": str(d.application_id) if d.application_id else None,
        "template_id": str(d.template_id) if d.template_id else None,
        "title": d.title,
        "description": d.description,
        "is_default": d.is_default,
        "time_range": d.time_range,
        "refresh_interval": d.refresh_interval,
        "theme": d.theme,
        "version": d.version,
        "version_history": d.version_history,
        "panels": [_serialize_panel(p) for p in panels],
        "variables": [
            {
                "id": str(v.id),
                "name": v.name,
                "label": v.label,
                "variable_type": v.variable_type,
                "current_value": v.current_value,
                "options": v.options,
            }
            for v in variables
        ],
        "annotations": [
            {
                "id": str(a.id),
                "title": a.title,
                "description": a.description,
                "category": a.category,
                "annotated_at": a.annotated_at.isoformat(),
            }
            for a in annotations
        ],
        "updated_at": d.updated_at.isoformat(),
    }


@router.get("/dashboards")
def list_all_dashboards(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    mock_on = is_mock_data_enabled(db, tid)
    all_apps = db.query(Application).filter(Application.tenant_id == tid, Application.is_deleted.is_(False)).all()
    excluded_app_ids = {
        a.id
        for a in all_apps
        if (a.is_demo and not mock_on) or not is_application_in_enabled_scope(db, a, disabled_subs, disabled_rgs)
    }
    q = db.query(Dashboard).filter(Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False))
    if excluded_app_ids:
        q = q.filter(~Dashboard.application_id.in_(excluded_app_ids))
    dashboards = q.order_by(Dashboard.updated_at.desc()).all()
    templates = ensure_builtin_templates(db)
    db.commit()
    return {
        "items": [
            {
                "id": str(d.id),
                "application_id": str(d.application_id) if d.application_id else None,
                "title": d.title,
                "description": d.description,
                "is_default": d.is_default,
                "time_range": d.time_range,
                "refresh_interval": d.refresh_interval,
                "theme": d.theme,
                "version": d.version,
                "panel_count": db.query(DashboardPanel).filter(DashboardPanel.dashboard_id == d.id).count(),
                "updated_at": d.updated_at.isoformat(),
            }
            for d in dashboards
        ],
        "templates": [
            {"id": str(t.id), "slug": t.slug, "name": t.name, "description": t.description}
            for t in templates.values()
        ],
    }


@router.get("/applications/{application_id}/dashboards")
def list_application_dashboards(
    application_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dashboards = (
        db.query(Dashboard)
        .filter(Dashboard.application_id == application_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False))
        .order_by(Dashboard.is_default.desc(), Dashboard.created_at.asc())
        .all()
    )
    return {
        "items": [_serialize_dashboard(db, d) for d in dashboards],
    }


@router.post("/applications/{application_id}/dashboards", status_code=status.HTTP_201_CREATED)
def create_application_dashboard(
    application_id: UUID,
    payload: DashboardCreateRequest,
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

    if payload.auto_generate:
        dash = generate_application_dashboard(db, application=app, title=payload.title, is_default=False)
        dash.theme = payload.theme
    else:
        dash = Dashboard(
            tenant_id=tid,
            application_id=app.id,
            title=payload.title,
            description=payload.description,
            is_default=False,
            theme=payload.theme,
            version=1,
            version_history=[{"version": 1, "saved_at": datetime.now(timezone.utc).isoformat(), "note": "Blank dashboard created"}],
        )
        db.add(dash)
    db.commit()
    return _serialize_dashboard(db, dash)


@router.get("/dashboards/{dashboard_id}")
def get_dashboard(
    dashboard_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dash = (
        db.query(Dashboard)
        .filter(Dashboard.id == dashboard_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False))
        .first()
    )
    if not dash:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    if dash.application_id:
        disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
        app = db.query(Application).filter(Application.id == dash.application_id).first()
        if app and ((app.is_demo and not is_mock_data_enabled(db, tid)) or not is_application_in_enabled_scope(db, app, disabled_subs, disabled_rgs)):
            raise HTTPException(status_code=404, detail="Dashboard not found in enabled scope")
    return _serialize_dashboard(db, dash)


@router.put("/dashboards/{dashboard_id}")
def update_dashboard(
    dashboard_id: UUID,
    payload: DashboardUpdateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dash = (
        db.query(Dashboard)
        .filter(Dashboard.id == dashboard_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False))
        .first()
    )
    if not dash:
        raise HTTPException(status_code=404, detail="Dashboard not found")

    if payload.title is not None:
        dash.title = payload.title
    if payload.description is not None:
        dash.description = payload.description
    if payload.time_range is not None:
        dash.time_range = payload.time_range
    if payload.refresh_interval is not None:
        dash.refresh_interval = payload.refresh_interval
    if payload.theme is not None:
        dash.theme = payload.theme

    if payload.variables:
        vars_in_db = db.query(DashboardVariable).filter(DashboardVariable.dashboard_id == dash.id).all()
        for v in vars_in_db:
            if v.name in payload.variables:
                v.current_value = payload.variables[v.name]

    if payload.panels is not None:
        existing_panels = {p.id: p for p in db.query(DashboardPanel).filter(DashboardPanel.dashboard_id == dash.id).all()}
        kept_ids: set[UUID] = set()
        for p_in in payload.panels:
            if p_in.id and p_in.id in existing_panels:
                p_row = existing_panels[p_in.id]
                for field in (
                    "title", "description", "row_group", "data_source", "subscription_id",
                    "resource_group", "resource_id", "component_type", "metric_namespace",
                    "metric_name", "aggregation", "time_grain", "visualization", "unit",
                    "thresholds", "legend_config", "refresh_interval", "grid_x", "grid_y", "grid_w", "grid_h",
                ):
                    setattr(p_row, field, getattr(p_in, field))
                kept_ids.add(p_row.id)
            else:
                new_p = DashboardPanel(
                    tenant_id=tid,
                    dashboard_id=dash.id,
                    **p_in.model_dump(exclude={"id"}),
                )
                db.add(new_p)
                db.flush()
                kept_ids.add(new_p.id)
        for eid, erow in existing_panels.items():
            if eid not in kept_ids:
                db.delete(erow)

    dash.version += 1
    history = list(dash.version_history or [])
    history.append({
        "version": dash.version,
        "saved_at": datetime.now(timezone.utc).isoformat(),
        "saved_by": user.email,
        "note": payload.save_note or "Dashboard updated",
    })
    dash.version_history = history[-25:]

    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="dashboard.saved",
        entity_type="Dashboard",
        entity_id=str(dash.id),
        details={"version": dash.version},
    )
    db.commit()
    return _serialize_dashboard(db, dash)


@router.post("/dashboards/{dashboard_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_dashboard(
    dashboard_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    src = (
        db.query(Dashboard)
        .filter(Dashboard.id == dashboard_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False))
        .first()
    )
    if not src:
        raise HTTPException(status_code=404, detail="Dashboard not found")

    copy = Dashboard(
        tenant_id=tid,
        application_id=src.application_id,
        template_id=src.template_id,
        title=f"{src.title} (Copy)",
        description=src.description,
        is_default=False,
        time_range=src.time_range,
        refresh_interval=src.refresh_interval,
        theme=src.theme,
        version=1,
        version_history=[{"version": 1, "saved_at": datetime.now(timezone.utc).isoformat(), "note": f"Duplicated from {src.title}"}],
    )
    db.add(copy)
    db.flush()

    for p in db.query(DashboardPanel).filter(DashboardPanel.dashboard_id == src.id).all():
        db.add(
            DashboardPanel(
                tenant_id=tid,
                dashboard_id=copy.id,
                title=p.title,
                description=p.description,
                row_group=p.row_group,
                data_source=p.data_source,
                subscription_id=p.subscription_id,
                resource_group=p.resource_group,
                resource_id=p.resource_id,
                component_type=p.component_type,
                metric_namespace=p.metric_namespace,
                metric_name=p.metric_name,
                aggregation=p.aggregation,
                time_grain=p.time_grain,
                visualization=p.visualization,
                unit=p.unit,
                thresholds=p.thresholds,
                legend_config=p.legend_config,
                refresh_interval=p.refresh_interval,
                grid_x=p.grid_x,
                grid_y=p.grid_y,
                grid_w=p.grid_w,
                grid_h=p.grid_h,
            )
        )
    for v in db.query(DashboardVariable).filter(DashboardVariable.dashboard_id == src.id).all():
        db.add(
            DashboardVariable(
                tenant_id=tid,
                dashboard_id=copy.id,
                name=v.name,
                label=v.label,
                variable_type=v.variable_type,
                current_value=v.current_value,
                options=v.options,
            )
        )
    db.commit()
    return _serialize_dashboard(db, copy)


@router.delete("/dashboards/{dashboard_id}")
def delete_dashboard(
    dashboard_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dash = db.query(Dashboard).filter(Dashboard.id == dashboard_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False)).first()
    if not dash:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    dash.is_deleted = True
    db.commit()
    return {"deleted": True}


@router.post("/dashboards/{dashboard_id}/panels", status_code=status.HTTP_201_CREATED)
def add_panel(
    dashboard_id: UUID,
    payload: PanelPayload,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dash = db.query(Dashboard).filter(Dashboard.id == dashboard_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False)).first()
    if not dash:
        raise HTTPException(status_code=404, detail="Dashboard not found")

    existing_panels = db.query(DashboardPanel).filter(DashboardPanel.dashboard_id == dash.id).all()
    max_y = max((p.grid_y + p.grid_h for p in existing_panels), default=0)

    panel = DashboardPanel(
        tenant_id=tid,
        dashboard_id=dash.id,
        title=payload.title,
        description=payload.description,
        row_group=payload.row_group,
        data_source=payload.data_source,
        subscription_id=payload.subscription_id,
        resource_group=payload.resource_group,
        resource_id=payload.resource_id,
        component_type=payload.component_type,
        metric_namespace=payload.metric_namespace,
        metric_name=payload.metric_name,
        aggregation=payload.aggregation,
        time_grain=payload.time_grain,
        visualization=payload.visualization,
        unit=payload.unit,
        thresholds=payload.thresholds,
        legend_config=payload.legend_config,
        refresh_interval=payload.refresh_interval,
        grid_x=payload.grid_x,
        grid_y=payload.grid_y if payload.grid_y > 0 else max_y,
        grid_w=payload.grid_w,
        grid_h=payload.grid_h,
    )
    db.add(panel)
    db.commit()
    db.refresh(panel)
    return _serialize_panel(panel)


@router.post("/panels/{panel_id}/clone", status_code=status.HTTP_201_CREATED)
def clone_panel(
    panel_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    src = db.query(DashboardPanel).filter(DashboardPanel.id == panel_id, DashboardPanel.tenant_id == tid).first()
    if not src:
        raise HTTPException(status_code=404, detail="Panel not found")
    cloned = DashboardPanel(
        tenant_id=tid,
        dashboard_id=src.dashboard_id,
        title=f"{src.title} (Clone)",
        description=src.description,
        row_group=src.row_group,
        data_source=src.data_source,
        subscription_id=src.subscription_id,
        resource_group=src.resource_group,
        resource_id=src.resource_id,
        component_type=src.component_type,
        metric_namespace=src.metric_namespace,
        metric_name=src.metric_name,
        aggregation=src.aggregation,
        time_grain=src.time_grain,
        visualization=src.visualization,
        unit=src.unit,
        thresholds=src.thresholds,
        legend_config=src.legend_config,
        refresh_interval=src.refresh_interval,
        grid_x=0,
        grid_y=src.grid_y + src.grid_h,
        grid_w=src.grid_w,
        grid_h=src.grid_h,
    )
    db.add(cloned)
    db.commit()
    db.refresh(cloned)
    return _serialize_panel(cloned)


@router.delete("/panels/{panel_id}")
def delete_panel(
    panel_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    panel = db.query(DashboardPanel).filter(DashboardPanel.id == panel_id, DashboardPanel.tenant_id == tid).first()
    if not panel:
        raise HTTPException(status_code=404, detail="Panel not found")
    db.delete(panel)
    db.commit()
    return {"deleted": True}


@router.get("/applications/{application_id}/metrics")
def get_application_metrics(
    application_id: UUID,
    time_range: str = Query(default="1h"),
    resource_id: Optional[UUID] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    dash = (
        db.query(Dashboard)
        .filter(Dashboard.application_id == application_id, Dashboard.tenant_id == tid, Dashboard.is_deleted.is_(False))
        .order_by(Dashboard.is_default.desc())
        .first()
    )
    if not dash:
        return {"panels": {}}

    panels = db.query(DashboardPanel).filter(DashboardPanel.dashboard_id == dash.id).all()
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    results: dict[str, dict] = {}
    for p in panels:
        target_res_id = resource_id or p.resource_id
        res = db.query(AzureResource).filter(AzureResource.id == target_res_id).first() if target_res_id else None
        if res and not is_resource_enabled(res, disabled_subs, disabled_rgs):
            continue
        if res and subscription_id and res.subscription_id != subscription_id:
            continue
        if res and resource_group and res.resource_group != resource_group:
            continue
        results[str(p.id)] = query_panel_telemetry(
            db,
            tenant_id=tid,
            application_id=application_id,
            resource=res,
            data_source=p.data_source,
            metric_name=p.metric_name,
            unit=p.unit,
            time_range=time_range,
            aggregation=p.aggregation,
            time_grain=p.time_grain,
            actor_email=user.email,
        )
    db.commit()
    return {"dashboard_id": str(dash.id), "time_range": time_range, "panels": results}


@router.post("/metrics/query")
def query_metrics(
    payload: MetricQueryRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    res = None
    if payload.resource_id:
        res = db.query(AzureResource).filter(AzureResource.id == payload.resource_id, AzureResource.tenant_id == tid).first()
    data = query_panel_telemetry(
        db,
        tenant_id=tid,
        application_id=payload.application_id,
        resource=res,
        data_source=payload.data_source,
        metric_name=payload.metric_name,
        unit=payload.unit,
        time_range=payload.time_range,
        aggregation=payload.aggregation,
        time_grain=payload.time_grain,
        actor_email=user.email,
    )
    db.commit()
    return data


@router.get("/metrics/catalog")
def get_metric_catalog():
    return {"catalog": RESOURCE_METRIC_CATALOG}
