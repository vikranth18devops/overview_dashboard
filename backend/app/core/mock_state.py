from uuid import UUID
from sqlalchemy.orm import Session
from app.models.entities import PlatformPreference

MOCK_DATA_PREF_KEY = "mock_data_enabled"


def is_mock_data_enabled(db: Session, tenant_id: UUID) -> bool:
    pref = (
        db.query(PlatformPreference)
        .filter(PlatformPreference.tenant_id == tenant_id, PlatformPreference.key == MOCK_DATA_PREF_KEY)
        .first()
    )
    if pref is None:
        return True
    return bool((pref.value or {}).get("enabled", True))


def set_mock_data_enabled(db: Session, tenant_id: UUID, enabled: bool) -> bool:
    pref = (
        db.query(PlatformPreference)
        .filter(PlatformPreference.tenant_id == tenant_id, PlatformPreference.key == MOCK_DATA_PREF_KEY)
        .first()
    )
    if pref is None:
        pref = PlatformPreference(
            tenant_id=tenant_id,
            key=MOCK_DATA_PREF_KEY,
            value={"enabled": enabled},
        )
        db.add(pref)
    else:
        pref.value = {"enabled": enabled}
    db.flush()
    return enabled
