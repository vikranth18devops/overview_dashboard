import base64
import hashlib
import secrets
import threading
import time
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import quote_plus, urlencode

import httpx
import jwt as pyjwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.azure.client import AzureClientFactory
from app.core.config import get_settings
from app.core.database import get_db
from app.core.mock_state import set_mock_data_enabled
from app.core.security import (
    DEFAULT_DEMO_TENANT_UUID,
    CurrentUser,
    Role,
    _role_permissions,
    create_access_token,
    encrypt_secret,
    get_current_user,
    parse_uuid,
    record_audit_log,
)
from app.discovery.engine import run_discovery_job
from app.models.entities import (
    AzureConnection,
    AzureResource,
    ResourceGroup,
    Subscription,
    Tenant,
)
from app.services.tab_access import TAB_CATALOG, get_tab_access_policy, resolve_effective_access

router = APIRouter(prefix="/auth", tags=["Authentication"])
settings = get_settings()


class SessionTokenRequest(BaseModel):
    role: Role = Role.END_USER
    email: str = "enduser@contoso.onmicrosoft.com"
    display_name: str = ""
    tenant_id: str | None = None


@router.get("/login-options")
def get_login_options(
    tenant_id: str | None = None,
    db: Session = Depends(get_db),
):
    tid_str = tenant_id or DEFAULT_DEMO_TENANT_UUID
    tid = parse_uuid(tid_str, "tenant_id")
    policy = get_tab_access_policy(db, tid)

    role_cards = [
        {
            "role": r.value,
            "description": policy["roles"].get(r.value, {}).get("description", ""),
            "enabled_tab_count": len(policy["roles"].get(r.value, {}).get("enabled_tabs", [])),
            "total_tabs": len(TAB_CATALOG),
            "default_email": "architect@contoso.onmicrosoft.com" if r == Role.PLATFORM_ADMIN else f"{r.name.lower()}@contoso.onmicrosoft.com",
        }
        for r in Role
    ]

    users_summary = []
    for u in policy["users"]:
        tabs = (
            u["enabled_tabs"]
            if u.get("use_custom_tabs")
            else policy["roles"].get(u["role"], {}).get("enabled_tabs", [])
        )
        users_summary.append({
            "id": u["id"],
            "display_name": u["display_name"],
            "email": u["email"],
            "role": u["role"],
            "department": u["department"],
            "is_active": u["is_active"],
            "view_all_details": u["view_all_details"],
            "enabled_tab_count": len(tabs),
        })

    return {
        "roles": role_cards,
        "managed_users": users_summary,
        "tenant_id": tid_str,
        "has_env_azure_credentials": settings.has_default_azure_credentials,
    }


@router.get("/me")
def get_me(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    access = resolve_effective_access(db, tid, user.role.value, user.email)
    matched = access.get("matched_user")
    return {
        "user_id": user.user_id,
        "email": user.email,
        "display_name": matched["display_name"] if matched else user.display_name,
        "role": matched["role"] if matched else user.role.value,
        "tenant_id": user.tenant_id,
        "auth_mode": user.auth_mode,
        "permissions": user.permissions,
        "available_roles": [r.value for r in Role],
        "enabled_tabs": access["enabled_tabs"],
        "detail_permissions": access["detail_permissions"],
        "tab_catalog": TAB_CATALOG,
        "is_active": matched["is_active"] if matched else True,
    }


@router.post("/session")
def issue_session_token(
    payload: SessionTokenRequest,
    db: Session = Depends(get_db),
    current: CurrentUser = Depends(get_current_user),
):
    tid_raw = payload.tenant_id or current.tenant_id or DEFAULT_DEMO_TENANT_UUID
    tid = parse_uuid(tid_raw, "tenant_id")
    tenant = db.query(Tenant).filter(Tenant.id == tid).first()
    effective_tid_str = str(tenant.id) if tenant else str(tid)

    email_norm = payload.email.strip().lower()
    policy = get_tab_access_policy(db, tid)
    matched_user = next((u for u in policy["users"] if u["email"].lower() == email_norm), None)

    if matched_user and not matched_user["is_active"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user account has been disabled by an administrator.",
        )

    effective_role = Role(matched_user["role"]) if matched_user else payload.role
    display_name = (
        matched_user["display_name"]
        if matched_user
        else (payload.display_name.strip() or ("Principal Cloud Architect" if effective_role == Role.PLATFORM_ADMIN else f"{effective_role.value}"))
    )

    new_user = CurrentUser(
        user_id=matched_user["id"] if matched_user else f"usr-{effective_role.name.lower()}",
        email=email_norm,
        display_name=display_name,
        role=effective_role,
        tenant_id=effective_tid_str,
        auth_mode="jwt",
        permissions=_role_permissions(effective_role),
    )
    token = create_access_token(new_user)
    access = resolve_effective_access(db, tid, effective_role.value, email_norm)

    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=email_norm,
        actor_role=effective_role.value,
        action="auth.login",
        entity_type="UserSession",
        entity_id=new_user.user_id,
        details={"auth_mode": "jwt", "enabled_tabs": len(access["enabled_tabs"])},
    )
    db.commit()

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "user_id": new_user.user_id,
            "email": new_user.email,
            "display_name": new_user.display_name,
            "role": effective_role.value,
            "tenant_id": effective_tid_str,
            "auth_mode": "jwt",
            "permissions": new_user.permissions,
            "available_roles": [r.value for r in Role],
            "enabled_tabs": access["enabled_tabs"],
            "detail_permissions": access["detail_permissions"],
            "tab_catalog": TAB_CATALOG,
            "is_active": True,
        },
    }


