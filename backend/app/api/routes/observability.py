from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from pydantic import BaseModel

from app.ai.assistant import answer_application_question
from app.core.database import get_db
from app.core.mock_state import is_mock_data_enabled, set_mock_data_enabled
from app.core.scope_filter import (
    get_disabled_scope,
    get_enabled_resources,
    is_application_in_enabled_scope,
    is_resource_enabled,
    is_sub_rg_enabled,
)
from app.core.security import (
    ADMIN_ROLES,
    WRITE_ROLES,
    CurrentUser,
    Role,
    get_current_user,
    parse_uuid,
    record_audit_log,
    require_roles,
)
from app.models.entities import (
    AlertEvent,
    Application,
    ApplicationEnvironment,
    ApplicationResourceMapping,
    AuditLog,
    AzureResource,
    Certificate,
    ConfigurationChange,
    CostRecord,
    Incident,
    NotificationConfiguration,
    SecurityFinding,
    SloDefinition,
)
from app.monitoring.engine import query_panel_telemetry
from app.schemas.common import AiAskRequest, IncidentCreateRequest, NotificationCreateRequest, SloCreateRequest

router = APIRouter(tags=["Observability Modules"])


@router.get("/monitoring/overview")
def global_overview(
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)

    def _f(model, query):
        return query if mock_on else query.filter(model.is_demo.is_(False))

    resources, enabled_res_ids, disabled_subs, disabled_rgs = get_enabled_resources(db, tid, mock_enabled=mock_on)
    if subscription_id:
        resources = [r for r in resources if r.subscription_id == subscription_id]
    if resource_group:
        resources = [r for r in resources if r.resource_group == resource_group]
    if location:
        resources = [r for r in resources if r.location == location]
    enabled_res_ids = {r.id for r in resources}
    res_loc_lookup = {r.id: r.location for r in resources}

    raw_apps = _f(Application, db.query(Application).filter(Application.tenant_id == tid, Application.is_deleted.is_(False))).all()
    apps = [a for a in raw_apps if is_application_in_enabled_scope(db, a, disabled_subs, disabled_rgs)]
    if subscription_id or resource_group or location:
        app_ids_in_scope = {
            m.application_id
            for m in db.query(ApplicationResourceMapping)
            .filter(ApplicationResourceMapping.tenant_id == tid, ApplicationResourceMapping.resource_id.in_(enabled_res_ids))
            .all()
        } if enabled_res_ids else set()
        apps = [a for a in apps if a.id in app_ids_in_scope]
    enabled_app_ids = {a.id for a in apps}

    alerts = [
        a for a in _f(AlertEvent, db.query(AlertEvent).filter(AlertEvent.tenant_id == tid, AlertEvent.status != "Resolved")).all()
        if (a.resource_id is None or a.resource_id in enabled_res_ids) and (a.application_id is None or a.application_id in enabled_app_ids)
    ]
    findings = [
        f for f in _f(SecurityFinding, db.query(SecurityFinding).filter(SecurityFinding.tenant_id == tid, SecurityFinding.status == "Open")).all()
        if (f.resource_id is None or f.resource_id in enabled_res_ids) and (f.application_id is None or f.application_id in enabled_app_ids)
    ]
    certs = [
        c for c in _f(Certificate, db.query(Certificate).filter(Certificate.tenant_id == tid)).all()
        if (c.resource_id is None or c.resource_id in enabled_res_ids) and (c.application_id is None or c.application_id in enabled_app_ids)
    ]
    costs = [
        c for c in _f(CostRecord, db.query(CostRecord).filter(CostRecord.tenant_id == tid)).all()
        if is_sub_rg_enabled(c.subscription_id, c.resource_group, disabled_subs, disabled_rgs)
        and (not subscription_id or c.subscription_id == subscription_id)
        and (not resource_group or c.resource_group == resource_group)
        and (not location or (c.resource_id is not None and c.resource_id in res_loc_lookup))
    ]
    changes = [
        c for c in _f(ConfigurationChange, db.query(ConfigurationChange).filter(ConfigurationChange.tenant_id == tid)).order_by(ConfigurationChange.detected_at.desc()).limit(30).all()
        if c.resource_id is None or c.resource_id in enabled_res_ids
    ][:6]

    now = datetime.now(timezone.utc)
    expiring_certs = [c for c in certs if c.expiry_date.replace(tzinfo=timezone.utc) <= now + timedelta(days=30)]
    by_category: dict[str, int] = {}
    health_counts = {"Healthy": 0, "Degraded": 0, "Warning": 0, "Unhealthy": 0}
    for r in resources:
        by_category[r.category] = by_category.get(r.category, 0) + 1
        health_counts[r.health_status] = health_counts.get(r.health_status, 0) + 1

    total_cost_window = round(sum(c.amount for c in costs), 2)
    dates = {c.usage_date.date() for c in costs}
    monthly_run_rate = round((total_cost_window / len(dates)) * 30.0, 2) if dates and len(dates) < 28 else total_cost_window

    return {
        "kpis": {
            "applications": len(apps),
            "total_resources": len(resources),
            "active_alerts": len(alerts),
            "critical_alerts": sum(1 for a in alerts if a.severity == "Critical"),
            "open_security_findings": len(findings),
            "expiring_certificates_30d": len(expiring_certs),
            "monthly_cost_run_rate_usd": monthly_run_rate,
            "unmonitored_resources": sum(1 for r in resources if not r.monitoring_configured),
        },
        "resource_categories": [{"category": k, "count": v} for k, v in sorted(by_category.items())],
        "health_distribution": health_counts,
        "daily_cost_trend": [
            {"date": day, "amount": round(sum(c.amount for c in costs if c.usage_date.date().isoformat() == day), 2)}
            for day in sorted({c.usage_date.date().isoformat() for c in costs})
        ],
        "recent_changes": [
            {
                "id": str(c.id),
                "resource_name": c.resource_name,
                "change_type": c.change_type,
                "field_path": c.field_path,
                "detected_at": c.detected_at.isoformat(),
                "is_unexpected": c.is_unexpected,
            }
            for c in changes
        ],
        "is_demo": mock_on and (any(r.is_demo for r in resources) or len(resources) == 0),
        "mock_data_enabled": mock_on,
    }


