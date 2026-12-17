import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cpu, Database, LayoutGrid, List } from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { EChartPanel } from "../../charts/EChartPanel";
import { EmptyState, GridLoadingSkeleton, GridUpdatingBadge, PageHeader, StatusBadge, TabContentTransition } from "../../components/ui/Primitives";
import { ScopeRequiredPrompt, ScopeSelectorBar } from "../../components/common/ScopeSelectorBar";
import { LogsAndTelemetryPanel } from "../../components/common/LogsAndTelemetryPanel";
import type { TelemetryResult } from "../../types";

export function InfrastructureMonitoringPage() {
  const { tenantId, theme, selectedLocation } = useApp();
  const [subscriptionId, setSubscriptionId] = useState("");
  const [resourceGroup, setResourceGroup] = useState("");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [category, setCategory] = useState("ALL");
  const [timeRange, setTimeRange] = useState("1h");
  const [infraTab, setInfraTab] = useState<"metrics" | "logs">("metrics");
  const [infraView, setInfraView] = useState<"cards" | "matrix">("cards");

  const hasScope = Boolean(subscriptionId && resourceGroup);

  const infraQuery = useQuery({
    queryKey: ["infra-mon", tenantId, subscriptionId, resourceGroup, location, category, timeRange],
    queryFn: () => {
      const params = new URLSearchParams({
        subscription_id: subscriptionId,
        resource_group: resourceGroup,
        time_range: timeRange,
      });
      if (location) params.set("location", location);
      if (category !== "ALL") params.set("category", category);
      return api.get<{
        items: Array<{
          id: string;
          name: string;
          resource_type: string;
          category: string;
          resource_group: string;
          location: string;
          sku?: string;
          health_status: string;
          monitoring_configured: boolean;
          primary_metric: string;
          telemetry: TelemetryResult;
        }>;
      }>(`/monitoring/infrastructure?${params.toString()}`);
    },
    enabled: hasScope,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Infrastructure Monitoring"
        subtitle="Resource-specific Azure Monitor telemetry across Virtual Machines, App Services, AKS, Databases, Networking, and Storage."
      />

      <ScopeSelectorBar
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={setSubscriptionId}
        onResourceGroupChange={setResourceGroup}
        onLocationChange={setLocation}
        extra={
          <select value={timeRange} onChange={(e) => setTimeRange(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
            <option value="15m">Last 15m</option>
            <option value="1h">Last 1h</option>
            <option value="6h">Last 6h</option>
            <option value="24h">Last 24h</option>
          </select>
        }
      />

      {!hasScope ? (
        <ScopeRequiredPrompt moduleName="Infrastructure Monitoring" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] text-xs">
            <div className="flex gap-1">
              <button
                onClick={() => setInfraTab("metrics")}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${
                  infraTab === "metrics"
                    ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                Metric Charts
              </button>
              <button
                onClick={() => setInfraTab("logs")}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${
                  infraTab === "logs"
                    ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                Logs & Diagnostic Telemetry
              </button>
            </div>
          </div>

          <TabContentTransition
            tabKey={infraTab}
            variant={infraTab === "logs" ? "charts" : infraView === "matrix" ? "table" : "charts"}
            count={infraTab === "logs" ? 2 : 6}
            label={infraTab === "logs" ? "Loading diagnostic logs & traces..." : "Loading metric charts..."}
          >
          {infraTab === "logs" ? (
            <LogsAndTelemetryPanel
              subscriptionId={subscriptionId}
              resourceGroup={resourceGroup}
              location={location}
              timeRange={timeRange}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {["ALL", "COMPUTE", "DATABASE", "NETWORKING", "STORAGE", "INTEGRATION"].map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setCategory(cat)}
                      className={`inline-flex h-8 items-center rounded-full border px-3.5 text-xs font-medium transition-colors ${
                        category === cat
                          ? "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-white shadow-xs"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <GridUpdatingBadge active={infraQuery.isFetching} label="Updating charts..." />
                  <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
                    <button
                      onClick={() => setInfraView("cards")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${infraView === "cards" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)]"}`}
                    >
                      <LayoutGrid className="h-3 w-3" /> Charts
                    </button>
                    <button
                      onClick={() => setInfraView("matrix")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${infraView === "matrix" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)]"}`}
                    >
                      <List className="h-3 w-3" /> Matrix
                    </button>
                  </div>
                </div>
              </div>

              {infraQuery.isLoading ? (
                <GridLoadingSkeleton variant={infraView === "matrix" ? "table" : "charts"} count={6} />
              ) : (infraQuery.data?.items || []).length === 0 ? (
            <EmptyState
              title="No matching resources in this Resource Group"
              description="Try selecting ALL categories or another Subscription / Resource Group."
            />
          ) : infraView === "matrix" ? (
            <div className="aaiop-card overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-2">Resource</th>
                    <th className="px-4 py-2">Category</th>
                    <th className="px-4 py-2">Location</th>
                    <th className="px-4 py-2">Primary Metric</th>
                    <th className="px-4 py-2">Current Value</th>
                    <th className="px-4 py-2">Health</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {(infraQuery.data?.items || []).map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-2.5 font-semibold">{item.name}</td>
                      <td className="px-4 py-2.5">{item.category}</td>
                      <td className="px-4 py-2.5 text-[var(--text-muted)]">{item.location}</td>
                      <td className="px-4 py-2.5">{item.primary_metric}</td>
                      <td className="px-4 py-2.5 tabular-nums font-semibold">
                        {item.telemetry.current !== undefined && item.telemetry.current !== null
                          ? `${item.telemetry.current} ${item.telemetry.unit || ""}`
                          : item.telemetry.status}
                      </td>
                      <td className="px-4 py-2.5"><StatusBadge status={item.health_status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {(infraQuery.data?.items || []).map((item) => (
                <div key={item.id} className="aaiop-card aaiop-card-hover animate-fade-in flex flex-col p-4">
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold">
                        <Cpu className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                        <span className="truncate">{item.name}</span>
                      </div>
                      <div className="truncate text-[11px] text-[var(--text-muted)]">
                        {item.resource_type} • {item.sku || "Standard"} • {item.location}
                      </div>
                    </div>
                    <StatusBadge status={item.health_status} />
                  </div>
                  <div className="h-44">
                    <EChartPanel
                      panel={{
                        id: item.id,
                        dashboard_id: "infra",
                        title: item.primary_metric,
                        row_group: item.category,
                        data_source: "azure_monitor",
                        metric_name: item.primary_metric,
                        aggregation: "Average",
                        time_grain: "PT5M",
                        visualization: "area",
                        unit: item.telemetry.unit || "Count",
                        thresholds: {},
                        legend_config: {},
                        grid_x: 0,
                        grid_y: 0,
                        grid_w: 4,
                        grid_h: 4,
                      }}
                      telemetry={item.telemetry}
                      theme={theme}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
            </>
          )}
          </TabContentTransition>
        </>
      )}
    </div>
  );
}

export function DatabaseIntelligencePage() {
  const { tenantId, theme, selectedLocation } = useApp();
  const [subscriptionId, setSubscriptionId] = useState("");
  const [resourceGroup, setResourceGroup] = useState("");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [timeRange, setTimeRange] = useState("1h");
  const [dbTab, setDbTab] = useState<"cards" | "matrix" | "logs">("cards");

  const hasScope = Boolean(subscriptionId && resourceGroup);

  const dbQuery = useQuery({
    queryKey: ["db-intelligence", tenantId, subscriptionId, resourceGroup, location, timeRange],
    queryFn: () => {
      const params = new URLSearchParams({
        subscription_id: subscriptionId,
        resource_group: resourceGroup,
        time_range: timeRange,
      });
      if (location) params.set("location", location);
      return api.get<{
        items: Array<{
          id: string;
          name: string;
          resource_type: string;
          sku?: string;
          location: string;
          health_status: string;
          properties: Record<string, unknown>;
          cpu: TelemetryResult;
          storage: TelemetryResult;
          connections: TelemetryResult;
        }>;
      }>(`/monitoring/databases?${params.toString()}`);
    },
    enabled: hasScope,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Database Intelligence"
        subtitle="Health, CPU, storage utilization, active connections, and HA/backup posture for Azure SQL, PostgreSQL, Cosmos DB, and Redis."
      />

      <ScopeSelectorBar
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={setSubscriptionId}
        onResourceGroupChange={setResourceGroup}
        onLocationChange={setLocation}
        extra={
          <select value={timeRange} onChange={(e) => setTimeRange(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
            <option value="15m">Last 15m</option>
            <option value="1h">Last 1h</option>
            <option value="6h">Last 6h</option>
            <option value="24h">Last 24h</option>
          </select>
        }
      />

      {!hasScope ? (
        <ScopeRequiredPrompt moduleName="Database Intelligence" />
      ) : dbQuery.isLoading ? (
        <GridLoadingSkeleton variant="charts" count={3} />
      ) : (dbQuery.data?.items || []).length === 0 ? (
        <EmptyState
          title="No Database resources in this Resource Group"
          description="Select a data-tier resource group (e.g. rg-checkout-data-eus or rg-billing-stg-eus) to inspect database telemetry."
        />
      ) : (
        <>
          <div className="flex gap-1 border-b border-[var(--border-hairline)] text-xs">
            {[
              { id: "cards" as const, label: `Telemetry Cards (${dbQuery.data?.items.length ?? 0})` },
              { id: "matrix" as const, label: "Database Inventory Matrix" },
              { id: "logs" as const, label: "Database Logs & Traces" },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setDbTab(t.id)}
                className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${
                  dbTab === t.id
                    ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <TabContentTransition
            tabKey={dbTab}
            variant={dbTab === "matrix" ? "table" : "charts"}
            count={3}
            label={
              dbTab === "logs"
                ? "Loading database logs & traces..."
                : dbTab === "matrix"
                ? "Loading database inventory matrix..."
                : "Loading database telemetry cards..."
            }
          >
          {dbTab === "logs" ? (
            <LogsAndTelemetryPanel
              subscriptionId={subscriptionId}
              resourceGroup={resourceGroup}
              location={location}
              timeRange={timeRange}
            />
          ) : dbTab === "matrix" ? (
            <div className="aaiop-card overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-2">Database Instance</th>
                    <th className="px-4 py-2">Engine / Type</th>
                    <th className="px-4 py-2">SKU</th>
                    <th className="px-4 py-2">Location</th>
                    <th className="px-4 py-2">CPU</th>
                    <th className="px-4 py-2">Storage / Memory</th>
                    <th className="px-4 py-2">Connections</th>
                    <th className="px-4 py-2">Health</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {(dbQuery.data?.items || []).map((dbItem) => (
                    <tr key={dbItem.id}>
                      <td className="px-4 py-2.5 font-semibold">{dbItem.name}</td>
                      <td className="px-4 py-2.5">{dbItem.resource_type}</td>
                      <td className="px-4 py-2.5">{dbItem.sku || "Standard"}</td>
                      <td className="px-4 py-2.5 text-[var(--text-muted)]">{dbItem.location}</td>
                      <td className="px-4 py-2.5 tabular-nums">{dbItem.cpu.current !== undefined ? `${dbItem.cpu.current}%` : dbItem.cpu.status}</td>
                      <td className="px-4 py-2.5 tabular-nums">{dbItem.storage.current !== undefined ? `${dbItem.storage.current}%` : dbItem.storage.status}</td>
                      <td className="px-4 py-2.5 tabular-nums">{dbItem.connections.current !== undefined ? dbItem.connections.current : dbItem.connections.status}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={dbItem.health_status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
        <div className="space-y-4">
          {(dbQuery.data?.items || []).map((dbItem) => (
            <div key={dbItem.id} className="aaiop-card animate-fade-in p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="rounded-lg bg-[var(--accent-soft)] p-2 text-[var(--accent-primary)]">
                    <Database className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">{dbItem.name}</div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {dbItem.resource_type} • SKU: {dbItem.sku || "Standard"} • Region: {dbItem.location}
                    </div>
                  </div>
                </div>
                <StatusBadge status={dbItem.health_status} />
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                  <div className="mb-1 text-xs font-semibold">CPU Utilization</div>
                  <div className="h-36">
                    <EChartPanel
                      panel={{
                        id: `${dbItem.id}-cpu`,
                        dashboard_id: "db",
                        title: "CPU",
                        row_group: "DB",
                        data_source: "azure_monitor",
                        metric_name: dbItem.cpu.metric_name,
                        aggregation: "Average",
                        time_grain: "PT5M",
                        visualization: "timeseries",
                        unit: "Percent",
                        thresholds: {},
                        legend_config: {},
                        grid_x: 0,
                        grid_y: 0,
                        grid_w: 4,
                        grid_h: 4,
                      }}
                      telemetry={dbItem.cpu}
                      theme={theme}
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                  <div className="mb-1 text-xs font-semibold">Storage / Memory Utilization</div>
                  <div className="h-36">
                    <EChartPanel
                      panel={{
                        id: `${dbItem.id}-stor`,
                        dashboard_id: "db",
                        title: "Storage",
                        row_group: "DB",
                        data_source: "azure_monitor",
                        metric_name: dbItem.storage.metric_name,
                        aggregation: "Average",
                        time_grain: "PT5M",
                        visualization: "gauge",
                        unit: "Percent",
                        thresholds: {},
                        legend_config: {},
                        grid_x: 0,
                        grid_y: 0,
                        grid_w: 4,
                        grid_h: 4,
                      }}
                      telemetry={dbItem.storage}
                      theme={theme}
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                  <div className="mb-1 text-xs font-semibold">Connections & HA Posture</div>
                  <div className="h-24">
                    <EChartPanel
                      panel={{
                        id: `${dbItem.id}-conn`,
                        dashboard_id: "db",
                        title: "Connections",
                        row_group: "DB",
                        data_source: "azure_monitor",
                        metric_name: dbItem.connections.metric_name,
                        aggregation: "Average",
                        time_grain: "PT5M",
                        visualization: "bar",
                        unit: "Count",
                        thresholds: {},
                        legend_config: {},
                        grid_x: 0,
                        grid_y: 0,
                        grid_w: 4,
                        grid_h: 4,
                      }}
                      telemetry={dbItem.connections}
                      theme={theme}
                    />
                  </div>
                  <div className="mt-2 truncate text-[11px] text-[var(--text-muted)]">
                    Properties: {JSON.stringify(dbItem.properties)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
          )}
          </TabContentTransition>
        </>
      )}
    </div>
  );
}