class AzurePortalLoginRequest(BaseModel):
    auth_method: str = "service_principal"  # service_principal | entra_id | portal_token | managed_identity | env_default
    connection_name: str = "Azure Portal Session"
    azure_tenant_id: Optional[str] = None
    client_id: Optional[str] = None
    client_secret: Optional[str] = None
    access_token: Optional[str] = None
    email: Optional[str] = None
    role: Role = Role.PLATFORM_ADMIN
    auto_sync: bool = True


AZURE_PUBLIC_CLIENT_ID = "04b07795-8ddb-461a-bbee-02f9e1bf7b46"
AZURE_ARM_SCOPES = "https://management.azure.com/user_impersonation offline_access openid profile"

_OAUTH_LOCK = threading.Lock()
_OAUTH_PENDING_STATES: dict[str, dict] = {}
_OAUTH_COMPLETED_HANDOFFS: dict[str, dict] = {}


def _prune_oauth_caches(now_ts: float) -> None:
    for cache in (_OAUTH_PENDING_STATES, _OAUTH_COMPLETED_HANDOFFS):
        expired = [k for k, v in cache.items() if v.get("expires_at", 0) < now_ts]
        for k in expired:
            cache.pop(k, None)


def _complete_azure_portal_login(
    db: Session,
    *,
    method: str,
    connection_name: str,
    azure_tid: str,
    client_id: str,
    secret_plain: str,
    email: Optional[str],
    display_name_override: Optional[str],
    role: Role,
    auto_sync: bool,
) -> dict:
    probe_conn = AzureConnection(
        tenant_id=parse_uuid(DEFAULT_DEMO_TENANT_UUID, "tenant_id"),
        name=connection_name or "Azure Portal Session",
        auth_method=method,
        azure_tenant_id=azure_tid,
        client_id=client_id or None,
        encrypted_client_secret=encrypt_secret(secret_plain) if secret_plain else None,
        status="pending_validation",
        is_demo=False,
    )

    try:
        validation = AzureClientFactory.validate_connection(probe_conn)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Azure Portal authentication failed: {exc}",
        ) from exc

    arm_tenants = validation.get("tenants") or []
    matched_tenant = next(
        (t for t in arm_tenants if azure_tid != "auto" and str(t.get("tenant_id", "")).lower() == azure_tid.lower()),
        arm_tenants[0] if arm_tenants else None,
    )
    resolved_azure_tid = (matched_tenant or {}).get("tenant_id") or (azure_tid if azure_tid != "auto" else "azure-live-tenant")
    tenant_name = (matched_tenant or {}).get("display_name") or f"Azure Tenant ({resolved_azure_tid[:8]})"
    default_domain = (matched_tenant or {}).get("default_domain") or "azure.onmicrosoft.com"

    tenant = (
        db.query(Tenant)
        .filter(Tenant.azure_tenant_id == resolved_azure_tid, Tenant.is_demo.is_(False))
        .first()
    )
    if not tenant:
        tenant = Tenant(
            azure_tenant_id=resolved_azure_tid,
            name=tenant_name,
            domain=default_domain,
            is_demo=False,
            is_active=True,
        )
        db.add(tenant)
        db.flush()
    else:
        tenant.name = tenant_name
        tenant.domain = default_domain
        tenant.is_active = True

    set_mock_data_enabled(db, tenant.id, False)

    conn = (
        db.query(AzureConnection)
        .filter(
            AzureConnection.tenant_id == tenant.id,
            AzureConnection.azure_tenant_id == resolved_azure_tid,
            AzureConnection.auth_method == method,
            AzureConnection.is_deleted.is_(False),
        )
        .first()
    )
    if not conn:
        conn = AzureConnection(
            tenant_id=tenant.id,
            name=connection_name or f"Azure Portal ({method})",
            auth_method=method,
            azure_tenant_id=resolved_azure_tid,
            client_id=client_id or None,
            encrypted_client_secret=encrypt_secret(secret_plain) if secret_plain else None,
            status="connected",
            last_validated_at=datetime.now(timezone.utc),
            permissions_scope=validation.get("permissions_scope") or ["Reader"],
            is_demo=False,
        )
        db.add(conn)
        db.flush()
    else:
        conn.name = connection_name or conn.name
        conn.client_id = client_id or conn.client_id
        if secret_plain:
            conn.encrypted_client_secret = encrypt_secret(secret_plain)
        conn.status = "connected"
        conn.last_validated_at = datetime.now(timezone.utc)
        conn.last_error = None
        conn.permissions_scope = validation.get("permissions_scope") or ["Reader"]

    synced_sub_ids: list[str] = []
    for s in validation.get("subscriptions") or []:
        sub_id = s.get("subscription_id")
        if not sub_id:
            continue
        synced_sub_ids.append(sub_id)
        existing_sub = (
            db.query(Subscription)
            .filter(Subscription.tenant_id == tenant.id, Subscription.subscription_id == sub_id)
            .first()
        )
        if not existing_sub:
            db.add(
                Subscription(
                    tenant_id=tenant.id,
                    connection_id=conn.id,
                    subscription_id=sub_id,
                    display_name=s.get("display_name") or sub_id,
                    azure_tenant_id=s.get("tenant_id") or resolved_azure_tid,
                    state=s.get("state") or "Enabled",
                    is_enabled=True,
                    spending_limit=s.get("spending_limit"),
                    tags=s.get("tags") or {},
                    is_demo=False,
                )
            )
        else:
            existing_sub.connection_id = conn.id
            existing_sub.display_name = s.get("display_name") or existing_sub.display_name
            existing_sub.state = s.get("state") or existing_sub.state
            existing_sub.is_enabled = True
    db.flush()

    rg_synced_count = 0
    resources_discovered = 0
    discovery_job_id: Optional[str] = None
    sync_warnings: list[str] = []

    if auto_sync and synced_sub_ids:
        for sub_id in synced_sub_ids[:10]:
            sub_row = (
                db.query(Subscription)
                .filter(Subscription.tenant_id == tenant.id, Subscription.subscription_id == sub_id)
                .first()
            )
            if not sub_row:
                continue
            try:
                live_rgs = AzureClientFactory.list_resource_groups(conn, sub_id)
                for rg in live_rgs:
                    existing_rg = (
                        db.query(ResourceGroup)
                        .filter(
                            ResourceGroup.tenant_id == tenant.id,
                            ResourceGroup.azure_subscription_id == sub_id,
                            ResourceGroup.name == rg["name"],
                        )
                        .first()
                    )
                    if not existing_rg:
                        db.add(
                            ResourceGroup(
                                tenant_id=tenant.id,
                                subscription_id_fk=sub_row.id,
                                azure_subscription_id=sub_id,
                                name=rg["name"],
                                azure_id=rg["azure_id"],
                                location=rg["location"],
                                resource_count=rg.get("resource_count", 0),
                                is_enabled=True,
                                tags=rg.get("tags", {}),
                                is_demo=False,
                            )
                        )
                    rg_synced_count += 1
            except Exception as rg_exc:
                sync_warnings.append(f"Resource groups ({sub_id}): {rg_exc}")
        db.flush()

        try:
            job = run_discovery_job(
                db,
                tenant_id=tenant.id,
                subscription_ids=synced_sub_ids[:10],
                resource_groups=[],
                connection=conn,
            )
            discovery_job_id = str(job.id)
            resources_discovered = job.discovered_resources
            if job.error_message:
                sync_warnings.append(job.error_message)

            rg_rows = db.query(ResourceGroup).filter(ResourceGroup.tenant_id == tenant.id).all()
            for rg_row in rg_rows:
                rg_row.resource_count = (
                    db.query(AzureResource)
                    .filter(
                        AzureResource.tenant_id == tenant.id,
                        AzureResource.subscription_id == rg_row.azure_subscription_id,
                        AzureResource.resource_group == rg_row.name,
                        AzureResource.is_deleted.is_(False),
                    )
                    .count()
                )
        except Exception as disc_exc:
            sync_warnings.append(f"Resource Graph discovery: {disc_exc}")

    email_norm = (email or "").strip().lower() or f"azure-user@{default_domain}"
    policy = get_tab_access_policy(db, tenant.id)
    matched_user = next((u for u in policy["users"] if u["email"].lower() == email_norm), None)
    effective_role = Role(matched_user["role"]) if matched_user else role
    display_name = (
        matched_user["display_name"]
        if matched_user
        else (display_name_override or f"Azure Connected ({effective_role.value})")
    )

    new_user = CurrentUser(
        user_id=matched_user["id"] if matched_user else f"usr-az-{effective_role.name.lower()}",
        email=email_norm,
        display_name=display_name,
        role=effective_role,
        tenant_id=str(tenant.id),
        auth_mode="azure_portal_jwt",
        permissions=_role_permissions(effective_role),
    )
    jwt_token = create_access_token(new_user)
    access = resolve_effective_access(db, tenant.id, effective_role.value, email_norm)

    record_audit_log(
        db,
        tenant_id=tenant.id,
        actor_email=email_norm,
        actor_role=effective_role.value,
        action="auth.azure_portal_login",
        entity_type="Tenant",
        entity_id=str(tenant.id),
        details={
            "auth_method": method,
            "azure_tenant_id": resolved_azure_tid,
            "subscriptions_synced": len(synced_sub_ids),
            "resource_groups_synced": rg_synced_count,
            "resources_discovered": resources_discovered,
        },
    )
    db.commit()

    return {
        "access_token": jwt_token,
        "token_type": "bearer",
        "user": {
            "user_id": new_user.user_id,
            "email": new_user.email,
            "display_name": new_user.display_name,
            "role": effective_role.value,
            "tenant_id": str(tenant.id),
            "auth_mode": "azure_portal_jwt",
            "permissions": new_user.permissions,
            "available_roles": [r.value for r in Role],
            "enabled_tabs": access["enabled_tabs"],
            "detail_permissions": access["detail_permissions"],
            "tab_catalog": TAB_CATALOG,
            "is_active": True,
        },
        "tenant": {
            "id": str(tenant.id),
            "azure_tenant_id": tenant.azure_tenant_id,
            "name": tenant.name,
            "domain": tenant.domain,
            "is_demo": tenant.is_demo,
        },
        "sync_summary": {
            "connection_status": conn.status,
            "subscriptions_synced": len(synced_sub_ids),
            "resource_groups_synced": rg_synced_count,
            "resources_discovered": resources_discovered,
            "discovery_job_id": discovery_job_id,
            "sync_warnings": sync_warnings,
        },
    }


