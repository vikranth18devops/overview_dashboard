import copy
import uuid
from typing import Any, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.security import Role
from app.models.entities import PlatformPreference

TAB_ACCESS_PREF_KEY = "tab_access_policy"

TAB_CATALOG: list[dict[str, str]] = [
    {"key": "global_dashboard", "route": "/", "label": "Global Dashboard", "group": "Overview & Apps", "description": "Global KPIs, estate summary, and owner insights"},
    {"key": "portfolio", "route": "/portfolio", "label": "Application Portfolio", "group": "Overview & Apps", "description": "Onboarded applications list and health details"},
    {"key": "onboarding", "route": "/onboarding", "label": "Application Onboarding", "group": "Overview & Apps", "description": "Multi-step Azure onboarding wizard"},
    {"key": "connections", "route": "/connections", "label": "Azure Connections", "group": "Azure & Inventory", "description": "Entra ID / Service Principal tenant setup"},
    {"key": "subscriptions", "route": "/subscriptions", "label": "Subscriptions", "group": "Azure & Inventory", "description": "Enable or disable subscriptions and resource groups"},
    {"key": "discovery", "route": "/discovery", "label": "Resource Discovery", "group": "Azure & Inventory", "description": "Resource Graph discovery jobs and inventory"},
    {"key": "mapping", "route": "/mapping", "label": "Resource Mapping", "group": "Azure & Inventory", "description": "Application component mapping suggestions"},
    {"key": "topology", "route": "/topology", "label": "Architecture & Dependencies", "group": "Azure & Inventory", "description": "2/3/Multi-tier topology map, data flows & errors"},
    {"key": "dashboards", "route": "/dashboards", "label": "Observability Dashboards", "group": "Observability", "description": "Grafana-style customizable dashboards & telemetry"},
    {"key": "infrastructure", "route": "/infrastructure", "label": "Infrastructure Monitoring", "group": "Observability", "description": "VM, App Service, AKS metrics, logs & fixes"},
    {"key": "sre", "route": "/sre", "label": "SRE Management", "group": "Observability", "description": "SLI, SLO, error budgets, and reliability details"},
    {"key": "databases", "route": "/databases", "label": "Database Intelligence", "group": "Observability", "description": "Azure SQL, Postgres, MySQL & Cosmos performance"},
    {"key": "security", "route": "/security", "label": "Security & Compliance", "group": "Governance & FinOps", "description": "Defender findings, exposure & compliance status"},
    {"key": "cost", "route": "/cost", "label": "Cost Intelligence", "group": "Governance & FinOps", "description": "FinOps spending trends, budgets & optimizations"},
    {"key": "certificates", "route": "/certificates", "label": "Certificate Management", "group": "Governance & FinOps", "description": "Key Vault & TLS certificate expiry tracking"},
    {"key": "alerts", "route": "/alerts", "label": "Alerts & Incidents", "group": "Operations", "description": "Active alerts, incidents & operational advisories"},
    {"key": "automation", "route": "/automation", "label": "Ansible Fleet Automation", "group": "Operations", "description": "Linux & Windows tool installation & CSV fleet sync"},
    {"key": "drift", "route": "/drift", "label": "Configuration Drift", "group": "Operations", "description": "Baseline snapshots & unexpected config changes"},
    {"key": "changes", "route": "/changes", "label": "Change Intelligence", "group": "Operations", "description": "Azure Activity Log & change timeline"},
    {"key": "assistant", "route": "/assistant", "label": "AI Application Assistant", "group": "Intelligence & System", "description": "Natural-language queries over live estate data"},
    {"key": "reports", "route": "/reports", "label": "Reports", "group": "Intelligence & System", "description": "Executive reliability, cost & security reports"},
    {"key": "audit", "route": "/audit", "label": "Audit Logs", "group": "Intelligence & System", "description": "RBAC and platform change audit trail"},
    {"key": "settings", "route": "/settings", "label": "Platform Settings", "group": "Intelligence & System", "description": "Mock data toggle, UI theme & notification channels"},
    {"key": "admin_access", "route": "/admin/access", "label": "Admin Access Control", "group": "Intelligence & System", "description": "Manage end-user permissions & visible tabs"},
]

ALL_TAB_KEYS = [t["key"] for t in TAB_CATALOG]

