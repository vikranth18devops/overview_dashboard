from __future__ import annotations

from typing import Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.mapping.engine import _infer_component_type
from app.models.entities import (
    AlertEvent,
    ApplicationResourceMapping,
    AzureResource,
    Certificate,
    ResourceDependency,
    SecurityFinding,
)


def classify_arch_tier(component_type: str, resource_type: str) -> str:
    comp = (component_type or "").lower()
    rtype = (resource_type or "").lower()

    if comp in {"frontend", "networking"} or "web/sites" in rtype or "applicationgateways" in rtype or "frontdoor" in rtype or "loadbalancers" in rtype:
        if "virtualnetworks" in rtype or "privateendpoints" in rtype or "networksecuritygroups" in rtype:
            return "governance"
        return "edge"
    if comp in {"api", "messaging"} or "apimanagement" in rtype or "servicebus" in rtype or "eventgrid" in rtype:
        return "integration"
    if comp in {"backend", "compute"} or "containerservice" in rtype or "virtualmachines" in rtype or "managedclusters" in rtype:
        return "compute"
    if comp in {"database", "cache", "storage"} or any(k in rtype for k in ["sql", "postgres", "mysql", "documentdb", "redis", "storage"]):
        return "data"
    return "governance"


def detect_architecture_pattern(nodes: list[dict], edges: list[dict]) -> str:
    tiers = {n["arch_tier"] for n in nodes}
    if len(tiers) <= 2 and "integration" not in tiers and not ("edge" in tiers and "compute" in tiers and "data" in tiers):
        return "2-tier"
    if "integration" not in tiers and len(tiers) <= 3 and not (len(nodes) >= 8 and len(edges) >= 8):
        return "3-tier"
    if len(tiers) >= 4 or "integration" in tiers or len(nodes) >= 8:
        return "multi-tier"
    return "3-tier"