@router.post("/azure-login")
def authenticate_azure_portal(
    payload: AzurePortalLoginRequest,
    db: Session = Depends(get_db),
):
    method = payload.auth_method.strip().lower()
    azure_tid = (payload.azure_tenant_id or "").strip()
    client_id = (payload.client_id or "").strip()
    secret_plain = (payload.client_secret or "").strip()
    portal_token = (payload.access_token or "").strip()

    if method == "env_default":
        if not settings.has_default_azure_credentials:
            raise HTTPException(status_code=400, detail="No default Azure credentials configured in server environment.")
        if settings.AZURE_USE_MANAGED_IDENTITY and not (settings.AZURE_CLIENT_ID and settings.AZURE_CLIENT_SECRET):
            method = "managed_identity"
            azure_tid = settings.AZURE_TENANT_ID or "managed-identity"
            client_id = settings.AZURE_CLIENT_ID
        else:
            method = "service_principal"
            azure_tid = settings.AZURE_TENANT_ID
            client_id = settings.AZURE_CLIENT_ID
            secret_plain = settings.AZURE_CLIENT_SECRET

    if method in ("service_principal", "entra_id"):
        if not azure_tid or not client_id or not secret_plain:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="azure_tenant_id, client_id, and client_secret are required for Service Principal / Entra ID login.",
            )
    elif method == "portal_token":
        if not portal_token:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Azure Portal / ARM access_token is required.",
            )
        secret_plain = portal_token
        if not azure_tid:
            azure_tid = "auto"
    elif method == "managed_identity":
        if not azure_tid:
            azure_tid = settings.AZURE_TENANT_ID or "managed-identity"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported Azure authentication method '{method}'")

    return _complete_azure_portal_login(
        db,
        method=method,
        connection_name=payload.connection_name.strip(),
        azure_tid=azure_tid,
        client_id=client_id,
        secret_plain=secret_plain,
        email=payload.email,
        display_name_override=None,
        role=payload.role,
        auto_sync=payload.auto_sync,
    )


