import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as echarts from "echarts";
import { AlertCircle, CheckCircle2, DollarSign, KeyRound, Plus, Server, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { GridLoadingSkeleton, GridUpdatingBadge, KpiTile, PageHeader, StatusBadge, TabContentTransition } from "../../components/ui/Primitives";
import { PaginationBar, usePagination } from "../../components/ui/Pagination";
import { ScopeRequiredPrompt, ScopeSelectorBar } from "../../components/common/ScopeSelectorBar";
import type { ApplicationSummary } from "../../types";

export function SrePage() {
  const { tenantId, theme, selectedLocation, isReadOnly } = useApp();
  const queryClient = useQueryClient();
  const [subscriptionId, setSubscriptionId] = useState("");
  const [resourceGroup, setResourceGroup] = useState("");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [showAdd, setShowAdd] = useState(false);
  const [sreTab, setSreTab] = useState<"slos" | "incidents">("slos");
  const [form, setForm] = useState({ application_id: "", name: "", sli_type: "availability", target_percentage: 99.9, window_days: 30 });
  const sloChartRef = useRef<HTMLDivElement>(null);

  const hasScope = Boolean(subscriptionId && resourceGroup);

  const appsQuery = useQuery({
    queryKey: ["sre-apps", tenantId],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const sreQuery = useQuery({
    queryKey: ["sre-overview", tenantId, subscriptionId, resourceGroup, location],
    queryFn: () => {
      const params = new URLSearchParams({
        subscription_id: subscriptionId,
        resource_group: resourceGroup,
      });
      if (location) params.set("location", location);
      return api.get<{
        slos: Array<{
          id: string;
          name: string;
          sli_type: string;
          target_percentage: number;
          current_sli_value: number | null;
          error_budget_remaining_pct: number | null;
          compliant: boolean | null;
          window_days: number;
          measurement_valid: boolean;
        }>;
        summary: {
          total_slos: number;
          compliant_slos: number;
          incident_count: number;
          open_incidents: number;
          avg_mttr_minutes: number | null;
          avg_mttd_minutes: number | null;
        };
        incidents: Array<{
          id: string;
          title: string;
          severity: string;
          status: string;
          assigned_to?: string;
          mttr_minutes?: number | null;
          mttd_minutes?: number | null;
          detected_at: string;
        }>;
      }>(`/sre?${params.toString()}`);
    },
    enabled: hasScope,
  });

  const handleCreateSlo = async () => {
    const appId = form.application_id || appsQuery.data?.items?.[0]?.id;
    if (!appId || !form.name) return;
    await api.post("/sre/slos", { ...form, application_id: appId });
    setShowAdd(false);
    setForm({ application_id: "", name: "", sli_type: "availability", target_percentage: 99.9, window_days: 30 });
    await queryClient.invalidateQueries({ queryKey: ["sre-overview"] });
  };

  const s = sreQuery.data?.summary;
  const sloPage = usePagination(sreQuery.data?.slos || [], 8);

  useEffect(() => {
    if (!sloChartRef.current || !(sreQuery.data?.slos || []).length) return;
    const chart = echarts.init(sloChartRef.current);
    const isDark = theme === "dark";
    const slos = sreQuery.data?.slos || [];
    chart.setOption({
      animation: true,
      animationDuration: 650,
      tooltip: { trigger: "axis" },
      grid: { top: 14, left: 42, right: 16, bottom: 26 },
      xAxis: {
        type: "category",
        data: slos.map((x) => x.name),
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        max: 100,
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10, formatter: "{value}%" },
        splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
      },
      series: [
        {
          name: "Error Budget Remaining %",
          type: "bar",
          barWidth: 28,
          data: slos.map((x) => ({
            value: x.error_budget_remaining_pct ?? 0,
            itemStyle: {
              borderRadius: [4, 4, 0, 0],
              color: (x.error_budget_remaining_pct ?? 0) >= 60 ? "#10b981" : (x.error_budget_remaining_pct ?? 0) >= 25 ? "#f59e0b" : "#e11d48",
            },
          })),
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(sloChartRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [sreQuery.data, theme]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="SRE & Reliability Management"
        subtitle="Configured SLIs, SLO targets, error budget burn tracking, and MTTR/MTTD metrics calculated strictly from valid measurement windows."
        actions={
          <div className="flex items-center gap-2">
            <GridUpdatingBadge active={sreQuery.isFetching} label="Refreshing SLOs..." />
            {!isReadOnly && (
              <button onClick={() => setShowAdd(true)} className="aaiop-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>Configure SLO</span>
              </button>
            )}
          </div>
        }
      />

      <ScopeSelectorBar
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={setSubscriptionId}
        onResourceGroupChange={setResourceGroup}
        onLocationChange={setLocation}
      />

      {!hasScope ? (
        <ScopeRequiredPrompt moduleName="SRE & Reliability Management" />
      ) : sreQuery.isLoading ? (
        <div className="space-y-4">
          <GridLoadingSkeleton variant="kpi" count={4} />
          <GridLoadingSkeleton variant="table" count={4} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile label="Configured SLOs" value={s?.total_slos ?? 0} hint={`${s?.compliant_slos ?? 0} meeting target`} icon={<ShieldCheck className="h-4 w-4" />} tone="good" spark={[70, 80, 90, 95, 100]} />
            <KpiTile label="Open Incidents" value={s?.open_incidents ?? 0} hint={`${s?.incident_count ?? 0} total recorded`} tone={(s?.open_incidents ?? 0) > 0 ? "warn" : "good"} spark={[40, 20, 35, 15, 10]} />
            <KpiTile label="Mean Time to Detect (MTTD)" value={s?.avg_mttd_minutes !== null && s?.avg_mttd_minutes !== undefined ? `${s.avg_mttd_minutes} min` : "N/A"} tone="accent" />
            <KpiTile label="Mean Time to Recovery (MTTR)" value={s?.avg_mttr_minutes !== null && s?.avg_mttr_minutes !== undefined ? `${s.avg_mttr_minutes} min` : "N/A"} />
          </div>

          <div className="flex gap-1 border-b border-[var(--border-hairline)] text-xs">
            {[
              { id: "slos" as const, label: `SLOs & Error Budget (${sreQuery.data?.slos.length ?? 0})` },
              { id: "incidents" as const, label: `Incidents & MTTR (${sreQuery.data?.incidents.length ?? 0})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setSreTab(t.id)}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${sreTab === t.id
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <TabContentTransition
            tabKey={sreTab}
            variant={sreTab === "incidents" ? "table" : "charts"}
            count={sreTab === "incidents" ? 4 : 2}
            label={sreTab === "incidents" ? "Loading incidents & MTTR..." : "Loading SLO error budgets..."}
          >
            {sreTab === "incidents" ? (
              <div className="aaiop-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-2">Incident Title</th>
                      <th className="px-4 py-2">Severity</th>
                      <th className="px-4 py-2">Assigned Team</th>
                      <th className="px-4 py-2">MTTD / MTTR</th>
                      <th className="px-4 py-2">Detected</th>
                      <th className="px-4 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {(sreQuery.data?.incidents || []).map((inc) => (
                      <tr key={inc.id}>
                        <td className="px-4 py-2.5 font-semibold">{inc.title}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={inc.severity} /></td>
                        <td className="px-4 py-2.5">{inc.assigned_to || "SRE On-Call"}</td>
                        <td className="px-4 py-2.5 tabular-nums">
                          {inc.mttd_minutes ?? "—"}m / {inc.mttr_minutes ?? "—"}m
                        </td>
                        <td className="px-4 py-2.5 text-[var(--text-muted)]">{new Date(inc.detected_at).toLocaleString()}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={inc.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <>
                <div className="aaiop-card aaiop-card-hover p-4">
                  <div className="mb-2 text-xs font-semibold">SLO Error Budget Remaining (%)</div>
                  <div ref={sloChartRef} className="h-44 w-full" />
                </div>

                <div className="aaiop-card overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                      <tr>
                        <th className="px-4 py-2">SLO Name</th>
                        <th className="px-4 py-2">SLI Type</th>
                        <th className="px-4 py-2">Target</th>
                        <th className="px-4 py-2">Measured SLI</th>
                        <th className="px-4 py-2">Error Budget Remaining</th>
                        <th className="px-4 py-2">Window</th>
                        <th className="px-4 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {sloPage.pagedItems.map((slo) => (
                        <tr key={slo.id}>
                          <td className="px-4 py-3 font-semibold">{slo.name}</td>
                          <td className="px-4 py-3 uppercase">{slo.sli_type}</td>
                          <td className="px-4 py-3 tabular-nums">{slo.target_percentage}%</td>
                          <td className="px-4 py-3 tabular-nums">{slo.current_sli_value !== null ? `${slo.current_sli_value}%` : "No valid telemetry"}</td>
                          <td className="px-4 py-3">
                            {slo.error_budget_remaining_pct !== null ? (
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-24 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                                  <div className="h-full bg-emerald-500" style={{ width: `${slo.error_budget_remaining_pct}%` }} />
                                </div>
                                <span className="tabular-nums font-medium">{slo.error_budget_remaining_pct}%</span>
                              </div>
                            ) : (
                              "Invalid"
                            )}
                          </td>
                          <td className="px-4 py-3">{slo.window_days}d</td>
                          <td className="px-4 py-3">
                            <StatusBadge status={slo.compliant ? "Healthy" : "Warning"} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <PaginationBar
                    page={sloPage.page}
                    pageSize={sloPage.pageSize}
                    totalItems={sloPage.totalItems}
                    totalPages={sloPage.totalPages}
                    onPageChange={sloPage.setPage}
                    onPageSizeChange={sloPage.setPageSize}
                  />
                </div>
              </>
            )}
          </TabContentTransition>
        </>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card w-full max-w-md p-5 text-xs shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Create SLO Target</span>
              <button onClick={() => setShowAdd(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block font-medium">Application</label>
                <select value={form.application_id} onChange={(e) => setForm({ ...form, application_id: e.target.value })} className="aaiop-input h-8 w-full px-2">
                  {(appsQuery.data?.items || []).map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">SLO Name</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="API Availability 99.9%" className="aaiop-input h-8 w-full px-2.5" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block font-medium">SLI Type</label>
                  <select value={form.sli_type} onChange={(e) => setForm({ ...form, sli_type: e.target.value })} className="aaiop-input h-8 w-full px-2">
                    <option value="availability">Availability</option>
                    <option value="latency">Latency</option>
                    <option value="error_rate">Error Rate</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium">Target (%)</label>
                  <input type="number" step="0.01" value={form.target_percentage} onChange={(e) => setForm({ ...form, target_percentage: Number(e.target.value) })} className="aaiop-input h-8 w-full px-2.5" />
                </div>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowAdd(false)} className="aaiop-card px-3 py-1.5">Cancel</button>
              <button onClick={handleCreateSlo} className="aaiop-btn-primary h-8 px-3.5">Save SLO</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OverallStatusBanner({
  moduleLabel,
  overallStatus,
  summaryText,
  subscriptionId,
  resourceGroup,
  location,
  resourceName,
}: {
  moduleLabel: string;
  overallStatus?: string;
  summaryText?: string;
  subscriptionId: string;
  resourceGroup: string;
  location?: string;
  resourceName?: string;
}) {
  const statusLower = (overallStatus || "").toLowerCase();
  const tone =
    statusLower.includes("critical") || statusLower.includes("expired")
      ? "danger"
      : statusLower.includes("action") || statusLower.includes("optimization") || statusLower.includes("renewal")
        ? "warn"
        : statusLower.includes("no ")
          ? "neutral"
          : "good";

  const toneClasses =
    tone === "danger"
      ? "border-rose-300 bg-rose-50/75 text-rose-950 dark:border-rose-900 dark:bg-rose-950/35 dark:text-rose-100"
      : tone === "warn"
        ? "border-amber-300 bg-amber-50/75 text-amber-950 dark:border-amber-900 dark:bg-amber-950/35 dark:text-amber-100"
        : tone === "neutral"
          ? "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
          : "border-emerald-300 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/35 dark:text-emerald-100";

  const scopeParts = [
    subscriptionId ? `Subscription: ${subscriptionId.slice(0, 8)}…` : "All Enabled Subscriptions",
    resourceGroup ? `RG: ${resourceGroup}` : "All Resource Groups",
    location ? `Location: ${location}` : "All Locations",
    resourceName ? `Resource: ${resourceName}` : "All Resources",
  ];

  return (
    <div className={`rounded-xl border px-4 py-3 text-xs ${toneClasses}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {tone === "good" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-current" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold uppercase tracking-wide text-[11px]">{moduleLabel} Overall Status:</span>
              <StatusBadge status={overallStatus || "Loading"} />
            </div>
            {summaryText && <p className="mt-0.5 text-xs opacity-90">{summaryText}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {scopeParts.map((part) => (
            <span
              key={part}
              className="rounded-md border border-current/20 bg-white/60 px-2 py-0.5 font-medium dark:bg-black/25"
            >
              {part}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SecurityPage() {
  const { tenantId, theme, selectedSubscription, selectedResourceGroup, selectedLocation, isReadOnly } = useApp();
  const queryClient = useQueryClient();
  const [subscriptionId, setSubscriptionId] = useState(selectedSubscription !== "all" ? selectedSubscription : "");
  const [resourceGroup, setResourceGroup] = useState(selectedResourceGroup !== "all" ? selectedResourceGroup : "");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [resourceId, setResourceId] = useState("");
  const [sevFilter, setSevFilter] = useState("");
  const [secTab, setSecTab] = useState<"posture" | "resources">("posture");
  const secChartRef = useRef<HTMLDivElement>(null);

  const secQuery = useQuery({
    queryKey: ["security-overview", tenantId, subscriptionId, resourceGroup, location, resourceId, sevFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (subscriptionId) params.set("subscription_id", subscriptionId);
      if (resourceGroup) params.set("resource_group", resourceGroup);
      if (location) params.set("location", location);
      if (resourceId) params.set("resource_id", resourceId);
      if (sevFilter) params.set("severity", sevFilter);
      const qs = params.toString();
      return api.get<{
        summary: {
          overall_status: string;
          overall_summary_text: string;
          assessed_resources: number;
          open_findings: number;
          critical: number;
          high: number;
          medium: number;
          public_exposures: number;
          inventory_coverage_note: string;
        };
        resources: Array<{
          id: string;
          name: string;
          category: string;
          resource_type: string;
          resource_group: string;
          subscription_id: string;
          location: string;
          health_status: string;
        }>;
        items: Array<{
          id: string;
          title: string;
          description?: string;
          severity: string;
          category: string;
          compliance_standard?: string;
          remediation?: string;
          status: string;
          is_public_exposure: boolean;
          resource_id?: string;
          resource_name?: string;
          resource_group?: string;
          subscription_id?: string;
          location?: string;
        }>;
      }>(qs ? `/security?${qs}` : "/security");
    },
  });

  const handleMitigate = async (id: string) => {
    await api.put(`/security/findings/${id}?status=Mitigated`);
    await queryClient.invalidateQueries({ queryKey: ["security-overview"] });
  };

  const sum = secQuery.data?.summary;
  const scopedResources = secQuery.data?.resources || [];
  const selectedResourceName = scopedResources.find((r) => r.id === resourceId)?.name;
  const findingsPage = usePagination(secQuery.data?.items || [], 6);

  useEffect(() => {
    if (!secChartRef.current || !sum) return;
    const chart = echarts.init(secChartRef.current);
    const isDark = theme === "dark";
    const css = getComputedStyle(document.documentElement);
    const pCol = css.getPropertyValue("--accent-primary").trim() || "#4f46e5";
    chart.setOption({
      animation: true,
      animationDuration: 650,
      tooltip: { trigger: "item" },
      legend: { bottom: 0, textStyle: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 11 } },
      series: [
        {
          type: "pie",
          radius: ["48%", "74%"],
          center: ["50%", "44%"],
          data: [
            { name: "Critical", value: sum.critical, itemStyle: { color: "#e11d48" } },
            { name: "High", value: sum.high, itemStyle: { color: "#f59e0b" } },
            { name: "Medium", value: sum.medium, itemStyle: { color: pCol } },
          ],
          label: { show: false },
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(secChartRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [sum, theme]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security & Compliance Posture"
        subtitle="Overall security posture and resource-level Microsoft Defender recommendations scoped by Subscription, Resource Group, and Azure Resource."
        actions={<GridUpdatingBadge active={secQuery.isFetching} label="Refreshing findings..." />}
      />

      <ScopeSelectorBar
        allowAll
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={(sub) => {
          setSubscriptionId(sub);
          setResourceId("");
        }}
        onResourceGroupChange={(rg) => {
          setResourceGroup(rg);
          setResourceId("");
        }}
        onLocationChange={(loc) => {
          setLocation(loc);
          setResourceId("");
        }}
        extra={
          <div className="flex items-center gap-2">
            <Server className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            <select
              aria-label="Select Azure Resource"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
              className="aaiop-input h-8 min-w-[200px] px-2.5 text-xs"
            >
              <option value="">All Resources ({scopedResources.length})</option>
              {scopedResources.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.location})
                </option>
              ))}
            </select>
          </div>
        }
      />

      <OverallStatusBanner
        moduleLabel="Security & Compliance"
        overallStatus={sum?.overall_status}
        summaryText={sum?.overall_summary_text}
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        resourceName={selectedResourceName}
      />

      {secQuery.isLoading ? (
        <div className="space-y-4">
          <GridLoadingSkeleton variant="kpi" count={4} />
          <GridLoadingSkeleton variant="table" count={4} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
            <div className="grid grid-cols-2 gap-3.5 lg:col-span-3">
              <KpiTile label="Open Findings" value={sum?.open_findings ?? 0} icon={<ShieldAlert className="h-4 w-4" />} tone="warn" spark={[4, 6, 5, 3, sum?.open_findings ?? 3]} />
              <KpiTile label="Critical Severity" value={sum?.critical ?? 0} tone={(sum?.critical ?? 0) > 0 ? "danger" : "good"} />
              <KpiTile label="High Severity" value={sum?.high ?? 0} tone={(sum?.high ?? 0) > 0 ? "warn" : "good"} />
              <KpiTile label="Public Exposure Risks" value={sum?.public_exposures ?? 0} tone={(sum?.public_exposures ?? 0) > 0 ? "danger" : "good"} />
            </div>
            <div className="aaiop-card aaiop-card-hover p-3.5">
              <div className="text-xs font-semibold">Findings by Severity</div>
              <div ref={secChartRef} className="h-44 w-full" />
            </div>
          </div>

          {sum?.inventory_coverage_note && (
            <div className="aaiop-banner-gradient px-4 py-2 text-xs text-[var(--text-primary)]">
              {sum.inventory_coverage_note}
            </div>
          )}

          <div className="flex gap-1 border-b border-[var(--border-hairline)] text-xs">
            {[
              { id: "posture" as const, label: `Posture & Recommendations (${secQuery.data?.items.length ?? 0})` },
              { id: "resources" as const, label: `Assessed Resources Matrix (${scopedResources.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setSecTab(t.id)}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${secTab === t.id
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <TabContentTransition
            tabKey={secTab}
            variant="table"
            count={4}
            label={secTab === "resources" ? "Loading assessed resources..." : "Loading security recommendations..."}
          >
            {secTab === "resources" ? (
              <div className="aaiop-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-2">Resource Name</th>
                      <th className="px-4 py-2">Category</th>
                      <th className="px-4 py-2">Resource Group</th>
                      <th className="px-4 py-2">Location</th>
                      <th className="px-4 py-2">Health</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {scopedResources.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-semibold">{r.name}</td>
                        <td className="px-4 py-2.5">{r.category}</td>
                        <td className="px-4 py-2.5 text-[var(--text-muted)]">{r.resource_group}</td>
                        <td className="px-4 py-2.5 text-[var(--text-muted)]">{r.location}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={r.health_status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="aaiop-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
                  <span className="text-xs font-semibold">
                    Security Recommendations ({secQuery.data?.items.length ?? 0})
                  </span>
                  <select value={sevFilter} onChange={(e) => setSevFilter(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
                    <option value="">All Severities</option>
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                  </select>
                </div>
                <div className="divide-y divide-[var(--border-hairline)]">
                  {findingsPage.pagedItems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                      No security findings matching the current Subscription / Resource Group / Resource filter.
                    </div>
                  ) : (
                    findingsPage.pagedItems.map((f) => (
                      <div key={f.id} className="flex flex-wrap items-start justify-between gap-3 p-4 text-xs">
                        <div className="max-w-3xl space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={f.severity} />
                            <span className="font-semibold text-[var(--text-primary)]">{f.title}</span>
                            {f.is_public_exposure && (
                              <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                Public Exposure
                              </span>
                            )}
                          </div>
                          <div className="text-[var(--text-secondary)]">
                            Resource: <strong>{f.resource_name || "Subscription Scope"}</strong>
                            {f.resource_group ? ` • RG: ${f.resource_group}` : ""}
                            {f.location ? ` • Location: ${f.location}` : ""} • Standard: {f.compliance_standard || "MCSB"}
                          </div>
                          {f.remediation && <div className="text-[11px] text-[var(--text-muted)]">Remediation: {f.remediation}</div>}
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={f.status} />
                          {f.status === "Open" && !isReadOnly && (
                            <button
                              onClick={() => handleMitigate(f.id)}
                              className="aaiop-btn-secondary h-7 px-2.5 text-[11px]"
                            >
                              Mark Mitigated
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <PaginationBar
                  page={findingsPage.page}
                  pageSize={findingsPage.pageSize}
                  totalItems={findingsPage.totalItems}
                  totalPages={findingsPage.totalPages}
                  onPageChange={findingsPage.setPage}
                  onPageSizeChange={findingsPage.setPageSize}
                />
              </div>
            )}
          </TabContentTransition>
        </>
      )}
    </div>
  );
}

export function CostPage() {
  const { tenantId, theme, selectedSubscription, selectedResourceGroup, selectedLocation } = useApp();
  const [subscriptionId, setSubscriptionId] = useState(selectedSubscription !== "all" ? selectedSubscription : "");
  const [resourceGroup, setResourceGroup] = useState(selectedResourceGroup !== "all" ? selectedResourceGroup : "");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [resourceId, setResourceId] = useState("");
  const [costTab, setCostTab] = useState<"overview" | "breakdown" | "savings">("overview");
  const trendRef = useRef<HTMLDivElement>(null);

  const costQuery = useQuery({
    queryKey: ["cost-intel", tenantId, subscriptionId, resourceGroup, location, resourceId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (subscriptionId) params.set("subscription_id", subscriptionId);
      if (resourceGroup) params.set("resource_group", resourceGroup);
      if (location) params.set("location", location);
      if (resourceId) params.set("resource_id", resourceId);
      const qs = params.toString();
      return api.get<{
        summary: {
          overall_status: string;
          overall_summary_text: string;
          window_total_usd: number;
          direct_cost_usd: number;
          estimated_shared_cost_usd: number;
          projected_monthly_usd: number;
          days_tracked: number;
          scoped_resources: number;
        };
        resources: Array<{ id: string; name: string; category: string; resource_group: string; subscription_id: string; location: string }>;
        daily_trend: Array<{ date: string; amount: number }>;
        by_component: Array<{ component: string; amount: number; is_estimated: boolean; method?: string }>;
        by_resource: Array<{
          resource_id: string | null;
          resource_name: string;
          category: string;
          subscription_id: string;
          resource_group: string;
          location?: string;
          amount: number;
          is_estimated: boolean;
          allocation_method?: string;
        }>;
        optimization_opportunities: Array<{ title: string; estimated_monthly_savings_usd: number }>;
      }>(qs ? `/cost?${qs}` : "/cost");
    },
  });

  const s = costQuery.data?.summary;
  const scopedResources = costQuery.data?.resources || [];
  const selectedResourceName = scopedResources.find((r) => r.id === resourceId)?.name;
  const resourceCostPage = usePagination(costQuery.data?.by_resource || [], 6);

  useEffect(() => {
    if (!trendRef.current || !costQuery.data) return;
    const chart = echarts.init(trendRef.current);
    const isDark = theme === "dark";
    const css = getComputedStyle(document.documentElement);
    const pCol = css.getPropertyValue("--accent-primary").trim() || "#4f46e5";
    const sCol = css.getPropertyValue("--accent-secondary").trim() || "#0ea5e9";
    chart.setOption({
      animation: true,
      animationDuration: 600,
      tooltip: { trigger: "axis" },
      grid: { top: 18, left: 48, right: 16, bottom: 28 },
      xAxis: { type: "category", data: costQuery.data.daily_trend.map((d) => d.date), axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 } },
      yAxis: { type: "value", axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10, formatter: "${value}" }, splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } } },
      series: [
        {
          type: "line",
          smooth: true,
          data: costQuery.data.daily_trend.map((d) => d.amount),
          itemStyle: { color: pCol },
          lineStyle: { width: 2.5, color: pCol },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: `${pCol}36` },
              { offset: 1, color: `${sCol}06` },
            ]),
          },
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(trendRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [costQuery.data, theme]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Cost Intelligence (FinOps)"
        subtitle="Overall spend health and detailed resource-wise Azure costs filtered by Subscription, Resource Group, and Azure Resource."
        actions={<GridUpdatingBadge active={costQuery.isFetching} label="Refreshing FinOps..." />}
      />

      <ScopeSelectorBar
        allowAll
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={(sub) => {
          setSubscriptionId(sub);
          setResourceId("");
        }}
        onResourceGroupChange={(rg) => {
          setResourceGroup(rg);
          setResourceId("");
        }}
        onLocationChange={(loc) => {
          setLocation(loc);
          setResourceId("");
        }}
        extra={
          <div className="flex items-center gap-2">
            <Server className="h-3.5 w-3.5 text-sky-600" />
            <select
              aria-label="Select Azure Resource"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
              className="aaiop-input h-8 min-w-[200px] px-2.5 text-xs"
            >
              <option value="">All Resources ({scopedResources.length})</option>
              {scopedResources.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.location})
                </option>
              ))}
            </select>
          </div>
        }
      />

      <OverallStatusBanner
        moduleLabel="Cost Intelligence"
        overallStatus={s?.overall_status}
        summaryText={s?.overall_summary_text}
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        resourceName={selectedResourceName}
      />

      {costQuery.isLoading ? (
        <div className="space-y-4">
          <GridLoadingSkeleton variant="kpi" count={4} />
          <GridLoadingSkeleton variant="charts" count={2} />
          <GridLoadingSkeleton variant="table" count={4} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile label="Projected Monthly Run-Rate" value={s ? `$${s.projected_monthly_usd.toLocaleString()}` : "—"} icon={<DollarSign className="h-4 w-4" />} tone="accent" spark={[58, 63, 66, 70, 75]} />
            <KpiTile label="Tracked Window Total" value={s ? `$${s.window_total_usd.toLocaleString()}` : "—"} hint={`${s?.days_tracked ?? 0} days`} spark={[44, 52, 60, 68, 72]} />
            <KpiTile label="Direct Resource Cost" value={s ? `$${s.direct_cost_usd.toLocaleString()}` : "—"} tone="good" />
            <KpiTile label="Estimated Shared Cost" value={s ? `$${s.estimated_shared_cost_usd.toLocaleString()}` : "—"} hint="Allocated shared infra" tone="warn" />
          </div>

          <div className="flex gap-1 border-b border-[var(--border-hairline)] text-xs">
            {[
              { id: "overview" as const, label: "Spend Analytics & Component Mix" },
              { id: "breakdown" as const, label: `Resource Cost Breakdown (${resourceCostPage.totalItems})` },
              { id: "savings" as const, label: `Optimization Savings (${costQuery.data?.optimization_opportunities.length ?? 0})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setCostTab(t.id)}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${costTab === t.id
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <TabContentTransition
            tabKey={costTab}
            variant={costTab === "breakdown" ? "table" : costTab === "savings" ? "cards" : "charts"}
            count={costTab === "overview" ? 2 : 4}
            label={
              costTab === "breakdown"
                ? "Loading resource cost breakdown..."
                : costTab === "savings"
                  ? "Loading optimization recommendations..."
                  : "Loading spend analytics..."
            }
          >
            {costTab === "overview" && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="aaiop-card aaiop-card-hover p-4 lg:col-span-2">
                  <h3 className="mb-2 text-sm font-semibold">Daily Azure Spend Trend (USD)</h3>
                  <div ref={trendRef} className="h-64 w-full" />
                </div>
                <div className="aaiop-card aaiop-card-hover p-4 text-xs">
                  <h3 className="mb-3 text-sm font-semibold">Cost by Application Component</h3>
                  <div className="space-y-2.5">
                    {(costQuery.data?.by_component || []).map((c) => {
                      const pct = s?.window_total_usd ? Math.round((c.amount / s.window_total_usd) * 100) : 0;
                      return (
                        <div key={c.component} className="rounded-lg bg-[var(--bg-subtle)] p-2.5">
                          <div className="flex items-center justify-between font-semibold">
                            <span>{c.component}</span>
                            <span className="tabular-nums">${c.amount.toLocaleString()} ({pct}%)</span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/70 dark:bg-slate-800">
                            <div
                              className={`h-full rounded-full ${c.is_estimated ? "bg-amber-500" : "bg-[var(--accent-primary)]"}`}
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                          {c.is_estimated && (
                            <div className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                              Estimated allocation: {c.method}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Resource-wise Cost Breakdown Table */}
            {costTab === "breakdown" && (
              <div className="aaiop-card overflow-hidden">
                <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">
                  Resource & Resource Group Cost Breakdown ({resourceCostPage.totalItems})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                      <tr>
                        <th className="px-4 py-2">Resource / Bucket</th>
                        <th className="px-4 py-2">Category</th>
                        <th className="px-4 py-2">Resource Group</th>
                        <th className="px-4 py-2">Location</th>
                        <th className="px-4 py-2">Allocation</th>
                        <th className="px-4 py-2 text-right">Window Spend</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {resourceCostPage.pagedItems.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-[var(--text-muted)]">
                            No cost records found for selected scope.
                          </td>
                        </tr>
                      ) : (
                        resourceCostPage.pagedItems.map((row, idx) => (
                          <tr key={`${row.resource_name}-${idx}`}>
                            <td className="px-4 py-2.5 font-semibold">{row.resource_name}</td>
                            <td className="px-4 py-2.5">{row.category}</td>
                            <td className="px-4 py-2.5 text-[var(--text-muted)]">{row.resource_group}</td>
                            <td className="px-4 py-2.5 text-[var(--text-muted)]">{row.location || "eastus"}</td>
                            <td className="px-4 py-2.5">
                              <StatusBadge status={row.is_estimated ? "Warning" : "Healthy"} />
                              <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">
                                {row.is_estimated ? row.allocation_method || "Shared" : "Direct"}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums">${row.amount.toLocaleString()}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={resourceCostPage.page}
                  pageSize={resourceCostPage.pageSize}
                  totalItems={resourceCostPage.totalItems}
                  totalPages={resourceCostPage.totalPages}
                  onPageChange={resourceCostPage.setPage}
                  onPageSizeChange={resourceCostPage.setPageSize}
                />
              </div>
            )}

            {costTab === "savings" && (
              <div className="aaiop-card p-4 text-xs">
                <h3 className="mb-2.5 text-sm font-semibold">Optimization Opportunities</h3>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {(costQuery.data?.optimization_opportunities || []).map((op, i) => (
                    <div key={i} className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] p-3">
                      <span className="font-medium">{op.title}</span>
                      <span className="font-bold text-emerald-600 tabular-nums">Save ~${op.estimated_monthly_savings_usd}/mo</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </TabContentTransition>
        </>
      )
      }
    </div >
  );
}

export function CertificatesPage() {
  const { tenantId, theme, selectedSubscription, selectedResourceGroup, selectedLocation } = useApp();
  const [subscriptionId, setSubscriptionId] = useState(selectedSubscription !== "all" ? selectedSubscription : "");
  const [resourceGroup, setResourceGroup] = useState(selectedResourceGroup !== "all" ? selectedResourceGroup : "");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [resourceId, setResourceId] = useState("");
  const [certTab, setCertTab] = useState<"chart" | "inventory">("chart");
  const certBarRef = useRef<HTMLDivElement>(null);

  const certQuery = useQuery({
    queryKey: ["certificates", tenantId, subscriptionId, resourceGroup, location, resourceId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (subscriptionId) params.set("subscription_id", subscriptionId);
      if (resourceGroup) params.set("resource_group", resourceGroup);
      if (location) params.set("location", location);
      if (resourceId) params.set("resource_id", resourceId);
      const qs = params.toString();
      return api.get<{
        summary: {
          overall_status: string;
          overall_summary_text: string;
          total: number;
          expired: number;
          within_7d: number;
          within_15d: number;
          within_30d: number;
          valid: number;
        };
        resources: Array<{ id: string; name: string; category: string; resource_group: string; subscription_id: string; location: string }>;
        items: Array<{
          id: string;
          name: string;
          issuer: string;
          thumbprint: string;
          expiry_date: string;
          days_remaining: number;
          source: string;
          environment: string;
          status: string;
          resource_name?: string;
          resource_group?: string;
          subscription_id?: string;
          location?: string;
        }>;
      }>(qs ? `/certificates?${qs}` : "/certificates");
    },
  });

  const sum = certQuery.data?.summary;
  const scopedResources = certQuery.data?.resources || [];
  const selectedResourceName = scopedResources.find((r) => r.id === resourceId)?.name;
  const certPage = usePagination(certQuery.data?.items || [], 8);

  useEffect(() => {
    if (!certBarRef.current || !sum) return;
    const chart = echarts.init(certBarRef.current);
    const isDark = theme === "dark";
    const css = getComputedStyle(document.documentElement);
    const pCol = css.getPropertyValue("--accent-primary").trim() || "#4f46e5";
    chart.setOption({
      animation: true,
      animationDuration: 650,
      tooltip: { trigger: "axis" },
      grid: { top: 14, left: 32, right: 16, bottom: 26 },
      xAxis: {
        type: "category",
        data: ["Expired", "≤ 7d", "≤ 15d", "≤ 30d", "Valid"],
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
        splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
      },
      series: [
        {
          type: "bar",
          barWidth: 28,
          data: [
            { value: sum.expired, itemStyle: { color: "#e11d48", borderRadius: [4, 4, 0, 0] } },
            { value: sum.within_7d, itemStyle: { color: "#f97316", borderRadius: [4, 4, 0, 0] } },
            { value: sum.within_15d, itemStyle: { color: "#f59e0b", borderRadius: [4, 4, 0, 0] } },
            { value: sum.within_30d, itemStyle: { color: pCol, borderRadius: [4, 4, 0, 0] } },
            { value: sum.valid, itemStyle: { color: "#10b981", borderRadius: [4, 4, 0, 0] } },
          ],
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(certBarRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [sum, theme]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Certificate Management"
        subtitle="Overall TLS certificate posture and expiry inventory scoped by Subscription, Resource Group, and Azure Resource."
        actions={<GridUpdatingBadge active={certQuery.isFetching} label="Refreshing certs..." />}
      />

      <ScopeSelectorBar
        allowAll
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={(sub) => {
          setSubscriptionId(sub);
          setResourceId("");
        }}
        onResourceGroupChange={(rg) => {
          setResourceGroup(rg);
          setResourceId("");
        }}
        onLocationChange={(loc) => {
          setLocation(loc);
          setResourceId("");
        }}
        extra={
          <div className="flex items-center gap-2">
            <Server className="h-3.5 w-3.5 text-sky-600" />
            <select
              aria-label="Select Azure Resource"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
              className="aaiop-input h-8 min-w-[200px] px-2.5 text-xs"
            >
              <option value="">All Resources ({scopedResources.length})</option>
              {scopedResources.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.location})
                </option>
              ))}
            </select>
          </div>
        }
      />

      <OverallStatusBanner
        moduleLabel="Certificate Compliance"
        overallStatus={sum?.overall_status}
        summaryText={sum?.overall_summary_text}
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        resourceName={selectedResourceName}
      />

      {certQuery.isLoading ? (
        <div className="space-y-4">
          <GridLoadingSkeleton variant="kpi" count={4} />
          <GridLoadingSkeleton variant="table" count={4} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
            <KpiTile label="Expired" value={sum?.expired ?? 0} tone={(sum?.expired ?? 0) > 0 ? "danger" : "good"} icon={<KeyRound className="h-4 w-4" />} />
            <KpiTile label="Expiring ≤ 7d" value={sum?.within_7d ?? 0} tone={(sum?.within_7d ?? 0) > 0 ? "danger" : "good"} />
            <KpiTile label="Expiring ≤ 15d" value={sum?.within_15d ?? 0} tone={(sum?.within_15d ?? 0) > 0 ? "warn" : "good"} />
            <KpiTile label="Expiring ≤ 30d" value={sum?.within_30d ?? 0} />
            <KpiTile label="Valid (>30d)" value={sum?.valid ?? 0} tone="good" />
          </div>

          <div className="flex gap-1 border-b border-[var(--border-hairline)] text-xs">
            {[
              { id: "chart" as const, label: "Expiry Summary & Chart" },
              { id: "inventory" as const, label: `Certificate Inventory Table (${certQuery.data?.items.length ?? 0})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setCertTab(t.id)}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${certTab === t.id
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <TabContentTransition
            tabKey={certTab}
            variant={certTab === "inventory" ? "table" : "charts"}
            count={certTab === "inventory" ? 5 : 2}
            label={certTab === "inventory" ? "Loading certificate inventory..." : "Loading expiry summary chart..."}
          >
            {certTab === "chart" ? (
              <div className="aaiop-card aaiop-card-hover p-4">
                <div className="mb-2 text-xs font-semibold">Certificate Expiry Buckets</div>
                <div ref={certBarRef} className="h-52 w-full" />
              </div>
            ) : (
              <div className="aaiop-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-2">Certificate Name</th>
                      <th className="px-4 py-2">Resource, RG & Location</th>
                      <th className="px-4 py-2">Issuer</th>
                      <th className="px-4 py-2">Source</th>
                      <th className="px-4 py-2">Thumbprint</th>
                      <th className="px-4 py-2">Expiry Date</th>
                      <th className="px-4 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {certPage.pagedItems.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-[var(--text-muted)]">
                          No certificates found for the selected Subscription / Resource Group / Resource scope.
                        </td>
                      </tr>
                    ) : (
                      certPage.pagedItems.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-semibold">{c.name}</td>
                          <td className="px-4 py-2.5">
                            <div>{c.resource_name || "Application / Vault Scope"}</div>
                            {(c.resource_group || c.location) && (
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {c.resource_group || "—"}
                                {c.location ? ` • ${c.location}` : ""}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[var(--text-secondary)]">{c.issuer}</td>
                          <td className="px-4 py-2.5">{c.source}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">{c.thumbprint.slice(0, 16)}…</td>
                          <td className="px-4 py-2.5 tabular-nums">
                            {new Date(c.expiry_date).toLocaleDateString()} ({c.days_remaining}d)
                          </td>
                          <td className="px-4 py-2.5"><StatusBadge status={c.status} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                <PaginationBar
                  page={certPage.page}
                  pageSize={certPage.pageSize}
                  totalItems={certPage.totalItems}
                  totalPages={certPage.totalPages}
                  onPageChange={certPage.setPage}
                  onPageSizeChange={certPage.setPageSize}
                />
              </div>
            )}
          </TabContentTransition>
        </>
      )}
    </div>
  );
}
