import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import * as echarts from "echarts";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileText,
  Lightbulb,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { GridLoadingSkeleton, GridUpdatingBadge, KpiTile, StatusBadge } from "../ui/Primitives";
import { PaginationBar, usePagination } from "../ui/Pagination";

interface LogsResponse {
  status: string;
  summary: {
    total: number;
    info: number;
    warning: number;
    error: number;
    critical: number;
    avg_latency_ms: number;
  };
  timeline: Array<{ timestamp: string; info: number; warning: number; error: number }>;
  items: Array<{
    id: string;
    timestamp: string;
    level: string;
    resource_id: string;
    resource_name: string;
    category: string;
    subscription_id: string;
    resource_group: string;
    location?: string;
    operation: string;
    status_code: number;
    duration_ms: number;
    message: string;
    trace_id: string;
    is_demo: boolean;
    outcome_classification?: string;
    what_happened?: string;
    root_cause_details?: string;
    recommendations?: string[];
    remediation_steps?: string[];
    remediation_command?: string;
  }>;
  unmonitored_resources: string[];
  is_demo: boolean;
}

type LogEntry = LogsResponse["items"][number];

export function LogsAndTelemetryPanel({
  applicationId,
  subscriptionId,
  resourceGroup,
  location,
  timeRange = "1h",
}: {
  applicationId?: string;
  subscriptionId?: string;
  resourceGroup?: string;
  location?: string;
  timeRange?: string;
}) {
  const { tenantId, theme } = useApp();
  const [severity, setSeverity] = useState("");
  const [search, setSearch] = useState("");
  const [selectedLog, setSelectedLog] = useState<LogEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const latencyRef = useRef<HTMLDivElement>(null);

  const logsQuery = useQuery({
    queryKey: ["monitoring-logs", tenantId, applicationId, subscriptionId, resourceGroup, location, severity, search, timeRange],
    queryFn: () => {
      const params = new URLSearchParams({ time_range: timeRange });
      if (applicationId) params.set("application_id", applicationId);
      if (subscriptionId && subscriptionId !== "all") params.set("subscription_id", subscriptionId);
      if (resourceGroup && resourceGroup !== "all") params.set("resource_group", resourceGroup);
      if (location && location !== "all") params.set("location", location);
      if (severity) params.set("severity", severity);
      if (search.trim()) params.set("search", search.trim());
      return api.get<LogsResponse>(`/monitoring/logs?${params.toString()}`);
    },
  });

  const data = logsQuery.data;
  const items = data?.items || [];
  const logsPage = usePagination(items, 8);

  // Stacked Log Volume Histogram
  useEffect(() => {
    if (!histRef.current || !data?.timeline) return;
    const chart = echarts.init(histRef.current);
    const isDark = theme === "dark";
    const labels = data.timeline.map((b) =>
      new Date(b.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    );
    chart.setOption({
      animation: true,
      animationDuration: 600,
      tooltip: { trigger: "axis" },
      legend: { bottom: 0, textStyle: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 11 } },
      grid: { top: 14, left: 36, right: 14, bottom: 32 },
      xAxis: { type: "category", data: labels, axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 } },
      yAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
        splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
      },
      series: [
        { name: "INFO", type: "bar", stack: "logs", data: data.timeline.map((b) => b.info), itemStyle: { color: "#10b981" } },
        { name: "WARN", type: "bar", stack: "logs", data: data.timeline.map((b) => b.warning), itemStyle: { color: "#f59e0b" } },
        { name: "ERROR/CRIT", type: "bar", stack: "logs", data: data.timeline.map((b) => b.error), itemStyle: { color: "#e11d48", borderRadius: [3, 3, 0, 0] } },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(histRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [data, theme]);

  // Operation Latency Trend
  useEffect(() => {
    if (!latencyRef.current || !data?.items) return;
    const chart = echarts.init(latencyRef.current);
    const isDark = theme === "dark";
    const sample = data.items.slice(0, 16).slice().reverse();
    const css = getComputedStyle(document.documentElement);
    const pCol = css.getPropertyValue("--accent-primary").trim() || "#4f46e5";
    const sCol = css.getPropertyValue("--accent-secondary").trim() || "#0ea5e9";
    chart.setOption({
      animation: true,
      animationDuration: 600,
      tooltip: { trigger: "axis" },
      grid: { top: 14, left: 46, right: 14, bottom: 26 },
      xAxis: {
        type: "category",
        data: sample.map((s) => new Date(s.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })),
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10, formatter: "{value}ms" },
        splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
      },
      series: [
        {
          name: "Duration (ms)",
          type: "line",
          smooth: true,
          data: sample.map((s) => s.duration_ms),
          lineStyle: { width: 2.5, color: pCol },
          itemStyle: { color: pCol },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: `${pCol}40` },
              { offset: 1, color: `${sCol}08` },
            ]),
          },
        },
      ],
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(latencyRef.current);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [data, theme]);

  const gridLoading = logsQuery.isLoading;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
        <KpiTile label="Total Log Events" value={data?.summary.total ?? 0} icon={<FileText className="h-4 w-4" />} tone="accent" loading={gridLoading} />
        <KpiTile label="Info Traces" value={data?.summary.info ?? 0} tone="good" loading={gridLoading} />
        <KpiTile label="Warnings" value={data?.summary.warning ?? 0} tone={(data?.summary.warning ?? 0) > 0 ? "warn" : "good"} loading={gridLoading} />
        <KpiTile label="Errors / Critical" value={(data?.summary.error ?? 0) + (data?.summary.critical ?? 0)} tone={((data?.summary.error ?? 0) + (data?.summary.critical ?? 0)) > 0 ? "danger" : "good"} icon={<AlertCircle className="h-4 w-4" />} loading={gridLoading} />
        <KpiTile label="Avg Operation Latency" value={`${data?.summary.avg_latency_ms ?? 0} ms`} icon={<Clock className="h-4 w-4" />} loading={gridLoading} />
      </div>

      {data?.unmonitored_resources && data.unmonitored_resources.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          Diagnostic logging not configured on: <strong>{data.unmonitored_resources.join(", ")}</strong>
        </div>
      )}

      {/* Graphical Charts */}
      {gridLoading ? (
        <GridLoadingSkeleton variant="charts" count={2} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="aaiop-card aaiop-card-hover p-4">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5"><Activity className="h-3.5 w-3.5 text-[var(--accent-primary)]" /> Log Volume by Severity</span>
              <div className="flex items-center gap-2">
                <GridUpdatingBadge active={logsQuery.isFetching} label="Updating..." />
                {data?.is_demo && <span className="aaiop-badge-accent rounded px-1.5 py-0.5 text-[10px] font-semibold">DEMO LOGS</span>}
              </div>
            </div>
            <div ref={histRef} className="h-52 w-full" />
          </div>

          <div className="aaiop-card aaiop-card-hover p-4">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold">
              <span>Trace & Operation Latency Trend (ms)</span>
              <GridUpdatingBadge active={logsQuery.isFetching} label="Updating..." />
            </div>
            <div ref={latencyRef} className="h-52 w-full" />
          </div>
        </div>
      )}

      {/* Filter & Structured Paginated Logs Table */}
      {gridLoading ? (
        <GridLoadingSkeleton variant="table" count={5} />
      ) : (
      <div className="aaiop-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="text-xs font-semibold">Application & Diagnostic Logs ({items.length})</span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search message, operation, trace..."
                className="aaiop-input h-8 w-56 pl-8 pr-2.5 text-xs"
              />
            </div>
            <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
              <option value="">All Levels</option>
              <option value="INFO">INFO</option>
              <option value="WARN">WARN</option>
              <option value="ERROR">ERROR</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2">Timestamp</th>
                <th className="px-4 py-2">Level</th>
                <th className="px-4 py-2">Resource</th>
                <th className="px-4 py-2">Operation</th>
                <th className="px-4 py-2">Duration</th>
                <th className="px-4 py-2">Message</th>
                <th className="px-4 py-2">Trace ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {logsPage.pagedItems.map((log) => (
                <tr
                  key={log.id}
                  onClick={() => setSelectedLog(log)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedLog(log);
                    }
                  }}
                  className="aaiop-row-hover cursor-pointer"
                >
                  <td className="whitespace-nowrap px-4 py-2 text-[var(--text-muted)]">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="px-4 py-2">
                    <StatusBadge status={log.level === "WARN" ? "Warning" : log.level === "ERROR" ? "Failed" : log.level === "CRITICAL" ? "Critical" : "Healthy"} />
                  </td>
                  <td className="px-4 py-2">
                    <div className="font-semibold text-[var(--accent-primary)]">{log.resource_name}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {log.resource_group}{log.location ? ` • ${log.location}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-2 font-mono text-[11px]">{log.operation} ({log.status_code})</td>
                  <td className="px-4 py-2 tabular-nums">{log.duration_ms} ms</td>
                  <td className="max-w-xs truncate px-4 py-2 text-[var(--text-secondary)]" title={log.message}>{log.message}</td>
                  <td className="px-4 py-2 font-mono text-[11px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      {log.trace_id}
                      <Eye className="h-3 w-3 text-[var(--accent-primary)] opacity-75" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={logsPage.page}
          pageSize={logsPage.pageSize}
          totalItems={logsPage.totalItems}
          totalPages={logsPage.totalPages}
          onPageChange={logsPage.setPage}
          onPageSizeChange={logsPage.setPageSize}
        />
      </div>
      )}

      {/* Log Entry Details Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="aaiop-card flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    status={
                      selectedLog.level === "WARN"
                        ? "Warning"
                        : selectedLog.level === "ERROR"
                        ? "Failed"
                        : selectedLog.level === "CRITICAL"
                        ? "Critical"
                        : "Healthy"
                    }
                  />
                  <span className="font-mono text-xs font-bold text-[var(--text-primary)]">{selectedLog.operation}</span>
                  <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                    HTTP {selectedLog.status_code}
                  </span>
                  {selectedLog.is_demo && (
                    <span className="aaiop-badge-accent rounded px-1.5 py-0.5 text-[10px] font-semibold">
                      DEMO TELEMETRY
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                  {new Date(selectedLog.timestamp).toLocaleString()} ({selectedLog.timestamp})
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify(selectedLog, null, 2));
                    setCopiedId(selectedLog.id);
                    setTimeout(() => setCopiedId(null), 1500);
                  }}
                  className="aaiop-card inline-flex h-7 items-center gap-1 px-2.5 text-[11px] font-medium hover:bg-[var(--bg-subtle)]"
                >
                  {copiedId === selectedLog.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy JSON
                    </>
                  )}
                </button>
                <button
                  aria-label="Close log details"
                  onClick={() => setSelectedLog(null)}
                  className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 overflow-y-auto p-5 text-xs">
              {/* Outcome Banner: Error / Warning / Success Explanation */}
              <div
                className={`rounded-lg border p-3.5 ${
                  selectedLog.level === "ERROR" || selectedLog.level === "CRITICAL"
                    ? "border-rose-300 bg-rose-50/80 text-rose-950 dark:border-rose-900 dark:bg-rose-950/35 dark:text-rose-100"
                    : selectedLog.level === "WARN"
                    ? "border-amber-300 bg-amber-50/80 text-amber-950 dark:border-amber-900 dark:bg-amber-950/35 dark:text-amber-100"
                    : "border-emerald-300 bg-emerald-50/80 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/35 dark:text-emerald-100"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {selectedLog.level === "ERROR" || selectedLog.level === "CRITICAL" ? (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  ) : selectedLog.level === "WARN" ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wide">
                      {selectedLog.outcome_classification ||
                        (selectedLog.level === "WARN"
                          ? "Warning"
                          : selectedLog.level === "ERROR" || selectedLog.level === "CRITICAL"
                          ? "Error"
                          : "Success")}
                      {" — Summary"}
                    </div>
                    <div className="text-xs font-semibold leading-snug">
                      {selectedLog.what_happened || selectedLog.message}
                    </div>
                  </div>
                </div>
              </div>

              {/* Technical Root Cause / Details */}
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Detailed Diagnosis & Event Message
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                  {selectedLog.root_cause_details || selectedLog.message}
                </p>
                {selectedLog.root_cause_details && (
                  <p className="mt-2 border-t border-[var(--border-hairline)] pt-2 font-mono text-[11px] text-[var(--text-muted)]">
                    Raw signal: {selectedLog.message}
                  </p>
                )}
              </div>

              {/* Recommendations & Recommended Fix side-by-side */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="aaiop-banner-gradient p-3.5">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[var(--accent-primary)]">
                    <Lightbulb className="h-3.5 w-3.5" />
                    Recommendations
                  </div>
                  <ul className="list-disc space-y-1.5 pl-4 text-[11px] leading-relaxed text-[var(--text-primary)]">
                    {(selectedLog.recommendations && selectedLog.recommendations.length > 0
                      ? selectedLog.recommendations
                      : ["Monitor recurring frequency and compare against historical baseline."]
                    ).map((rec, i) => (
                      <li key={i}>{rec}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3.5 dark:border-emerald-900/70 dark:bg-emerald-950/25">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    <Wrench className="h-3.5 w-3.5" />
                    {selectedLog.level === "INFO" ? "Verification & Best Practice" : "How to Fix / Remediation Steps"}
                  </div>
                  <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-relaxed text-[var(--text-primary)]">
                    {(selectedLog.remediation_steps && selectedLog.remediation_steps.length > 0
                      ? selectedLog.remediation_steps
                      : ["No remediation required."]
                    ).map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>
              </div>

              {/* Diagnostic CLI / Query Helper */}
              {selectedLog.remediation_command && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <Terminal className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                      Diagnostic CLI / Query Command
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(selectedLog.remediation_command || "");
                        setCopiedId(`${selectedLog.id}-cmd`);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="aaiop-link text-[11px]"
                    >
                      {copiedId === `${selectedLog.id}-cmd` ? "Copied Command" : "Copy Command"}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-slate-950 px-3 py-2 font-mono text-[11px] text-emerald-300">
                    {selectedLog.remediation_command}
                  </pre>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--border-hairline)] p-2.5">
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Azure Resource</div>
                  <div className="mt-0.5 font-semibold">{selectedLog.resource_name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">Category: {selectedLog.category}</div>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] p-2.5">
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Trace & Performance</div>
                  <div className="mt-0.5 font-mono text-[11px] font-semibold">{selectedLog.trace_id}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Duration: <strong className="text-[var(--text-primary)]">{selectedLog.duration_ms} ms</strong> • Status:{" "}
                    {selectedLog.status_code}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] p-2.5">
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Resource Group & Location</div>
                  <div className="mt-0.5 font-medium">{selectedLog.resource_group}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">Location: {selectedLog.location || "—"}</div>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] p-2.5">
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Subscription ID</div>
                  <div className="mt-0.5 truncate font-mono text-[11px]" title={selectedLog.subscription_id}>
                    {selectedLog.subscription_id}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Structured Diagnostic Event Payload
                </div>
                <pre className="max-h-44 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
                  {JSON.stringify(selectedLog, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