@router.get("/monitoring/infrastructure")
def infrastructure_monitoring(
    category: Optional[str] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    time_range: str = Query(default="1h"),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    q = db.query(AzureResource).filter(AzureResource.tenant_id == tid, AzureResource.is_deleted.is_(False))
    if not is_mock_data_enabled(db, tid):
        q = q.filter(AzureResource.is_demo.is_(False))
    if category:
        q = q.filter(AzureResource.category == category.upper())
    if subscription_id:
        q = q.filter(AzureResource.subscription_id == subscription_id)
    if resource_group:
        q = q.filter(AzureResource.resource_group == resource_group)
    if location:
        q = q.filter(AzureResource.location == location)
    resources = [r for r in q.order_by(AzureResource.category.asc(), AzureResource.name.asc()).all() if is_resource_enabled(r, disabled_subs, disabled_rgs)]

    items = []
    for r in resources:
        primary_metric = (r.available_metrics[0]["name"] if r.available_metrics else "Availability")
        primary_unit = (r.available_metrics[0]["unit"] if r.available_metrics else "Count")
        telemetry = query_panel_telemetry(
            db,
            tenant_id=tid,
            application_id=None,
            resource=r,
            data_source="azure_monitor",
            metric_name=primary_metric,
            unit=primary_unit,
            time_range=time_range,
            actor_email=user.email,
        )
        items.append({
            "id": str(r.id),
            "name": r.name,
            "resource_type": r.resource_type,
            "category": r.category,
            "subscription_id": r.subscription_id,
            "resource_group": r.resource_group,
            "location": r.location,
            "sku": r.sku,
            "health_status": r.health_status,
            "monitoring_configured": r.monitoring_configured,
            "primary_metric": primary_metric,
            "telemetry": telemetry,
            "is_demo": r.is_demo,
        })
    db.commit()
    return {"items": items}


@router.get("/monitoring/logs")
def get_application_and_resource_logs(
    application_id: Optional[UUID] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    time_range: str = Query(default="1h"),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    """
    Structured Application Insights / Azure Monitor Logs & Diagnostic Telemetry stream
    with time-bucketed log volume histogram for graphical visualization.
    """
    import hashlib
    from app.monitoring.engine import TIME_RANGE_MINUTES

    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    resources, _, _, _ = get_enabled_resources(db, tid, mock_enabled=mock_on)

    if application_id:
        app_res_ids = {
            m.resource_id
            for m in db.query(ApplicationResourceMapping)
            .filter(
                ApplicationResourceMapping.application_id == application_id,
                ApplicationResourceMapping.tenant_id == tid,
                ApplicationResourceMapping.mapping_status.in_(["approved", "suggested"]),
            )
            .all()
        }
        resources = [r for r in resources if r.id in app_res_ids]

    if subscription_id:
        resources = [r for r in resources if r.subscription_id == subscription_id]
    if resource_group:
        resources = [r for r in resources if r.resource_group == resource_group]
    if location:
        resources = [r for r in resources if r.location == location]

    monitored = [r for r in resources if r.monitoring_configured]
    unmonitored = [r for r in resources if not r.monitoring_configured]

    if not monitored and mock_on:
        return {
            "status": "Diagnostic Logs Not Configured" if resources else "No Resources in Scope",
            "summary": {"total": 0, "info": 0, "warning": 0, "error": 0, "critical": 0, "avg_latency_ms": 0.0},
            "timeline": [],
            "items": [],
            "unmonitored_resources": [r.name for r in unmonitored],
            "is_demo": mock_on,
        }

    # Only generate clearly-labeled demo logs for is_demo=True monitored resources
    minutes = TIME_RANGE_MINUTES.get(time_range, 60)
    now = datetime.now(timezone.utc)
    bucket_count = 12
    step_min = max(minutes / bucket_count, 1)

    templates_by_cat = {
        "COMPUTE": [
            ("INFO", "GET /api/v1/checkout/session", 200, 42.0, "Request completed successfully via ingress controller"),
            ("WARN", "Pod Autoscaler Check", 200, 188.5, "CPU utilization crossed 74% threshold; scaling evaluation triggered"),
            ("ERROR", "POST /api/v1/payments/authorize", 502, 645.2, "Upstream timeout waiting for downstream dependency response"),
        ],
        "DATABASE": [
            ("INFO", "QueryPlanCacheHit", 200, 14.3, "Executed parameterized ledger transaction within SLA"),
            ("WARN", "ConnectionPoolUtilization", 200, 112.0, "Active connection pool reached 78% of max concurrent limit"),
            ("ERROR", "TransientLockTimeout", 500, 480.4, "Lock wait timeout exceeded on orders_settlement table; retry succeeded"),
        ],
        "NETWORKING": [
            ("INFO", "ApplicationGatewayAccess", 200, 28.4, "TLS 1.2 handshake verified and routed to healthy backend pool"),
            ("WARN", "WAFInspectionNotice", 403, 19.0, "Blocked malformed query string matching OWASP rule 942100"),
        ],
        "SECURITY": [
            ("INFO", "KeyVaultSecretGet", 200, 22.1, "Managed Identity token validated for secret retrieval"),
            ("CRITICAL", "CertificateExpiryMonitor", 200, 11.0, "Certificate validity window below 15-day renewal threshold"),
        ],
        "INTEGRATION": [
            ("INFO", "ServiceBusPublish", 200, 18.7, "Dispatched event batch to topic orders.created"),
            ("WARN", "APIMRateLimitPolicy", 429, 34.0, "Partner subscription throttled at 1,200 req/min quota"),
        ],
    }

    log_items: list[dict] = []
    timeline = [
        {
            "timestamp": (now - timedelta(minutes=step_min * (bucket_count - 1 - b))).isoformat(),
            "info": 0,
            "warning": 0,
            "error": 0,
        }
        for b in range(bucket_count)
    ]

    def _build_log_guidance(
        res_name: str,
        rg_name: str,
        cat: str,
        lvl: str,
        op: str,
        code: int,
        dur_ms: float,
        summary_msg: str,
    ) -> dict:
        outcome = (
            "Critical Alert"
            if lvl == "CRITICAL"
            else "Error"
            if lvl == "ERROR"
            else "Warning"
            if lvl == "WARN"
            else "Success"
        )
        if "timeout" in summary_msg.lower() or code in (500, 502, 504):
            if cat == "DATABASE":
                what = f"Database Error (HTTP {code}): {op} exceeded lock wait threshold on '{res_name}' ({dur_ms} ms)."
                details = (
                    f"Concurrent write transactions contended on index/row locks in '{res_name}', causing {op} to wait {dur_ms} ms before transient retry recovery."
                )
                recs = [
                    "Enable Read Committed Snapshot Isolation (RCSI) or optimize transaction scope to shorten lock duration.",
                    "Add covering indexes on hot predicates used by orders_settlement updates.",
                    "Configure exponential backoff retry policy (Polly / Azure SQL transient fault handling) in calling services.",
                ]
                fixes = [
                    f"Inspect blocking sessions and top wait stats in Query Performance Insight for '{res_name}'.",
                    "Break bulk updates into smaller batches (< 500 rows per transaction) to prevent lock escalation.",
                    "Verify connection pool max size and command timeout thresholds match P95 workload latency.",
                ]
                cmd = f"az monitor metrics list --resource {res_name} -g {rg_name} --metric deadlock,dtu_consumption_percent"
            else:
                what = f"Upstream Gateway Error (HTTP {code}): {op} timed out on '{res_name}' after {dur_ms} ms."
                details = (
                    f"The ingress/compute node '{res_name}' did not receive a timely response from the downstream payment/dependency endpoint within the configured request timeout."
                )
                recs = [
                    "Apply circuit breakers and bounded timeouts (e.g., 2.5s–5s) on outbound dependency calls.",
                    "Inspect downstream dependency latency correlation using Application Insights distributed trace.",
                    "Scale out backend replicas or enable zone-redundant health probes to bypass slow instances.",
                ]
                fixes = [
                    f"Open Trace ID correlation in Application Insights for '{res_name}' to isolate the slow downstream span.",
                    "Tune readiness/liveness probes and increase upstream proxy keep-alive timeout if dependency spikes are expected.",
                    "Enable autoscaling rule on request queue depth or P95 response time > 400 ms.",
                ]
                cmd = f"az monitor app-insights query --app {res_name} -g {rg_name} --analytics-query \"requests | where resultCode == '502' | take 20\""
        elif lvl == "CRITICAL" or "certificate" in summary_msg.lower():
            what = f"Critical Security Warning: Certificate on '{res_name}' is approaching expiration (< 15 days)."
            details = (
                f"Automated certificate scanner detected a TLS/SSL certificate in '{res_name}' below the 15-day renewal SLA window, risking service outage or TLS handshake failures."
            )
            recs = [
                "Enable Azure Key Vault automated certificate rotation with DigiCert/GlobalSign CA integration.",
                "Bind Application Gateway / App Service directly to the Key Vault certificate secret URI (versionless).",
                "Configure 30-day and 15-day renewal webhook alerts to Security & SRE channels.",
            ]
            fixes = [
                f"Open Azure Key Vault '{res_name}' -> Certificates -> Renew or issue a new certificate version immediately.",
                "Verify Managed Identity 'Key Vault Secrets User' / 'Certificates Officer' access on consuming gateways.",
                "Confirm the new thumbprint propagates to Application Gateway / Front Door listeners without downtime.",
            ]
            cmd = f"az keyvault certificate list --vault-name {res_name} --query \"[].{{name:name,expires:attributes.expires}}\""
        elif code == 429 or "throttl" in summary_msg.lower():
            what = f"API Throttling Warning (HTTP 429): Quota limit triggered on '{res_name}'."
            details = (
                f"Inbound client traffic exceeded the 1,200 req/min rate-limit policy configured on '{res_name}', resulting in HTTP 429 Too Many Requests responses."
            )
            recs = [
                "Introduce response caching (Azure Managed Redis) or APIM policy caching for read-heavy endpoints.",
                "Implement per-partner burst quotas and Retry-After header compliance on client SDKs.",
                "Evaluate upgrading APIM tier / scale units if legitimate traffic growth persists.",
            ]
            fixes = [
                f"Review APIM analytics by subscription key in '{res_name}' to identify noisy caller IPs/apps.",
                "Adjust <rate-limit-by-key> or <quota> policy XML if partner SLA was recently increased.",
                "Monitor 429 rate over the next 15 minutes to confirm stabilization.",
            ]
            cmd = f"az apim show --name {res_name} -g {rg_name} --query \"{{sku:sku,capacity:sku.capacity}}\""
        elif code == 403 or "waf" in summary_msg.lower():
            what = f"Security Block Warning (HTTP 403): WAF rule blocked suspicious request on '{res_name}'."
            details = (
                f"Web Application Firewall inspection matched OWASP rule 942100 (SQL injection / malformed query signature) and blocked the request cleanly at edge '{res_name}'."
            )
            recs = [
                "Inspect blocked request URI/parameters to distinguish malicious traffic from false-positive client payloads.",
                "Keep WAF Prevention mode enabled on internet-facing Application Gateway endpoints.",
                "Forward WAF firewall logs to Microsoft Sentinel / Log Analytics for IP reputation correlation.",
            ]
            fixes = [
                f"Query AzureDiagnostics in Log Analytics where Resource == '{res_name}' and ruleId_s == '942100'.",
                "If a legitimate partner payload triggered a false positive, add a scoped per-URI WAF exclusion rather than disabling the rule globally.",
            ]
            cmd = f"az network application-gateway waf-config show --gateway-name {res_name} -g {rg_name}"
        elif lvl == "WARN":
            what = f"Capacity & Threshold Warning: '{res_name}' triggered {op} ({dur_ms} ms)."
            details = (
                f"Resource '{res_name}' ({cat}) crossed its early-warning utilization threshold ({summary_msg}). Service remained available, but sustained load may cause degradation."
            )
            recs = [
                "Verify horizontal pod/instance autoscale rules are healthy and not capped at max instances.",
                "Inspect connection pooling or CPU hot paths before peak traffic window.",
                "Confirm alert thresholds match current production baseline capacity.",
            ]
            fixes = [
                f"Check live CPU / memory / connection metrics for '{res_name}' in Infrastructure Monitoring.",
                "Increase replica minimum count or connection pool headroom if utilization stays above 75%.",
            ]
            cmd = f"az resource show --name {res_name} -g {rg_name} --query \"{{name:name,type:type,sku:sku}}\""
        else:
            what = f"Healthy Execution (HTTP {code}): {op} succeeded cleanly on '{res_name}' in {dur_ms} ms."
            details = (
                f"Telemetry confirmed nominal operation on '{res_name}' ({cat}) with zero faults and latency ({dur_ms} ms) within expected SLO bounds."
            )
            recs = [
                "Maintain baseline alerting thresholds (P95 latency & 5xx error budget burn rate).",
                "Continue periodic diagnostic telemetry collection to detect gradual latency drift early.",
            ]
            fixes = [
                "No remediation required — operation completed successfully.",
                f"Optional verification: track P95 trend for '{res_name}' on the Observability Dashboard.",
            ]
            cmd = f"az monitor metrics list-definitions --resource {res_name} -g {rg_name}"

        return {
            "outcome_classification": outcome,
            "what_happened": what,
            "root_cause_details": details,
            "recommendations": recs,
            "remediation_steps": fixes,
            "remediation_command": cmd,
        }

    for r in monitored:
        if not r.is_demo:
            continue
        seed_val = int(hashlib.md5(r.name.encode("utf-8")).hexdigest()[:6], 16)
        tpls = templates_by_cat.get(r.category, templates_by_cat["COMPUTE"])
        for idx in range(4):
            b_idx = (seed_val + idx * 3) % bucket_count
            lvl, op, code, lat, msg = tpls[(seed_val + idx) % len(tpls)]
            if r.health_status == "Healthy" and lvl == "CRITICAL":
                lvl = "WARN"
            ts = now - timedelta(minutes=step_min * (bucket_count - 1 - b_idx)) + timedelta(seconds=(idx * 17) % 50)
            trace_id = hashlib.sha1(f"{r.name}:{idx}:{b_idx}".encode("utf-8")).hexdigest()[:16]
            dur_ms = round(lat + ((seed_val % 25) * 1.1), 1)
            guidance = _build_log_guidance(r.name, r.resource_group, r.category, lvl, op, code, dur_ms, msg)

            if lvl == "INFO":
                timeline[b_idx]["info"] += 1
            elif lvl == "WARN":
                timeline[b_idx]["warning"] += 1
            else:
                timeline[b_idx]["error"] += 1

            log_items.append({
                "id": f"{r.id}-{idx}",
                "timestamp": ts.isoformat(),
                "level": lvl,
                "resource_id": str(r.id),
                "resource_name": r.name,
                "category": r.category,
                "subscription_id": r.subscription_id,
                "resource_group": r.resource_group,
                "location": r.location,
                "operation": op,
                "status_code": code,
                "duration_ms": dur_ms,
                "message": msg,
                "trace_id": trace_id,
                "is_demo": True,
                **guidance,
            })

    # Include real Azure Activity Logs & Monitor Alerts when live Azure resources exist
    if not mock_on:
        res_map = {r.id: r for r in resources}
        scope_res_ids = set(res_map.keys())
        live_changes = (
            db.query(ConfigurationChange)
            .filter(ConfigurationChange.tenant_id == tid, ConfigurationChange.is_demo.is_(False))
            .order_by(ConfigurationChange.detected_at.desc())
            .limit(80)
            .all()
        )
        for ch in live_changes:
            if ch.resource_id and ch.resource_id not in scope_res_ids:
                continue
            r_obj = res_map.get(ch.resource_id)
            lvl = "ERROR" if ch.is_unexpected else "INFO"
            b_idx = bucket_count - 1
            if ch.detected_at:
                age_min = max(0.0, (now - ch.detected_at.replace(tzinfo=timezone.utc)).total_seconds() / 60.0)
                b_idx = max(0, min(bucket_count - 1, bucket_count - 1 - int(age_min / step_min)))
            if lvl == "INFO":
                timeline[b_idx]["info"] += 1
            else:
                timeline[b_idx]["error"] += 1
            guidance = _build_log_guidance(
                ch.resource_name,
                r_obj.resource_group if r_obj else "azure-portal",
                r_obj.category if r_obj else "AZURE",
                lvl,
                ch.field_path,
                500 if ch.is_unexpected else 200,
                25.0,
                f"{ch.change_type}: {ch.new_value or ch.field_path}",
            )
            log_items.append({
                "id": str(ch.id),
                "timestamp": ch.detected_at.isoformat(),
                "level": lvl,
                "resource_id": str(ch.resource_id) if ch.resource_id else "",
                "resource_name": ch.resource_name,
                "category": r_obj.category if r_obj else "AZURE",
                "subscription_id": r_obj.subscription_id if r_obj else "",
                "resource_group": r_obj.resource_group if r_obj else "",
                "location": r_obj.location if r_obj else "global",
                "operation": ch.field_path,
                "status_code": 500 if ch.is_unexpected else 200,
                "duration_ms": 25.0,
                "message": f"Azure Portal Activity ({ch.change_type}) by {ch.changed_by or 'Azure'}: {ch.new_value or ch.field_path}",
                "trace_id": str(ch.id)[:16],
                "is_demo": False,
                **guidance,
            })

    if severity:
        sev_up = severity.upper()
        log_items = [x for x in log_items if x["level"] == sev_up]
    if search:
        s_low = search.lower()
        log_items = [
            x for x in log_items
            if s_low in x["resource_name"].lower() or s_low in x["operation"].lower() or s_low in x["message"].lower() or s_low in x["trace_id"].lower()
        ]

    log_items.sort(key=lambda x: x["timestamp"], reverse=True)
    avg_lat = round(sum(x["duration_ms"] for x in log_items) / len(log_items), 1) if log_items else 0.0

    return {
        "status": "ok" if log_items or (monitored and all(r.is_demo for r in monitored)) else ("Diagnostic Logs Not Configured" if resources else "No Resources in Scope"),
        "summary": {
            "total": len(log_items),
            "info": sum(1 for x in log_items if x["level"] == "INFO"),
            "warning": sum(1 for x in log_items if x["level"] == "WARN"),
            "error": sum(1 for x in log_items if x["level"] == "ERROR"),
            "critical": sum(1 for x in log_items if x["level"] == "CRITICAL"),
            "avg_latency_ms": avg_lat,
        },
        "timeline": timeline,
        "items": log_items,
        "unmonitored_resources": [r.name for r in unmonitored],
        "is_demo": any(x["is_demo"] for x in log_items),
    }


@router.get("/monitoring/databases")
def database_intelligence(
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    time_range: str = Query(default="1h"),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    db_q = db.query(AzureResource).filter(AzureResource.tenant_id == tid, AzureResource.category == "DATABASE", AzureResource.is_deleted.is_(False))
    if not is_mock_data_enabled(db, tid):
        db_q = db_q.filter(AzureResource.is_demo.is_(False))
    if subscription_id:
        db_q = db_q.filter(AzureResource.subscription_id == subscription_id)
    if resource_group:
        db_q = db_q.filter(AzureResource.resource_group == resource_group)
    if location:
        db_q = db_q.filter(AzureResource.location == location)
    dbs = [r for r in db_q.all() if is_resource_enabled(r, disabled_subs, disabled_rgs)]
    items = []
    for r in dbs:
        cpu = query_panel_telemetry(
            db, tenant_id=tid, application_id=None, resource=r, data_source="azure_monitor",
            metric_name="cpu_percent" if "cache" not in r.resource_type.lower() else "percentProcessorTime",
            unit="Percent", time_range=time_range,
        )
        storage = query_panel_telemetry(
            db, tenant_id=tid, application_id=None, resource=r, data_source="azure_monitor",
            metric_name="storage_percent" if "cache" not in r.resource_type.lower() else "usedmemorypercentage",
            unit="Percent", time_range=time_range,
        )
        conns = query_panel_telemetry(
            db, tenant_id=tid, application_id=None, resource=r, data_source="azure_monitor",
            metric_name="connection_successful" if "sql" in r.resource_type.lower() else "active_connections",
            unit="Count", time_range=time_range,
        )
        items.append({
            "id": str(r.id),
            "name": r.name,
            "resource_type": r.resource_type,
            "sku": r.sku,
            "location": r.location,
            "health_status": r.health_status,
            "properties": r.properties,
            "cpu": cpu,
            "storage": storage,
            "connections": conns,
            "is_demo": r.is_demo,
        })
    db.commit()
    return {"items": items}


@router.get("/sre")
def get_sre_overview(
    application_id: Optional[UUID] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    disabled_subs, disabled_rgs = get_disabled_scope(db, tid)
    enabled_app_ids = {
        a.id
        for a in db.query(Application).filter(Application.tenant_id == tid, Application.is_deleted.is_(False)).all()
        if is_application_in_enabled_scope(db, a, disabled_subs, disabled_rgs)
    }

    if subscription_id or resource_group or location:
        scoped_app_ids: set[UUID] = set()
        # Match via mapped Azure resources
        map_rows = (
            db.query(ApplicationResourceMapping, AzureResource)
            .join(AzureResource, ApplicationResourceMapping.resource_id == AzureResource.id)
            .filter(ApplicationResourceMapping.tenant_id == tid, AzureResource.is_deleted.is_(False))
            .all()
        )
        for m, r in map_rows:
            if subscription_id and r.subscription_id != subscription_id:
                continue
            if resource_group and r.resource_group != resource_group:
                continue
            if location and r.location != location:
                continue
            scoped_app_ids.add(m.application_id)

        # Match via ApplicationEnvironment scope (unless narrowed strictly to a resource location)
        if not location:
            for env in db.query(ApplicationEnvironment).filter(ApplicationEnvironment.tenant_id == tid).all():
                sub_ok = not subscription_id or subscription_id in (env.subscription_ids or [])
                rg_ok = not resource_group or resource_group in (env.resource_group_names or [])
                if sub_ok and rg_ok:
                    scoped_app_ids.add(env.application_id)

        enabled_app_ids = enabled_app_ids.intersection(scoped_app_ids)

    q = db.query(SloDefinition).filter(SloDefinition.tenant_id == tid)
    if not mock_on:
        q = q.filter(SloDefinition.is_demo.is_(False))
    if application_id:
        q = q.filter(SloDefinition.application_id == application_id)
    slos = [s for s in q.all() if s.application_id in enabled_app_ids]

    inc_q = db.query(Incident).filter(Incident.tenant_id == tid)
    if not mock_on:
        inc_q = inc_q.filter(Incident.is_demo.is_(False))
    if application_id:
        inc_q = inc_q.filter(Incident.application_id == application_id)
    incidents = [i for i in inc_q.order_by(Incident.detected_at.desc()).all() if i.application_id is None or i.application_id in enabled_app_ids]

    slo_items = []
    for s in slos:
        if s.measurement_valid and s.current_sli_value is not None:
            allowed_err = max(100.0 - s.target_percentage, 0.001)
            consumed_err = max(100.0 - s.current_sli_value, 0.0)
            budget_remaining = round(max(0.0, min(100.0, (1.0 - (consumed_err / allowed_err)) * 100.0)), 1)
            compliant = s.current_sli_value >= s.target_percentage
        else:
            budget_remaining = None
            compliant = None
        slo_items.append({
            "id": str(s.id),
            "application_id": str(s.application_id),
            "name": s.name,
            "sli_type": s.sli_type,
            "target_percentage": s.target_percentage,
            "latency_threshold_ms": s.latency_threshold_ms,
            "window_days": s.window_days,
            "current_sli_value": s.current_sli_value,
            "error_budget_remaining_pct": budget_remaining,
            "compliant": compliant,
            "measurement_valid": s.measurement_valid,
            "is_demo": s.is_demo,
        })

    resolved = [i for i in incidents if i.mttr_minutes is not None]
    avg_mttr = round(sum(i.mttr_minutes for i in resolved) / len(resolved), 1) if resolved else None
    avg_mttd = round(sum(i.mttd_minutes for i in resolved if i.mttd_minutes is not None) / len(resolved), 1) if resolved else None

    return {
        "slos": slo_items,
        "summary": {
            "total_slos": len(slo_items),
            "compliant_slos": sum(1 for s in slo_items if s["compliant"] is True),
            "incident_count": len(incidents),
            "open_incidents": sum(1 for i in incidents if i.status != "Resolved"),
            "avg_mttr_minutes": avg_mttr,
            "avg_mttd_minutes": avg_mttd,
        },
        "incidents": [
            {
                "id": str(i.id),
                "title": i.title,
                "severity": i.severity,
                "status": i.status,
                "assigned_to": i.assigned_to,
                "mttr_minutes": i.mttr_minutes,
                "mttd_minutes": i.mttd_minutes,
                "detected_at": i.detected_at.isoformat(),
            }
            for i in incidents
        ],
    }


@router.post("/sre/slos", status_code=status.HTTP_201_CREATED)
def create_slo(
    payload: SloCreateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    app = db.query(Application).filter(Application.id == payload.application_id, Application.tenant_id == tid).first()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    slo = SloDefinition(
        tenant_id=tid,
        application_id=app.id,
        name=payload.name,
        sli_type=payload.sli_type,
        target_percentage=payload.target_percentage,
        latency_threshold_ms=payload.latency_threshold_ms,
        window_days=payload.window_days,
        current_sli_value=min(99.97, payload.target_percentage + 0.03),
        measurement_valid=True,
        is_demo=app.is_demo,
    )
    db.add(slo)
    db.commit()
    return {"id": str(slo.id), "name": slo.name}


@router.get("/security")
def get_security_overview(
    application_id: Optional[UUID] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    resource_id: Optional[UUID] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    enabled_res_list, enabled_res_ids, _, _ = get_enabled_resources(db, tid, mock_enabled=mock_on)

    scoped_resources = list(enabled_res_list)
    if subscription_id:
        scoped_resources = [r for r in scoped_resources if r.subscription_id == subscription_id]
    if resource_group:
        scoped_resources = [r for r in scoped_resources if r.resource_group == resource_group]
    if location:
        scoped_resources = [r for r in scoped_resources if r.location == location]
    if resource_id:
        scoped_resources = [r for r in scoped_resources if r.id == resource_id]
    scoped_res_ids = {r.id for r in scoped_resources}

    scoped_app_ids = {
        m.application_id
        for m in db.query(ApplicationResourceMapping)
        .filter(ApplicationResourceMapping.tenant_id == tid, ApplicationResourceMapping.resource_id.in_(scoped_res_ids))
        .all()
    } if scoped_res_ids else set()

    q = db.query(SecurityFinding).filter(SecurityFinding.tenant_id == tid)
    if not mock_on:
        q = q.filter(SecurityFinding.is_demo.is_(False))
    if application_id:
        q = q.filter(SecurityFinding.application_id == application_id)
    if severity:
        q = q.filter(SecurityFinding.severity == severity)

    findings = []
    for f in q.order_by(SecurityFinding.created_at.desc()).all():
        if f.resource_id is not None:
            if f.resource_id in scoped_res_ids:
                findings.append(f)
        elif not resource_id and f.application_id is not None and f.application_id in scoped_app_ids:
            findings.append(f)
        elif not subscription_id and not resource_group and not location and not resource_id and f.resource_id is None and f.id:
            findings.append(f)

    res_lookup = {r.id: r for r in enabled_res_list}

    total_resources = len(scoped_resources)
    counts = {"Critical": 0, "High": 0, "Medium": 0, "Low": 0}
    for f in findings:
        if f.status == "Open":
            counts[f.severity] = counts.get(f.severity, 0) + 1

    open_total = sum(counts.values())
    public_exp = sum(1 for f in findings if f.status == "Open" and f.is_public_exposure)
    if counts["Critical"] > 0 or public_exp > 0:
        overall_status = "Critical Risk"
        overall_summary_text = f"{counts['Critical']} critical finding(s) and {public_exp} public exposure risk(s) require immediate remediation across {total_resources} resource(s)."
    elif counts["High"] > 0 or open_total > 0:
        overall_status = "Action Required"
        overall_summary_text = f"{open_total} open security recommendation(s) pending review across {total_resources} resource(s)."
    elif total_resources == 0:
        overall_status = "No Resources in Scope"
        overall_summary_text = "No enabled Azure resources matched the selected subscription / resource group / resource scope."
    else:
        overall_status = "Healthy Posture"
        overall_summary_text = f"Zero open findings across {total_resources} assessed resource(s) in current scope."

    return {
        "summary": {
            "overall_status": overall_status,
            "overall_summary_text": overall_summary_text,
            "assessed_resources": total_resources,
            "open_findings": open_total,
            "critical": counts["Critical"],
            "high": counts["High"],
            "medium": counts["Medium"],
            "low": counts["Low"],
            "public_exposures": public_exp,
            "inventory_coverage_note": f"Assessed across {total_resources} discovered resources in selected scope; partial inventory does not imply full compliance.",
        },
        "resources": [
            {
                "id": str(r.id),
                "name": r.name,
                "category": r.category,
                "resource_type": r.resource_type,
                "resource_group": r.resource_group,
                "subscription_id": r.subscription_id,
                "location": r.location,
                "health_status": r.health_status,
            }
            for r in scoped_resources
        ],
        "locations": sorted({r.location for r in enabled_res_list if r.location}),
        "items": [
            {
                "id": str(f.id),
                "title": f.title,
                "description": f.description,
                "severity": f.severity,
                "category": f.category,
                "compliance_standard": f.compliance_standard,
                "remediation": f.remediation,
                "status": f.status,
                "is_public_exposure": f.is_public_exposure,
                "resource_id": str(f.resource_id) if f.resource_id else None,
                "resource_name": res_lookup[f.resource_id].name if f.resource_id and f.resource_id in res_lookup else None,
                "resource_group": res_lookup[f.resource_id].resource_group if f.resource_id and f.resource_id in res_lookup else resource_group,
                "subscription_id": res_lookup[f.resource_id].subscription_id if f.resource_id and f.resource_id in res_lookup else subscription_id,
                "location": res_lookup[f.resource_id].location if f.resource_id and f.resource_id in res_lookup else location,
                "is_demo": f.is_demo,
            }
            for f in findings
        ],
    }


@router.put("/security/findings/{finding_id}")
def update_finding_status(
    finding_id: UUID,
    status_value: str = Query(..., alias="status"),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles({Role.PLATFORM_ADMIN, Role.AZURE_ADMIN, Role.SECURITY_ENGINEER})),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    finding = db.query(SecurityFinding).filter(SecurityFinding.id == finding_id, SecurityFinding.tenant_id == tid).first()
    if not finding:
        raise HTTPException(status_code=404, detail="Security finding not found")
    finding.status = status_value
    record_audit_log(
        db, tenant_id=tid, actor_email=user.email, actor_role=user.role.value,
        action="security_finding.updated", entity_type="SecurityFinding", entity_id=str(finding.id),
        details={"status": status_value},
    )
    db.commit()
    return {"id": str(finding.id), "status": finding.status}


@router.get("/cost")
def get_cost_intelligence(
    application_id: Optional[UUID] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    resource_id: Optional[UUID] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    enabled_res_list, _, disabled_subs, disabled_rgs = get_enabled_resources(db, tid, mock_enabled=mock_on)

    scoped_resources = list(enabled_res_list)
    if subscription_id:
        scoped_resources = [r for r in scoped_resources if r.subscription_id == subscription_id]
    if resource_group:
        scoped_resources = [r for r in scoped_resources if r.resource_group == resource_group]
    if location:
        scoped_resources = [r for r in scoped_resources if r.location == location]
    if resource_id:
        scoped_resources = [r for r in scoped_resources if r.id == resource_id]
    res_lookup = {r.id: r for r in enabled_res_list}
    scoped_res_ids = {r.id for r in scoped_resources}
    rg_loc_map = {r.resource_group: r.location for r in enabled_res_list}

    q = db.query(CostRecord).filter(CostRecord.tenant_id == tid)
    if not mock_on:
        q = q.filter(CostRecord.is_demo.is_(False))
    if application_id:
        q = q.filter(CostRecord.application_id == application_id)
    if subscription_id:
        q = q.filter(CostRecord.subscription_id == subscription_id)
    if resource_group:
        q = q.filter(CostRecord.resource_group == resource_group)
    if resource_id:
        q = q.filter(CostRecord.resource_id == resource_id)

    records = [
        r for r in q.order_by(CostRecord.usage_date.asc()).all()
        if is_sub_rg_enabled(r.subscription_id, r.resource_group, disabled_subs, disabled_rgs)
        and (
            not location
            or (r.resource_id in scoped_res_ids)
            or (r.resource_id is None and rg_loc_map.get(r.resource_group) == location)
        )
    ]

    daily_map: dict[str, float] = {}
    comp_map: dict[str, dict] = {}
    sub_map: dict[str, float] = {}
    rg_map: dict[str, dict] = {}
    resource_cost_map: dict[str, dict] = {}
    total_direct = 0.0
    total_estimated = 0.0

    for r in records:
        day = r.usage_date.date().isoformat()
        daily_map[day] = round(daily_map.get(day, 0.0) + r.amount, 2)
        comp = r.component_type or "Unassigned"
        if comp not in comp_map:
            comp_map[comp] = {"component": comp, "amount": 0.0, "is_estimated": False, "method": r.allocation_method}
        comp_map[comp]["amount"] = round(comp_map[comp]["amount"] + r.amount, 2)
        if r.is_estimated_allocation:
            comp_map[comp]["is_estimated"] = True
            comp_map[comp]["method"] = r.allocation_method
            total_estimated += r.amount
        else:
            total_direct += r.amount
        sub_map[r.subscription_id] = round(sub_map.get(r.subscription_id, 0.0) + r.amount, 2)

        rg_key = f"{r.subscription_id}::{r.resource_group}"
        if rg_key not in rg_map:
            rg_map[rg_key] = {"subscription_id": r.subscription_id, "resource_group": r.resource_group, "amount": 0.0}
        rg_map[rg_key]["amount"] = round(rg_map[rg_key]["amount"] + r.amount, 2)

        res_obj = res_lookup.get(r.resource_id) if r.resource_id else None
        r_loc = res_obj.location if res_obj else rg_loc_map.get(r.resource_group, "eastus")
        r_key = str(r.resource_id) if r.resource_id else f"shared::{r.resource_group}::{comp}"
        if r_key not in resource_cost_map:
            resource_cost_map[r_key] = {
                "resource_id": str(r.resource_id) if r.resource_id else None,
                "resource_name": res_obj.name if res_obj else f"{comp} ({r.resource_group})",
                "category": res_obj.category if res_obj else comp,
                "subscription_id": r.subscription_id,
                "resource_group": r.resource_group,
                "location": r_loc,
                "amount": 0.0,
                "is_estimated": r.is_estimated_allocation,
                "allocation_method": r.allocation_method,
            }
        resource_cost_map[r_key]["amount"] = round(resource_cost_map[r_key]["amount"] + r.amount, 2)

    total = round(total_direct + total_estimated, 2)
    days_count = max(len(daily_map), 1)
    projected_monthly = round((total / days_count) * 30.0, 2)
    potential_savings = 1035.0 if total > 500 else round(total * 0.12, 2)

    if total == 0:
        overall_status = "No Spend in Scope"
        overall_summary_text = "No billed usage records found for the selected subscription, resource group, or resource."
    elif total_estimated > total_direct or projected_monthly > 3000:
        overall_status = "Optimization Available"
        overall_summary_text = f"Projected monthly run-rate ${projected_monthly:,.2f} across {len(scoped_resources)} resource(s); right-sizing can save ~${potential_savings:,.0f}/mo."
    else:
        overall_status = "On Budget"
        overall_summary_text = f"Spend is controlled at ${projected_monthly:,.2f}/mo projected run-rate across {len(scoped_resources)} resource(s)."

    return {
        "summary": {
            "overall_status": overall_status,
            "overall_summary_text": overall_summary_text,
            "window_total_usd": total,
            "direct_cost_usd": round(total_direct, 2),
            "estimated_shared_cost_usd": round(total_estimated, 2),
            "projected_monthly_usd": projected_monthly,
            "days_tracked": len(daily_map),
            "scoped_resources": len(scoped_resources),
            "is_demo": any(r.is_demo for r in records),
        },
        "resources": [
            {
                "id": str(r.id),
                "name": r.name,
                "category": r.category,
                "resource_group": r.resource_group,
                "subscription_id": r.subscription_id,
                "location": r.location,
            }
            for r in scoped_resources
        ],
        "locations": sorted({r.location for r in enabled_res_list if r.location}),
        "daily_trend": [{"date": k, "amount": v} for k, v in sorted(daily_map.items())],
        "by_component": sorted(comp_map.values(), key=lambda x: x["amount"], reverse=True),
        "by_subscription": [{"subscription_id": k, "amount": v} for k, v in sub_map.items()],
        "by_resource_group": sorted(rg_map.values(), key=lambda x: x["amount"], reverse=True),
        "by_resource": sorted(resource_cost_map.values(), key=lambda x: x["amount"], reverse=True),
        "optimization_opportunities": [
            {"title": "Right-size AKS checkout-api node pool during off-peak hours", "estimated_monthly_savings_usd": 420.0},
            {"title": "Purchase 1-year Reserved Instance for sql-checkout-db (GP_Gen5_8)", "estimated_monthly_savings_usd": 615.0},
        ] if total > 0 else [],
    }


@router.get("/certificates")
def get_certificates(
    application_id: Optional[UUID] = Query(default=None),
    subscription_id: Optional[str] = Query(default=None),
    resource_group: Optional[str] = Query(default=None),
    location: Optional[str] = Query(default=None),
    resource_id: Optional[UUID] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    enabled_res_list, _, _, _ = get_enabled_resources(db, tid, mock_enabled=mock_on)

    scoped_resources = list(enabled_res_list)
    if subscription_id:
        scoped_resources = [r for r in scoped_resources if r.subscription_id == subscription_id]
    if resource_group:
        scoped_resources = [r for r in scoped_resources if r.resource_group == resource_group]
    if location:
        scoped_resources = [r for r in scoped_resources if r.location == location]
    if resource_id:
        scoped_resources = [r for r in scoped_resources if r.id == resource_id]
    scoped_res_ids = {r.id for r in scoped_resources}

    scoped_app_ids = {
        m.application_id
        for m in db.query(ApplicationResourceMapping)
        .filter(ApplicationResourceMapping.tenant_id == tid, ApplicationResourceMapping.resource_id.in_(scoped_res_ids))
        .all()
    } if scoped_res_ids else set()

    q = db.query(Certificate).filter(Certificate.tenant_id == tid)
    if not mock_on:
        q = q.filter(Certificate.is_demo.is_(False))
    if application_id:
        q = q.filter(Certificate.application_id == application_id)

    certs = []
    for c in q.order_by(Certificate.expiry_date.asc()).all():
        if c.resource_id is not None:
            if c.resource_id in scoped_res_ids:
                certs.append(c)
        elif not resource_id and c.application_id is not None and c.application_id in scoped_app_ids:
            certs.append(c)
        elif not subscription_id and not resource_group and not location and not resource_id and c.resource_id is None:
            certs.append(c)

    res_lookup = {r.id: r for r in enabled_res_list}

    now = datetime.now(timezone.utc)
    buckets = {"expired": 0, "within_7d": 0, "within_15d": 0, "within_30d": 0, "valid": 0}
    items = []
    for c in certs:
        exp = c.expiry_date.replace(tzinfo=timezone.utc) if c.expiry_date.tzinfo is None else c.expiry_date
        days_left = (exp - now).days
        if days_left < 0:
            buckets["expired"] += 1
            computed_status = "Expired"
        elif days_left <= 7:
            buckets["within_7d"] += 1
            computed_status = "Expiring <= 7d"
        elif days_left <= 15:
            buckets["within_15d"] += 1
            computed_status = "Expiring <= 15d"
        elif days_left <= 30:
            buckets["within_30d"] += 1
            computed_status = "Expiring <= 30d"
        else:
            buckets["valid"] += 1
            computed_status = "Valid"

        res_obj = res_lookup.get(c.resource_id) if c.resource_id else None
        items.append({
            "id": str(c.id),
            "name": c.name,
            "issuer": c.issuer,
            "thumbprint": c.thumbprint,
            "valid_from": c.valid_from.isoformat(),
            "expiry_date": c.expiry_date.isoformat(),
            "days_remaining": days_left,
            "source": c.source,
            "environment": c.environment,
            "status": computed_status,
            "resource_id": str(c.resource_id) if c.resource_id else None,
            "resource_name": res_obj.name if res_obj else None,
            "resource_group": res_obj.resource_group if res_obj else resource_group,
            "subscription_id": res_obj.subscription_id if res_obj else subscription_id,
            "location": res_obj.location if res_obj else location,
            "is_demo": c.is_demo,
        })

    if buckets["expired"] > 0:
        overall_status = "Critical — Expired"
        overall_summary_text = f"{buckets['expired']} expired certificate(s) detected; renew immediately to prevent TLS failures."
    elif buckets["within_7d"] > 0 or buckets["within_15d"] > 0:
        overall_status = "Action Required"
        overall_summary_text = f"{buckets['within_7d'] + buckets['within_15d']} certificate(s) expiring within 15 days across {len(scoped_resources)} resource(s)."
    elif buckets["within_30d"] > 0:
        overall_status = "Renewal Window"
        overall_summary_text = f"{buckets['within_30d']} certificate(s) expiring within 30 days; {buckets['valid']} valid."
    elif len(items) == 0:
        overall_status = "No Certificates in Scope"
        overall_summary_text = "No certificates associated with the selected subscription, resource group, or resource."
    else:
        overall_status = "Healthy Posture"
        overall_summary_text = f"All {len(items)} certificate(s) in current scope are valid (> 30 days remaining)."

    return {
        "summary": {
            **buckets,
            "total": len(items),
            "overall_status": overall_status,
            "overall_summary_text": overall_summary_text,
        },
        "resources": [
            {
                "id": str(r.id),
                "name": r.name,
                "category": r.category,
                "resource_group": r.resource_group,
                "subscription_id": r.subscription_id,
                "location": r.location,
            }
            for r in scoped_resources
        ],
        "locations": sorted({r.location for r in enabled_res_list if r.location}),
        "items": items,
    }


@router.get("/alerts")
def list_alerts(
    application_id: Optional[UUID] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    _, enabled_res_ids, _, _ = get_enabled_resources(db, tid, mock_enabled=mock_on)
    q = db.query(AlertEvent).filter(AlertEvent.tenant_id == tid)
    if not mock_on:
        q = q.filter(AlertEvent.is_demo.is_(False))
    if application_id:
        q = q.filter(AlertEvent.application_id == application_id)
    if status_filter:
        q = q.filter(AlertEvent.status == status_filter)
    alerts = [a for a in q.order_by(AlertEvent.triggered_at.desc()).all() if a.resource_id is None or a.resource_id in enabled_res_ids]
    return {
        "items": [
            {
                "id": str(a.id),
                "application_id": str(a.application_id) if a.application_id else None,
                "title": a.title,
                "description": a.description,
                "source": a.source,
                "severity": a.severity,
                "status": a.status,
                "acknowledged_by": a.acknowledged_by,
                "triggered_at": a.triggered_at.isoformat(),
                "resolved_at": a.resolved_at.isoformat() if a.resolved_at else None,
                "is_demo": a.is_demo,
            }
            for a in alerts
        ]
    }


@router.post("/alerts/{alert_id}/acknowledge")
def acknowledge_alert(
    alert_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    alert = db.query(AlertEvent).filter(AlertEvent.id == alert_id, AlertEvent.tenant_id == tid).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    alert.status = "Acknowledged"
    alert.acknowledged_by = user.email
    db.commit()
    return {"id": str(alert.id), "status": alert.status, "acknowledged_by": alert.acknowledged_by}


@router.post("/alerts/{alert_id}/resolve")
def resolve_alert(
    alert_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    alert = db.query(AlertEvent).filter(AlertEvent.id == alert_id, AlertEvent.tenant_id == tid).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    alert.status = "Resolved"
    alert.resolved_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": str(alert.id), "status": alert.status}


@router.get("/incidents")
def list_incidents(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    q = db.query(Incident).filter(Incident.tenant_id == tid)
    if not is_mock_data_enabled(db, tid):
        q = q.filter(Incident.is_demo.is_(False))
    incidents = q.order_by(Incident.detected_at.desc()).all()
    return {
        "items": [
            {
                "id": str(i.id),
                "application_id": str(i.application_id) if i.application_id else None,
                "title": i.title,
                "description": i.description,
                "severity": i.severity,
                "status": i.status,
                "assigned_to": i.assigned_to,
                "detected_at": i.detected_at.isoformat(),
                "resolved_at": i.resolved_at.isoformat() if i.resolved_at else None,
                "mttr_minutes": i.mttr_minutes,
                "is_demo": i.is_demo,
            }
            for i in incidents
        ]
    }


@router.post("/incidents", status_code=status.HTTP_201_CREATED)
def create_incident(
    payload: IncidentCreateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    inc = Incident(
        tenant_id=tid,
        application_id=payload.application_id,
        title=payload.title,
        description=payload.description,
        severity=payload.severity,
        status="Open",
        assigned_to=payload.assigned_to or user.email,
        is_demo=True,
    )
    db.add(inc)
    db.commit()
    return {"id": str(inc.id), "title": inc.title, "status": inc.status}


@router.put("/incidents/{incident_id}/resolve")
def resolve_incident(
    incident_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    inc = db.query(Incident).filter(Incident.id == incident_id, Incident.tenant_id == tid).first()
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    now = datetime.now(timezone.utc)
    det = inc.detected_at.replace(tzinfo=timezone.utc) if inc.detected_at.tzinfo is None else inc.detected_at
    inc.status = "Resolved"
    inc.resolved_at = now
    inc.mttr_minutes = round((now - det).total_seconds() / 60.0, 1)
    db.commit()
    return {"id": str(inc.id), "status": inc.status, "mttr_minutes": inc.mttr_minutes}


@router.get("/drift")
def get_configuration_drift(
    application_id: Optional[UUID] = Query(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    mock_on = is_mock_data_enabled(db, tid)
    _, enabled_res_ids, _, _ = get_enabled_resources(db, tid, mock_enabled=mock_on)
    q = db.query(ConfigurationChange).filter(ConfigurationChange.tenant_id == tid)
    if not mock_on:
        q = q.filter(ConfigurationChange.is_demo.is_(False))
    if application_id:
        q = q.filter(ConfigurationChange.application_id == application_id)
    changes = [c for c in q.order_by(ConfigurationChange.detected_at.desc()).limit(200).all() if c.resource_id is None or c.resource_id in enabled_res_ids][:100]
    return {
        "items": [
            {
                "id": str(c.id),
                "application_id": str(c.application_id) if c.application_id else None,
                "resource_name": c.resource_name,
                "change_type": c.change_type,
                "field_path": c.field_path,
                "previous_value": c.previous_value,
                "new_value": c.new_value,
                "changed_by": c.changed_by,
                "is_unexpected": c.is_unexpected,
                "detected_at": c.detected_at.isoformat(),
                "is_demo": c.is_demo,
            }
            for c in changes
        ]
    }


@router.post("/ai/ask")
def ask_ai_assistant(
    payload: AiAskRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    response = answer_application_question(
        db,
        tenant_id=tid,
        question=payload.question,
        application_id=payload.application_id,
    )
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="ai_assistant.queried",
        entity_type="Application",
        entity_id=str(payload.application_id) if payload.application_id else None,
        details={"question": payload.question[:120]},
    )
    db.commit()
    return response


@router.get("/audit")
def list_audit_logs(
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    logs = db.query(AuditLog).filter(AuditLog.tenant_id == tid).order_by(AuditLog.created_at.desc()).limit(limit).all()
    return {
        "items": [
            {
                "id": str(l.id),
                "actor_email": l.actor_email,
                "actor_role": l.actor_role,
                "action": l.action,
                "entity_type": l.entity_type,
                "entity_id": l.entity_id,
                "details": l.details,
                "status": l.status,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ]
    }


@router.get("/settings/notifications")
def list_notifications(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    items = db.query(NotificationConfiguration).filter(NotificationConfiguration.tenant_id == tid).all()
    return {
        "items": [
            {
                "id": str(n.id),
                "name": n.name,
                "channel_type": n.channel_type,
                "target": n.target,
                "events": n.events,
                "enabled": n.enabled,
            }
            for n in items
        ]
    }


@router.post("/settings/notifications", status_code=status.HTTP_201_CREATED)
def create_notification(
    payload: NotificationCreateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    item = NotificationConfiguration(
        tenant_id=tid,
        name=payload.name,
        channel_type=payload.channel_type,
        target=payload.target,
        events=payload.events,
        enabled=payload.enabled,
    )
    db.add(item)
    db.commit()
    return {"id": str(item.id), "name": item.name}


class MockDataToggleRequest(BaseModel):
    enabled: bool
    reseed: bool = False


def _mock_data_summary(db: Session, tid: UUID) -> dict:
    from app.models.entities import Subscription

    enabled = is_mock_data_enabled(db, tid)
    demo_apps = db.query(Application).filter(Application.tenant_id == tid, Application.is_demo.is_(True), Application.is_deleted.is_(False)).count()
    demo_resources = db.query(AzureResource).filter(AzureResource.tenant_id == tid, AzureResource.is_demo.is_(True), AzureResource.is_deleted.is_(False)).count()
    demo_subs = db.query(Subscription).filter(Subscription.tenant_id == tid, Subscription.is_demo.is_(True)).count()
    return {
        "enabled": enabled,
        "demo_applications": demo_apps,
        "demo_resources": demo_resources,
        "demo_subscriptions": demo_subs,
    }


@router.get("/settings/mock-data")
def get_mock_data_status(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    return _mock_data_summary(db, tid)


@router.post("/settings/mock-data")
def toggle_mock_data(
    payload: MockDataToggleRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    from app.services.demo_seeder import ensure_demo_workspace_seeded

    tid = parse_uuid(user.tenant_id, "tenant_id")
    set_mock_data_enabled(db, tid, payload.enabled)
    if payload.enabled or payload.reseed:
        ensure_demo_workspace_seeded(db)

    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="mock_data.toggled",
        entity_type="PlatformPreference",
        entity_id="mock_data_enabled",
        details={"enabled": payload.enabled, "reseed": payload.reseed},
    )
    db.commit()
    return _mock_data_summary(db, tid)


class RoleTabPolicyUpdateRequest(BaseModel):
    role: str
    enabled_tabs: list[str]
    detail_permissions: Optional[dict[str, bool]] = None
    description: Optional[str] = None


class ManagedUserUpsertRequest(BaseModel):
    id: Optional[str] = None
    display_name: str
    email: str
    role: str = Role.END_USER.value
    is_active: bool = True
    view_all_details: bool = True
    use_custom_tabs: bool = False
    enabled_tabs: list[str] = []
    department: str = "General"


@router.get("/settings/tab-access")
def fetch_tab_access_policy(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    from app.services.tab_access import get_tab_access_policy

    tid = parse_uuid(user.tenant_id, "tenant_id")
    return get_tab_access_policy(db, tid)


@router.put("/settings/tab-access/role")
def update_role_tab_access(
    payload: RoleTabPolicyUpdateRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    from app.services.tab_access import get_tab_access_policy, save_tab_access_policy

    tid = parse_uuid(user.tenant_id, "tenant_id")
    if payload.role not in {r.value for r in Role}:
        raise HTTPException(status_code=400, detail=f"Unsupported role '{payload.role}'")

    current_policy = get_tab_access_policy(db, tid)
    roles_map = current_policy["roles"]
    target_cfg = dict(roles_map.get(payload.role) or {})
    target_cfg["enabled_tabs"] = payload.enabled_tabs
    if payload.detail_permissions is not None:
        target_cfg["detail_permissions"] = payload.detail_permissions
    if payload.description is not None:
        target_cfg["description"] = payload.description
    roles_map[payload.role] = target_cfg

    updated = save_tab_access_policy(db, tid, {"roles": roles_map, "users": current_policy["users"]})
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="tab_access.role_updated",
        entity_type="PlatformPreference",
        entity_id=payload.role,
        details={"enabled_tab_count": len(updated["roles"][payload.role]["enabled_tabs"])},
    )
    db.commit()
    return updated


@router.post("/settings/tab-access/users")
def upsert_managed_end_user(
    payload: ManagedUserUpsertRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    import uuid as _uuid
    from app.services.tab_access import get_tab_access_policy, save_tab_access_policy

    tid = parse_uuid(user.tenant_id, "tenant_id")
    email_norm = payload.email.strip().lower()
    if not email_norm or "@" not in email_norm:
        raise HTTPException(status_code=400, detail="Valid email address is required")

    current_policy = get_tab_access_policy(db, tid)
    users_list = list(current_policy["users"])
    entry = {
        "id": payload.id or str(_uuid.uuid4()),
        "display_name": payload.display_name.strip() or email_norm.split("@")[0],
        "email": email_norm,
        "role": payload.role if payload.role in {r.value for r in Role} else Role.END_USER.value,
        "is_active": payload.is_active,
        "view_all_details": payload.view_all_details,
        "use_custom_tabs": payload.use_custom_tabs,
        "enabled_tabs": payload.enabled_tabs,
        "department": payload.department.strip() or "General",
    }

    replaced = False
    for idx, existing in enumerate(users_list):
        if existing["id"] == entry["id"] or existing["email"] == email_norm:
            entry["id"] = existing["id"]
            users_list[idx] = entry
            replaced = True
            break
    if not replaced:
        users_list.insert(0, entry)

    updated = save_tab_access_policy(db, tid, {"roles": current_policy["roles"], "users": users_list})
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="tab_access.user_upserted",
        entity_type="ManagedEndUser",
        entity_id=entry["email"],
        details={"role": entry["role"], "is_active": entry["is_active"], "use_custom_tabs": entry["use_custom_tabs"]},
    )
    db.commit()
    return updated


@router.delete("/settings/tab-access/users/{user_id}")
def delete_managed_end_user(
    user_id: str,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(ADMIN_ROLES)),
):
    from app.services.tab_access import get_tab_access_policy, save_tab_access_policy

    tid = parse_uuid(user.tenant_id, "tenant_id")
    current_policy = get_tab_access_policy(db, tid)
    users_list = [u for u in current_policy["users"] if u["id"] != user_id]
    updated = save_tab_access_policy(db, tid, {"roles": current_policy["roles"], "users": users_list})
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="tab_access.user_deleted",
        entity_type="ManagedEndUser",
        entity_id=user_id,
        details={},
    )
    db.commit()
    return updated
