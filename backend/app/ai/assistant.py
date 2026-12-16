from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.mock_state import is_mock_data_enabled
from app.core.scope_filter import get_disabled_scope, is_application_in_enabled_scope, is_resource_enabled
from app.models.entities import (
    AlertEvent,
    Application,
    ApplicationResourceMapping,
    AzureResource,
    Certificate,
    ConfigurationChange,
    CostRecord,
    SecurityFinding,
    SloDefinition,
)


def answer_application_question(
    db: Session,
    *,
    tenant_id: UUID,
    question: str,
    application_id: Optional[UUID] = None,
) -> dict[str, Any]:
    """
    Grounded AI Application Assistant:
    Retrieves actual persisted records from authorized backend tables using application
    and tenant context. Never fabricates metrics, alerts, or infrastructure.
    """
    q_lower = question.strip().lower()
    mock_enabled = is_mock_data_enabled(db, tenant_id)
    disabled_subs, disabled_rgs = get_disabled_scope(db, tenant_id)
    app: Optional[Application] = None
    if application_id:
        app = (
            db.query(Application)
            .filter(Application.id == application_id, Application.tenant_id == tenant_id, Application.is_deleted.is_(False))
            .first()
        )
        if app and ((app.is_demo and not mock_enabled) or not is_application_in_enabled_scope(db, app, disabled_subs, disabled_rgs)):
            app = None
    if app is None:
        app_q = db.query(Application).filter(Application.tenant_id == tenant_id, Application.is_deleted.is_(False))
        if not mock_enabled:
            app_q = app_q.filter(Application.is_demo.is_(False))
        for cand in app_q.order_by(Application.created_at.asc()).all():
            if is_application_in_enabled_scope(db, cand, disabled_subs, disabled_rgs):
                app = cand
                break

    if app is None:
        return {
            "answer": "No applications are currently onboarded in this tenant. Use the Application Onboarding Wizard to discover and map Azure resources first.",
            "facts": [],
            "sources": ["applications"],
            "is_demo": False,
        }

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
        [
            r for r in db.query(AzureResource)
            .filter(AzureResource.id.in_(res_ids), AzureResource.is_deleted.is_(False))
            .all()
            if is_resource_enabled(r, disabled_subs, disabled_rgs)
        ]
        if res_ids
        else []
    )
    is_demo = app.is_demo

    # Intent routing over actual database entities
    if any(k in q_lower for k in ("cert", "expir", "ssl", "tls")):
        certs = db.query(Certificate).filter(Certificate.tenant_id == tenant_id, Certificate.application_id == app.id).all()
        now = datetime.now(timezone.utc)
        expiring = [c for c in certs if c.expiry_date.replace(tzinfo=timezone.utc) <= now + timedelta(days=30)]
        if not expiring:
            answer = f"No certificates for **{app.name}** are expiring within the next 30 days ({len(certs)} certificates tracked)."
        else:
            lines = [f"- `{c.name}` ({c.source}) — status: **{c.status}**, expires `{c.expiry_date.date().isoformat()}`" for c in expiring]
            answer = f"Found **{len(expiring)}** certificate(s) requiring attention for **{app.name}**:\n" + "\n".join(lines)
        return {
            "answer": answer,
            "facts": [{"name": c.name, "status": c.status, "expiry_date": c.expiry_date.isoformat()} for c in expiring],
            "sources": ["certificates"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("cost", "spend", "budget", "bill", "price")):
        records = db.query(CostRecord).filter(CostRecord.tenant_id == tenant_id, CostRecord.application_id == app.id).all()
        total = round(sum(r.amount for r in records), 2)
        estimated = round(sum(r.amount for r in records if r.is_estimated_allocation), 2)
        by_comp: dict[str, float] = {}
        for r in records:
            comp = r.component_type or "Unassigned"
            by_comp[comp] = round(by_comp.get(comp, 0.0) + r.amount, 2)
        top = sorted(by_comp.items(), key=lambda x: x[1], reverse=True)[:5]
        breakdown_str = ", ".join(f"{k}: ${v:,.2f}" for k, v in top)
        answer = (
            f"Recorded Azure spend for **{app.name}** across the tracked window is **${total:,.2f} USD** "
            f"(including **${estimated:,.2f}** from shared infrastructure allocations). "
            f"Top component breakdown: {breakdown_str or 'No cost records available'}."
        )
        return {
            "answer": answer,
            "facts": [{"component": k, "amount": v} for k, v in top],
            "sources": ["cost_records"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("security", "finding", "vulnerab", "compliance", "public", "defender")):
        findings = (
            db.query(SecurityFinding)
            .filter(SecurityFinding.tenant_id == tenant_id, SecurityFinding.application_id == app.id, SecurityFinding.status == "Open")
            .all()
        )
        lines = [f"- **[{f.severity}]** {f.title} ({'Public Exposure' if f.is_public_exposure else f.category})" for f in findings]
        answer = (
            f"**{app.name}** has **{len(findings)}** open security finding(s):\n" + ("\n".join(lines) if lines else "No open security findings recorded.")
        )
        return {
            "answer": answer,
            "facts": [{"title": f.title, "severity": f.severity, "public_exposure": f.is_public_exposure} for f in findings],
            "sources": ["security_findings"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("unhealthy", "health", "alert", "latency", "causing", "issue", "broken")):
        unhealthy = [r for r in resources if r.health_status.lower() != "healthy"]
        alerts = (
            db.query(AlertEvent)
            .filter(AlertEvent.tenant_id == tenant_id, AlertEvent.application_id == app.id, AlertEvent.status != "Resolved")
            .all()
        )
        parts = [f"**{app.name}** currently has **{len(unhealthy)}** non-healthy resource(s) and **{len(alerts)}** active alert(s)."]
        for r in unhealthy:
            parts.append(f"- Resource `{r.name}` ({r.resource_type}) is **{r.health_status}**")
        for a in alerts:
            parts.append(f"- Alert [{a.severity} / {a.source}]: {a.title} ({a.status})")
        return {
            "answer": "\n".join(parts),
            "facts": [{"unhealthy_resources": [r.name for r in unhealthy], "active_alerts": [a.title for a in alerts]}],
            "sources": ["azure_resources", "alert_events"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("change", "drift", "modified", "activity")):
        changes = (
            db.query(ConfigurationChange)
            .filter(ConfigurationChange.tenant_id == tenant_id, ConfigurationChange.application_id == app.id)
            .order_by(ConfigurationChange.detected_at.desc())
            .limit(6)
            .all()
        )
        lines = [f"- `{c.resource_name}`: **{c.change_type}** on `{c.field_path}` ({c.previous_value or '—'} → {c.new_value or '—'})" for c in changes]
        answer = f"Recent infrastructure/configuration changes for **{app.name}** ({len(changes)} shown):\n" + ("\n".join(lines) if lines else "No configuration changes recorded.")
        return {
            "answer": answer,
            "facts": [{"resource": c.resource_name, "type": c.change_type, "field": c.field_path} for c in changes],
            "sources": ["configuration_changes"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("no monitoring", "unmonitored", "missing monitoring")):
        unmon = [r for r in resources if not r.monitoring_configured]
        answer = (
            f"**{len(unmon)}** resource(s) in **{app.name}** have monitoring unconfigured: "
            + (", ".join(f"`{r.name}`" for r in unmon) if unmon else "All mapped resources have telemetry configured.")
        )
        return {
            "answer": answer,
            "facts": [{"resource": r.name, "type": r.resource_type} for r in unmon],
            "sources": ["azure_resources"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("database", "sql", "postgres", "cosmos", "redis")):
        dbs = [r for r in resources if r.category == "DATABASE"]
        lines = [f"- `{d.name}` ({d.resource_type}, SKU `{d.sku or 'Standard'}`, health: **{d.health_status}**)" for d in dbs]
        answer = f"**{app.name}** has **{len(dbs)}** connected database/cache resource(s):\n" + ("\n".join(lines) if lines else "No database resources mapped.")
        return {
            "answer": answer,
            "facts": [{"name": d.name, "type": d.resource_type, "health": d.health_status} for d in dbs],
            "sources": ["azure_resources"],
            "is_demo": is_demo,
        }

    if any(k in q_lower for k in ("sre", "slo", "sli", "error budget", "risk")):
        slos = db.query(SloDefinition).filter(SloDefinition.tenant_id == tenant_id, SloDefinition.application_id == app.id).all()
        lines = [f"- **{s.name}**: target `{s.target_percentage}%`, current `{s.current_sli_value}%` ({'Valid' if s.measurement_valid else 'Invalid measurement'})" for s in slos]
        answer = f"SRE reliability posture for **{app.name}** ({len(slos)} SLOs):\n" + ("\n".join(lines) if lines else "No SLO targets configured yet.")
        return {
            "answer": answer,
            "facts": [{"name": s.name, "target": s.target_percentage, "current": s.current_sli_value} for s in slos],
            "sources": ["slo_definitions"],
            "is_demo": is_demo,
        }

    # Default: inventory summary for this application
    by_cat: dict[str, int] = {}
    for r in resources:
        by_cat[r.category] = by_cat.get(r.category, 0) + 1
    cat_str = ", ".join(f"{k}: {v}" for k, v in sorted(by_cat.items()))
    return {
        "answer": (
            f"**{app.name}** (`{app.app_code}`, environment `{app.environment}`) owns **{len(resources)}** mapped Azure resources "
            f"across categories: {cat_str or 'None'}. Ask about unhealthy resources, expiring certificates, monthly cost, "
            f"security findings, databases, configuration drift, or SRE risks."
        ),
        "facts": [{"category": k, "count": v} for k, v in sorted(by_cat.items())],
        "sources": ["applications", "application_resource_mappings", "azure_resources"],
        "is_demo": is_demo,
    }