class AzureDeviceStartRequest(BaseModel):
    tenant_id: Optional[str] = None
    client_id: Optional[str] = None


class AzureDevicePollRequest(BaseModel):
    device_code: str
    tenant_id: Optional[str] = None
    client_id: Optional[str] = None
    connection_name: str = "Azure Portal Interactive"
    role: Role = Role.PLATFORM_ADMIN
    auto_sync: bool = True


def _parse_oauth_json(resp: httpx.Response, context_label: str) -> dict:
    try:
        return resp.json()
    except Exception:
        snippet = (resp.text or "").strip()[:240]
        if not snippet and resp.status_code in (400, 403, 502, 503):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    f"{context_label} returned HTTP {resp.status_code} with an empty response. "
                    "Outbound network access to login.microsoftonline.com is blocked in the current process."
                ),
            )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"{context_label} returned non-JSON HTTP {resp.status_code}: {snippet or 'empty body'}",
        )


@router.post("/azure-device/start")
def start_azure_portal_device_login(payload: AzureDeviceStartRequest):
    authority_tenant = (payload.tenant_id or "").strip() or "common"
    client_id = (payload.client_id or "").strip() or AZURE_PUBLIC_CLIENT_ID
    url = f"https://login.microsoftonline.com/{authority_tenant}/oauth2/v2.0/devicecode"
    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(
                url,
                data={
                    "client_id": client_id,
                    "scope": "https://management.azure.com/user_impersonation offline_access openid profile",
                },
            )
            data = _parse_oauth_json(resp, "Microsoft Entra ID (/devicecode)")
            if resp.status_code >= 400:
                raise HTTPException(
                    status_code=resp.status_code,
                    detail=data.get("error_description") or data.get("error") or "Failed to initiate Microsoft Azure login.",
                )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Unable to reach Microsoft Entra ID (login.microsoftonline.com): {exc}",
        ) from exc

    return {
        "device_code": data["device_code"],
        "user_code": data["user_code"],
        "verification_uri": data.get("verification_uri", "https://microsoft.com/devicelogin"),
        "verification_uri_complete": data.get("verification_uri_complete") or data.get("verification_uri", "https://microsoft.com/devicelogin"),
        "portal_url": "https://portal.azure.com/",
        "expires_in": data.get("expires_in", 900),
        "interval": data.get("interval", 5),
        "message": data.get("message", ""),
        "authority_tenant": authority_tenant,
        "client_id": client_id,
    }


