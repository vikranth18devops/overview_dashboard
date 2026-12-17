import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Responsive, WidthProvider, type Layout } from "react-grid-layout";
import {
  Activity,
  BarChart3,
  Clock,
  Copy,
  Download,
  Edit3,
  FileText,
  History,
  Layers,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { EChartPanel } from "../../charts/EChartPanel";
import { LogsAndTelemetryPanel } from "../../components/common/LogsAndTelemetryPanel";
import { EmptyState, GridLoadingSkeleton, GridUpdatingBadge, PageHeader, TabContentTransition } from "../../components/ui/Primitives";
import type { ApplicationSummary, AzureResource, Dashboard, DashboardPanel, TelemetryResult } from "../../types";

const ResponsiveGridLayout = WidthProvider(Responsive);

const TIME_RANGES = [
  { value: "5m", label: "Last 5m" },
  { value: "15m", label: "Last 15m" },
  { value: "30m", label: "Last 30m" },
  { value: "1h", label: "Last 1h" },
  { value: "3h", label: "Last 3h" },
  { value: "6h", label: "Last 6h" },
  { value: "12h", label: "Last 12h" },
  { value: "24h", label: "Last 24h" },
  { value: "7d", label: "Last 7d" },
  { value: "30d", label: "Last 30d" },
];

const REFRESH_OPTIONS = [
  { value: "off", label: "Off", ms: 0 },
  { value: "10s", label: "10s", ms: 10_000 },
  { value: "30s", label: "30s", ms: 30_000 },
  { value: "1m", label: "1m", ms: 60_000 },
  { value: "5m", label: "5m", ms: 300_000 },
];

const VISUALIZATIONS = [
  "timeseries",
  "line",
  "area",
  "bar",
  "stacked",
  "gauge",
  "stat",
  "pie",
  "heatmap",
  "table",
  "alert_panel",
];

export function DashboardWorkspacePage() {
  const { dashboardId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { theme, tenantId, isDemoMode, selectedSubscription, selectedResourceGroup, isReadOnly } = useApp();

  const [dashTab, setDashTab] = useState<"metrics" | "logs" | "telemetry">("metrics");
  const [selectedAppId, setSelectedAppId] = useState<string>(searchParams.get("appId") || "");
  const [activeDashId, setActiveDashId] = useState<string>(dashboardId || "");
  const [timeRange, setTimeRange] = useState("1h");
  const [refreshInterval, setRefreshInterval] = useState("30s");
  const [editMode, setEditMode] = useState(false);
  const [draftPanels, setDraftPanels] = useState<DashboardPanel[]>([]);
  const [variableValues, setVariableValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [showAddPanel, setShowAddPanel] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [drillPanel, setDrillPanel] = useState<DashboardPanel | null>(null);

  // Add Panel wizard state
  const [newPanel, setNewPanel] = useState({
    title: "New Azure Monitor Panel",
    description: "",
    row_group: "Custom Panels",
    data_source: "azure_monitor",
    resource_id: "",
    metric_name: "Percentage CPU",
    aggregation: "Average",
    time_grain: "PT5M",
    visualization: "timeseries",
    unit: "Percent",
    warning_threshold: "75",
    critical_threshold: "90",
  });
  const [previewData, setPreviewData] = useState<TelemetryResult | null>(null);

  const appsQuery = useQuery({
    queryKey: ["dash-apps", tenantId],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const allDashQuery = useQuery({
    queryKey: ["all-dashboards", tenantId],
    queryFn: () => api.get<{ items: Array<{ id: string; application_id?: string; title: string }> }>("/dashboards"),
  });

  const resourcesQuery = useQuery({
    queryKey: ["dash-resources", tenantId],
    queryFn: () => api.get<{ items: AzureResource[] }>("/azure/resources"),
  });

  // Resolve initial application and dashboard IDs
  useEffect(() => {
    const apps = appsQuery.data?.items || [];
    if (!selectedAppId && apps.length > 0) {
      setSelectedAppId(apps[0].id);
    }
    if (!activeDashId && dashboardId) {
      setActiveDashId(dashboardId);
    } else if (!activeDashId && allDashQuery.data?.items?.length) {
      const target = apps.find((a) => a.id === selectedAppId)?.default_dashboard_id || allDashQuery.data.items[0].id;
      setActiveDashId(target);
    }
  }, [appsQuery.data, allDashQuery.data, selectedAppId, activeDashId, dashboardId]);

  useEffect(() => {
    if (dashboardId && dashboardId !== activeDashId) {
      setActiveDashId(dashboardId);
    }
  }, [dashboardId, activeDashId]);

  const dashQuery = useQuery({
    queryKey: ["dashboard-detail", activeDashId],
    queryFn: () => api.get<Dashboard>(`/dashboards/${activeDashId}`),
    enabled: Boolean(activeDashId),
  });

  useEffect(() => {
    if (dashQuery.data) {
      setDraftPanels(dashQuery.data.panels);
      setTimeRange(dashQuery.data.time_range || "1h");
      setRefreshInterval(dashQuery.data.refresh_interval || "30s");
      const vars: Record<string, string> = {};
      dashQuery.data.variables.forEach((v) => {
        vars[v.name] = v.current_value || "All";
      });
      setVariableValues(vars);
      if (dashQuery.data.application_id) {
        setSelectedAppId(dashQuery.data.application_id);
      }
    }
  }, [dashQuery.data]);

  const refreshMs = REFRESH_OPTIONS.find((r) => r.value === refreshInterval)?.ms || 0;

  const telemetryQuery = useQuery({
    queryKey: [
      "dashboard-telemetry",
      dashQuery.data?.application_id,
      activeDashId,
      timeRange,
      variableValues.subscription,
      variableValues.resource_group,
      variableValues.resource,
    ],
    queryFn: async () => {
      if (!dashQuery.data?.application_id) return { panels: {} as Record<string, TelemetryResult> };
      const params = new URLSearchParams({ time_range: timeRange });
      if (variableValues.subscription && variableValues.subscription !== "All") {
        params.set("subscription_id", variableValues.subscription);
      }
      if (variableValues.resource_group && variableValues.resource_group !== "All") {
        params.set("resource_group", variableValues.resource_group);
      }
      if (variableValues.resource && variableValues.resource !== "All") {
        const resMatch = (resourcesQuery.data?.items || []).find((r) => r.name === variableValues.resource);
        if (resMatch) params.set("resource_id", resMatch.id);
      }
      return api.get<{ panels: Record<string, TelemetryResult> }>(
        `/applications/${dashQuery.data.application_id}/metrics?${params.toString()}`
      );
    },
    enabled: Boolean(dashQuery.data?.application_id),
    refetchInterval: refreshMs > 0 ? refreshMs : false,
  });

  const handleLayoutChange = (layout: Layout[]) => {
    if (!editMode) return;
    setDraftPanels((prev) =>
      prev.map((p) => {
        const l = layout.find((item) => item.i === p.id);
        if (!l) return p;
        return { ...p, grid_x: l.x, grid_y: l.y, grid_w: l.w, grid_h: l.h };
      })
    );
  };

  const handleSaveDashboard = async () => {
    if (!activeDashId) return;
    setSaving(true);
    try {
      await api.put(`/dashboards/${activeDashId}`, {
        time_range: timeRange,
        refresh_interval: refreshInterval,
        variables: variableValues,
        panels: draftPanels,
        save_note: "Updated layout and filters",
      });
      setEditMode(false);
      await queryClient.invalidateQueries({ queryKey: ["dashboard-detail", activeDashId] });
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!activeDashId) return;
    const copy = await api.post<Dashboard>(`/dashboards/${activeDashId}/duplicate`);
    await queryClient.invalidateQueries({ queryKey: ["all-dashboards"] });
    navigate(`/dashboards/${copy.id}`);
  };

  const handleExport = () => {
    if (!dashQuery.data) return;
    const blob = new Blob([JSON.stringify(dashQuery.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${dashQuery.data.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteDashboard = async () => {
    if (!activeDashId) return;
    if (!window.confirm("Delete this dashboard? This action archives the dashboard configuration.")) return;
    await api.delete(`/dashboards/${activeDashId}`);
    await queryClient.invalidateQueries({ queryKey: ["all-dashboards"] });
    setActiveDashId("");
    navigate("/dashboards");
  };

  const handleClonePanel = async (panelId: string) => {
    await api.post(`/panels/${panelId}/clone`);
    await queryClient.invalidateQueries({ queryKey: ["dashboard-detail", activeDashId] });
  };

  const handleDeletePanel = async (panelId: string) => {
    await api.delete(`/panels/${panelId}`);
    setDraftPanels((prev) => prev.filter((p) => p.id !== panelId));
    await queryClient.invalidateQueries({ queryKey: ["dashboard-detail", activeDashId] });
  };

  const handlePreviewNewPanel = async () => {
    const res = await api.post<TelemetryResult>("/metrics/query", {
      application_id: selectedAppId || undefined,
      resource_id: newPanel.resource_id || undefined,
      data_source: newPanel.data_source,
      metric_name: newPanel.metric_name,
      unit: newPanel.unit,
      time_range: timeRange,
      aggregation: newPanel.aggregation,
      time_grain: newPanel.time_grain,
    });
    setPreviewData(res);
  };

  const handleAddPanel = async () => {
    if (!activeDashId) return;
    await api.post(`/dashboards/${activeDashId}/panels`, {
      title: newPanel.title,
      description: newPanel.description,
      row_group: newPanel.row_group,
      data_source: newPanel.data_source,
      resource_id: newPanel.resource_id || null,
      metric_name: newPanel.metric_name,
      aggregation: newPanel.aggregation,
      time_grain: newPanel.time_grain,
      visualization: newPanel.visualization,
      unit: newPanel.unit,
      thresholds: {
        warning: Number(newPanel.warning_threshold) || undefined,
        critical: Number(newPanel.critical_threshold) || undefined,
      },
      grid_x: 0,
      grid_y: 0,
      grid_w: 6,
      grid_h: 4,
    });
    setShowAddPanel(false);
    setPreviewData(null);
    await queryClient.invalidateQueries({ queryKey: ["dashboard-detail", activeDashId] });
    await queryClient.invalidateQueries({ queryKey: ["dashboard-telemetry"] });
  };

  const appDashboards = useMemo(() => {
    return (allDashQuery.data?.items || []).filter((d) => !selectedAppId || d.application_id === selectedAppId);
  }, [allDashQuery.data, selectedAppId]);

  const layouts = useMemo(
    () => ({
      lg: draftPanels.map((p) => ({
        i: p.id,
        x: p.grid_x,
        y: p.grid_y,
        w: p.grid_w,
        h: p.grid_h,
        minW: 2,
        minH: 2,
      })),
    }),
    [draftPanels]
  );

  if (!dashQuery.data && !dashQuery.isLoading) {
    return (
      <EmptyState
        title="No Observability Dashboard Selected"
        description="Select an onboarded application or run the Onboarding Wizard to auto-generate an Azure observability dashboard."
        action={
          <button
            onClick={() => navigate("/onboarding")}
            className="aaiop-btn-primary h-8 px-4"
          >
            Onboard Application
          </button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={dashQuery.data?.title || "Observability Dashboard"}
        subtitle={dashQuery.data?.description || "Dynamic Grafana-inspired Azure Monitor & SRE telemetry workspace."}
        badge={
          isDemoMode ? (
            <span className="aaiop-badge-accent rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
              Demo Telemetry
            </span>
          ) : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedAppId}
              onChange={(e) => {
                const nextApp = e.target.value;
                setSelectedAppId(nextApp);
                const appObj = (appsQuery.data?.items || []).find((a) => a.id === nextApp);
                if (appObj?.default_dashboard_id) {
                  navigate(`/dashboards/${appObj.default_dashboard_id}?appId=${nextApp}`);
                }
              }}
              className="aaiop-input h-8 px-2.5 text-xs"
            >
              {(appsQuery.data?.items || []).map((a) => (
                <option key={a.id} value={a.id}>
                  App: {a.name}
                </option>
              ))}
            </select>

            <select
              value={activeDashId}
              onChange={(e) => navigate(`/dashboards/${e.target.value}`)}
              className="aaiop-input h-8 px-2.5 text-xs"
            >
              {appDashboards.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 h-8">
              <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <select
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value)}
                className="bg-transparent text-xs font-medium focus:outline-none"
              >
                {TIME_RANGES.map((tr) => (
                  <option key={tr.value} value={tr.value} className="bg-[var(--bg-surface)]">
                    {tr.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 h-8">
              <RefreshCw
                onClick={() => telemetryQuery.refetch()}
                className={`h-3.5 w-3.5 cursor-pointer text-[var(--text-muted)] ${telemetryQuery.isFetching ? "animate-spin text-[var(--accent-primary)]" : ""}`}
              />
              <select
                value={refreshInterval}
                onChange={(e) => setRefreshInterval(e.target.value)}
                className="bg-transparent text-xs font-medium focus:outline-none"
              >
                {REFRESH_OPTIONS.map((ro) => (
                  <option key={ro.value} value={ro.value} className="bg-[var(--bg-surface)]">
                    Refresh: {ro.label}
                  </option>
                ))}
              </select>
            </div>

            {!isReadOnly && (
              <>
                <button
                  onClick={() => setShowAddPanel(true)}
                  className="aaiop-btn-primary h-8 px-3"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Panel
                </button>

                <button
                  onClick={() => setEditMode((e) => !e)}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-xs font-medium ${
                    editMode
                      ? "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {editMode ? "Editing Layout" : "Edit Layout"}
                </button>

                <button
                  onClick={handleSaveDashboard}
                  disabled={saving}
                  className="aaiop-card inline-flex h-8 items-center gap-1 px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  <Save className="h-3.5 w-3.5 text-emerald-600" />
                  {saving ? "Saving..." : "Save"}
                </button>

                <button onClick={handleDuplicate} title="Duplicate Dashboard" className="aaiop-card inline-flex h-8 items-center px-2.5 hover:bg-[var(--bg-subtle)]">
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button onClick={handleExport} title="Export JSON" className="aaiop-card inline-flex h-8 items-center px-2.5 hover:bg-[var(--bg-subtle)]">
              <Download className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => setShowHistory((h) => !h)} title="Version History" className="aaiop-card inline-flex h-8 items-center px-2.5 hover:bg-[var(--bg-subtle)]">
              <History className="h-3.5 w-3.5" />
            </button>
            {!isReadOnly && (
              <button onClick={handleDeleteDashboard} title="Delete Dashboard" className="aaiop-card inline-flex h-8 items-center px-2.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        }
      />

      {/* Application Owner & SLA Reference Strip */}
      {(() => {
        const currentApp = (appsQuery.data?.items || []).find(
          (a) => a.id === (dashQuery.data?.application_id || selectedAppId)
        );
        if (!currentApp) return null;
        return (
          <div className="aaiop-banner-gradient flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent-primary)]">
                <UserCheck className="h-3.5 w-3.5" />
                Owner Reference:
              </span>
              <span>
                <span className="text-[var(--text-muted)]">Business:</span>{" "}
                <strong>{currentApp.business_owner || "Not specified"}</strong>
              </span>
              <span>
                <span className="text-[var(--text-muted)]">Technical:</span>{" "}
                <strong>{currentApp.technical_owner || "Not specified"}</strong>
              </span>
              <span>
                <span className="text-[var(--text-muted)]">Support Team:</span>{" "}
                <strong>{currentApp.support_team || "Not specified"}</strong>
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-medium">
                <ShieldCheck className="h-3 w-3 text-emerald-600" />
                SLA {currentApp.sla_target}%
              </span>
              <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-medium text-[var(--text-secondary)]">
                {currentApp.business_unit || "Enterprise"}
              </span>
            </div>
          </div>
        );
      })()}

      {/* Dynamic Dashboard Variables Bar */}
      {(dashQuery.data?.variables || []).length > 0 && (
        <div className="aaiop-card flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-muted)]">
            <Layers className="h-3.5 w-3.5" />
            Variables:
          </span>
          {dashQuery.data?.variables.map((v) => (
            <div key={v.id} className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)]">{v.label}:</span>
              <select
                value={variableValues[v.name] || "All"}
                onChange={(e) => setVariableValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
                className="aaiop-input h-7 px-2 text-xs"
              >
                {v.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {/* Version History Collapsible Drawer */}
      {showHistory && dashQuery.data && (
        <div className="aaiop-card p-3.5 text-xs">
          <div className="mb-2 flex items-center justify-between font-semibold">
            <span>Dashboard Version History (v{dashQuery.data.version})</span>
            <button onClick={() => setShowHistory(false)}><X className="h-4 w-4" /></button>
          </div>
          <div className="space-y-1">
            {dashQuery.data.version_history.slice().reverse().map((vh) => (
              <div key={vh.version} className="flex items-center justify-between rounded bg-[var(--bg-subtle)] px-2.5 py-1.5">
                <span>v{vh.version} — {vh.note || "Saved"}</span>
                <span className="text-[var(--text-muted)]">{new Date(vh.saved_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Internal Graphical Workspace Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-1 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
        {[
          { id: "metrics" as const, label: `Metrics & Panels (${draftPanels.length})`, icon: BarChart3 },
          { id: "logs" as const, label: "Application Logs & Traces", icon: FileText },
          { id: "telemetry" as const, label: "Telemetry Explorer", icon: Activity },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = dashTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setDashTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-t-lg border px-3 py-2 font-semibold transition-all ${
                active
                  ? "border-[var(--border-hairline)] border-b-transparent bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs"
                  : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
        </div>
        <GridUpdatingBadge active={telemetryQuery.isFetching || dashQuery.isFetching} label="Refreshing panels..." />
      </div>

      <TabContentTransition
        tabKey={dashTab}
        isLoading={dashTab === "metrics" && dashQuery.isLoading}
        variant="charts"
        count={dashTab === "metrics" ? 6 : 2}
        label={
          dashTab === "logs"
            ? "Loading application logs & traces..."
            : dashTab === "telemetry"
            ? "Loading telemetry explorer..."
            : "Loading dashboard panels..."
        }
      >
      {dashTab === "metrics" && !dashQuery.isLoading && (
        <ResponsiveGridLayout
          className="layout"
          layouts={layouts}
          breakpoints={{ lg: 1100, md: 820, sm: 540, xs: 0 }}
          cols={{ lg: 12, md: 12, sm: 6, xs: 4 }}
          rowHeight={56}
          isDraggable={!isReadOnly && editMode}
          isResizable={!isReadOnly && editMode}
          onLayoutChange={handleLayoutChange}
          draggableHandle=".panel-drag-handle"
        >
          {draftPanels.map((panel) => {
            const telemetry = telemetryQuery.data?.panels?.[panel.id];
            return (
              <div key={panel.id} className="aaiop-card flex flex-col overflow-hidden p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className={`min-w-0 flex-1 ${!isReadOnly && editMode ? "panel-drag-handle cursor-move" : ""}`}>
                    <div className="truncate text-xs font-semibold text-[var(--text-primary)]">{panel.title}</div>
                    <div className="truncate text-[10px] text-[var(--text-muted)]">
                      {panel.row_group} • {panel.metric_name}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setDrillPanel(panel)}
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-primary)] hover:bg-[var(--bg-subtle)]"
                      title="Drill down"
                    >
                      Inspect
                    </button>
                    {!isReadOnly && editMode && (
                      <>
                        <button
                          onClick={() => handleClonePanel(panel.id)}
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                          title="Clone panel"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => handleDeletePanel(panel.id)}
                          className="rounded p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Delete panel"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="min-h-0 flex-1">
                  <EChartPanel panel={panel} telemetry={telemetry} theme={theme} />
                </div>
              </div>
            );
          })}
        </ResponsiveGridLayout>
      )}

      {dashTab === "logs" && (
        <LogsAndTelemetryPanel
          applicationId={dashQuery.data?.application_id || selectedAppId || undefined}
          subscriptionId={
            variableValues.subscription && variableValues.subscription !== "All"
              ? variableValues.subscription
              : selectedSubscription || undefined
          }
          resourceGroup={
            variableValues.resource_group && variableValues.resource_group !== "All"
              ? variableValues.resource_group
              : selectedResourceGroup || undefined
          }
          timeRange={timeRange}
        />
      )}

      {dashTab === "telemetry" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="aaiop-card p-3.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Dashboard Panels</div>
              <div className="mt-1 text-xl font-bold text-[var(--text-primary)]">{draftPanels.length}</div>
              <div className="text-[11px] font-medium text-[var(--accent-primary)]">Window: {timeRange}</div>
            </div>
            <div className="aaiop-card p-3.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Live Metric Streams</div>
              <div className="mt-1 text-xl font-bold text-emerald-600">
                {draftPanels.filter((p) => telemetryQuery.data?.panels?.[p.id]?.status === "ok").length}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Refresh: {refreshInterval}</div>
            </div>
            <div className="aaiop-card p-3.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Unconfigured Panels</div>
              <div className="mt-1 text-xl font-bold text-amber-600">
                {
                  draftPanels.filter(
                    (p) => telemetryQuery.data?.panels?.[p.id]?.status === "Monitoring Not Configured"
                  ).length
                }
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">No fabricated fallback</div>
            </div>
            <div className="aaiop-card p-3.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Active App Scope</div>
              <div className="mt-1 truncate text-sm font-bold text-[var(--text-primary)]">
                {(appsQuery.data?.items || []).find((a) => a.id === (dashQuery.data?.application_id || selectedAppId))?.name ||
                  "Selected Application"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {selectedResourceGroup || selectedSubscription || "All enabled scopes"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {draftPanels.slice(0, 6).map((panel) => {
              const telemetry = telemetryQuery.data?.panels?.[panel.id];
              return (
                <div key={`exp-${panel.id}`} className="aaiop-card p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--text-primary)]">{panel.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {panel.metric_namespace || "Azure Monitor"} • {panel.metric_name} ({panel.aggregation})
                      </div>
                    </div>
                    <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold">
                      {telemetry?.status === "ok" && telemetry.current !== undefined
                        ? `${telemetry.current} ${panel.unit}`
                        : telemetry?.status || "Loading"}
                    </span>
                  </div>
                  <div className="h-44">
                    <EChartPanel
                      panel={{ ...panel, visualization: panel.visualization === "stat" ? "area" : panel.visualization }}
                      telemetry={telemetry}
                      theme={theme}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      </TabContentTransition>

      {/* Add Panel Wizard Modal */}
      {showAddPanel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card max-h-[90vh] w-full max-w-3xl overflow-y-auto p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Add Dashboard Panel</h3>
              <button onClick={() => setShowAddPanel(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
              <div>
                <label className="mb-1 block font-medium">Panel Title</label>
                <input
                  value={newPanel.title}
                  onChange={(e) => setNewPanel({ ...newPanel, title: e.target.value })}
                  className="aaiop-input h-8 w-full px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Row Group</label>
                <input
                  value={newPanel.row_group}
                  onChange={(e) => setNewPanel({ ...newPanel, row_group: e.target.value })}
                  className="aaiop-input h-8 w-full px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Azure Resource</label>
                <select
                  value={newPanel.resource_id}
                  onChange={(e) => {
                    const rid = e.target.value;
                    const r = (resourcesQuery.data?.items || []).find((x) => x.id === rid);
                    const firstMetric = r?.available_metrics?.[0];
                    setNewPanel({
                      ...newPanel,
                      resource_id: rid,
                      metric_name: firstMetric?.name || newPanel.metric_name,
                      unit: firstMetric?.unit || newPanel.unit,
                    });
                  }}
                  className="aaiop-input h-8 w-full px-2"
                >
                  <option value="">Select target resource...</option>
                  {(resourcesQuery.data?.items || []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.category})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Metric Name</label>
                <input
                  value={newPanel.metric_name}
                  onChange={(e) => setNewPanel({ ...newPanel, metric_name: e.target.value })}
                  className="aaiop-input h-8 w-full px-2.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Visualization</label>
                <select
                  value={newPanel.visualization}
                  onChange={(e) => setNewPanel({ ...newPanel, visualization: e.target.value })}
                  className="aaiop-input h-8 w-full px-2"
                >
                  {VISUALIZATIONS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Aggregation & Unit</label>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newPanel.aggregation}
                    onChange={(e) => setNewPanel({ ...newPanel, aggregation: e.target.value })}
                    className="aaiop-input h-8 px-2"
                  >
                    <option value="Average">Average</option>
                    <option value="Maximum">Maximum</option>
                    <option value="Total">Total</option>
                  </select>
                  <input
                    value={newPanel.unit}
                    onChange={(e) => setNewPanel({ ...newPanel, unit: e.target.value })}
                    className="aaiop-input h-8 px-2"
                  />
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-[var(--border-hairline)] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold">Live Metric Preview</span>
                <button
                  onClick={handlePreviewNewPanel}
                  className="rounded border border-[var(--border-hairline)] px-2.5 py-1 font-medium hover:bg-[var(--bg-subtle)]"
                >
                  Run Preview Query
                </button>
              </div>
              <div className="h-44">
                {previewData ? (
                  <EChartPanel
                    panel={{
                      id: "preview",
                      dashboard_id: activeDashId,
                      title: newPanel.title,
                      row_group: newPanel.row_group,
                      data_source: newPanel.data_source,
                      metric_name: newPanel.metric_name,
                      aggregation: newPanel.aggregation,
                      time_grain: newPanel.time_grain,
                      visualization: newPanel.visualization,
                      unit: newPanel.unit,
                      thresholds: {},
                      legend_config: {},
                      grid_x: 0,
                      grid_y: 0,
                      grid_w: 6,
                      grid_h: 4,
                    }}
                    telemetry={previewData}
                    theme={theme}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                    Click "Run Preview Query" to test the metric before saving.
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowAddPanel(false)} className="aaiop-card px-3.5 py-1.5 text-xs font-medium">
                Cancel
              </button>
              <button onClick={handleAddPanel} className="aaiop-btn-primary h-8 px-4">
                Save Panel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drill-down Inspector Modal */}
      {drillPanel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card w-full max-w-3xl p-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">{drillPanel.title} — Drill-Down</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Metric: {drillPanel.metric_name} ({drillPanel.unit}) • Time range: {timeRange}
                </p>
              </div>
              <button onClick={() => setDrillPanel(null)}><X className="h-4 w-4" /></button>
            </div>
            <div className="h-72">
              <EChartPanel
                panel={{ ...drillPanel, visualization: drillPanel.visualization === "stat" ? "area" : drillPanel.visualization }}
                telemetry={telemetryQuery.data?.panels?.[drillPanel.id]}
                theme={theme}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
