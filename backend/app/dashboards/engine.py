from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from sqlalchemy.orm import Session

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


def ensure_builtin_templates(db: Session) -> dict[str, DashboardTemplate]:
    templates_spec = [
        {
            "slug": "adaptive-enterprise-observability",
            "name": "Adaptive Application Observability",
            "description": "Automatically adapts rows to discovered compute, App Service, AKS, database, networking, SRE, security, and alert resources.",
            "target_categories": ["COMPUTE", "DATABASE", "NETWORKING", "SECURITY", "MONITORING", "INTEGRATION"],
            "panel_definitions": [],
        },
        {
            "slug": "app-service-sql-template",
            "name": "Web App + Azure SQL Observability",
            "description": "Tailored for App Service frontends/APIs backed by Azure SQL or PostgreSQL.",
            "target_categories": ["COMPUTE", "DATABASE"],
            "panel_definitions": [],
        },
        {
            "slug": "aks-microservices-template",
            "name": "AKS Microservices Observability",
            "description": "Kubernetes node CPU/memory, pod restarts, API Gateway latency, and Redis cache metrics.",
            "target_categories": ["COMPUTE", "INTEGRATION", "DATABASE"],
            "panel_definitions": [],
        },
    ]
    by_slug: dict[str, DashboardTemplate] = {}
    for spec in templates_spec:
        tpl = db.query(DashboardTemplate).filter(DashboardTemplate.slug == spec["slug"]).first()
        if not tpl:
            tpl = DashboardTemplate(**spec)
            db.add(tpl)
            db.flush()
        by_slug[tpl.slug] = tpl
    return by_slug


def _pick_resource(resources: list[AzureResource], rtype_substr: str) -> Optional[AzureResource]:
    for r in resources:
        if rtype_substr in r.resource_type.lower():
            return r
    return None


def _pick_category(resources: list[AzureResource], category: str) -> Optional[AzureResource]:
    for r in resources:
        if r.category == category:
            return r
    return None


