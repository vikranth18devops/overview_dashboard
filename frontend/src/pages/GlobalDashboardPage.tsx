import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as echarts from "echarts";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  ArrowRight,
  CheckCircle2,
  DollarSign,
  Eye,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  RefreshCw,
  Rocket,
  Search,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { api } from "../services/api";
import { useApp } from "../contexts/AppContext";
import { AnimatedNumber, GridLoadingSkeleton, GridUpdatingBadge, KpiTile, PageHeader, StatusBadge, TabContentTransition } from "../components/ui/Primitives";
import { PaginationBar, usePagination } from "../components/ui/Pagination";
import { ApplicationDetailModal } from "../components/common/ApplicationDetailModal";
import { LogsAndTelemetryPanel } from "../components/common/LogsAndTelemetryPanel";
import type { ApplicationSummary } from "../types";

interface OverviewResponse {
  kpis: {
    applications: number;
    total_resources: number;
    active_alerts: number;
    critical_alerts: number;
    open_security_findings: number;
    expiring_certificates_30d: number;
    monthly_cost_run_rate_usd: number;
    unmonitored_resources: number;
  };
  resource_categories: Array<{ category: string; count: number }>;
  health_distribution: Record<string, number>;
  daily_cost_trend?: Array<{ date: string; amount: number }>;
  recent_changes: Array<{
    id: string;
    resource_name: string;
    change_type: string;
    field_path: string;
    detected_at: string;
    is_unexpected: boolean;
  }>;
  is_demo: boolean;
  mock_data_enabled?: boolean;
}