def _finalize_entra_token_response(
    db: Session,
    *,
    data: dict,
    authority_tenant: str,
    client_id: str,
    connection_name: str,
    role: Role,
    auto_sync: bool,
) -> dict:
    """Shared completion helper for interactive Entra OAuth2 tokens (PKCE & Device Code)."""
    access_token = data.get("access_token")
    refresh_token = data.get("refresh_token")
    if not access_token:
        raise HTTPException(status_code=401, detail="Microsoft did not return an Azure ARM access token.")

    user_email: Optional[str] = None
    user_name: Optional[str] = None
    token_tid = authority_tenant if authority_tenant not in ("organizations", "common", "consumers") else "auto"
    for jwt_field in (data.get("id_token"), access_token):
        if not jwt_field:
            continue
        try:
            claims = pyjwt.decode(jwt_field, options={"verify_signature": False})
            user_email = user_email or claims.get("preferred_username") or claims.get("upn") or claims.get("email") or claims.get("unique_name")
            user_name = user_name or claims.get("name")
            if claims.get("tid") and token_tid == "auto":
                token_tid = claims["tid"]
        except Exception:
            pass

    if refresh_token and token_tid != "auto":
        try:
            probe = AzureConnection(
                tenant_id=parse_uuid(DEFAULT_DEMO_TENANT_UUID, "tenant_id"),
                name="probe",
                auth_method="portal_token",
                azure_tenant_id=token_tid,
                encrypted_client_secret=encrypt_secret(access_token),
                is_demo=False,
            )
            init_val = AzureClientFactory.validate_connection(probe)
            if not init_val.get("subscriptions") and init_val.get("tenants"):
                for cand in init_val["tenants"]:
                    cand_tid = cand.get("tenant_id")
                    if not cand_tid or cand_tid.lower() == token_tid.lower():
                        continue
                    try:
                        with httpx.Client(timeout=12.0) as client:
                            t_resp = client.post(
                                f"https://login.microsoftonline.com/{cand_tid}/oauth2/v2.0/token",
                                data={
                                    "grant_type": "refresh_token",
                                    "client_id": client_id,
                                    "refresh_token": refresh_token,
                                    "scope": AZURE_ARM_SCOPES,
                                },
                            )
                            t_json = _parse_oauth_json(t_resp, "Microsoft Entra ID (/refresh)")
                            if t_resp.status_code == 200 and t_json.get("access_token"):
                                alt_probe = AzureConnection(
                                    tenant_id=parse_uuid(DEFAULT_DEMO_TENANT_UUID, "tenant_id"),
                                    name="probe-alt",
                                    auth_method="portal_token",
                                    azure_tenant_id=cand_tid,
                                    encrypted_client_secret=encrypt_secret(t_json["access_token"]),
                                    is_demo=False,
                                )
                                alt_val = AzureClientFactory.validate_connection(alt_probe)
                                if alt_val.get("subscriptions"):
                                    access_token = t_json["access_token"]
                                    token_tid = cand_tid
                                    break
                    except Exception:
                        continue
        except Exception:
            pass

    return _complete_azure_portal_login(
        db,
        method="portal_token",
        connection_name=connection_name.strip() or "Azure Portal",
        azure_tid=token_tid,
        client_id=client_id,
        secret_plain=access_token,
        email=user_email,
        display_name_override=user_name,
        role=role,
        auto_sync=auto_sync,
    )


