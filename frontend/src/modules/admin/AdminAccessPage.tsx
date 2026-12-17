import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Eye,
  KeyRound,
  Lock,
  LogIn,
  Plus,
  Search,
  Shield,
  Sliders,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useApp } from "../../contexts/AppContext";
import { api } from "../../services/api";
import { KpiTile, PageHeader, StatusBadge } from "../../components/ui/Primitives";
import type { ManagedEndUser, TabAccessPolicyResponse, TabCatalogItem } from "../../types";

const DETAIL_PERMISSION_LABELS: Array<{ key: string; label: string; desc: string }> = [
  { key: "view_all_details", label: "View All Resource & Application Details", desc: "Grants full read-only detail inspection across every enabled tab" },
  { key: "view_logs_telemetry", label: "Infrastructure Telemetry & Log Details", desc: "Inspect VM/App/AKS metrics, error traces, recommendations, and fixes" },
  { key: "view_security_compliance", label: "Security & Defender Findings", desc: "View vulnerability severity, exposure details, and remediation steps" },
  { key: "view_cost_finops", label: "FinOps Cost & Budget Breakdown", desc: "View subscription, application, and shared allocation spend" },
  { key: "view_certificates", label: "Certificate Expiry & Key Vault Metadata", desc: "View TLS expiry warnings without private key access" },
  { key: "use_ai_assistant", label: "AI Application Assistant Queries", desc: "Ask live natural-language questions over permitted scopes" },
  { key: "export_reports", label: "Reports & Compliance Export", desc: "Download reliability, cost, and advisory summaries" },
];

const END_USER_ESSENTIAL_TABS = [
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
];

const ARCH_HEALTH_ONLY_TABS = [
  "global_dashboard",
  "portfolio",
  "topology",
  "infrastructure",
  "alerts",
  "certificates",
];

