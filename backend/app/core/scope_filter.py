from uuid import UUID
from sqlalchemy.orm import Session

from app.models.entities import (
    Application,
    ApplicationEnvironment,
    ApplicationResourceMapping,
    AzureResource,
    ResourceGroup,
    Subscription,
)


def get_disabled_scope(db: Session, tenant_id: UUID) -> tuple[set[str], set[tuple[str, str]]]:
    """
    Returns:
      - disabled_sub_ids: lowercase Azure subscription IDs where Subscription.is_enabled is False
      - disabled_rg_keys: lowercase (subscription_id, resource_group_name) tuples where ResourceGroup.is_enabled is False
    """
    subs = db.query(Subscription).filter(Subscription.tenant_id == tenant_id).all()
    disabled_subs = {s.subscription_id.lower() for s in subs if not s.is_enabled}

    rgs = db.query(ResourceGroup).filter(ResourceGroup.tenant_id == tenant_id).all()
    disabled_rgs = {
        (g.azure_subscription_id.lower(), g.name.lower())
        for g in rgs
        if not g.is_enabled or g.azure_subscription_id.lower() in disabled_subs
    }
    return disabled_subs, disabled_rgs


def is_sub_rg_enabled(
    subscription_id: str | None,
    resource_group: str | None,
    disabled_subs: set[str],
    disabled_rgs: set[tuple[str, str]],
) -> bool:
    sub_low = (subscription_id or "").lower()
    if sub_low and sub_low in disabled_subs:
        return False
    rg_low = (resource_group or "").lower()
    if sub_low and rg_low and (sub_low, rg_low) in disabled_rgs:
        return False
    return True


def is_resource_enabled(
    res: AzureResource,
    disabled_subs: set[str],
    disabled_rgs: set[tuple[str, str]],
) -> bool:
    return is_sub_rg_enabled(res.subscription_id, res.resource_group, disabled_subs, disabled_rgs)


def get_enabled_resources(
    db: Session,
    tenant_id: UUID,
    *,
    mock_enabled: bool = True,
) -> tuple[list[AzureResource], set[UUID], set[str], set[tuple[str, str]]]:
    disabled_subs, disabled_rgs = get_disabled_scope(db, tenant_id)
    q = db.query(AzureResource).filter(AzureResource.tenant_id == tenant_id, AzureResource.is_deleted.is_(False))
    if not mock_enabled:
        q = q.filter(AzureResource.is_demo.is_(False))
    all_res = q.all()
    enabled_res = [r for r in all_res if is_resource_enabled(r, disabled_subs, disabled_rgs)]
    enabled_ids = {r.id for r in enabled_res}
    return enabled_res, enabled_ids, disabled_subs, disabled_rgs


def is_application_in_enabled_scope(
    db: Session,
    app: Application,
    disabled_subs: set[str],
    disabled_rgs: set[tuple[str, str]],
    *,
    ignore_app_enabled: bool = False,
) -> bool:
    """
    An application remains active if it is enabled and at least one of its mapped resources
    is in an enabled subscription/resource group, OR (when unmapped) at least one configured
    environment subscription/RG is enabled.
    """
    if not ignore_app_enabled and not app.is_enabled:
        return False
    mappings = (
        db.query(ApplicationResourceMapping, AzureResource)
        .join(AzureResource, ApplicationResourceMapping.resource_id == AzureResource.id)
        .filter(
            ApplicationResourceMapping.application_id == app.id,
            ApplicationResourceMapping.mapping_status.in_(["approved", "suggested"]),
            AzureResource.is_deleted.is_(False),
        )
        .all()
    )
    if mappings:
        return any(is_resource_enabled(res, disabled_subs, disabled_rgs) for _, res in mappings)

    envs = db.query(ApplicationEnvironment).filter(ApplicationEnvironment.application_id == app.id).all()
    if not envs:
        return True
    for env in envs:
        subs = env.subscription_ids or []
        rgs = env.resource_group_names or []
        if not subs:
            return True
        for sid in subs:
            if sid.lower() in disabled_subs:
                continue
            if not rgs:
                return True
            if any((sid.lower(), rg.lower()) not in disabled_rgs for rg in rgs):
                return True
    return False
