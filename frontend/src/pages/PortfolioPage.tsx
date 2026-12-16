import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  DollarSign,
  Edit3,
  Eye,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  List,
  Network,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { api } from "../services/api";
import { useApp } from "../contexts/AppContext";
import { LogsAndTelemetryPanel } from "../components/common/LogsAndTelemetryPanel";
import { EmptyState, GridLoadingSkeleton, GridUpdatingBadge, KpiTile, PageHeader, StatusBadge } from "../components/ui/Primitives";
import { PaginationBar, usePagination } from "../components/ui/Pagination";
import type { ApplicationSummary, MappingSuggestion } from "../types";

interface AppDetailResponse extends ApplicationSummary {
  environments: Array<{
    id: string;
    name: string;
    subscription_ids: string[];
    resource_group_names: string[];
  }>;
  components: Array<{
    id: string;
    name: string;
    component_type: string;
  }>;
}

export function PortfolioPage() {
  const { tenantId, globalSearch, selectedEnvironment } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [envFilter, setEnvFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"cards" | "table" | "owners">("cards");
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [detailAppId, setDetailAppId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"overview" | "resources" | "governance" | "logs">("overview");
  const [editingOwners, setEditingOwners] = useState(false);
  const [savingOwners, setSavingOwners] = useState(false);
  const [copiedOwner, setCopiedOwner] = useState(false);
  const [ownerForm, setOwnerForm] = useState({
    business_owner: "",
    technical_owner: "",
    support_team: "",
    business_unit: "",
    application_url: "",
    sla_target: 99.9,
    description: "",
  });

  const appsQuery = useQuery({
    queryKey: ["portfolio-apps", tenantId, sortBy],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>(`/applications?include_disabled=true&sort_by=${sortBy}`),
  });

  const detailQuery = useQuery({
    queryKey: ["portfolio-app-detail", detailAppId],
    queryFn: () => api.get<AppDetailResponse>(`/applications/${detailAppId}`),
    enabled: Boolean(detailAppId),
  });

  const detailMappingsQuery = useQuery({
    queryKey: ["portfolio-app-mappings", detailAppId],
    queryFn: () => api.get<{ items: MappingSuggestion[] }>(`/applications/${detailAppId}/mappings`),
    enabled: Boolean(detailAppId),
  });

  const detailAlertsQuery = useQuery({
    queryKey: ["portfolio-app-alerts", detailAppId],
    queryFn: () =>
      api.get<{ items: Array<{ id: string; title: string; severity: string; status: string; source: string }> }>(
        `/alerts?application_id=${detailAppId}`
      ),
    enabled: Boolean(detailAppId),
  });

  const detailSecurityQuery = useQuery({
    queryKey: ["portfolio-app-sec", detailAppId],
    queryFn: () =>
      api.get<{ items: Array<{ id: string; title: string; severity: string; status: string; resource_name?: string }> }>(
        `/security?application_id=${detailAppId}`
      ),
    enabled: Boolean(detailAppId),
  });

  const detailCertsQuery = useQuery({
    queryKey: ["portfolio-app-certs", detailAppId],
    queryFn: () =>
      api.get<{ items: Array<{ id: string; name: string; status: string; days_remaining: number; source: string }> }>(
        `/certificates?application_id=${detailAppId}`
      ),
    enabled: Boolean(detailAppId),
  });

  const detailSreQuery = useQuery({
    queryKey: ["portfolio-app-sre", detailAppId],
    queryFn: () =>
      api.get<{ slos: Array<{ id: string; name: string; target_percentage: number; current_sli_value: number | null; error_budget_remaining_pct: number | null }> }>(
        `/sre?application_id=${detailAppId}`
      ),
    enabled: Boolean(detailAppId),
  });

  const effectiveSearch = (search || globalSearch).trim().toLowerCase();
  const effectiveEnv = envFilter !== "all" ? envFilter : selectedEnvironment;

  const filtered = useMemo(() => {
    return (appsQuery.data?.items || []).filter((a) => {
      if (effectiveEnv !== "all" && a.environment.toLowerCase() !== effectiveEnv.toLowerCase()) return false;
      if (
        effectiveSearch &&
        !a.name.toLowerCase().includes(effectiveSearch) &&
        !a.app_code.toLowerCase().includes(effectiveSearch) &&
        !(a.business_unit || "").toLowerCase().includes(effectiveSearch)
      ) {
        return false;
      }
      return true;
    });
  }, [appsQuery.data, effectiveSearch, effectiveEnv]);

  const appsPagination = usePagination(filtered, 6);
  const detailMappingsPagination = usePagination(detailMappingsQuery.data?.items || [], 6);

  const handleToggleApp = async (app: ApplicationSummary) => {
    setBusyAppId(app.id);
    try {
      await api.put(`/applications/${app.id}/toggle`, { is_enabled: !app.is_enabled });
      await queryClient.invalidateQueries();
    } finally {
      setBusyAppId(null);
    }
  };

  const handleDeleteApp = async (app: ApplicationSummary) => {
    if (!window.confirm(`Delete application "${app.name}"? This archives its portfolio entry and dashboard.`)) return;
    setBusyAppId(app.id);
    try {
      await api.delete(`/applications/${app.id}`);
      if (detailAppId === app.id) setDetailAppId(null);
      await queryClient.invalidateQueries();
    } finally {
      setBusyAppId(null);
    }
  };

  const detailApp = detailQuery.data;

  const startEditingOwners = () => {
    if (!detailApp) return;
    setOwnerForm({
      business_owner: detailApp.business_owner || "",
      technical_owner: detailApp.technical_owner || "",
      support_team: detailApp.support_team || "",
      business_unit: detailApp.business_unit || "",
      application_url: detailApp.application_url || "",
      sla_target: detailApp.sla_target || 99.9,
      description: detailApp.description || "",
    });
    setEditingOwners(true);
  };

  const handleSaveOwners = async () => {
    if (!detailApp) return;
    setSavingOwners(true);
    try {
      await api.put(`/applications/${detailApp.id}`, ownerForm);
      setEditingOwners(false);
      await queryClient.invalidateQueries({ queryKey: ["portfolio-app-detail", detailApp.id] });
      await queryClient.invalidateQueries({ queryKey: ["portfolio-apps"] });
      await queryClient.invalidateQueries({ queryKey: ["applications"] });
    } finally {
      setSavingOwners(false);
    }
  };

  const copyOwnerReference = () => {
    if (!detailApp) return;
    const summary = [
      `Application: ${detailApp.name} (${detailApp.app_code})`,
      `Environment: ${detailApp.environment} | Criticality: ${detailApp.business_criticality} | SLA: ${detailApp.sla_target}%`,
      `Business Owner: ${detailApp.business_owner || "Not specified"}`,
      `Technical Owner: ${detailApp.technical_owner || "Not specified"}`,
      `Support Team: ${detailApp.support_team || "Not specified"}`,
      `Business Unit: ${detailApp.business_unit || "Enterprise"}`,
      `URL: ${detailApp.application_url || "Not specified"}`,
    ].join("\n");
    navigator.clipboard?.writeText(summary);
    setCopiedOwner(true);
    setTimeout(() => setCopiedOwner(false), 1600);
  };

  const totalPortfolioCost = Math.round(filtered.reduce((acc, a) => acc + a.monthly_cost_usd, 0));
  const enabledCount = filtered.filter((a) => a.is_enabled).length;
  const avgSla =
    filtered.length > 0
      ? (filtered.reduce((acc, a) => acc + (a.sla_target || 99.9), 0) / filtered.length).toFixed(2)
      : "—";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Application Portfolio"
        subtitle="Centralized registry of onboarded Azure business applications, owner contacts, health posture, and cost governance."
        actions={
          <div className="flex items-center gap-2">
            <GridUpdatingBadge active={appsQuery.isFetching} label="Refreshing apps..." />
            <button onClick={() => navigate("/onboarding")} className="aaiop-btn-primary">
              <Plus className="h-3.5 w-3.5" />
              <span>Onboard Application</span>
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Registered Applications" value={filtered.length} hint={`${enabledCount} active in scope`} icon={<LayoutGrid className="h-4 w-4" />} tone="accent" spark={[45, 60, 75, 85, 100]} loading={appsQuery.isLoading} />
        <KpiTile label="Open Portfolio Alerts" value={filtered.reduce((s, a) => s + a.active_alerts, 0)} icon={<AlertTriangle className="h-4 w-4" />} tone="warn" spark={[30, 50, 40, 60, 45]} loading={appsQuery.isLoading} />
        <KpiTile label="Average SLA Objective" value={avgSla === "—" ? "—" : `${avgSla}%`} icon={<ShieldCheck className="h-4 w-4" />} tone="good" spark={[88, 92, 95, 97, 99]} loading={appsQuery.isLoading} />
        <KpiTile label="Monthly Cloud Spend" value={`$${totalPortfolioCost.toLocaleString()}`} icon={<DollarSign className="h-4 w-4" />} spark={[55, 62, 68, 74, 80]} loading={appsQuery.isLoading} />
      </div>

      <div className="aaiop-card flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by application name, ID, or business unit..."
            className="aaiop-input h-8 w-full pl-8 pr-3 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={envFilter} onChange={(e) => setEnvFilter(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
            <option value="all">All Environments</option>
            <option value="production">Production</option>
            <option value="staging">Staging</option>
            <option value="development">Development</option>
          </select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
            <option value="name">Sort: Name</option>
            <option value="cost">Sort: Monthly Cost</option>
            <option value="resources">Sort: Resource Count</option>
            <option value="alerts">Sort: Active Alerts</option>
          </select>
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            <button
              onClick={() => setViewMode("cards")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${viewMode === "cards" ? "bg-[var(--bg-surface)] text-indigo-600 shadow-xs dark:text-indigo-400" : "text-[var(--text-muted)]"}`}
              title="Card View"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cards</span>
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${viewMode === "table" ? "bg-[var(--bg-surface)] text-indigo-600 shadow-xs dark:text-indigo-400" : "text-[var(--text-muted)]"}`}
              title="Matrix Table View"
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Matrix</span>
            </button>
            <button
              onClick={() => setViewMode("owners")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${viewMode === "owners" ? "bg-[var(--bg-surface)] text-indigo-600 shadow-xs dark:text-indigo-400" : "text-[var(--text-muted)]"}`}
              title="Owner Directory View"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Owners</span>
            </button>
          </div>
        </div>
      </div>

      {appsQuery.isLoading ? (
        <GridLoadingSkeleton variant={viewMode === "table" ? "table" : "cards"} count={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No matching applications"
          description="Onboard a new Azure application using the Onboarding Wizard or enable Mock Data in the top bar."
          action={
            <button
              onClick={() => navigate("/onboarding")}
              className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
            >
              Launch Onboarding Wizard
            </button>
          }
        />
      ) : viewMode === "owners" ? (
        <div className="aaiop-card overflow-hidden">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">
            Application Owner & Escalation Reference Directory ({filtered.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2">Application</th>
                  <th className="px-4 py-2">Business Unit</th>
                  <th className="px-4 py-2">Business Owner</th>
                  <th className="px-4 py-2">Technical Owner</th>
                  <th className="px-4 py-2">Support Team / DL</th>
                  <th className="px-4 py-2">SLA / URL</th>
                  <th className="px-4 py-2 text-right">Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {appsPagination.pagedItems.map((app) => (
                  <tr key={app.id} className="hover:bg-indigo-50/40 dark:hover:bg-indigo-950/25">
                    <td className="px-4 py-2.5 font-semibold">{app.name}</td>
                    <td className="px-4 py-2.5">{app.business_unit || "Enterprise"}</td>
                    <td className="px-4 py-2.5 font-medium">{app.business_owner || "Not specified"}</td>
                    <td className="px-4 py-2.5">{app.technical_owner || "Not specified"}</td>
                    <td className="px-4 py-2.5 text-[var(--text-secondary)]">{app.support_team || "Not specified"}</td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div className="font-semibold">SLA {app.sla_target}%</div>
                      {app.application_url && (
                        <a href={app.application_url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline dark:text-indigo-400">
                          {app.application_url}
                        </a>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => {
                          setDetailTab("overview");
                          setDetailAppId(app.id);
                        }}
                        className="aaiop-btn-secondary h-7 px-2.5 text-[11px]"
                      >
                        <Edit3 className="h-3 w-3" /> Edit / View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={appsPagination.page}
            pageSize={appsPagination.pageSize}
            totalItems={appsPagination.totalItems}
            totalPages={appsPagination.totalPages}
            onPageChange={appsPagination.setPage}
            onPageSizeChange={appsPagination.setPageSize}
          />
        </div>
      ) : viewMode === "table" ? (
        <div className="aaiop-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2">Application</th>
                  <th className="px-4 py-2">Owners & Support Reference</th>
                  <th className="px-4 py-2">Env / Criticality</th>
                  <th className="px-4 py-2">Subs / RGs / Res</th>
                  <th className="px-4 py-2">Alerts / Security</th>
                  <th className="px-4 py-2">Est. Cost /mo</th>
                  <th className="px-4 py-2">State</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {appsPagination.pagedItems.map((app) => (
                  <tr key={app.id} className={`hover:bg-[var(--bg-subtle)]/40 ${!app.is_enabled ? "opacity-65" : ""}`}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold">{app.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{app.app_code} • {app.business_unit || "Enterprise"}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div>
                        <span className="text-[var(--text-muted)]">Biz:</span> <strong>{app.business_owner || "—"}</strong>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Tech:</span> {app.technical_owner || "—"} •{" "}
                        <span className="text-[var(--text-muted)]">{app.support_team || "—"}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">{app.environment} • {app.business_criticality}</td>
                    <td className="px-4 py-2.5 tabular-nums">{app.subscription_count} / {app.resource_group_count} / {app.total_resources}</td>
                    <td className="px-4 py-2.5 tabular-nums">{app.active_alerts} alerts • {app.security_findings} findings</td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums">${app.monthly_cost_usd.toLocaleString()}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-col gap-1">
                        <StatusBadge status={app.is_enabled ? app.health_status : "Disabled"} />
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          disabled={busyAppId === app.id}
                          onClick={() => handleToggleApp(app)}
                          className="rounded border border-[var(--border-hairline)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-subtle)]"
                        >
                          {app.is_enabled ? "Disable" : "Enable"}
                        </button>
                        <button
                          onClick={() => {
                            setDetailTab("overview");
                            setDetailAppId(app.id);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2 py-1 font-medium hover:bg-[var(--bg-subtle)]"
                        >
                          <Eye className="h-3 w-3" /> Details
                        </button>
                        {app.is_enabled && (
                          <button
                            onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
                            className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 font-semibold text-white hover:bg-sky-700"
                          >
                            <Activity className="h-3 w-3" /> Dashboard
                          </button>
                        )}
                        <button
                          disabled={busyAppId === app.id}
                          onClick={() => handleDeleteApp(app)}
                          className="rounded border border-[var(--border-hairline)] p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Delete Application"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={appsPagination.page}
            pageSize={appsPagination.pageSize}
            totalItems={appsPagination.totalItems}
            totalPages={appsPagination.totalPages}
            onPageChange={appsPagination.setPage}
            onPageSizeChange={appsPagination.setPageSize}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {appsPagination.pagedItems.map((app) => (
              <div
                key={app.id}
                className={`aaiop-card aaiop-card-hover flex flex-col justify-between p-4 ${
                  !app.is_enabled ? "opacity-70" : ""
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">{app.name}</h3>
                        {app.is_demo && (
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                            DEMO
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {app.app_code} • {app.environment} • {app.business_criticality}
                      </div>
                    </div>
                    <StatusBadge status={app.is_enabled ? app.health_status : "Disabled"} />
                  </div>

                  {app.description && (
                    <p className="mt-2.5 line-clamp-2 text-xs text-[var(--text-secondary)]">{app.description}</p>
                  )}

                  <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-md bg-[var(--bg-subtle)] p-2">
                      <div className="text-[10px] text-[var(--text-muted)]">Subscriptions</div>
                      <div className="font-semibold tabular-nums">{app.subscription_count}</div>
                    </div>
                    <div className="rounded-md bg-[var(--bg-subtle)] p-2">
                      <div className="text-[10px] text-[var(--text-muted)]">Resource Groups</div>
                      <div className="font-semibold tabular-nums">{app.resource_group_count}</div>
                    </div>
                    <div className="rounded-md bg-[var(--bg-subtle)] p-2">
                      <div className="text-[10px] text-[var(--text-muted)]">Total Resources</div>
                      <div className="font-semibold tabular-nums">{app.total_resources}</div>
                    </div>
                    <div className="rounded-md bg-[var(--bg-subtle)] p-2">
                      <div className="text-[10px] text-[var(--text-muted)]">Active Alerts</div>
                      <div className={`font-semibold tabular-nums ${app.active_alerts > 0 ? "text-amber-600 dark:text-amber-400" : ""}`}>
                        {app.active_alerts}
                      </div>
                    </div>
                    <div className="rounded-md bg-[var(--bg-subtle)] p-2">
                      <div className="text-[10px] text-[var(--text-muted)]">Security Findings</div>
                      <div className="flex items-center gap-1 font-semibold tabular-nums">
                        <ShieldAlert className="h-3 w-3 text-rose-500" />
                        {app.security_findings}
                      </div>
                    </div>
                    <div className="rounded-md bg-[var(--bg-subtle)] p-2">
                      <div className="text-[10px] text-[var(--text-muted)]">Monthly Cost</div>
                      <div className="font-semibold tabular-nums">${app.monthly_cost_usd.toLocaleString()}</div>
                    </div>
                  </div>

                  {/* Application Owner Reference Strip */}
                  <div className="mt-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3 py-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-semibold text-sky-700 dark:text-sky-300">
                        <UserCheck className="h-3 w-3" /> Owner Reference
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">{app.business_unit || "Enterprise"}</span>
                    </div>
                    <div className="mt-1 grid grid-cols-1 gap-0.5 text-[11px] text-[var(--text-secondary)]">
                      <div className="truncate">Business: <strong className="text-[var(--text-primary)]">{app.business_owner || "Unassigned"}</strong></div>
                      <div className="truncate">Technical: <strong className="text-[var(--text-primary)]">{app.technical_owner || "Unassigned"}</strong> • {app.support_team || "No Support DL"}</div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAppId === app.id}
                      onClick={() => handleToggleApp(app)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        app.is_enabled
                          ? "border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300"
                          : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                      }`}
                    >
                      {app.is_enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      disabled={busyAppId === app.id}
                      onClick={() => handleDeleteApp(app)}
                      className="rounded-md border border-[var(--border-hairline)] p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      title="Delete Application"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        setDetailTab("overview");
                        setDetailAppId(app.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                      title="View All Application Details"
                    >
                      <Eye className="h-3.5 w-3.5 text-sky-600" />
                      Details
                    </button>
                    <button
                      onClick={() => navigate(`/topology?appId=${app.id}`)}
                      className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                      title="Architecture Topology"
                    >
                      <Network className="h-3.5 w-3.5" />
                    </button>
                    {app.is_enabled && (
                      <button
                        onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
                        className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-700"
                      >
                        <Activity className="h-3.5 w-3.5" />
                        Dashboard
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="aaiop-card overflow-hidden">
            <PaginationBar
              page={appsPagination.page}
              pageSize={appsPagination.pageSize}
              totalItems={appsPagination.totalItems}
              totalPages={appsPagination.totalPages}
              onPageChange={appsPagination.setPage}
              onPageSizeChange={appsPagination.setPageSize}
            />
          </div>
        </div>
      )}

      {/* Full Application Details Modal */}
      {detailAppId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="aaiop-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-semibold">{detailApp?.name || "Loading application..."}</h2>
                  {detailApp && <StatusBadge status={detailApp.is_enabled ? detailApp.health_status : "Disabled"} />}
                  {detailApp?.is_demo && (
                    <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                      DEMO
                    </span>
                  )}
                </div>
                {detailApp && (
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Code: {detailApp.app_code} • Environment: {detailApp.environment} • Criticality: {detailApp.business_criticality} • SLA Target: {detailApp.sla_target}%
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {detailApp && (
                  <>
                    <button
                      onClick={() => {
                        setDetailAppId(null);
                        navigate(`/topology?appId=${detailApp.id}`);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                    >
                      <Network className="h-3.5 w-3.5" /> Topology
                    </button>
                    <button
                      onClick={() => {
                        setDetailAppId(null);
                        navigate(`/dashboards/${detailApp.default_dashboard_id || ""}?appId=${detailApp.id}`);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                    >
                      <Activity className="h-3.5 w-3.5" /> Open Dashboard
                    </button>
                  </>
                )}
                <button onClick={() => setDetailAppId(null)} className="rounded p-1 hover:bg-[var(--bg-subtle)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex gap-1 border-b border-[var(--border-hairline)] px-5 pt-2 text-xs">
              {[
                { id: "overview", label: "Overview & Azure Scope" },
                { id: "resources", label: `Mapped Resources (${detailMappingsQuery.data?.items.length ?? 0})` },
                { id: "governance", label: "SRE, Security, Certs & Alerts" },
                { id: "logs", label: "Logs & Telemetry" },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDetailTab(t.id as typeof detailTab)}
                  className={`border-b-2 px-3 py-2 font-medium transition-colors ${
                    detailTab === t.id
                      ? "border-sky-600 text-sky-600 dark:text-sky-400"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 text-xs">
              {detailApp && detailTab === "overview" && (
                <div className="space-y-4">
                  <div className="aaiop-banner-gradient flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                    <div className="flex items-center gap-2 font-semibold text-sky-800 dark:text-sky-200">
                      <UserCheck className="h-4 w-4" />
                      <span>Application Owner & Reference Directory</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={copyOwnerReference}
                        className="aaiop-btn-secondary h-7 px-2.5 text-[11px]"
                      >
                        {copiedOwner ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedOwner ? "Copied Reference" : "Copy Reference"}</span>
                      </button>
                      {!editingOwners && (
                        <button
                          type="button"
                          onClick={startEditingOwners}
                          className="aaiop-btn-primary h-7 px-2.5 text-[11px]"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>Edit Owner Details</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {editingOwners ? (
                    <div className="aaiop-card space-y-3 p-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium">Business Owner</label>
                          <input
                            value={ownerForm.business_owner}
                            onChange={(e) => setOwnerForm({ ...ownerForm, business_owner: e.target.value })}
                            placeholder="e.g. Sarah Jenkins (VP Commerce)"
                            className="aaiop-input h-8 w-full px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium">Technical Owner</label>
                          <input
                            value={ownerForm.technical_owner}
                            onChange={(e) => setOwnerForm({ ...ownerForm, technical_owner: e.target.value })}
                            placeholder="e.g. Alex Rivera (Principal SRE)"
                            className="aaiop-input h-8 w-full px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium">Support Team / Escalation DL</label>
                          <input
                            value={ownerForm.support_team}
                            onChange={(e) => setOwnerForm({ ...ownerForm, support_team: e.target.value })}
                            placeholder="e.g. sre-checkout@contoso.com"
                            className="aaiop-input h-8 w-full px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium">Business Unit</label>
                          <input
                            value={ownerForm.business_unit}
                            onChange={(e) => setOwnerForm({ ...ownerForm, business_unit: e.target.value })}
                            className="aaiop-input h-8 w-full px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium">Application URL</label>
                          <input
                            value={ownerForm.application_url}
                            onChange={(e) => setOwnerForm({ ...ownerForm, application_url: e.target.value })}
                            className="aaiop-input h-8 w-full px-2.5"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium">SLA Target (%)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={ownerForm.sla_target}
                            onChange={(e) => setOwnerForm({ ...ownerForm, sla_target: Number(e.target.value) })}
                            className="aaiop-input h-8 w-full px-2.5"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">Application Reference Notes / Description</label>
                        <textarea
                          rows={2}
                          value={ownerForm.description}
                          onChange={(e) => setOwnerForm({ ...ownerForm, description: e.target.value })}
                          className="aaiop-input w-full p-2.5"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setEditingOwners(false)} className="aaiop-btn-secondary h-8">
                          Cancel
                        </button>
                        <button type="button" disabled={savingOwners} onClick={handleSaveOwners} className="aaiop-btn-primary h-8">
                          {savingOwners ? "Saving..." : "Save Owner Details"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {detailApp.description && (
                        <div className="rounded-lg bg-[var(--bg-subtle)] p-3 text-[var(--text-secondary)]">
                          {detailApp.description}
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                          <div className="text-[10px] uppercase text-[var(--text-muted)]">Business Owner</div>
                          <div className="mt-1 font-semibold">{detailApp.business_owner || "Not specified"}</div>
                        </div>
                        <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                          <div className="text-[10px] uppercase text-[var(--text-muted)]">Technical Owner</div>
                          <div className="mt-1 font-semibold">{detailApp.technical_owner || "Not specified"}</div>
                        </div>
                        <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                          <div className="text-[10px] uppercase text-[var(--text-muted)]">Support Team</div>
                          <div className="mt-1 font-semibold">{detailApp.support_team || "Not specified"}</div>
                        </div>
                        <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                          <div className="text-[10px] uppercase text-[var(--text-muted)]">Business Unit</div>
                          <div className="mt-1 font-semibold">{detailApp.business_unit || "Enterprise"}</div>
                        </div>
                        <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                          <div className="text-[10px] uppercase text-[var(--text-muted)]">Application URL</div>
                          <div className="mt-1 flex items-center gap-1 font-semibold text-sky-600">
                            {detailApp.application_url ? (
                              <a href={detailApp.application_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                                {detailApp.application_url} <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              "Not specified"
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                          <div className="text-[10px] uppercase text-[var(--text-muted)]">Continuous Discovery</div>
                          <div className="mt-1 font-semibold">
                            {detailApp.periodic_discovery_enabled ? `Every ${detailApp.discovery_interval_minutes} min` : "Disabled"}
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                      <div className="mb-2 font-semibold">Azure Subscriptions & Resource Groups</div>
                      {(detailApp.environments || []).map((env) => (
                        <div key={env.id} className="space-y-1.5">
                          <div>
                            <span className="text-[var(--text-muted)]">Subscriptions:</span>{" "}
                            <span className="font-mono text-[11px]">{(env.subscription_ids || []).join(", ") || "—"}</span>
                          </div>
                          <div>
                            <span className="text-[var(--text-muted)]">Resource Groups:</span>{" "}
                            <span className="font-semibold">{(env.resource_group_names || []).join(", ") || "—"}</span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                      <div className="mb-2 font-semibold">Components & Tags</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(detailApp.components || []).map((c) => (
                          <span key={c.id} className="rounded bg-sky-50 px-2 py-0.5 font-medium text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                            {c.component_type}
                          </span>
                        ))}
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {Object.entries(detailApp.tags || {}).map(([k, v]) => (
                          <span key={k} className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px]">
                            {k}={String(v)}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {detailTab === "resources" && (
                <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)]">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                        <tr>
                          <th className="px-3 py-2">Resource</th>
                          <th className="px-3 py-2">Category</th>
                          <th className="px-3 py-2">Component</th>
                          <th className="px-3 py-2">Resource Group / Region</th>
                          <th className="px-3 py-2">Confidence</th>
                          <th className="px-3 py-2">Health</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {detailMappingsPagination.pagedItems.map((m) => (
                          <tr key={m.id || m.resource_id}>
                            <td className="px-3 py-2">
                              <div className="font-semibold">{m.resource_name}</div>
                              <div className="text-[11px] text-[var(--text-muted)]">{m.resource_type}</div>
                            </td>
                            <td className="px-3 py-2">{m.category}</td>
                            <td className="px-3 py-2">
                              {m.component_type} {m.is_shared ? `(Shared ${m.shared_allocation_pct}%)` : ""}
                            </td>
                            <td className="px-3 py-2">{m.resource_group} ({m.location})</td>
                            <td className="px-3 py-2 font-semibold text-sky-600 tabular-nums">{Math.round(m.confidence_score * 100)}%</td>
                            <td className="px-3 py-2"><StatusBadge status={m.health_status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    page={detailMappingsPagination.page}
                    pageSize={detailMappingsPagination.pageSize}
                    totalItems={detailMappingsPagination.totalItems}
                    totalPages={detailMappingsPagination.totalPages}
                    onPageChange={detailMappingsPagination.setPage}
                    onPageSizeChange={detailMappingsPagination.setPageSize}
                  />
                </div>
              )}

              {detailTab === "governance" && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 font-semibold">
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      SRE SLOs ({detailSreQuery.data?.slos.length ?? 0})
                    </div>
                    <div className="space-y-2">
                      {(detailSreQuery.data?.slos || []).map((s) => (
                        <div key={s.id} className="rounded bg-[var(--bg-subtle)] p-2">
                          <div className="font-semibold">{s.name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Target: {s.target_percentage}% • Current: {s.current_sli_value ?? "N/A"}% • Error Budget: {s.error_budget_remaining_pct ?? "N/A"}%
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4 text-amber-500" />
                      Alerts ({detailAlertsQuery.data?.items.length ?? 0})
                    </div>
                    <div className="space-y-2">
                      {(detailAlertsQuery.data?.items || []).length === 0 ? (
                        <div className="text-[var(--text-muted)]">No alerts recorded for this application.</div>
                      ) : (
                        (detailAlertsQuery.data?.items || []).map((a) => (
                          <div key={a.id} className="flex items-center justify-between rounded bg-[var(--bg-subtle)] p-2">
                            <span className="font-medium">{a.title}</span>
                            <StatusBadge status={a.severity} />
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-4 w-4 text-rose-500" />
                      Security Findings ({detailSecurityQuery.data?.items.length ?? 0})
                    </div>
                    <div className="space-y-2">
                      {(detailSecurityQuery.data?.items || []).length === 0 ? (
                        <div className="text-[var(--text-muted)]">No open security findings.</div>
                      ) : (
                        (detailSecurityQuery.data?.items || []).map((f) => (
                          <div key={f.id} className="rounded bg-[var(--bg-subtle)] p-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium">{f.title}</span>
                              <StatusBadge status={f.severity} />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                    <div className="mb-2 flex items-center justify-between font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <KeyRound className="h-4 w-4 text-amber-600" />
                        Certificates ({detailCertsQuery.data?.items.length ?? 0})
                      </span>
                      <span className="inline-flex items-center gap-1 text-sky-600">
                        <DollarSign className="h-3.5 w-3.5" />
                        ${detailApp?.monthly_cost_usd.toLocaleString()}/mo
                      </span>
                    </div>
                    <div className="space-y-2">
                      {(detailCertsQuery.data?.items || []).length === 0 ? (
                        <div className="text-[var(--text-muted)]">No certificates discovered for this application.</div>
                      ) : (
                        (detailCertsQuery.data?.items || []).map((c) => (
                          <div key={c.id} className="flex items-center justify-between rounded bg-[var(--bg-subtle)] p-2">
                            <span>{c.name} ({c.days_remaining}d)</span>
                            <StatusBadge status={c.status} />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {detailApp && detailTab === "logs" && (
                <LogsAndTelemetryPanel applicationId={detailApp.id} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