def generate_application_dashboard(
    db: Session,
    *,
    application: Application,
    title: Optional[str] = None,
    is_default: bool = True,
) -> Dashboard:
    """
    Reusable Grafana-style Dashboard Generator:
    Inspects approved/suggested mapped resources for the application and generates
    a tailored multi-row observability dashboard containing ONLY applicable panels.
    """
    templates = ensure_builtin_templates(db)

    mappings = (
        db.query(ApplicationResourceMapping)
        .filter(
            ApplicationResourceMapping.application_id == application.id,
            ApplicationResourceMapping.mapping_status.in_(["approved", "suggested"]),
        )
        .all()
    )
    resource_ids = [m.resource_id for m in mappings]
    resources: list[AzureResource] = []
    if resource_ids:
        resources = (
            db.query(AzureResource)
            .filter(AzureResource.id.in_(resource_ids), AzureResource.is_deleted.is_(False))
            .all()
        )

    has_aks = any("containerservice/managedclusters" in r.resource_type.lower() for r in resources)
    has_webapp = any("microsoft.web/sites" in r.resource_type.lower() for r in resources)
    has_vm = any("virtualmachines" in r.resource_type.lower() for r in resources)
    has_db = any(r.category == "DATABASE" for r in resources)
    has_net = any(r.category == "NETWORKING" for r in resources)
    has_app_insights = any("insights/components" in r.resource_type.lower() for r in resources)

    if has_aks:
        tpl = templates["aks-microservices-template"]
    elif has_webapp and has_db:
        tpl = templates["app-service-sql-template"]
    else:
        tpl = templates["adaptive-enterprise-observability"]

    dashboard = Dashboard(
        tenant_id=application.tenant_id,
        application_id=application.id,
        template_id=tpl.id,
        title=title or f"{application.name} — Observability",
        description=f"Auto-generated from {len(resources)} discovered Azure resources ({tpl.name}).",
        is_default=is_default,
        time_range="1h",
        refresh_interval="30s",
        theme="light",
        version=1,
        version_history=[
            {
                "version": 1,
                "saved_at": datetime.now(timezone.utc).isoformat(),
                "note": f"Auto-generated via {tpl.name}",
            }
        ],
    )
    db.add(dashboard)
    db.flush()

    app_insights_res = _pick_resource(resources, "insights/components")
    web_res = _pick_resource(resources, "microsoft.web/sites")
    aks_res = _pick_resource(resources, "containerservice/managedclusters")
    vm_res = _pick_resource(resources, "virtualmachines")
    sql_res = _pick_resource(resources, "sql/servers/databases") or _pick_resource(resources, "postgresql") or _pick_category(resources, "DATABASE")
    agw_res = _pick_resource(resources, "applicationgateways") or _pick_category(resources, "NETWORKING")

    panels_to_create: list[dict] = []
    y = 0

    # ROW 1: APPLICATION OVERVIEW (stat & overview panels)
    overview_source = app_insights_res or web_res or aks_res or (resources[0] if resources else None)
    if overview_source:
        panels_to_create.extend([
            {
                "title": "Application Availability",
                "row_group": "Application Overview",
                "resource": overview_source,
                "metric_namespace": "Microsoft.Insights/components",
                "metric_name": "availabilityResults/availabilityPercentage",
                "visualization": "stat",
                "unit": "Percent",
                "thresholds": {"warning": 99.5, "critical": 99.0, "direction": "below"},
                "x": 0, "y": y, "w": 2, "h": 3,
            },
            {
                "title": "Request Rate",
                "row_group": "Application Overview",
                "resource": app_insights_res or web_res or overview_source,
                "metric_namespace": "Microsoft.Insights/components",
                "metric_name": "requests/count" if app_insights_res else "Requests",
                "visualization": "stat",
                "unit": "req/min",
                "thresholds": {},
                "x": 2, "y": y, "w": 2, "h": 3,
            },
            {
                "title": "Average Response Time",
                "row_group": "Application Overview",
                "resource": app_insights_res or web_res or overview_source,
                "metric_namespace": "Microsoft.Insights/components",
                "metric_name": "requests/duration" if app_insights_res else "HttpResponseTime",
                "visualization": "stat",
                "unit": "Milliseconds",
                "thresholds": {"warning": 250, "critical": 500, "direction": "above"},
                "x": 4, "y": y, "w": 2, "h": 3,
            },
            {
                "title": "P95 Latency",
                "row_group": "Application Overview",
                "resource": app_insights_res or web_res or overview_source,
                "metric_namespace": "Microsoft.Insights/components",
                "metric_name": "requests/p95_duration",
                "visualization": "gauge",
                "unit": "Milliseconds",
                "thresholds": {"warning": 350, "critical": 700, "direction": "above"},
                "x": 6, "y": y, "w": 2, "h": 3,
            },
            {
                "title": "Error Rate",
                "row_group": "Application Overview",
                "resource": app_insights_res or web_res or overview_source,
                "metric_namespace": "Microsoft.Insights/components",
                "metric_name": "requests/failed",
                "visualization": "stat",
                "unit": "Percent",
                "thresholds": {"warning": 1.0, "critical": 2.5, "direction": "above"},
                "x": 8, "y": y, "w": 2, "h": 3,
            },
            {
                "title": "Active Alerts",
                "row_group": "Application Overview",
                "resource": overview_source,
                "data_source": "platform_alerts",
                "metric_namespace": "AAIOP/Alerts",
                "metric_name": "active_alerts_count",
                "visualization": "alert_panel",
                "unit": "Count",
                "thresholds": {"warning": 1, "critical": 3, "direction": "above"},
                "x": 10, "y": y, "w": 2, "h": 3,
            },
        ])
        y += 3

    # ROW 2: COMPUTE MONITORING (only if VM, AKS, or App Service exists)
    if has_vm or has_aks or has_webapp:
        if aks_res:
            panels_to_create.extend([
                {
                    "title": "AKS Node CPU Utilization",
                    "row_group": "Compute Monitoring",
                    "resource": aks_res,
                    "metric_namespace": "Microsoft.ContainerService/managedClusters",
                    "metric_name": "node_cpu_usage_percentage",
                    "visualization": "timeseries",
                    "unit": "Percent",
                    "thresholds": {"warning": 75, "critical": 90, "direction": "above"},
                    "x": 0, "y": y, "w": 4, "h": 4,
                },
                {
                    "title": "AKS Node Memory Utilization",
                    "row_group": "Compute Monitoring",
                    "resource": aks_res,
                    "metric_namespace": "Microsoft.ContainerService/managedClusters",
                    "metric_name": "node_memory_working_set_percentage",
                    "visualization": "area",
                    "unit": "Percent",
                    "thresholds": {"warning": 80, "critical": 92, "direction": "above"},
                    "x": 4, "y": y, "w": 4, "h": 4,
                },
                {
                    "title": "AKS Pod Restart Count",
                    "row_group": "Compute Monitoring",
                    "resource": aks_res,
                    "metric_namespace": "Microsoft.ContainerService/managedClusters",
                    "metric_name": "pod_restart_count",
                    "visualization": "bar",
                    "unit": "Count",
                    "thresholds": {"warning": 3, "critical": 10, "direction": "above"},
                    "x": 8, "y": y, "w": 4, "h": 4,
                },
            ])
            y += 4
        if vm_res:
            panels_to_create.extend([
                {
                    "title": "VM CPU Utilization",
                    "row_group": "Compute Monitoring",
                    "resource": vm_res,
                    "metric_namespace": "Microsoft.Compute/virtualMachines",
                    "metric_name": "Percentage CPU",
                    "visualization": "timeseries",
                    "unit": "Percent",
                    "thresholds": {"warning": 75, "critical": 90, "direction": "above"},
                    "x": 0, "y": y, "w": 6, "h": 4,
                },
                {
                    "title": "VM Disk I/O Throughput",
                    "row_group": "Compute Monitoring",
                    "resource": vm_res,
                    "metric_namespace": "Microsoft.Compute/virtualMachines",
                    "metric_name": "OS Disk Read Bytes/sec",
                    "visualization": "area",
                    "unit": "BytesPerSecond",
                    "thresholds": {},
                    "x": 6, "y": y, "w": 6, "h": 4,
                },
            ])
            y += 4

    # ROW 3: APPLICATION PERFORMANCE (only if App Service or App Insights)
    if has_webapp or has_app_insights:
        perf_res = web_res or app_insights_res
        panels_to_create.extend([
            {
                "title": "HTTP Requests & Throughput",
                "row_group": "Application Performance",
                "resource": perf_res,
                "metric_namespace": "Microsoft.Web/sites",
                "metric_name": "Requests",
                "visualization": "area",
                "unit": "Count",
                "thresholds": {},
                "x": 0, "y": y, "w": 4, "h": 4,
            },
            {
                "title": "HTTP Status Codes (2xx / 4xx / 5xx)",
                "row_group": "Application Performance",
                "resource": perf_res,
                "metric_namespace": "Microsoft.Web/sites",
                "metric_name": "HttpStatusBreakdown",
                "visualization": "stacked",
                "unit": "Count",
                "thresholds": {},
                "x": 4, "y": y, "w": 4, "h": 4,
            },
            {
                "title": "App Response Time Trend",
                "row_group": "Application Performance",
                "resource": perf_res,
                "metric_namespace": "Microsoft.Web/sites",
                "metric_name": "HttpResponseTime",
                "visualization": "line",
                "unit": "Milliseconds",
                "thresholds": {"warning": 300, "critical": 600, "direction": "above"},
                "x": 8, "y": y, "w": 4, "h": 4,
            },
        ])
        y += 4

    # ROW 4: DATABASE MONITORING (only if database resources discovered)
    if has_db and sql_res:
        panels_to_create.extend([
            {
                "title": f"Database CPU ({sql_res.name})",
                "row_group": "Database Monitoring",
                "resource": sql_res,
                "metric_namespace": "Microsoft.Sql/servers/databases",
                "metric_name": "cpu_percent",
                "visualization": "timeseries",
                "unit": "Percent",
                "thresholds": {"warning": 75, "critical": 90, "direction": "above"},
                "x": 0, "y": y, "w": 4, "h": 4,
            },
            {
                "title": "Active Database Connections",
                "row_group": "Database Monitoring",
                "resource": sql_res,
                "metric_namespace": "Microsoft.Sql/servers/databases",
                "metric_name": "connection_successful",
                "visualization": "bar",
                "unit": "Count",
                "thresholds": {},
                "x": 4, "y": y, "w": 4, "h": 4,
            },
            {
                "title": "Database Storage Utilization",
                "row_group": "Database Monitoring",
                "resource": sql_res,
                "metric_namespace": "Microsoft.Sql/servers/databases",
                "metric_name": "storage_percent",
                "visualization": "gauge",
                "unit": "Percent",
                "thresholds": {"warning": 80, "critical": 92, "direction": "above"},
                "x": 8, "y": y, "w": 4, "h": 4,
            },
        ])
        y += 4

    # ROW 5: NETWORK MONITORING (only if networking resources discovered)
    if has_net and agw_res:
        panels_to_create.extend([
            {
                "title": f"Gateway Requests ({agw_res.name})",
                "row_group": "Network Monitoring",
                "resource": agw_res,
                "metric_namespace": "Microsoft.Network/applicationGateways",
                "metric_name": "TotalRequests",
                "visualization": "area",
                "unit": "Count",
                "thresholds": {},
                "x": 0, "y": y, "w": 6, "h": 4,
            },
            {
                "title": "Backend Connect Latency",
                "row_group": "Network Monitoring",
                "resource": agw_res,
                "metric_namespace": "Microsoft.Network/applicationGateways",
                "metric_name": "BackendConnectTime",
                "visualization": "line",
                "unit": "Milliseconds",
                "thresholds": {"warning": 80, "critical": 150, "direction": "above"},
                "x": 6, "y": y, "w": 6, "h": 4,
            },
        ])
        y += 4

    # ROW 6 & 7 & 8: SRE, SECURITY, ALERTS & EVENTS
    panels_to_create.extend([
        {
            "title": "SLO Compliance & Error Budget Remaining",
            "row_group": "SRE Observability",
            "resource": overview_source,
            "data_source": "sre_engine",
            "metric_namespace": "AAIOP/SRE",
            "metric_name": "error_budget_remaining_pct",
            "visualization": "gauge",
            "unit": "Percent",
            "thresholds": {"warning": 35, "critical": 15, "direction": "below"},
            "x": 0, "y": y, "w": 4, "h": 4,
        },
        {
            "title": "Security Findings & Compliance Posture",
            "row_group": "Security Monitoring",
            "resource": overview_source,
            "data_source": "defender_security",
            "metric_namespace": "AAIOP/Security",
            "metric_name": "findings_by_severity",
            "visualization": "pie",
            "unit": "Count",
            "thresholds": {},
            "x": 4, "y": y, "w": 4, "h": 4,
        },
        {
            "title": "Recent Incidents & Deployment Annotations",
            "row_group": "Alerts and Events",
            "resource": overview_source,
            "data_source": "platform_events",
            "metric_namespace": "AAIOP/Events",
            "metric_name": "recent_events_table",
            "visualization": "table",
            "unit": "Count",
            "thresholds": {},
            "x": 8, "y": y, "w": 4, "h": 4,
        },
    ])

    for p in panels_to_create:
        res: Optional[AzureResource] = p.get("resource")
        db.add(
            DashboardPanel(
                tenant_id=application.tenant_id,
                dashboard_id=dashboard.id,
                title=p["title"],
                description=f"Scoped to {res.name}" if res else "Application-level telemetry",
                row_group=p["row_group"],
                data_source=p.get("data_source", "azure_monitor"),
                subscription_id=res.subscription_id if res else None,
                resource_group=res.resource_group if res else None,
                resource_id=res.id if res else None,
                component_type=None,
                metric_namespace=p.get("metric_namespace"),
                metric_name=p["metric_name"],
                aggregation="Average",
                time_grain="PT5M",
                visualization=p["visualization"],
                unit=p["unit"],
                thresholds=p.get("thresholds", {}),
                legend_config={"show": True, "placement": "bottom"},
                refresh_interval=None,
                grid_x=p["x"],
                grid_y=p["y"],
                grid_w=p["w"],
                grid_h=p["h"],
            )
        )

    # Create dynamic dashboard variables (Section 8)
    subs = sorted({r.subscription_id for r in resources})
    rgs = sorted({r.resource_group for r in resources})
    regions = sorted({r.location for r in resources})
    rtypes = sorted({r.resource_type for r in resources})
    comp_types = sorted({m.component_type for m in mappings})

    variables = [
        ("subscription", "Subscription", "subscription", subs),
        ("resource_group", "Resource Group", "resource_group", rgs),
        ("environment", "Environment", "environment", [application.environment]),
        ("resource", "Resource", "resource", [r.name for r in resources]),
        ("resource_type", "Resource Type", "resource_type", rtypes),
        ("component", "Component", "component", comp_types),
        ("region", "Region", "region", regions),
    ]
    for name, label, vtype, opts in variables:
        db.add(
            DashboardVariable(
                tenant_id=application.tenant_id,
                dashboard_id=dashboard.id,
                name=name,
                label=label,
                variable_type=vtype,
                current_value="All",
                options=["All"] + opts,
            )
        )

    db.add(
        DashboardAnnotation(
            tenant_id=application.tenant_id,
            dashboard_id=dashboard.id,
            title="Onboarding & Baseline Discovery Completed",
            description=f"Initialized observability dashboard for {application.name} with {len(panels_to_create)} adaptive panels.",
            category="onboarding",
        )
    )

    db.flush()
    return dashboard