class AzureOAuthStartRequest(BaseModel):
    tenant_id: Optional[str] = None
    login_hint: Optional[str] = None
    frontend_origin: Optional[str] = None


class AzureOAuthExchangeRequest(BaseModel):
    handoff_id: str


@router.post("/azure-oauth/start")
def start_same_tab_azure_oauth(payload: AzureOAuthStartRequest, request: Request):
    """Build a same-tab Microsoft Entra ID Authorization Code + PKCE URL."""
    authority_tenant = (payload.tenant_id or "").strip() or "common"
    client_id = AZURE_PUBLIC_CLIENT_ID

    raw_origin = (payload.frontend_origin or "").strip().rstrip("/")
    frontend_origin = raw_origin if raw_origin.startswith(("http://", "https://")) else "http://127.0.0.1:5173"

    port = request.url.port or 8001
    # Microsoft Entra public client accepts http://localhost[:port] with no subpath.
    redirect_uri = f"http://localhost:{port}"

    code_verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    state = secrets.token_urlsafe(32)

    now_ts = time.time()
    with _OAUTH_LOCK:
        _prune_oauth_caches(now_ts)
        _OAUTH_PENDING_STATES[state] = {
            "code_verifier": code_verifier,
            "authority_tenant": authority_tenant,
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "frontend_origin": frontend_origin,
            "expires_at": now_ts + 600,
        }

    auth_params = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "response_mode": "query",
        "scope": AZURE_ARM_SCOPES,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    hint = (payload.login_hint or "").strip()
    if hint:
        auth_params["login_hint"] = hint
    else:
        auth_params["prompt"] = "select_account"

    authorize_url = f"https://login.microsoftonline.com/{authority_tenant}/oauth2/v2.0/authorize?{urlencode(auth_params)}"
    return {
        "authorize_url": authorize_url,
        "state": state,
        "redirect_uri": redirect_uri,
    }


