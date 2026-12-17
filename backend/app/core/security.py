import base64
import hashlib
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Iterable, Optional
from uuid import UUID

import jwt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, Header, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db

settings = get_settings()


class Role(str, Enum):
    PLATFORM_ADMIN = "Platform Administrator"
    AZURE_ADMIN = "Azure Administrator"
    APPLICATION_OWNER = "Application Owner"
    SRE_ENGINEER = "SRE Engineer"
    SECURITY_ENGINEER = "Security Engineer"
    END_USER = "End User"
    READ_ONLY_VIEWER = "Read-only Viewer"


WRITE_ROLES = {
    Role.PLATFORM_ADMIN,
    Role.AZURE_ADMIN,
    Role.APPLICATION_OWNER,
    Role.SRE_ENGINEER,
}

ADMIN_ROLES = {Role.PLATFORM_ADMIN, Role.AZURE_ADMIN}


class CurrentUser(BaseModel):
    user_id: str
    email: str
    display_name: str
    role: Role
    tenant_id: str
    auth_mode: str = "entra_demo"
    permissions: list[str] = []


def _fernet_instance() -> Fernet:
    digest = hashlib.sha256(settings.AAIOP_SECRET_KEY.encode("utf-8")).digest()
    key = base64.urlsafe_b64encode(digest)
    return Fernet(key)


def encrypt_secret(plain_text: Optional[str]) -> Optional[str]:
    if not plain_text:
        return None
    return _fernet_instance().encrypt(plain_text.encode("utf-8")).decode("utf-8")


def decrypt_secret(cipher_text: Optional[str]) -> Optional[str]:
    if not cipher_text:
        return None
    try:
        return _fernet_instance().decrypt(cipher_text.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return None


def mask_secret(value: Optional[str]) -> str:
    if not value:
        return ""
    if len(value) <= 6:
        return "***"
    return f"{value[:3]}***{value[-3:]}"


def create_access_token(user: CurrentUser, expires_minutes: int = 480) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user.user_id,
        "email": user.email,
        "name": user.display_name,
        "role": user.role.value,
        "tid": user.tenant_id,
        "auth_mode": user.auth_mode,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=expires_minutes)).timestamp()),
    }
    return jwt.encode(payload, settings.AAIOP_SECRET_KEY, algorithm="HS256")


def _role_permissions(role: Role) -> list[str]:
    read_all = [
        "read:portfolio",
        "read:applications",
        "read:connections",
        "read:discovery",
        "read:topology",
        "read:dashboards",
        "read:monitoring",
        "read:sre",
        "read:databases",
        "read:security",
        "read:cost",
        "read:certificates",
        "read:alerts",
        "read:automation",
        "read:drift",
        "read:changes",
        "read:assistant",
        "read:reports",
        "read:audit",
        "read:details",
    ]
    if role in {Role.END_USER, Role.READ_ONLY_VIEWER}:
        return read_all
    if role == Role.SECURITY_ENGINEER:
        return read_all + ["write:incidents"]
    if role == Role.SRE_ENGINEER:
        return read_all + ["write:dashboards", "write:sre", "write:alerts", "write:incidents"]
    if role == Role.APPLICATION_OWNER:
        return read_all + ["write:applications", "write:mappings", "write:dashboards", "write:sre"]
    if role == Role.AZURE_ADMIN:
        return read_all + ["write:connections", "write:discovery", "write:applications", "write:mappings", "write:dashboards", "admin:access"]
    return read_all + ["*"]


DEFAULT_DEMO_TENANT_UUID = "11111111-1111-4111-8111-111111111111"


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    x_aaiop_role: Optional[str] = Header(default=None),
    x_aaiop_tenant_id: Optional[str] = Header(default=None),
    x_aaiop_user_email: Optional[str] = Header(default=None),
) -> CurrentUser:
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        try:
            decoded = jwt.decode(token, settings.AAIOP_SECRET_KEY, algorithms=["HS256"])
            role = Role(decoded.get("role", Role.PLATFORM_ADMIN.value))
            return CurrentUser(
                user_id=decoded["sub"],
                email=decoded.get("email", "architect@contoso.onmicrosoft.com"),
                display_name=decoded.get("name", "Cloud Architect"),
                role=role,
                tenant_id=decoded.get("tid", DEFAULT_DEMO_TENANT_UUID),
                auth_mode=decoded.get("auth_mode", "jwt"),
                permissions=_role_permissions(role),
            )
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid authentication token: {exc}",
            )

    # Local interactive workspace fallback with explicit role switching support for RBAC verification
    selected_role = Role.PLATFORM_ADMIN
    if x_aaiop_role:
        try:
            selected_role = Role(x_aaiop_role)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported RBAC role header")

    tenant_id = x_aaiop_tenant_id or DEFAULT_DEMO_TENANT_UUID
    user_email = (x_aaiop_user_email or "").strip() or (
        "enduser@contoso.onmicrosoft.com"
        if selected_role in {Role.END_USER, Role.READ_ONLY_VIEWER}
        else "architect@contoso.onmicrosoft.com"
    )
    display_name = (
        "End User"
        if selected_role == Role.END_USER
        else "Read-only Viewer"
        if selected_role == Role.READ_ONLY_VIEWER
        else f"{selected_role.value}"
        if selected_role != Role.PLATFORM_ADMIN
        else "Principal Cloud Architect"
    )
    return CurrentUser(
        user_id=f"usr-{selected_role.name.lower()}",
        email=user_email,
        display_name=display_name,
        role=selected_role,
        tenant_id=tenant_id,
        auth_mode="entra_local_session",
        permissions=_role_permissions(selected_role),
    )


def require_roles(allowed: Iterable[Role]):
    allowed_set = set(allowed)

    def _checker(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if user.role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{user.role.value}' lacks permission for this operation",
            )
        return user

    return _checker


def parse_uuid(value: str, field_name: str = "id") -> UUID:
    try:
        return UUID(str(value))
    except ValueError:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Invalid UUID for {field_name}")


def record_audit_log(
    db: Session,
    *,
    tenant_id: UUID,
    actor_email: str,
    actor_role: str,
    action: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    details: Optional[dict] = None,
    status_text: str = "success",
):
    from app.models.entities import AuditLog

    entry = AuditLog(
        tenant_id=tenant_id,
        actor_email=actor_email,
        actor_role=actor_role,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        details=details or {},
        status=status_text,
    )
    db.add(entry)
    db.flush()
