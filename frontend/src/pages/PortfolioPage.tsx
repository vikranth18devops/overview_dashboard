import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  DollarSign,
  Edit3,
  Eye,
  LayoutGrid,
  List,
  Network,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
} from "lucide-react";
import { api } from "../services/api";
import { useApp } from "../contexts/AppContext";
import { ApplicationDetailModal } from "../components/common/ApplicationDetailModal";
import { EmptyState, GridLoadingSkeleton, GridUpdatingBadge, KpiTile, PageHeader, StatusBadge } from "../components/ui/Primitives";
import { PaginationBar, usePagination } from "../components/ui/Pagination";
import type { ApplicationSummary } from "../types";

export function PortfolioPage() {
  const { tenantId, globalSearch, selectedEnvironment, isReadOnly } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [envFilter, setEnvFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"cards" | "table" | "owners">("cards");
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [detailAppId, setDetailAppId] = useState<string | null>(null);

  const appsQuery = useQuery({
    queryKey: ["portfolio-apps", tenantId, sortBy],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>(`/applications?include_disabled=true&sort_by=${sortBy}`),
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
            {!isReadOnly && (
              <button onClick={() => navigate("/onboarding")} className="aaiop-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>Onboard Application</span>
              </button>
            )}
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
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${viewMode === "cards" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)]"}`}
              title="Card View"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cards</span>
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${viewMode === "table" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)]"}`}
              title="Matrix Table View"
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Matrix</span>
            </button>
            <button
              onClick={() => setViewMode("owners")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${viewMode === "owners" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)]"}`}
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
              className="aaiop-btn-primary h-8 px-4"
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
                  <tr key={app.id} className="aaiop-row-hover">
                    <td className="px-4 py-2.5 font-semibold">{app.name}</td>
                    <td className="px-4 py-2.5">{app.business_unit || "Enterprise"}</td>
                    <td className="px-4 py-2.5 font-medium">{app.business_owner || "Not specified"}</td>
                    <td className="px-4 py-2.5">{app.technical_owner || "Not specified"}</td>
                    <td className="px-4 py-2.5 text-[var(--text-secondary)]">{app.support_team || "Not specified"}</td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div className="font-semibold">SLA {app.sla_target}%</div>
                      {app.application_url && (
                        <a href={app.application_url} target="_blank" rel="noreferrer" className="aaiop-link">
                          {app.application_url}
                        </a>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => setDetailAppId(app.id)}
                        className="aaiop-btn-secondary h-7 px-2.5 text-[11px]"
                      >
                        {isReadOnly ? <Eye className="h-3 w-3" /> : <Edit3 className="h-3 w-3" />}{" "}
                        {isReadOnly ? "View Details" : "Edit / View"}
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
                        {!isReadOnly && (
                          <button
                            disabled={busyAppId === app.id}
                            onClick={() => handleToggleApp(app)}
                            className="rounded border border-[var(--border-hairline)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-subtle)]"
                          >
                            {app.is_enabled ? "Disable" : "Enable"}
                          </button>
                        )}
                        <button
                          onClick={() => setDetailAppId(app.id)}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2 py-1 font-medium hover:bg-[var(--bg-subtle)]"
                        >
                          <Eye className="h-3 w-3" /> Details
                        </button>
                        {app.is_enabled && (
                          <button
                            onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
                            className="aaiop-btn-primary h-7 px-2.5 text-[11px]"
                          >
                            <Activity className="h-3 w-3" /> Dashboard
                          </button>
                        )}
                        {!isReadOnly && (
                          <button
                            disabled={busyAppId === app.id}
                            onClick={() => handleDeleteApp(app)}
                            className="rounded border border-[var(--border-hairline)] p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            title="Delete Application"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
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
                          <span className="aaiop-badge-accent rounded px-1.5 py-0.5 text-[10px] font-semibold">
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
                      <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)]">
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
                  {!isReadOnly ? (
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
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">Read-Only</span>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setDetailAppId(app.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                      title="View All Application Details"
                    >
                      <Eye className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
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
                        className="aaiop-btn-primary h-7 px-3"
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
      <ApplicationDetailModal appId={detailAppId} onClose={() => setDetailAppId(null)} />
    </div>
  );
}