DEFAULT_DETAIL_PERMISSIONS: dict[str, bool] = {
    "view_all_details": True,
    "view_logs_telemetry": True,
    "view_security_compliance": True,
    "view_cost_finops": True,
    "view_certificates": True,
    "use_ai_assistant": True,
    "export_reports": True,
}

END_USER_DEFAULT_TABS = [
    "global_dashboard",
    "portfolio",
    "topology",
    "dashboards",
    "infrastructure",
    "databases",
    "sre",
    "alerts",
    "reports",
    "assistant",
]


def _default_role_policies() -> dict[str, dict[str, Any]]:
    policies: dict[str, dict[str, Any]] = {}
    for role in Role:
        if role in {Role.PLATFORM_ADMIN, Role.AZURE_ADMIN}:
            tabs = list(ALL_TAB_KEYS)
            desc = "Full administrative visibility across all platform modules and access control."
        elif role == Role.END_USER:
            tabs = list(END_USER_DEFAULT_TABS)
            desc = "Standard end-user profile with full detail read access restricted to admin-enabled tabs."
        elif role == Role.READ_ONLY_VIEWER:
            tabs = [k for k in ALL_TAB_KEYS if k not in {"admin_access", "settings", "automation", "connections", "onboarding", "mapping"}]
            desc = "Read-only observer profile for application health, dashboards, FinOps, and compliance."
        elif role == Role.SECURITY_ENGINEER:
            tabs = [k for k in ALL_TAB_KEYS if k not in {"admin_access"}]
            desc = "Security, Defender compliance, certificates, drift, and topology visibility."
        elif role == Role.SRE_ENGINEER:
            tabs = [k for k in ALL_TAB_KEYS if k not in {"admin_access"}]
            desc = "Reliability, dashboards, infrastructure logs, alerts, and drift visibility."
        else:
            tabs = [k for k in ALL_TAB_KEYS if k not in {"admin_access"}]
            desc = "Application portfolio, onboarding, mapping, and observability management."

        policies[role.value] = {
            "enabled_tabs": tabs,
            "detail_permissions": copy.deepcopy(DEFAULT_DETAIL_PERMISSIONS),
            "description": desc,
        }
    return policies


def _default_managed_users() -> list[dict[str, Any]]:
    return [
        {
            "id": "u-enduser-primary",
            "display_name": "Maya Lin (Business End User)",
            "email": "maya.lin@contoso.onmicrosoft.com",
            "role": Role.END_USER.value,
            "is_active": True,
            "view_all_details": True,
            "use_custom_tabs": False,
            "enabled_tabs": list(END_USER_DEFAULT_TABS),
            "department": "Digital Commerce",
        },
        {
            "id": "u-enduser-exec",
            "display_name": "Liam Patel (Product Stakeholder)",
            "email": "liam.patel@contoso.onmicrosoft.com",
            "role": Role.READ_ONLY_VIEWER.value,
            "is_active": True,
            "view_all_details": True,
            "use_custom_tabs": True,
            "enabled_tabs": ["global_dashboard", "portfolio", "topology", "cost", "reports"],
            "department": "Finance & Product",
        },
        {
            "id": "u-enduser-ops",
            "display_name": "Nora Chen (L1 Support Analyst)",
            "email": "nora.chen@contoso.onmicrosoft.com",
            "role": Role.END_USER.value,
            "is_active": True,
            "view_all_details": True,
            "use_custom_tabs": True,
            "enabled_tabs": ["global_dashboard", "portfolio", "topology", "infrastructure", "alerts", "certificates", "assistant"],
            "department": "Cloud Operations",
        },
    ]