function OverviewChartsGrid({
  data,
  theme,
  onNavigate,
}: {
  data: OverviewResponse;
  theme: "light" | "dark";
  onNavigate: (to: string) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const donutRef = useRef<HTMLDivElement>(null);
  const costRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!barRef.current || !data) return;
    const chart = echarts.init(barRef.current);
    const isDark = theme === "dark";
    const css = getComputedStyle(document.documentElement);
    const pCol = css.getPropertyValue("--accent-primary").trim() || "#0d9488";
    const sCol = css.getPropertyValue("--accent-secondary").trim() || "#0891b2";
    chart.setOption({
      animation: true,
      animationDuration: 700,
      animationEasing: "cubicOut",
      tooltip: { trigger: "axis" },
      grid: { top: 18, left: 38, right: 14, bottom: 32 },
      xAxis: {
        type: "category",
        data: data.resource_categories.map((c) => c.category),
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
        splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
      },
      series: [
        {
          type: "bar",
          barWidth: 26,
          data: data.resource_categories.map((c) => c.count),
          itemStyle: {
            borderRadius: [6, 6, 0, 0],
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: pCol },
              { offset: 1, color: sCol },
            ]),
          },
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(barRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [data, theme]);

  useEffect(() => {
    if (!donutRef.current || !data) return;
    const chart = echarts.init(donutRef.current);
    const isDark = theme === "dark";
    const hd = data.health_distribution || {};
    const pieData = [
      { name: "Healthy", value: hd.Healthy || 0, itemStyle: { color: "#10b981" } },
      { name: "Degraded", value: hd.Degraded || 0, itemStyle: { color: "#f59e0b" } },
      { name: "Warning", value: hd.Warning || 0, itemStyle: { color: "#f97316" } },
      { name: "Unhealthy", value: hd.Unhealthy || 0, itemStyle: { color: "#e11d48" } },
    ];
    chart.setOption({
      animation: true,
      animationDuration: 750,
      tooltip: { trigger: "item" },
      legend: { bottom: 0, textStyle: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 11 } },
      series: [
        {
          type: "pie",
          radius: ["52%", "76%"],
          center: ["50%", "44%"],
          avoidLabelOverlap: true,
          label: {
            show: true,
            position: "center",
            formatter: () => `${data.kpis.total_resources}\nResources`,
            fontSize: 13,
            fontWeight: 600,
            color: isDark ? "#f1f5f9" : "#0f172a",
          },
          data: pieData,
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(donutRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [data, theme]);

  useEffect(() => {
    if (!costRef.current || !data?.daily_cost_trend) return;
    const chart = echarts.init(costRef.current);
    const isDark = theme === "dark";
    const css = getComputedStyle(document.documentElement);
    const pCol = css.getPropertyValue("--accent-primary").trim() || "#0d9488";
    const sCol = css.getPropertyValue("--accent-secondary").trim() || "#0891b2";
    chart.setOption({
      animation: true,
      animationDuration: 800,
      tooltip: { trigger: "axis" },
      grid: { top: 14, left: 46, right: 14, bottom: 26 },
      xAxis: {
        type: "category",
        data: data.daily_cost_trend.map((d) => d.date.slice(5)),
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10, formatter: "${value}" },
        splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
      },
      series: [
        {
          name: "Daily Spend",
          type: "line",
          smooth: true,
          showSymbol: false,
          data: data.daily_cost_trend.map((d) => d.amount),
          lineStyle: { width: 2.5, color: pCol },
          itemStyle: { color: pCol },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: `${pCol}44` },
              { offset: 1, color: `${sCol}08` },
            ]),
          },
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(costRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [data, theme]);

  return (
    <div className="stagger-grid grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="aaiop-card aaiop-card-hover animate-fade-in p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Resources by Category</h2>
          <button onClick={() => onNavigate("/discovery")} className="aaiop-link text-xs whitespace-nowrap">
            Inventory →
          </button>
        </div>
        {data.resource_categories.length === 0 ? (
          <div className="flex h-56 items-center justify-center text-xs text-[var(--text-muted)]">
            No discovered resources in current scope yet.
          </div>
        ) : (
          <div ref={barRef} className="h-56 w-full" />
        )}
      </div>

      <div className="aaiop-card aaiop-card-hover animate-fade-in p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Resource Health Distribution</h2>
          <button onClick={() => onNavigate("/infrastructure")} className="aaiop-link text-xs whitespace-nowrap">
            Monitor →
          </button>
        </div>
        <div ref={donutRef} className="h-56 w-full" />
      </div>

      <div className="aaiop-card aaiop-card-hover animate-fade-in p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">14-Day Cloud Spend Trend</h2>
          <button onClick={() => onNavigate("/cost")} className="aaiop-link text-xs whitespace-nowrap">
            FinOps →
          </button>
        </div>
        {(data.daily_cost_trend || []).length === 0 ? (
          <div className="flex h-56 items-center justify-center text-xs text-[var(--text-muted)]">
            No Azure cost records in current scope yet.
          </div>
        ) : (
          <div ref={costRef} className="h-56 w-full" />
        )}
      </div>
    </div>
  );
}

export function GlobalDashboardPage() {
  const {
    theme,
    tenantId,
    tenants,
    subscriptions,
    setTenantId,
    mockDataEnabled,
    selectedSubscription,
    selectedResourceGroup,
    selectedLocation,
    isReadOnly,
    oauthCompleting,
    recentAuthBanner,
    dismissAuthBanner,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const authState = (location.state || null) as {
    justAuthenticated?: boolean;
    tenant?: { name?: string; azure_tenant_id?: string };
    syncSummary?: {
      subscriptions_synced?: number;
      resource_groups_synced?: number;
      resources_discovered?: number;
    };
  } | null;
  const [syncing, setSyncing] = useState(false);
  const [liveSyncMsg, setLiveSyncMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "apps" | "logs">("overview");
  const [inspectedAppId, setInspectedAppId] = useState<string | null>(null);
  const [ownerSearch, setOwnerSearch] = useState("");
  const [appGridView, setAppGridView] = useState<"cards" | "matrix">("cards");

  const overviewQuery = useQuery({
    queryKey: ["overview", tenantId, selectedSubscription, selectedResourceGroup, selectedLocation],
    enabled: !oauthCompleting,
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedSubscription !== "all") params.set("subscription_id", selectedSubscription);
      if (selectedResourceGroup !== "all") params.set("resource_group", selectedResourceGroup);
      if (selectedLocation !== "all") params.set("location", selectedLocation);
      return api.get<OverviewResponse>(`/monitoring/overview?${params.toString()}`);
    },
  });

  const appsQuery = useQuery({
    queryKey: ["applications", tenantId],
    enabled: !oauthCompleting,
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const data = overviewQuery.data;

  const filteredOwnerApps = useMemo(() => {
    const q = ownerSearch.trim().toLowerCase();
    const list = appsQuery.data?.items || [];
    if (!q) return list;
    return list.filter(
      (app) =>
        app.name.toLowerCase().includes(q) ||
        app.app_code.toLowerCase().includes(q) ||
        (app.business_owner || "").toLowerCase().includes(q) ||
        (app.technical_owner || "").toLowerCase().includes(q) ||
        (app.support_team || "").toLowerCase().includes(q)
    );
  }, [appsQuery.data, ownerSearch]);

  const ownerAppsPage = usePagination(filteredOwnerApps, 8);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await queryClient.invalidateQueries();
      await overviewQuery.refetch();
      await appsQuery.refetch();
    } finally {
      setSyncing(false);
    }
  };

  const handleEnableAllScopeAndSync = async () => {
    setSyncing(true);
    try {
      await api.post("/azure/scope/enable-all");
      await queryClient.invalidateQueries();
      await overviewQuery.refetch();
      await appsQuery.refetch();
    } finally {
      setSyncing(false);
    }
  };

  const handleLiveAzureSync = async () => {
    setSyncing(true);
    setLiveSyncMsg(null);
    try {
      const res = await api.post<{ message: string }>("/azure/sync-live");
      setLiveSyncMsg(res.message);
      await queryClient.invalidateQueries();
      await overviewQuery.refetch();
    } catch (err) {
      setLiveSyncMsg(err instanceof Error ? err.message : "Live Azure sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const activeTenant = tenants.find((t) => t.id === tenantId);
  const noSubscriptionsInTenant = !oauthCompleting && !overviewQuery.isLoading && subscriptions.length === 0;
  const noActiveScope = !oauthCompleting && !overviewQuery.isLoading && (data?.kpis.total_resources ?? 0) === 0;
  const gridLoading = oauthCompleting || overviewQuery.isLoading || syncing;

  const effectiveAuthBanner = recentAuthBanner
    ? {
        tenantName: recentAuthBanner.tenantName,
        subs: recentAuthBanner.subs,
        rgs: recentAuthBanner.rgs,
        resources: recentAuthBanner.resources,
      }
    : authState?.justAuthenticated
    ? {
        tenantName: authState.tenant?.name || activeTenant?.name || "Azure Tenant",
        subs: authState.syncSummary?.subscriptions_synced ?? subscriptions.length,
        rgs: authState.syncSummary?.resource_groups_synced ?? 0,
        resources: authState.syncSummary?.resources_discovered ?? data?.kpis.total_resources ?? 0,
      }
    : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Azure Estate Global Intelligence"
        subtitle="Unified telemetry, resource inventory, FinOps, security posture, and SRE reliability across onboarded Azure applications."
        badge={
          <div className="flex items-center gap-2">
            {data?.is_demo && (
              <span className="aaiop-badge-accent inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-primary)]" />
                Demo Environment
              </span>
            )}
            <GridUpdatingBadge active={overviewQuery.isFetching || appsQuery.isFetching || syncing} label="Syncing estate..." />
          </div>
        }
        actions={
          <>
            <button
              onClick={handleSync}
              disabled={syncing}
              className="aaiop-btn-secondary"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[var(--accent-primary)] ${syncing ? "animate-spin" : ""}`} />
              <span>Sync Data</span>
            </button>
            <button
              onClick={() => navigate("/onboarding")}
              className="aaiop-btn-primary"
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>Onboard Application</span>
            </button>
            <button
              onClick={() => navigate("/dashboards")}
              className="aaiop-btn-secondary"
            >
              <Activity className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              <span>Observability Dashboards</span>
            </button>
          </>
        }
      />

      {/* Internal Multi-View Workspace Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] text-xs">
        {[
          { id: "overview" as const, label: "Overview & Telemetry" },
          { id: "apps" as const, label: `Applications & Owners (${appsQuery.data?.items.length ?? 0})` },
          { id: "logs" as const, label: "Logs & Traces" },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${activeTab === tab.id
              ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <TabContentTransition
        tabKey={activeTab}
        variant={activeTab === "apps" ? "table" : activeTab === "logs" ? "charts" : "charts"}
        count={activeTab === "apps" ? 5 : 3}
        label={
          activeTab === "logs"
            ? "Loading application logs & traces..."
            : activeTab === "apps"
              ? "Loading application owner directory..."
              : "Loading Azure estate telemetry..."
        }
      >
        {activeTab === "logs" ? (
          <LogsAndTelemetryPanel
            subscriptionId={selectedSubscription}
            resourceGroup={selectedResourceGroup}
            location={selectedLocation}
            timeRange="1h"
          />
        ) : activeTab === "apps" ? (
          <div className="space-y-4 animate-fade-in">
            <div className="aaiop-banner-gradient flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                <UserCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                <span>Click any application row below to open its full Owner Directory, Mapped Resources, SRE & Logs view.</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <input
                    value={ownerSearch}
                    onChange={(e) => setOwnerSearch(e.target.value)}
                    placeholder="Filter app or owner..."
                    className="aaiop-input h-7.5 w-48 pl-8 pr-2.5 text-xs"
                  />
                </div>
                <button onClick={() => navigate("/portfolio")} className="aaiop-btn-secondary h-7.5 px-2.5 text-xs">
                  Open Portfolio →
                </button>
              </div>
            </div>

            <div className="aaiop-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">
                <span>Onboarded Applications & Owner Reference ({filteredOwnerApps.length})</span>
                <span className="text-[11px] font-normal text-[var(--text-muted)]">Select an item for full inspection</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-2">Application</th>
                      <th className="px-4 py-2">Business Owner</th>
                      <th className="px-4 py-2">Technical Owner</th>
                      <th className="px-4 py-2">Support Team</th>
                      <th className="px-4 py-2">SLA Target</th>
                      <th className="px-4 py-2">Resources / Cost</th>
                      <th className="px-4 py-2">Health</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {ownerAppsPage.pagedItems.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          No applications match your filter criteria.
                        </td>
                      </tr>
                    ) : (
                      ownerAppsPage.pagedItems.map((app) => {
                        const isSelected = inspectedAppId === app.id;
                        return (
                          <tr
                            key={app.id}
                            onClick={() => setInspectedAppId(app.id)}
                            className={`cursor-pointer transition-colors ${isSelected
                              ? "bg-[var(--accent-soft)]/70"
                              : "hover:bg-[var(--accent-soft)]/45"
                              }`}
                          >
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-[var(--accent-primary)]">{app.name}</div>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {app.app_code} • {app.environment} {app.business_unit ? `• ${app.business_unit}` : ""}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 font-medium">{app.business_owner || "—"}</td>
                            <td className="px-4 py-2.5">{app.technical_owner || "—"}</td>
                            <td className="px-4 py-2.5 text-[var(--text-muted)]">{app.support_team || "—"}</td>
                            <td className="px-4 py-2.5 tabular-nums font-semibold">{app.sla_target}%</td>
                            <td className="px-4 py-2.5 tabular-nums">
                              {app.total_resources} res • ${app.monthly_cost_usd.toLocaleString()}/mo
                            </td>
                            <td className="px-4 py-2.5">
                              <StatusBadge status={app.is_enabled ? app.health_status : "Disabled"} />
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => setInspectedAppId(app.id)}
                                  className="aaiop-btn-secondary h-7 px-2.5 text-[11px]"
                                  title="Inspect full application & owner details"
                                >
                                  <Eye className="h-3 w-3" />
                                  <span>Details</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
                                  className="aaiop-btn-primary h-7 px-2.5 text-[11px]"
                                  title="Open Observability Dashboard"
                                >
                                  <Activity className="h-3 w-3" />
                                  <span>Dashboard</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={ownerAppsPage.page}
                pageSize={ownerAppsPage.pageSize}
                totalItems={ownerAppsPage.totalItems}
                totalPages={ownerAppsPage.totalPages}
                onPageChange={ownerAppsPage.setPage}
                onPageSizeChange={ownerAppsPage.setPageSize}
              />
            </div>
          </div>
        ) : (
          <>
            {effectiveAuthBanner && (
              <div className="aaiop-card animate-fade-in flex flex-wrap items-center justify-between gap-3 border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs">
                <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Azure Portal authentication complete for{" "}
                    <strong>{effectiveAuthBanner.tenantName}</strong> —{" "}
                    <strong>{effectiveAuthBanner.subs}</strong> subscriptions,{" "}
                    <strong>{effectiveAuthBanner.rgs}</strong> resource groups, and{" "}
                    <strong>{effectiveAuthBanner.resources}</strong>{" "}
                    resources synced to Global Dashboard.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate("/subscriptions")}
                    className="aaiop-btn-secondary h-7 px-3 text-[11px]"
                  >
                    Inspect Subscriptions →
                  </button>
                  {recentAuthBanner && (
                    <button
                      type="button"
                      onClick={dismissAuthBanner}
                      className="rounded px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            )}

            {noActiveScope && (
              <div className="aaiop-card animate-fade-in flex flex-wrap items-center justify-between gap-3 border-amber-300 bg-amber-50/70 p-4 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                <div className="max-w-3xl space-y-1">
                  <div className="font-semibold text-amber-900 dark:text-amber-200">
                    {noSubscriptionsInTenant && activeTenant && !activeTenant.is_demo
                      ? `Authenticated to "${activeTenant.name}" (${activeTenant.azure_tenant_id}) — 0 Azure Subscriptions Found`
                      : mockDataEnabled
                      ? "All Subscriptions / Resource Groups are currently disabled."
                      : "Mock Data is disabled and no live Azure subscriptions are connected."}
                  </div>
                  <div className="text-amber-800/90 dark:text-amber-300/90">
                    {noSubscriptionsInTenant && activeTenant && !activeTenant.is_demo
                      ? `Microsoft Entra verified your account (${activeTenant.domain || activeTenant.azure_tenant_id}), and Azure Resource Manager returned 0 active subscriptions in this directory. Ensure you have a subscription or Reader RBAC role under this directory in portal.azure.com, or sign in with your subscription's Tenant ID.`
                      : "Enable your subscriptions & resource groups to synchronize Global Dashboard metrics and charts."}
                  </div>
                  {liveSyncMsg && (
                    <div className="mt-1 rounded bg-white/70 px-2.5 py-1 font-medium text-amber-950 dark:bg-black/30 dark:text-amber-100">
                      {liveSyncMsg}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {noSubscriptionsInTenant && activeTenant && !activeTenant.is_demo ? (
                    <>
                      {!isReadOnly && (
                        <button
                          onClick={handleLiveAzureSync}
                          disabled={syncing}
                          className="aaiop-btn-primary px-3.5"
                        >
                          Re-Sync Live from Azure
                        </button>
                      )}
                      <button
                        onClick={() => navigate("/login")}
                        className="aaiop-btn-secondary px-3"
                      >
                        Authenticate Another Tenant
                      </button>
                      <button
                        onClick={async () => {
                          setTenantId("11111111-1111-4111-8111-111111111111");
                          await api.post("/settings/mock-data", { enabled: true }).catch(() => {});
                          await queryClient.invalidateQueries();
                        }}
                        className="aaiop-btn-secondary px-3"
                      >
                        Switch to Demo Environment
                      </button>
                    </>
                  ) : (
                    !isReadOnly && (
                      <button
                        onClick={handleEnableAllScopeAndSync}
                        disabled={syncing}
                        className="aaiop-btn-primary px-3.5"
                      >
                        Enable All Subscriptions & Sync
                      </button>
                    )
                  )}
                </div>
              </div>
            )}

            <div className="stagger-grid grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <KpiTile
                label="Onboarded Applications"
                value={data?.kpis.applications ?? 0}
                hint="Click Portfolio to inspect"
                icon={<AppWindow className="h-4 w-4" />}
                tone="accent"
                spark={[40, 55, 65, 80, 100]}
                loading={gridLoading}
              />
              <KpiTile
                label="Discovered Azure Resources"
                value={data?.kpis.total_resources ?? 0}
                hint={`${data?.kpis.unmonitored_resources ?? 0} unmonitored`}
                icon={<Layers className="h-4 w-4" />}
                spark={[50, 62, 74, 88, 96]}
                loading={gridLoading}
              />
              <KpiTile
                label="Active Alerts"
                value={data?.kpis.active_alerts ?? 0}
                hint={`${data?.kpis.critical_alerts ?? 0} critical severity`}
                icon={<AlertTriangle className="h-4 w-4" />}
                tone={(data?.kpis.critical_alerts ?? 0) > 0 ? "danger" : "good"}
                spark={[30, 65, 45, 50, 35]}
                loading={gridLoading}
              />
              <KpiTile
                label="Monthly Cloud Run-Rate"
                value={data ? <AnimatedNumber value={data.kpis.monthly_cost_run_rate_usd} prefix="$" decimals={0} /> : "—"}
                hint="Includes estimated shared splits"
                icon={<DollarSign className="h-4 w-4" />}
                spark={[60, 64, 68, 71, 74]}
                loading={gridLoading}
              />
            </div>

            {/* Graphics Row: Category Bar + Health Donut + Daily Spend Trend */}
            {gridLoading || !data ? (
              <GridLoadingSkeleton variant="charts" count={3} />
            ) : (
              <OverviewChartsGrid data={data} theme={theme} onNavigate={navigate} />
            )}

            {/* Governance & Recent Changes Row */}
            <div className="stagger-grid grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="aaiop-card animate-fade-in p-4">
                <h2 className="mb-3 text-sm font-semibold">Governance & Risk Highlights</h2>
                <div className="space-y-2.5 text-xs">
                  <div
                    onClick={() => navigate("/security")}
                    className="flex cursor-pointer items-center justify-between rounded-lg bg-[var(--bg-subtle)] p-3 transition-colors hover:opacity-90"
                  >
                    <div className="flex items-center gap-2.5">
                      <ShieldAlert className="h-4 w-4 text-rose-500" />
                      <div>
                        <div className="font-semibold">Open Security Findings</div>
                        <div className="text-[11px] text-[var(--text-muted)]">Defender & NSG posture</div>
                      </div>
                    </div>
                    <span className="text-base font-bold tabular-nums">{data?.kpis.open_security_findings ?? 0}</span>
                  </div>

                  <div
                    onClick={() => navigate("/certificates")}
                    className="flex cursor-pointer items-center justify-between rounded-lg bg-[var(--bg-subtle)] p-3 transition-colors hover:opacity-90"
                  >
                    <div className="flex items-center gap-2.5">
                      <KeyRound className="h-4 w-4 text-amber-500" />
                      <div>
                        <div className="font-semibold">Expiring Certificates (≤30d)</div>
                        <div className="text-[11px] text-[var(--text-muted)]">Key Vault & App Gateway</div>
                      </div>
                    </div>
                    <span className="text-base font-bold tabular-nums">{data?.kpis.expiring_certificates_30d ?? 0}</span>
                  </div>
                </div>

                <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
                  <div className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">Recent Drift & Activity</div>
                  <div className="space-y-1.5">
                    {(data?.recent_changes || []).slice(0, 3).map((ch) => (
                      <div key={ch.id} className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium">{ch.resource_name}</span>
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          {ch.change_type}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Onboarded Applications Quick Access */}
              <div className="aaiop-card animate-fade-in p-4 lg:col-span-2">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">Onboarded Applications</h2>
                    <span className="aaiop-badge-accent rounded-full px-2 py-0.5 text-[10px] font-semibold">
                      {appsQuery.data?.items.length ?? 0}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setAppGridView("cards")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          appGridView === "cards"
                            ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <LayoutGrid className="h-3 w-3" />
                        <span>Cards</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAppGridView("matrix")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          appGridView === "matrix"
                            ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <List className="h-3 w-3" />
                        <span>Matrix</span>
                      </button>
                    </div>
                    <button onClick={() => navigate("/portfolio")} className="aaiop-link inline-flex items-center gap-1 text-xs">
                      View full portfolio <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {appsQuery.isLoading || syncing ? (
                  <GridLoadingSkeleton variant={appGridView === "matrix" ? "table" : "cards"} count={4} />
                ) : (
                  <TabContentTransition
                    tabKey={appGridView}
                    variant={appGridView === "matrix" ? "table" : "cards"}
                    count={4}
                    durationMs={220}
                    label={appGridView === "matrix" ? "Switching to Health & Cost Matrix..." : "Switching to Application Cards..."}
                  >
                    {appGridView === "matrix" ? (
                      <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[var(--bg-subtle)] text-[10px] uppercase text-[var(--text-muted)]">
                            <tr>
                              <th className="px-3 py-2">Application</th>
                              <th className="px-3 py-2">Health</th>
                              <th className="px-3 py-2">Scope</th>
                              <th className="px-3 py-2">SLA / Alerts</th>
                              <th className="px-3 py-2">Cost Share</th>
                              <th className="px-3 py-2">Owner</th>
                              <th className="px-3 py-2 text-right">Open</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-hairline)]">
                            {(() => {
                              const items = appsQuery.data?.items || [];
                              const maxCost = Math.max(...items.map((x) => x.monthly_cost_usd), 1);
                              return items.map((app) => {
                                const pct = Math.max(8, Math.round((app.monthly_cost_usd / maxCost) * 100));
                                return (
                                  <tr
                                    key={app.id}
                                    onClick={() => setInspectedAppId(app.id)}
                                    className="aaiop-row-hover cursor-pointer"
                                  >
                                    <td className="px-3 py-2">
                                      <div className="font-semibold text-[var(--accent-primary)]">{app.name}</div>
                                      <div className="text-[10px] text-[var(--text-muted)]">
                                        {app.app_code} • {app.environment}
                                      </div>
                                    </td>
                                    <td className="px-3 py-2"><StatusBadge status={app.health_status} /></td>
                                    <td className="px-3 py-2 tabular-nums text-[11px]">
                                      {app.total_resources} res • {app.resource_group_count} RG
                                    </td>
                                    <td className="px-3 py-2 tabular-nums text-[11px]">
                                      <span className="font-semibold">{app.sla_target}%</span>
                                      <span className="text-[var(--text-muted)]"> • {app.active_alerts} alerts</span>
                                    </td>
                                    <td className="px-3 py-2 min-w-[120px]">
                                      <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
                                        <span>${app.monthly_cost_usd.toLocaleString()}/mo</span>
                                      </div>
                                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                                        <div
                                          className="h-full rounded-full bg-[var(--accent-solid)] transition-all duration-500"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                    </td>
                                    <td className="px-3 py-2 text-[11px]">
                                      <div className="truncate font-medium max-w-[140px]">
                                        {app.business_owner || app.technical_owner || "Unassigned"}
                                      </div>
                                    </td>
                                    <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                                      <button
                                        type="button"
                                        onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
                                        className="aaiop-btn-secondary h-6.5 px-2 text-[10px]"
                                      >
                                        Dashboard →
                                      </button>
                                    </td>
                                  </tr>
                                );
                              });
                            })()}
                          </tbody>
                        </table>
                      </div>
                    ) : (appsQuery.data?.items || []).length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-4 py-8 text-center text-xs">
                        <div className="font-semibold text-[var(--text-primary)]">No applications onboarded in this tenant yet</div>
                        <p className="mt-1 max-w-md text-[11px] text-[var(--text-muted)]">
                          {(data?.kpis.total_resources ?? 0) > 0
                            ? `${data?.kpis.total_resources} live Azure resources have been discovered. Group them into an Application to unlock component mapping and SLO monitoring.`
                            : "Select an Azure subscription & resource group in the Onboarding Wizard to auto-discover resources and create application dashboards."}
                        </p>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => navigate("/onboarding")}
                            className="aaiop-btn-primary mt-3 h-8 px-3.5 text-xs"
                          >
                            <Rocket className="h-3.5 w-3.5" />
                            <span>Onboard Application</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {(appsQuery.data?.items || []).map((app) => (
                          <div
                            key={app.id}
                            onClick={() => setInspectedAppId(app.id)}
                            className="aaiop-card-hover cursor-pointer rounded-lg border border-[var(--border-hairline)] p-3.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold">{app.name}</div>
                                <div className="truncate text-[11px] text-[var(--text-muted)]">
                                  {app.app_code} • {app.environment} • SLA {app.sla_target}%
                                </div>
                              </div>
                              <StatusBadge status={app.health_status} />
                            </div>
                            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                              <div className="rounded bg-[var(--bg-subtle)] py-1.5">
                                <div className="font-semibold tabular-nums">{app.total_resources}</div>
                                <div className="text-[10px] text-[var(--text-muted)]">Resources</div>
                              </div>
                              <div className="rounded bg-[var(--bg-subtle)] py-1.5">
                                <div className="font-semibold tabular-nums">{app.active_alerts}</div>
                                <div className="text-[10px] text-[var(--text-muted)]">Alerts</div>
                              </div>
                              <div className="rounded bg-[var(--bg-subtle)] py-1.5">
                                <div className="font-semibold tabular-nums">${app.monthly_cost_usd.toLocaleString()}</div>
                                <div className="text-[10px] text-[var(--text-muted)]">Est. /mo</div>
                              </div>
                            </div>
                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-muted)]">
                              <span className="truncate">
                                Owner: <strong className="text-[var(--text-primary)]">{app.business_owner || app.technical_owner || "Unassigned"}</strong>
                              </span>
                              <span className="truncate">
                                Support: <strong className="text-[var(--text-secondary)]">{app.support_team || "Platform SRE"}</strong>
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </TabContentTransition>
                )}
              </div>
            </div>
          </>
        )}
      </TabContentTransition>

      <ApplicationDetailModal appId={inspectedAppId} onClose={() => setInspectedAppId(null)} />
    </div >
  );
}
