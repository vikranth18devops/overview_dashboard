import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as echarts from "echarts";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  ArrowRight,
  DollarSign,
  KeyRound,
  Layers,
  RefreshCw,
  Rocket,
  ShieldAlert,
} from "lucide-react";
import { api } from "../services/api";
import { useApp } from "../contexts/AppContext";
import { AnimatedNumber, GridLoadingSkeleton, GridUpdatingBadge, KpiTile, PageHeader, StatusBadge } from "../components/ui/Primitives";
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

export function GlobalDashboardPage() {
  const { theme, colorPalette, tenantId, mockDataEnabled, selectedSubscription, selectedResourceGroup, selectedLocation } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const barRef = useRef<HTMLDivElement>(null);
  const donutRef = useRef<HTMLDivElement>(null);
  const costRef = useRef<HTMLDivElement>(null);
  const [syncing, setSyncing] = useState(false);
  const [activeTab, setActiveTab] = useState<"overview" | "apps" | "logs">("overview");

  const overviewQuery = useQuery({
    queryKey: ["overview", tenantId, selectedSubscription, selectedResourceGroup, selectedLocation],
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
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const data = overviewQuery.data;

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

  // Chart 1: Resources by Category (animated bar)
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
  }, [data, theme, colorPalette]);

  // Chart 2: Resource Health Ring Donut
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
  }, [data, theme, colorPalette]);

  // Chart 3: Daily Cloud Spend Trend (smooth area)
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
  }, [data, theme, colorPalette]);

  const noActiveScope = !overviewQuery.isLoading && (data?.kpis.total_resources ?? 0) === 0;
  const gridLoading = overviewQuery.isLoading || syncing;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Azure Estate Global Intelligence"
        subtitle="Unified telemetry, resource inventory, FinOps, security posture, and SRE reliability across onboarded Azure applications."
        badge={
          <div className="flex items-center gap-2">
            {data?.is_demo && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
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
              <RefreshCw className={`h-3.5 w-3.5 text-sky-600 ${syncing ? "animate-spin" : ""}`} />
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
              <Activity className="h-3.5 w-3.5 text-sky-600" />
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
            className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${
              activeTab === tab.id
                ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "logs" ? (
        <LogsAndTelemetryPanel
          subscriptionId={selectedSubscription}
          resourceGroup={selectedResourceGroup}
          location={selectedLocation}
          timeRange="1h"
        />
      ) : activeTab === "apps" ? (
        <div className="space-y-4 animate-fade-in">
          <div className="aaiop-card overflow-x-auto">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">
              <span>Onboarded Applications & Owner Reference ({appsQuery.data?.items.length ?? 0})</span>
              <button onClick={() => navigate("/portfolio")} className="text-indigo-600 hover:underline dark:text-indigo-400">
                Open Portfolio Manager →
              </button>
            </div>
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
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {(appsQuery.data?.items || []).map((app) => (
                  <tr
                    key={app.id}
                    onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
                    className="cursor-pointer transition-colors hover:bg-indigo-50/50 dark:hover:bg-indigo-950/30"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-indigo-700 dark:text-indigo-300">{app.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{app.app_code} • {app.environment}</div>
                    </td>
                    <td className="px-4 py-2.5 font-medium">{app.business_owner || "—"}</td>
                    <td className="px-4 py-2.5">{app.technical_owner || "—"}</td>
                    <td className="px-4 py-2.5 text-[var(--text-muted)]">{app.support_team || "—"}</td>
                    <td className="px-4 py-2.5 tabular-nums font-semibold">{app.sla_target}%</td>
                    <td className="px-4 py-2.5 tabular-nums">{app.total_resources} res • ${app.monthly_cost_usd.toLocaleString()}/mo</td>
                    <td className="px-4 py-2.5"><StatusBadge status={app.health_status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {noActiveScope && (
        <div className="aaiop-card animate-fade-in flex flex-wrap items-center justify-between gap-3 border-amber-300 bg-amber-50/70 p-4 text-xs dark:border-amber-800 dark:bg-amber-950/30">
          <div>
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              {mockDataEnabled
                ? "All Subscriptions / Resource Groups are currently disabled."
                : "Mock Data is disabled and no live Azure subscriptions are connected."}
            </div>
            <div className="mt-0.5 text-amber-800/80 dark:text-amber-300/80">
              Enable your subscriptions & resource groups to synchronize Global Dashboard metrics and charts.
            </div>
          </div>
          <button
            onClick={handleEnableAllScopeAndSync}
            disabled={syncing}
            className="rounded-lg bg-sky-600 px-3.5 py-2 font-semibold text-white hover:bg-sky-700"
          >
            Enable All Subscriptions & Sync
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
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
      {gridLoading ? (
        <GridLoadingSkeleton variant="charts" count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="aaiop-card aaiop-card-hover animate-fade-in p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Resources by Category</h2>
              <button onClick={() => navigate("/discovery")} className="text-xs font-medium text-sky-600 hover:underline whitespace-nowrap">
                Inventory →
              </button>
            </div>
            <div ref={barRef} className="h-56 w-full" />
          </div>

          <div className="aaiop-card aaiop-card-hover animate-fade-in p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Resource Health Distribution</h2>
              <button onClick={() => navigate("/infrastructure")} className="text-xs font-medium text-sky-600 hover:underline whitespace-nowrap">
                Monitor →
              </button>
            </div>
            <div ref={donutRef} className="h-56 w-full" />
          </div>

          <div className="aaiop-card aaiop-card-hover animate-fade-in p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">14-Day Cloud Spend Trend</h2>
              <button onClick={() => navigate("/cost")} className="text-xs font-medium text-sky-600 hover:underline whitespace-nowrap">
                FinOps →
              </button>
            </div>
            <div ref={costRef} className="h-56 w-full" />
          </div>
        </div>
      )}

      {/* Governance & Recent Changes Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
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
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Onboarded Applications</h2>
            <button onClick={() => navigate("/portfolio")} className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:underline">
              View full portfolio <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {appsQuery.isLoading || syncing ? (
            <GridLoadingSkeleton variant="cards" count={4} />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {(appsQuery.data?.items || []).map((app) => (
                <div
                  key={app.id}
                  onClick={() => navigate(`/dashboards/${app.default_dashboard_id || ""}?appId=${app.id}`)}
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
        </div>
      </div>
        </>
      )}
    </div>
  );
}