def build_topology_response(
    db: Session,
    *,
    tenant_id: UUID,
    resources: list[AzureResource],
    mapping_by_res: dict[UUID, ApplicationResourceMapping],
    deps: list[ResourceDependency],
) -> dict:
    res_ids = {r.id for r in resources}
    res_by_id = {r.id: r for r in resources}

    alerts_by_res: dict[UUID, list[AlertEvent]] = {}
    findings_by_res: dict[UUID, list[SecurityFinding]] = {}
    certs_by_res: dict[UUID, list[Certificate]] = {}

    if res_ids:
        for a in (
            db.query(AlertEvent)
            .filter(AlertEvent.tenant_id == tenant_id, AlertEvent.resource_id.in_(res_ids), AlertEvent.status != "Resolved")
            .all()
        ):
            if a.resource_id:
                alerts_by_res.setdefault(a.resource_id, []).append(a)

        for f in (
            db.query(SecurityFinding)
            .filter(SecurityFinding.tenant_id == tenant_id, SecurityFinding.resource_id.in_(res_ids), SecurityFinding.status == "Open")
            .all()
        ):
            if f.resource_id:
                findings_by_res.setdefault(f.resource_id, []).append(f)

        for c in (
            db.query(Certificate)
            .filter(Certificate.tenant_id == tenant_id, Certificate.resource_id.in_(res_ids), Certificate.status != "Valid")
            .all()
        ):
            if c.resource_id:
                certs_by_res.setdefault(c.resource_id, []).append(c)

    tier_col_map = {
        "edge": 0,
        "integration": 1,
        "compute": 2,
        "data": 3,
        "governance": 4,
    }
    tier_counts: dict[int, int] = {}

    nodes: list[dict] = []
    healthy_nodes = 0
    warning_nodes = 0
    error_nodes = 0

    for res in resources:
        m = mapping_by_res.get(res.id)
        comp_type = m.component_type if m else _infer_component_type(res)
        arch_tier = classify_arch_tier(comp_type, res.resource_type)
        col = tier_col_map.get(arch_tier, 2)
        row = tier_counts.get(col, 0)
        tier_counts[col] = row + 1

        issues: list[dict] = []
        for a in alerts_by_res.get(res.id, []):
            sev = "error" if a.severity.lower() in {"critical", "error", "sev-1", "high"} else "warning"
            issues.append(
                {
                    "id": f"alert-{a.id}",
                    "severity": sev,
                    "source": "Azure Monitor Alert" if a.source == "azure_monitor" else "Platform Alert",
                    "title": a.title,
                    "detail": a.description or f"Alert status is {a.status} ({a.severity}).",
                    "recommended_action": "Inspect metric telemetry & recent deployments, acknowledge alert, and mitigate failing dependency.",
                    "detected_at": a.triggered_at.isoformat() if a.triggered_at else None,
                }
            )

        for f in findings_by_res.get(res.id, []):
            sev = "error" if f.severity.lower() in {"critical", "high"} or f.is_public_exposure else "warning"
            issues.append(
                {
                    "id": f"sec-{f.id}",
                    "severity": sev,
                    "source": "Defender for Cloud",
                    "title": f.title,
                    "detail": f.description or f"Security finding ({f.severity}) in {res.name}.",
                    "recommended_action": f.remediation or "Apply recommended network / RBAC hardening in Azure Portal.",
                    "detected_at": None,
                }
            )

        for c in certs_by_res.get(res.id, []):
            sev = "error" if c.status.lower() == "expired" else "warning"
            issues.append(
                {
                    "id": f"cert-{c.id}",
                    "severity": sev,
                    "source": "Certificate Expiry",
                    "title": f"TLS Certificate '{c.name}' ({c.status})",
                    "detail": f"Issued by {c.issuer}; expires {c.expiry_date.date().isoformat()}.",
                    "recommended_action": "Renew or rotate certificate in Azure Key Vault / App Gateway before expiration.",
                    "detected_at": c.expiry_date.isoformat() if c.expiry_date else None,
                }
            )

        if not res.monitoring_configured:
            issues.append(
                {
                    "id": f"diag-{res.id}",
                    "severity": "warning",
                    "source": "Diagnostic Telemetry",
                    "title": "Diagnostic settings / monitoring not configured",
                    "detail": f"{res.name} does not stream Azure Monitor diagnostics to Log Analytics.",
                    "recommended_action": "Enable Diagnostic Settings on this Azure resource to stream metrics & logs.",
                    "detected_at": None,
                }
            )

        hs = (res.health_status or "Healthy").lower()
        if hs in {"unhealthy", "critical", "error", "failed"} and not any(i["severity"] == "error" for i in issues):
            issues.append(
                {
                    "id": f"health-{res.id}",
                    "severity": "error",
                    "source": "Azure Resource Health",
                    "title": f"Resource health reported {res.health_status}",
                    "detail": f"{res.name} ({res.resource_type}) is currently reporting {res.health_status}.",
                    "recommended_action": "Check Azure Activity Log and downstream dependencies for active service disruption.",
                    "detected_at": None,
                }
            )
        elif hs in {"warning", "degraded"} and not issues:
            issues.append(
                {
                    "id": f"health-{res.id}",
                    "severity": "warning",
                    "source": "Azure Resource Health",
                    "title": f"Resource operating in {res.health_status} state",
                    "detail": f"{res.name} reported degraded health or elevated resource utilization.",
                    "recommended_action": "Review resource metrics and open recommendations to prevent service degradation.",
                    "detected_at": None,
                }
            )

        err_cnt = sum(1 for i in issues if i["severity"] == "error")
        warn_cnt = sum(1 for i in issues if i["severity"] == "warning")
        if err_cnt > 0 or hs in {"unhealthy", "critical", "error", "failed"}:
            error_nodes += 1
        elif warn_cnt > 0 or hs in {"warning", "degraded"}:
            warning_nodes += 1
        else:
            healthy_nodes += 1

        nodes.append(
            {
                "id": str(res.id),
                "name": res.name,
                "resource_type": res.resource_type,
                "category": res.category,
                "component_type": comp_type,
                "arch_tier": arch_tier,
                "health_status": res.health_status,
                "sku": res.sku,
                "monitoring_configured": res.monitoring_configured,
                "is_shared": bool(m.is_shared) if m else False,
                "subscription_id": res.subscription_id,
                "resource_group": res.resource_group,
                "location": res.location,
                "warning_count": warn_cnt,
                "error_count": err_cnt,
                "issues": issues,
                "position": {"x": col * 290 + 40, "y": row * 140 + 40},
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
        if d.source_resource_id in res_by_id and d.target_resource_id in res_by_id
    ]

    detected_arch = detect_architecture_pattern(nodes, edges)
    return {
        "nodes": nodes,
        "edges": edges,
        "detected_architecture": detected_arch,
        "summary": {
            "total_nodes": len(nodes),
            "total_edges": len(edges),
            "healthy_nodes": healthy_nodes,
            "warning_nodes": warning_nodes,
            "error_nodes": error_nodes,
            "confirmed_edges": sum(1 for e in edges if e["confidence"] == "confirmed"),
            "inferred_edges": sum(1 for e in edges if e["confidence"] != "confirmed"),
            "detected_architecture": detected_arch,
        },
    }
