from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import CurrentUser, Role, create_access_token, get_current_user
from app.models.entities import Tenant

router = APIRouter(prefix="/auth", tags=["Authentication"])


class SessionTokenRequest(BaseModel):
    role: Role = Role.PLATFORM_ADMIN
    email: str = "architect@contoso.onmicrosoft.com"
    display_name: str = "Principal Cloud Architect"
    tenant_id: str | None = None


@router.get("/me")
def get_me(user: CurrentUser = Depends(get_current_user)):
    return {
        "user_id": user.user_id,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role.value,
        "tenant_id": user.tenant_id,
        "auth_mode": user.auth_mode,
        "permissions": user.permissions,
        "available_roles": [r.value for r in Role],
    }


@router.post("/session")
def issue_session_token(
    payload: SessionTokenRequest,
    db: Session = Depends(get_db),
    current: CurrentUser = Depends(get_current_user),
):
    tid = payload.tenant_id or current.tenant_id
    tenant = db.query(Tenant).filter(Tenant.id == tid).first() if len(tid) == 36 else None
    effective_tid = str(tenant.id) if tenant else current.tenant_id
    new_user = CurrentUser(
        user_id=f"usr-{payload.role.name.lower()}",
        email=payload.email,
        display_name=payload.display_name,
        role=payload.role,
        tenant_id=effective_tid,
        auth_mode="jwt",
    )
    token = create_access_token(new_user)
    return {"access_token": token, "token_type": "bearer", "user": new_user.model_dump()}
