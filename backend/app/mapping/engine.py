from typing import Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.entities import (
    Application,
    ApplicationComponent,
    ApplicationResourceMapping,
    AzureResource,
    ResourceDependency,
)

COMPONENT_TYPES = [
    "Frontend",
    "Backend",
    "API",
    "Database",
    "Cache",
    "Messaging",
    "Storage",
    "Networking",
    "Security",
    "Monitoring",
    "Shared Infrastructure",
]


def _infer_component_type(resource: AzureResource) -> str:
    tags = {str(k).lower(): str(v).lower() for k, v in (resource.tags or {}).items()}
    comp_tag = tags.get("component", "")
    mapping_by_tag = {
        "frontend": "Frontend",
        "web": "Frontend",
        "backend": "Backend",
        "worker": "Backend",
        "api": "API",
        "database": "Database",
        "db": "Database",
        "cache": "Cache",
        "messaging": "Messaging",
        "storage": "Storage",
        "networking": "Networking",
        "network": "Networking",
        "security": "Security",
        "monitoring": "Monitoring",
        "shared": "Shared Infrastructure",
    }
    if comp_tag in mapping_by_tag:
        return mapping_by_tag[comp_tag]

    rtype = resource.resource_type.lower()
    name = resource.name.lower()
    if tags.get("shared") == "true" or "hub" in name or "shared" in name:
        if "operationalinsights" in rtype:
            return "Monitoring"
        if "network" in rtype:
            return "Shared Infrastructure"
    if "apimanagement" in rtype or "aks" in name or "api" in name:
        return "API"
    if "web/sites" in rtype:
        return "Backend" if "func" in name or "worker" in name else "Frontend"
    if "cache/redis" in rtype:
        return "Cache"
    if "servicebus" in rtype or "eventgrid" in rtype:
        return "Messaging"
    if resource.category == "DATABASE":
        return "Database"
    if resource.category == "STORAGE":
        return "Storage"
    if resource.category == "NETWORKING":
        return "Networking"
    if resource.category == "SECURITY":
        return "Security"
    if resource.category == "MONITORING":
        return "Monitoring"
    if resource.category == "BACKUP":
        return "Shared Infrastructure"
    return "Backend"


def suggest_application_mappings(
    db: Session,
    *,
    application: Application,
    subscription_ids: list[str],
    resource_groups: list[str],
    reviewed_by: Optional[str] = None,
) -> list[ApplicationResourceMapping]:
    """
    Intelligent Resource Mapping Engine:
    Evaluates tags, naming conventions, resource group association, ARM dependencies,
    and shared infrastructure heuristics to generate scored mapping suggestions.
    """
    query = db.query(AzureResource).filter(
        AzureResource.tenant_id == application.tenant_id,
        AzureResource.is_deleted.is_(False),
    )
    if subscription_ids:
        query = query.filter(AzureResource.subscription_id.in_(subscription_ids))
    candidates = query.all()

    rg_filter = {rg.lower() for rg in resource_groups}
    app_tokens = {
        token.lower()
        for token in [application.app_code, application.name.split()[0]]
        if token and len(token) >= 3
    }
    # Normalize common app token (e.g., "checkout-prod" -> "checkout")
    for token in list(app_tokens):
        for part in token.replace("_", "-").split("-"):
            if len(part) >= 3 and part not in {"prod", "dev", "uat", "app", "stg"}:
                app_tokens.add(part)

    # Ensure standard components exist for this application
    existing_comps = {
        c.component_type: c
        for c in db.query(ApplicationComponent).filter(ApplicationComponent.application_id == application.id).all()
    }

    # Build dependency graph index so resources linked to high-confidence app resources gain evidence
    all_deps = db.query(ResourceDependency).filter(ResourceDependency.tenant_id == application.tenant_id).all()
    linked_ids: set[UUID] = set()
    for d in all_deps:
        linked_ids.add(d.source_resource_id)
        linked_ids.add(d.target_resource_id)

    results: list[ApplicationResourceMapping] = []
    for res in candidates:
        if rg_filter and res.resource_group.lower() not in rg_filter:
            # Keep if explicitly tagged or shared hub dependency
            tags_lower = {str(k).lower(): str(v).lower() for k, v in (res.tags or {}).items()}
            if not any(t in tags_lower.get("application", "") for t in app_tokens):
                continue

        evidence: list[str] = []
        score = 0.35
        tags_lower = {str(k).lower(): str(v).lower() for k, v in (res.tags or {}).items()}
        name_lower = res.name.lower()
        rg_lower = res.resource_group.lower()

        if any(t in tags_lower.get("application", "") for t in app_tokens):
            score += 0.35
            evidence.append(f"Resource tag 'application={tags_lower.get('application')}' matches application")
        if any(t in name_lower for t in app_tokens):
            score += 0.22
            evidence.append(f"Resource naming convention '{res.name}' matches application identifier")
        if any(t in rg_lower for t in app_tokens):
            score += 0.12
            evidence.append(f"Hosted inside application resource group '{res.resource_group}'")
        if res.id in linked_ids:
            score += 0.08
            evidence.append("ARM dependency reference links this resource to application topology")

        is_shared = tags_lower.get("shared") == "true" or "shared" in rg_lower or "hub" in name_lower
        if is_shared:
            evidence.append("Identified as shared enterprise platform infrastructure")
            score = min(score, 0.78) if score > 0.78 else max(score, 0.64)

        score = round(min(score, 0.99), 2)
        comp_type = _infer_component_type(res)

        if comp_type not in existing_comps:
            comp = ApplicationComponent(
                tenant_id=application.tenant_id,
                application_id=application.id,
                name=f"{application.name} {comp_type}",
                component_type=comp_type,
            )
            db.add(comp)
            db.flush()
            existing_comps[comp_type] = comp

        existing_map = (
            db.query(ApplicationResourceMapping)
            .filter(
                ApplicationResourceMapping.application_id == application.id,
                ApplicationResourceMapping.resource_id == res.id,
            )
            .first()
        )
        # High confidence >= 0.85 can be marked suggested for user review (manual approval required before finalization)
        if existing_map is None:
            mapping = ApplicationResourceMapping(
                tenant_id=application.tenant_id,
                application_id=application.id,
                resource_id=res.id,
                component_id=existing_comps[comp_type].id,
                component_type=comp_type,
                mapping_status="suggested",
                is_shared=is_shared,
                shared_allocation_pct=35.0 if is_shared else 100.0,
                confidence_score=score,
                evidence=evidence or ["Discovered inside selected resource group scope"],
                reviewed_by=reviewed_by,
            )
            db.add(mapping)
            db.flush()
            results.append(mapping)
        else:
            existing_map.confidence_score = score
            existing_map.evidence = evidence or existing_map.evidence
            results.append(existing_map)

    return results