def _normalize_policy(raw: Optional[dict[str, Any]]) -> dict[str, Any]:
    defaults = _default_role_policies()
    raw_roles = (raw or {}).get("roles") or {}
    merged_roles: dict[str, dict[str, Any]] = {}
    valid_keys = set(ALL_TAB_KEYS)

    for role in Role:
        r_name = role.value
        base = defaults[r_name]
        saved = raw_roles.get(r_name) or {}
        saved_tabs = saved.get("enabled_tabs")
        if isinstance(saved_tabs, list):
            tabs = [k for k in saved_tabs if k in valid_keys]
        else:
            tabs = list(base["enabled_tabs"])

        if role in {Role.PLATFORM_ADMIN, Role.AZURE_ADMIN} and "admin_access" not in tabs:
            tabs.append("admin_access")
        if not tabs:
            tabs = ["global_dashboard"]

        saved_perms = saved.get("detail_permissions") or {}
        merged_perms = {
            k: bool(saved_perms.get(k, default_val))
            for k, default_val in DEFAULT_DETAIL_PERMISSIONS.items()
        }
        merged_roles[r_name] = {
            "enabled_tabs": tabs,
            "detail_permissions": merged_perms,
            "description": saved.get("description") or base["description"],
        }

    saved_users = (raw or {}).get("users")
    if isinstance(saved_users, list):
        users = []
        for u in saved_users:
            if not isinstance(u, dict) or not u.get("email"):
                continue
            u_role = u.get("role") if u.get("role") in {r.value for r in Role} else Role.END_USER.value
            u_tabs = [k for k in (u.get("enabled_tabs") or END_USER_DEFAULT_TABS) if k in valid_keys]
            if not u_tabs:
                u_tabs = ["global_dashboard"]
            users.append({
                "id": str(u.get("id") or uuid.uuid4()),
                "display_name": str(u.get("display_name") or u["email"].split("@")[0]),
                "email": str(u["email"]).strip().lower(),
                "role": u_role,
                "is_active": bool(u.get("is_active", True)),
                "view_all_details": bool(u.get("view_all_details", True)),
                "use_custom_tabs": bool(u.get("use_custom_tabs", False)),
                "enabled_tabs": u_tabs,
                "department": str(u.get("department") or "General"),
            })
    else:
        users = _default_managed_users()

    return {"roles": merged_roles, "users": users}


def get_tab_access_policy(db: Session, tenant_id: UUID) -> dict[str, Any]:
    pref = (
        db.query(PlatformPreference)
        .filter(PlatformPreference.tenant_id == tenant_id, PlatformPreference.key == TAB_ACCESS_PREF_KEY)
        .first()
    )
    policy = _normalize_policy(pref.value if pref else None)
    return {
        "catalog": TAB_CATALOG,
        "roles": policy["roles"],
        "users": policy["users"],
    }


def save_tab_access_policy(db: Session, tenant_id: UUID, policy: dict[str, Any]) -> dict[str, Any]:
    normalized = _normalize_policy(policy)
    pref = (
        db.query(PlatformPreference)
        .filter(PlatformPreference.tenant_id == tenant_id, PlatformPreference.key == TAB_ACCESS_PREF_KEY)
        .first()
    )
    if pref is None:
        pref = PlatformPreference(
            tenant_id=tenant_id,
            key=TAB_ACCESS_PREF_KEY,
            value=normalized,
        )
        db.add(pref)
    else:
        pref.value = normalized
    db.flush()
    return {
        "catalog": TAB_CATALOG,
        "roles": normalized["roles"],
        "users": normalized["users"],
    }


def resolve_effective_access(
    db: Session,
    tenant_id: UUID,
    role_name: str,
    user_email: Optional[str] = None,
) -> dict[str, Any]:
    policy = get_tab_access_policy(db, tenant_id)
    role_cfg = policy["roles"].get(role_name) or policy["roles"][Role.END_USER.value]
    enabled_tabs = list(role_cfg["enabled_tabs"])
    detail_perms = dict(role_cfg["detail_permissions"])

    matched_user = None
    if user_email:
        email_norm = user_email.strip().lower()
        for u in policy["users"]:
            if u["email"] == email_norm:
                matched_user = u
                break

    if matched_user:
        if not matched_user["is_active"]:
            enabled_tabs = []
            detail_perms = {k: False for k in DEFAULT_DETAIL_PERMISSIONS}
        else:
            if matched_user.get("use_custom_tabs"):
                enabled_tabs = list(matched_user["enabled_tabs"])
            else:
                u_role_cfg = policy["roles"].get(matched_user["role"])
                if u_role_cfg:
                    enabled_tabs = list(u_role_cfg["enabled_tabs"])
                    detail_perms = dict(u_role_cfg["detail_permissions"])
            detail_perms["view_all_details"] = bool(matched_user.get("view_all_details", True))

    return {
        "enabled_tabs": enabled_tabs,
        "detail_permissions": detail_perms,
        "matched_user": matched_user,
    }
