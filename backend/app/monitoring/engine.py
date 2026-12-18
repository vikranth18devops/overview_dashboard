import hashlib
import math
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.azure.client import AzureClientFactory
from app.core.mock_state import is_mock_data_enabled
from app.models.entities import (
    AlertEvent,
    Application,
    AzureConnection,
    AzureResource,
    ConfigurationChange,
    MetricQueryHistory,
    SecurityFinding,
    SloDefinition,
)

TIME_RANGE_MINUTES: dict[str, int] = {
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "3h": 180,
    "6h": 360,
    "12h": 720,
    "24h": 1440,
    "7d": 10080,
    "30d": 43200,
}


def _seed_float(key: str) -> float:
    digest = hashlib.md5(key.encode("utf-8")).hexdigest()
    return int(digest[:8], 16) / 0xFFFFFFFF


def _generate_demo_series(
    resource: Optional[AzureResource],
    metric_name: str,
    unit: str,
    minutes: int,
    points_count: int = 32,
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    step = max(minutes / points_count, 1)
    rname = resource.name if resource else "app-scope"
    phase = _seed_float(f"{rname}:{metric_name}") * math.pi * 2

    mlow = metric_name.lower()
    if "availability" in mlow:
        base, amp, lo, hi = 99.94, 0.05, 98.5, 100.0
    elif "error_budget" in mlow:
        base, amp, lo, hi = 78.4, 2.5, 0.0, 100.0
    elif "cpu" in mlow:
        base, amp, lo, hi = 46.0 + _seed_float(rname) * 18, 16.0, 5.0, 96.0
    elif "memory" in mlow or "storage" in mlow:
        base, amp, lo, hi = 61.0 + _seed_float(rname) * 14, 7.0, 10.0, 95.0
    elif "failed" in mlow or "restart" in mlow:
        base, amp, lo, hi = 0.65, 0.55, 0.0, 6.0
    elif "duration" in mlow or "responsetime" in mlow or "connecttime" in mlow:
        base, amp, lo, hi = 128.0 + _seed_float(rname) * 45, 38.0, 18.0, 650.0
    elif "request" in mlow or "connection" in mlow or "transaction" in mlow:
        base, amp, lo, hi = 1420.0 + _seed_float(rname) * 600, 420.0, 40.0, 5000.0
    elif "bytes" in mlow:
        base, amp, lo, hi = 4_200_000.0, 1_400_000.0, 50_000.0, 20_000_000.0
    else:
        base, amp, lo, hi = 52.0, 14.0, 0.0, 100.0

    series = []
    for idx in range(points_count):
        ts = now - timedelta(minutes=step * (points_count - 1 - idx))
        wave = math.sin(idx * 0.42 + phase) * 0.65 + math.cos(idx * 0.91 + phase) * 0.35
        val = max(lo, min(hi, base + wave * amp))
        series.append({"timestamp": ts.isoformat(), "value": round(val, 2)})

    latest = series[-1]["value"]
    avg = round(sum(p["value"] for p in series) / len(series), 2)
    peak = round(max(p["value"] for p in series), 2)

    extra_series = None
    if metric_name == "HttpStatusBreakdown":
        extra_series = [
            {"name": "HTTP 2xx", "data": [{"timestamp": p["timestamp"], "value": round(p["value"] * 1.15)} for p in series]},
            {"name": "HTTP 4xx", "data": [{"timestamp": p["timestamp"], "value": round(max(2, p["value"] * 0.035))} for p in series]},
            {"name": "HTTP 5xx", "data": [{"timestamp": p["timestamp"], "value": round(max(0, p["value"] * 0.004))} for p in series]},
        ]

    return {
        "status": "ok",
        "is_demo": True,
        "metric_name": metric_name,
        "unit": unit,
        "current": latest,
        "average": avg,
        "max": peak,
        "series": series,
        "multi_series": extra_series,
    }


def query_panel_telemetry(
    db: Session,
    *,
    tenant_id: UUID,
    application_id: Optional[UUID],
    resource: Optional[AzureResource],
    data_source: str,
    metric_name: str,
    unit: str,
    time_range: str = "1h",
    aggregation: str = "Average",
    time_grain: str = "PT5M",
    actor_email: str = "system",
) -> dict[str, Any]:
    minutes = TIME_RANGE_MINUTES.get(time_range, 60)

    # Platform analytical data sources (Alerts, Security, SRE, Events)
    mock_on = is_mock_data_enabled(db, tenant_id)
    if data_source == "platform_alerts":
        q = db.query(AlertEvent).filter(AlertEvent.tenant_id == tenant_id, AlertEvent.status != "Resolved")
        if not mock_on:
            q = q.filter(AlertEvent.is_demo.is_(False))
        if application_id:
            q = q.filter(AlertEvent.application_id == application_id)
        alerts = q.order_by(AlertEvent.triggered_at.desc()).limit(10).all()
        return {
            "status": "ok",
            "is_demo": any(a.is_demo for a in alerts),
            "metric_name": metric_name,
            "unit": "Count",
            "current": len(alerts),
            "items": [
                {
                    "id": str(a.id),
                    "title": a.title,
                    "severity": a.severity,
                    "status": a.status,
                    "source": a.source,
                    "triggered_at": a.triggered_at.isoformat(),
                }
                for a in alerts
            ],
            "series": [],
        }

    if data_source == "defender_security":
        q = db.query(SecurityFinding).filter(SecurityFinding.tenant_id == tenant_id, SecurityFinding.status == "Open")
        if not mock_on:
            q = q.filter(SecurityFinding.is_demo.is_(False))
        if application_id:
            q = q.filter(SecurityFinding.application_id == application_id)
        findings = q.all()
        counts = {"Critical": 0, "High": 0, "Medium": 0, "Low": 0}
        for f in findings:
            counts[f.severity] = counts.get(f.severity, 0) + 1
        return {
            "status": "ok",
            "is_demo": any(f.is_demo for f in findings),
            "metric_name": metric_name,
            "unit": "Count",
            "current": len(findings),
            "breakdown": [{"name": k, "value": v} for k, v in counts.items()],
            "series": [],
        }

    if data_source == "sre_engine":
        q = db.query(SloDefinition).filter(SloDefinition.tenant_id == tenant_id)
        if application_id:
            q = q.filter(SloDefinition.application_id == application_id)
        slos = q.all()
        if not slos:
            return {"status": "Monitoring Not Configured", "is_demo": False, "metric_name": metric_name, "unit": unit, "current": None, "series": []}
        avg_budget = 0.0
        valid_count = 0
        for s in slos:
            if s.measurement_valid and s.current_sli_value is not None:
                allowed_err = max(100.0 - s.target_percentage, 0.001)
                consumed_err = max(100.0 - s.current_sli_value, 0.0)
                remaining = max(0.0, min(100.0, (1.0 - (consumed_err / allowed_err)) * 100.0))
                avg_budget += remaining
                valid_count += 1
        budget_val = round(avg_budget / valid_count, 1) if valid_count else 0.0
        return {
            "status": "ok",
            "is_demo": any(s.is_demo for s in slos),
            "metric_name": metric_name,
            "unit": "Percent",
            "current": budget_val,
            "series": [{"timestamp": datetime.now(timezone.utc).isoformat(), "value": budget_val}],
        }

    if data_source == "platform_events":
        q = db.query(ConfigurationChange).filter(ConfigurationChange.tenant_id == tenant_id)
        if not mock_on:
            q = q.filter(ConfigurationChange.is_demo.is_(False))
        if application_id:
            q = q.filter(ConfigurationChange.application_id == application_id)
        changes = q.order_by(ConfigurationChange.detected_at.desc()).limit(8).all()
        return {
            "status": "ok",
            "is_demo": any(c.is_demo for c in changes),
            "metric_name": metric_name,
            "unit": "Count",
            "current": len(changes),
            "rows": [
                {
                    "resource": c.resource_name,
                    "change": c.change_type,
                    "field": c.field_path,
                    "by": c.changed_by or "System",
                    "at": c.detected_at.isoformat(),
                }
                for c in changes
            ],
            "series": [],
        }

    # Resource-level Azure Monitor telemetry
    if resource is None:
        return {"status": "Monitoring Not Configured", "is_demo": False, "metric_name": metric_name, "unit": unit, "current": None, "series": []}

    if not resource.monitoring_configured:
        return {"status": "Monitoring Not Configured", "is_demo": resource.is_demo, "metric_name": metric_name, "unit": unit, "current": None, "series": []}

    if resource.is_demo:
        result = _generate_demo_series(resource, metric_name, unit, minutes)
    else:
        conn = (
            db.query(AzureConnection)
            .filter(
                AzureConnection.tenant_id == tenant_id,
                AzureConnection.is_deleted.is_(False),
                AzureConnection.is_demo.is_(False),
                AzureConnection.status == "connected",
            )
            .first()
        )
        if not conn:
            return {"status": "Monitoring Not Configured", "is_demo": False, "metric_name": metric_name, "unit": unit, "current": None, "series": []}
        try:
            pts = AzureClientFactory.query_azure_monitor_metrics(
                conn,
                resource.subscription_id,
                resource.azure_resource_id,
                [metric_name],
                timespan_minutes=minutes,
                interval=time_grain,
                aggregation=aggregation,
            )
            if not pts:
                return {"status": "Monitoring Not Configured", "is_demo": False, "metric_name": metric_name, "unit": unit, "current": None, "series": []}
            values = [p["value"] for p in pts]
            result = {
                "status": "ok",
                "is_demo": False,
                "metric_name": metric_name,
                "unit": pts[0].get("unit", unit),
                "current": round(values[-1], 2),
                "average": round(sum(values) / len(values), 2),
                "max": round(max(values), 2),
                "series": [{"timestamp": p["timestamp"], "value": round(p["value"], 2)} for p in pts],
            }
        except Exception as exc:
            result = {
                "status": "Monitoring Not Configured",
                "error": str(exc),
                "is_demo": False,
                "metric_name": metric_name,
                "unit": unit,
                "current": None,
                "series": [],
            }

    db.add(
        MetricQueryHistory(
            tenant_id=tenant_id,
            executed_by=actor_email,
            query_payload={"resource_id": str(resource.id), "metric_name": metric_name, "time_range": time_range},
            result_count=len(result.get("series", [])),
            duration_ms=4.5,
        )
    )
    db.flush()
    return result