export function AdminAccessPage() {
  const { tenantId, role, setRole, setUserEmail, userEmail, refreshAccessSession } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const isAdmin = role === "Platform Administrator" || role === "Azure Administrator";

  const policyQuery = useQuery({
    queryKey: ["tab-access-policy", tenantId],
    queryFn: () => api.get<TabAccessPolicyResponse>("/settings/tab-access"),
  });

  const [selectedRole, setSelectedRole] = useState<string>("End User");
  const [draftTabs, setDraftTabs] = useState<string[]>([]);
  const [draftPerms, setDraftPerms] = useState<Record<string, boolean>>({});
  const [tabSearch, setTabSearch] = useState("");
  const [savingRole, setSavingRole] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [userSearch, setUserSearch] = useState("");
  const [userPage, setUserPage] = useState(1);
  const pageSize = 5;

  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<ManagedEndUser>({
    id: "",
    display_name: "",
    email: "",
    role: "End User",
    is_active: true,
    view_all_details: true,
    use_custom_tabs: false,
    enabled_tabs: [...END_USER_ESSENTIAL_TABS],
    department: "Engineering",
  });

  const catalog = policyQuery.data?.catalog || [];
  const rolesMap = policyQuery.data?.roles || {};
  const managedUsers = policyQuery.data?.users || [];
  const roleNames = Object.keys(rolesMap);

  useEffect(() => {
    const cfg = rolesMap[selectedRole];
    if (cfg) {
      setDraftTabs(cfg.enabled_tabs);
      setDraftPerms(cfg.detail_permissions || {});
    }
  }, [selectedRole, policyQuery.data]);

  const groupedCatalog = useMemo(() => {
    const q = tabSearch.trim().toLowerCase();
    const groups: Record<string, TabCatalogItem[]> = {};
    catalog.forEach((item) => {
      if (
        q &&
        !item.label.toLowerCase().includes(q) &&
        !item.group.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return;
      }
      if (!groups[item.group]) groups[item.group] = [];
      groups[item.group].push(item);
    });
    return Object.entries(groups);
  }, [catalog, tabSearch]);

  const savedRoleCfg = rolesMap[selectedRole];
  const hasUnsavedChanges = useMemo(() => {
    if (!savedRoleCfg) return false;
    const savedSet = new Set(savedRoleCfg.enabled_tabs);
    const draftSet = new Set(draftTabs);
    if (savedSet.size !== draftSet.size) return true;
    for (const k of draftSet) {
      if (!savedSet.has(k)) return true;
    }
    const permKeys = Object.keys(draftPerms);
    for (const pk of permKeys) {
      if (Boolean(draftPerms[pk]) !== Boolean(savedRoleCfg.detail_permissions?.[pk])) return true;
    }
    return false;
  }, [savedRoleCfg, draftTabs, draftPerms]);

  const toggleTab = (tabKey: string) => {
    if ((selectedRole === "Platform Administrator" || selectedRole === "Azure Administrator") && tabKey === "admin_access") {
      return;
    }
    setDraftTabs((prev) => (prev.includes(tabKey) ? prev.filter((k) => k !== tabKey) : [...prev, tabKey]));
  };

  const setGroupEnabled = (items: TabCatalogItem[], enable: boolean) => {
    const keys = items.map((i) => i.key);
    setDraftTabs((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => {
        if (!enable && (selectedRole === "Platform Administrator" || selectedRole === "Azure Administrator") && k === "admin_access") {
          return;
        }
        if (enable) next.add(k);
        else next.delete(k);
      });
      if (next.size === 0) next.add("global_dashboard");
      return Array.from(next);
    });
  };

  const applyPreset = (preset: "all" | "essential" | "arch_ops" | "dashboard_only") => {
    const isAdminRole = selectedRole === "Platform Administrator" || selectedRole === "Azure Administrator";
    let next: string[];
    if (preset === "all") {
      next = catalog.map((c) => c.key);
    } else if (preset === "essential") {
      next = [...END_USER_ESSENTIAL_TABS];
    } else if (preset === "arch_ops") {
      next = [...ARCH_HEALTH_ONLY_TABS];
    } else {
      next = ["global_dashboard"];
    }
    if (isAdminRole && !next.includes("admin_access")) next.push("admin_access");
    setDraftTabs(next);
  };

  const handleSaveRolePolicy = async () => {
    setSavingRole(true);
    setErrorMsg(null);
    setSaveBanner(null);
    try {
      await api.put("/settings/tab-access/role", {
        role: selectedRole,
        enabled_tabs: draftTabs.length > 0 ? draftTabs : ["global_dashboard"],
        detail_permissions: draftPerms,
      });
      await queryClient.invalidateQueries({ queryKey: ["tab-access-policy"] });
      await refreshAccessSession();
      setSaveBanner(`Saved ${draftTabs.length} visible tabs and detail permissions for '${selectedRole}'.`);
      window.setTimeout(() => setSaveBanner(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save role tab policy");
    } finally {
      setSavingRole(false);
    }
  };

  const handleSaveManagedUser = async () => {
    setErrorMsg(null);
    try {
      await api.post("/settings/tab-access/users", editingUser);
      setUserModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["tab-access-policy"] });
      await refreshAccessSession();
      setSaveBanner(`Saved end-user access policy for ${editingUser.email}.`);
      window.setTimeout(() => setSaveBanner(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save user");
    }
  };

  const handleToggleUserStatus = async (u: ManagedEndUser, field: "is_active" | "view_all_details") => {
    setErrorMsg(null);
    try {
      await api.post("/settings/tab-access/users", {
        ...u,
        [field]: !u[field],
      });
      await queryClient.invalidateQueries({ queryKey: ["tab-access-policy"] });
      await refreshAccessSession();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update user");
    }
  };

  const handleDeleteUser = async (userId: string) => {
    setErrorMsg(null);
    try {
      await api.delete(`/settings/tab-access/users/${userId}`);
      await queryClient.invalidateQueries({ queryKey: ["tab-access-policy"] });
      await refreshAccessSession();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete user");
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return managedUsers.filter(
      (u) =>
        !q ||
        u.display_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [managedUsers, userSearch]);

  const totalUserPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const pagedUsers = filteredUsers.slice((userPage - 1) * pageSize, userPage * pageSize);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Admin Access Control & Tab Visibility"
        subtitle="Enable or disable navigation tabs per role or end user while granting read-only permissions to view complete resource, telemetry, and error details."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/login")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
              title="Open Login page to sign in with an End User account"
            >
              <LogIn className="h-3.5 w-3.5" />
              Test End-User Login
            </button>
            <button
              type="button"
              onClick={() => {
                setRole(selectedRole);
                setUserEmail("");
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
              title="Switch active session to preview selected role sidebar"
            >
              <Eye className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Preview as {selectedRole}
            </button>
            <button
              type="button"
              disabled={!isAdmin || savingRole || !hasUnsavedChanges}
              onClick={handleSaveRolePolicy}
              className="aaiop-btn-primary h-8 px-3.5 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {savingRole ? "Saving..." : "Save Tab Policy"}
            </button>
          </div>
        }
      />

      {!isAdmin && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-semibold">
              <Lock className="h-4 w-4" />
              You are currently previewing as "{role}". Admin modifications require Platform Administrator or Azure Administrator role.
            </span>
            <button
              type="button"
              onClick={() => {
                setRole("Platform Administrator");
                setUserEmail("");
              }}
              className="rounded-md bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
            >
              Switch Back to Platform Administrator
            </button>
          </div>
        </div>
      )}

      {saveBanner && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {saveBanner}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Total Portal Tabs" value={catalog.length} hint="All modular routes" icon={<Sliders className="h-4 w-4" />} />
        <KpiTile
          label={`${selectedRole} Visible Tabs`}
          value={`${draftTabs.length} / ${catalog.length}`}
          hint="Only these tabs appear in menu"
          tone="accent"
          icon={<Eye className="h-4 w-4" />}
        />
        <KpiTile
          label="View All Details"
          value={draftPerms.view_all_details ? "Granted" : "Restricted"}
          hint="Full detail read access on enabled tabs"
          tone={draftPerms.view_all_details ? "good" : "warn"}
          icon={<Shield className="h-4 w-4" />}
        />
        <KpiTile
          label="Managed End Users"
          value={managedUsers.filter((u) => u.is_active).length}
          hint={`${managedUsers.length} total accounts configured`}
          icon={<Users className="h-4 w-4" />}
        />
      </div>

      {/* Role Selector Strip */}
      <div className="aaiop-card p-4 text-xs">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">1. Select Role Profile to Configure</h3>
            <p className="text-[var(--text-muted)]">Choose a role (such as End User or Read-only Viewer) to control which tabs they can see.</p>
          </div>
          {hasUnsavedChanges && (
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              Unsaved changes
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {roleNames.map((rName) => {
            const count = rolesMap[rName]?.enabled_tabs?.length || 0;
            const active = selectedRole === rName;
            return (
              <button
                key={rName}
                type="button"
                onClick={() => setSelectedRole(rName)}
                className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-all ${
                  active
                    ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent-primary)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="truncate font-semibold text-[var(--text-primary)]">{rName}</span>
                  {rName === "End User" && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                      END USER
                    </span>
                  )}
                </div>
                <span className="mt-1 text-[11px] text-[var(--text-muted)]">
                  {count} / {catalog.length} tabs visible
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split: Granular Detail Permissions + Interactive Tab Switches */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Left: Required Read-Only Detail Permissions */}
        <div className="aaiop-card p-4 text-xs">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">2. Detail View Permissions</h3>
              <p className="text-[var(--text-muted)]">Required read permissions so users can view all details inside enabled tabs.</p>
            </div>
            <KeyRound className="h-4 w-4 text-[var(--accent-primary)]" />
          </div>
          <div className="space-y-2.5">
            {DETAIL_PERMISSION_LABELS.map((perm) => {
              const checked = Boolean(draftPerms[perm.key]);
              return (
                <div
                  key={perm.key}
                  className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 p-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-primary)]">{perm.label}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{perm.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    disabled={!isAdmin}
                    onClick={() => setDraftPerms((prev) => ({ ...prev, [perm.key]: !checked }))}
                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                      checked ? "bg-[var(--accent-solid)]" : "bg-slate-400 dark:bg-slate-600"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        checked ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Enable/Disable Navigation Tabs */}
        <div className="aaiop-card p-4 text-xs xl:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">3. Enable / Disable Visible Tabs for {selectedRole}</h3>
              <p className="text-[var(--text-muted)]">Disabled tabs are hidden from navigation and guarded against direct URL access.</p>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={tabSearch}
                onChange={(e) => setTabSearch(e.target.value)}
                placeholder="Filter tabs..."
                className="aaiop-input h-8 w-44 pl-8 pr-2 text-xs"
              />
            </div>
          </div>

          {/* Presets */}
          <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] pb-3">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Quick Presets:</span>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => applyPreset("all")}
              className="rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              Enable All Tabs
            </button>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => applyPreset("essential")}
              className="rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              End-User Essential ({END_USER_ESSENTIAL_TABS.length})
            </button>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => applyPreset("arch_ops")}
              className="rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              Architecture & Health Only ({ARCH_HEALTH_ONLY_TABS.length})
            </button>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => applyPreset("dashboard_only")}
              className="rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              Global Dashboard Only
            </button>
          </div>

          <div className="space-y-4">
            {groupedCatalog.map(([groupName, items]) => {
              const groupEnabledCount = items.filter((i) => draftTabs.includes(i.key)).length;
              return (
                <div key={groupName} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35 p-3">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[var(--accent-primary)]">{groupName}</span>
                      <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                        {groupEnabledCount} / {items.length} enabled
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => setGroupEnabled(items, true)}
                        className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 hover:border-[var(--accent-primary)] disabled:opacity-50"
                      >
                        Enable All
                      </button>
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => setGroupEnabled(items, false)}
                        className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 hover:border-rose-500 disabled:opacity-50"
                      >
                        Disable All
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {items.map((tab) => {
                      const enabled = draftTabs.includes(tab.key);
                      const lockedAdmin =
                        (selectedRole === "Platform Administrator" || selectedRole === "Azure Administrator") &&
                        tab.key === "admin_access";
                      return (
                        <div
                          key={tab.key}
                          className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 transition-colors ${
                            enabled
                              ? "border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 opacity-75"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-[var(--text-primary)]">{tab.label}</span>
                              <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--text-muted)]">
                                {tab.route}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">{tab.description}</div>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`Toggle ${tab.label}`}
                            disabled={!isAdmin || lockedAdmin}
                            onClick={() => toggleTab(tab.key)}
                            title={lockedAdmin ? "Required for Administrator access" : enabled ? "Click to hide tab" : "Click to show tab"}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                              enabled ? "bg-[var(--accent-solid)]" : "bg-slate-400 dark:bg-slate-600"
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                enabled ? "translate-x-4.5" : "translate-x-1"
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Managed End-User Accounts Directory (with Pagination) */}
      <div className="aaiop-card p-4 text-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">4. End-User Access Directory & Custom Overrides</h3>
            <p className="text-[var(--text-muted)]">
              Manage individual end users, grant View All Details read access, or assign custom per-user tab visibility.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  setUserPage(1);
                }}
                placeholder="Search end users..."
                className="aaiop-input h-8 w-44 pl-8 pr-2 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => {
                setEditingUser({
                  id: "",
                  display_name: "",
                  email: "",
                  role: "End User",
                  is_active: true,
                  view_all_details: true,
                  use_custom_tabs: false,
                  enabled_tabs: [...END_USER_ESSENTIAL_TABS],
                  department: "Operations",
                });
                setUserModalOpen(true);
              }}
              className="aaiop-btn-primary h-8 px-3 disabled:opacity-50"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add End User
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[11px] uppercase text-[var(--text-muted)]">
                <th className="py-2 pr-3">User & Email</th>
                <th className="py-2 pr-3">Department</th>
                <th className="py-2 pr-3">Assigned Role</th>
                <th className="py-2 pr-3">Tab Policy</th>
                <th className="py-2 pr-3">View All Details</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedUsers.map((u) => {
                const isPreviewing = userEmail.toLowerCase() === u.email.toLowerCase();
                return (
                  <tr key={u.id} className="border-b border-[var(--border-hairline)]/60">
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-[var(--text-primary)]">{u.display_name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{u.email}</div>
                    </td>
                    <td className="py-2.5 pr-3">{u.department}</td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-primary)]">
                        {u.role}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {u.use_custom_tabs ? (
                        <span className="font-medium text-[var(--text-primary)]">Custom ({u.enabled_tabs.length} tabs)</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">Follows {u.role} ({rolesMap[u.role]?.enabled_tabs?.length || 0})</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => handleToggleUserStatus(u, "view_all_details")}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          u.view_all_details
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {u.view_all_details ? "Full Details ON" : "Summary Only"}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => handleToggleUserStatus(u, "is_active")}
                      >
                        <StatusBadge status={u.is_active ? "Healthy" : "Disabled"} />
                      </button>
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setRole(u.role);
                            setUserEmail(u.email);
                          }}
                          className={`rounded border px-2 py-1 text-[11px] font-medium ${
                            isPreviewing
                              ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                              : "border-[var(--border-hairline)] hover:border-[var(--accent-primary)]"
                          }`}
                        >
                          {isPreviewing ? "Previewing" : "Preview"}
                        </button>
                        <button
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => {
                            setEditingUser({ ...u });
                            setUserModalOpen(true);
                          }}
                          className="rounded border border-[var(--border-hairline)] px-2 py-1 text-[11px] hover:border-[var(--accent-primary)] disabled:opacity-50"
                        >
                          Edit Tabs
                        </button>
                        <button
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => handleDeleteUser(u.id)}
                          className="rounded border border-[var(--border-hairline)] p-1 text-rose-600 hover:border-rose-500 disabled:opacity-50"
                          title="Delete user"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span>
            Showing {(userPage - 1) * pageSize + (pagedUsers.length ? 1 : 0)}-{(userPage - 1) * pageSize + pagedUsers.length} of {filteredUsers.length} users
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={userPage <= 1}
              onClick={() => setUserPage((p) => Math.max(1, p - 1))}
              className="rounded border border-[var(--border-hairline)] px-2.5 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <span>
              Page {userPage} / {totalUserPages}
            </span>
            <button
              type="button"
              disabled={userPage >= totalUserPages}
              onClick={() => setUserPage((p) => Math.min(totalUserPages, p + 1))}
              className="rounded border border-[var(--border-hairline)] px-2.5 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Add / Edit End User Modal */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="aaiop-card max-h-[90vh] w-full max-w-2xl overflow-y-auto p-5 text-xs shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <UserCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                {editingUser.id ? "Edit End-User Access & Visible Tabs" : "Add End User"}
              </div>
              <button onClick={() => setUserModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium">Display Name</label>
                <input
                  value={editingUser.display_name}
                  onChange={(e) => setEditingUser({ ...editingUser, display_name: e.target.value })}
                  placeholder="e.g. Priya Sharma"
                  className="aaiop-input h-8 w-full px-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Email</label>
                <input
                  value={editingUser.email}
                  onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                  placeholder="priya.sharma@contoso.onmicrosoft.com"
                  className="aaiop-input h-8 w-full px-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Role</label>
                <select
                  value={editingUser.role}
                  onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value })}
                  className="aaiop-input h-8 w-full px-2"
                >
                  {roleNames.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Department</label>
                <input
                  value={editingUser.department}
                  onChange={(e) => setEditingUser({ ...editingUser, department: e.target.value })}
                  className="aaiop-input h-8 w-full px-2"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-4 rounded-lg bg-[var(--bg-subtle)] p-3">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={editingUser.view_all_details}
                  onChange={(e) => setEditingUser({ ...editingUser, view_all_details: e.target.checked })}
                />
                Grant Permission to View All Details (Read-Only)
              </label>
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={editingUser.is_active}
                  onChange={(e) => setEditingUser({ ...editingUser, is_active: e.target.checked })}
                />
                Account Active
              </label>
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={editingUser.use_custom_tabs}
                  onChange={(e) => setEditingUser({ ...editingUser, use_custom_tabs: e.target.checked })}
                />
                Override Role with Custom Tab List for This User
              </label>
            </div>

            {editingUser.use_custom_tabs && (
              <div className="mt-3 rounded-lg border border-[var(--border-hairline)] p-3">
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span>Custom Visible Tabs ({editingUser.enabled_tabs.length} selected)</span>
                  <div className="flex gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setEditingUser({ ...editingUser, enabled_tabs: catalog.map((c) => c.key) })}
                      className="text-[var(--accent-primary)] hover:underline"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingUser({ ...editingUser, enabled_tabs: ["global_dashboard"] })}
                      className="text-[var(--text-muted)] hover:underline"
                    >
                      Dashboard Only
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {catalog.map((tab) => {
                    const checked = editingUser.enabled_tabs.includes(tab.key);
                    return (
                      <label
                        key={tab.key}
                        className="flex cursor-pointer items-center gap-2 rounded bg-[var(--bg-subtle)]/60 px-2 py-1.5 hover:bg-[var(--bg-subtle)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? editingUser.enabled_tabs.filter((k) => k !== tab.key)
                              : [...editingUser.enabled_tabs, tab.key];
                            setEditingUser({ ...editingUser, enabled_tabs: next.length ? next : ["global_dashboard"] });
                          }}
                        />
                        <span className="truncate font-medium">{tab.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveManagedUser}
                className="aaiop-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                Save End User
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