def handle_azure_oauth_callback(
    db: Session,
    *,
    code: Optional[str],
    state: Optional[str],
    error: Optional[str],
    error_description: Optional[str],
) -> RedirectResponse:
    with _OAUTH_LOCK:
        pending = _OAUTH_PENDING_STATES.pop(state, None) if state else None
        _prune_oauth_caches(time.time())

    frontend_origin = (pending or {}).get("frontend_origin") or "http://127.0.0.1:5173"

    if error:
        msg = error_description or error or "Azure Portal authentication was cancelled."
        return RedirectResponse(url=f"{frontend_origin}/login?az_error={quote_plus(msg)}", status_code=302)

    if not pending or not code:
        return RedirectResponse(
            url=f"{frontend_origin}/login?az_error={quote_plus('Sign-in session expired or missing authorization code. Please try again.')}",
            status_code=302,
        )

    authority_tenant = pending["authority_tenant"]
    client_id = pending["client_id"]
    token_url = f"https://login.microsoftonline.com/{authority_tenant}/oauth2/v2.0/token"

    try:
        with httpx.Client(timeout=20.0) as client:
            resp = client.post(
                token_url,
                data={
                    "client_id": client_id,
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": pending["redirect_uri"],
                    "code_verifier": pending["code_verifier"],
                    "scope": AZURE_ARM_SCOPES,
                },
            )
            data = _parse_oauth_json(resp, "Microsoft Entra ID (/token)")
            if resp.status_code >= 400 or "error" in data:
                msg = data.get("error_description") or data.get("error") or f"Token exchange failed (HTTP {resp.status_code})"
                return RedirectResponse(url=f"{frontend_origin}/login?az_error={quote_plus(msg)}", status_code=302)

        result = _finalize_entra_token_response(
            db,
            data=data,
            authority_tenant=authority_tenant,
            client_id=client_id,
            connection_name="Azure Portal",
            role=Role.PLATFORM_ADMIN,
            auto_sync=True,
        )
    except HTTPException as exc:
        return RedirectResponse(url=f"{frontend_origin}/login?az_error={quote_plus(str(exc.detail))}", status_code=302)
    except Exception as exc:
        return RedirectResponse(url=f"{frontend_origin}/login?az_error={quote_plus(str(exc))}", status_code=302)

    handoff_id = secrets.token_urlsafe(32)
    with _OAUTH_LOCK:
        _OAUTH_COMPLETED_HANDOFFS[handoff_id] = {
            "payload": result,
            "expires_at": time.time() + 300,
        }

    return RedirectResponse(url=f"{frontend_origin}/?az_handoff={quote_plus(handoff_id)}", status_code=302)


@router.post("/azure-oauth/exchange")
def exchange_azure_oauth_handoff(payload: AzureOAuthExchangeRequest):
    with _OAUTH_LOCK:
        _prune_oauth_caches(time.time())
        entry = _OAUTH_COMPLETED_HANDOFFS.pop(payload.handoff_id, None)
    if not entry:
        raise HTTPException(status_code=404, detail="Azure login handoff expired or already consumed. Please sign in again.")
    return entry["payload"]


@router.post("/azure-device/poll")
def poll_azure_portal_device_login(
    payload: AzureDevicePollRequest,
    db: Session = Depends(get_db),
):
    authority_tenant = (payload.tenant_id or "").strip() or "common"
    client_id = (payload.client_id or "").strip() or AZURE_PUBLIC_CLIENT_ID
    url = f"https://login.microsoftonline.com/{authority_tenant}/oauth2/v2.0/token"

    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(
                url,
                data={
                    "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                    "client_id": client_id,
                    "device_code": payload.device_code,
                },
            )
            data = _parse_oauth_json(resp, "Microsoft Entra ID (/token)")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Unable to reach Microsoft Entra ID token endpoint: {exc}",
        ) from exc

    if "error" in data:
        err = data["error"]
        if err in ("authorization_pending", "slow_down"):
            return {"status": "pending", "error": err, "message": "Waiting for Azure Portal sign-in approval..."}
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=data.get("error_description") or f"Azure login failed: {err}",
        )

    result = _finalize_entra_token_response(
        db,
        data=data,
        authority_tenant=authority_tenant,
        client_id=client_id,
        connection_name=payload.connection_name,
        role=payload.role,
        auto_sync=payload.auto_sync,
    )
    return {"status": "authenticated", **result}
