import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { DashboardPanel, TelemetryResult } from "../types";

function formatMetricValue(val: number | null | undefined, unit: string): string {
  if (val === null || val === undefined) return "—";
  if (unit === "Percent") return `${val.toFixed(1)}%`;
  if (unit === "Milliseconds") return `${Math.round(val)} ms`;
  if (unit === "Seconds") return `${val.toFixed(2)} s`;
  if (unit === "Bytes" || unit === "BytesPerSecond") {
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)} MB${unit === "BytesPerSecond" ? "/s" : ""}`;
    if (val >= 1_000) return `${(val / 1_000).toFixed(1)} KB${unit === "BytesPerSecond" ? "/s" : ""}`;
    return `${Math.round(val)} B`;
  }
  if (val >= 1000) return val.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

export function EChartPanel({
  panel,
  telemetry,
  theme,
}: {
  panel: DashboardPanel;
  telemetry?: TelemetryResult;
  theme: "light" | "dark";
}) {
  const chartRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  const isNotConfigured = telemetry?.status === "Monitoring Not Configured";
  const viz = panel.visualization;

  useEffect(() => {
    if (
      !chartRef.current ||
      isNotConfigured ||
      ["stat", "table", "logs", "alert_panel", "status_panel"].includes(viz)
    ) {
      return;
    }

    const chart = echarts.init(chartRef.current);
    instanceRef.current = chart;

    const isDark = theme === "dark";
    const styles = getComputedStyle(document.documentElement);
    const accentPrimary = styles.getPropertyValue("--accent-primary").trim() || "#0d9488";
    const accentSecondary = styles.getPropertyValue("--accent-secondary").trim() || "#0891b2";
    const textColor = isDark ? "#94a3b8" : "#64748b";
    const splitLineColor = isDark ? "#1e293b" : "#f1f5f9";
    const tooltipBg = isDark ? "#0f172a" : "#ffffff";
    const tooltipBorder = isDark ? "#334155" : "#e2e8f0";

    const seriesPoints = telemetry?.series || [];
    const xLabels = seriesPoints.map((p) => {
      const d = new Date(p.timestamp);
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    });
    const yValues = seriesPoints.map((p) => p.value);

    let option: echarts.EChartsOption = {};

    if (viz === "gauge") {
      const val = telemetry?.current ?? 0;
      option = {
        series: [
          {
            type: "gauge",
            startAngle: 200,
            endAngle: -20,
            min: 0,
            max: panel.unit === "Percent" ? 100 : Math.max(100, Math.ceil(val * 1.4)),
            radius: "92%",
            center: ["50%", "60%"],
            progress: { show: true, width: 10, itemStyle: { color: accentPrimary } },
            axisLine: { lineStyle: { width: 10, color: [[1, splitLineColor]] } },
            axisTick: { show: false },
            splitLine: { show: false },
            axisLabel: { show: false },
            pointer: { show: false },
            detail: {
              valueAnimation: true,
              offsetCenter: [0, "5%"],
              fontSize: 18,
              fontWeight: 600,
              color: isDark ? "#f1f5f9" : "#0f172a",
              formatter: (v: number) => formatMetricValue(v, panel.unit),
            },
            data: [{ value: val }],
          },
        ],
      };
    } else if (viz === "pie") {
      const breakdown = telemetry?.breakdown || [
        { name: "Critical", value: 0 },
        { name: "High", value: 0 },
        { name: "Medium", value: 0 },
      ];
      option = {
        tooltip: { trigger: "item", backgroundColor: tooltipBg, borderColor: tooltipBorder },
        legend: { bottom: 0, textStyle: { color: textColor, fontSize: 11 } },
        series: [
          {
            type: "pie",
            radius: ["45%", "72%"],
            center: ["50%", "44%"],
            label: { show: false },
            data: breakdown,
            color: ["#e11d48", "#f59e0b", accentPrimary, "#10b981"],
          },
        ],
      };
    } else if (viz === "heatmap") {
      const heatData = yValues.slice(0, 24).map((v, i) => [i % 8, Math.floor(i / 8), Math.round(v)]);
      option = {
        tooltip: { position: "top" },
        grid: { top: 10, left: 26, right: 12, bottom: 22 },
        xAxis: { type: "category", data: ["T-7", "T-6", "T-5", "T-4", "T-3", "T-2", "T-1", "Now"], axisLabel: { color: textColor, fontSize: 10 } },
        yAxis: { type: "category", data: ["W3", "W2", "W1"], axisLabel: { color: textColor, fontSize: 10 } },
        visualMap: { min: 0, max: Math.max(...yValues, 100), show: false, inRange: { color: ["#e0f2fe", "#0284c7", "#0369a1"] } },
        series: [{ type: "heatmap", data: heatData }],
      };
    } else if (viz === "stacked" && telemetry?.multi_series) {
      option = {
        tooltip: { trigger: "axis", backgroundColor: tooltipBg, borderColor: tooltipBorder },
        legend: { bottom: 0, textStyle: { color: textColor, fontSize: 11 } },
        grid: { top: 12, left: 42, right: 14, bottom: 32 },
        xAxis: { type: "category", data: xLabels, axisLabel: { color: textColor, fontSize: 10 }, axisLine: { lineStyle: { color: splitLineColor } } },
        yAxis: { type: "value", axisLabel: { color: textColor, fontSize: 10 }, splitLine: { lineStyle: { color: splitLineColor } } },
        color: ["#10b981", "#f59e0b", "#e11d48"],
        series: telemetry.multi_series.map((s) => ({
          name: s.name,
          type: "bar",
          stack: "total",
          data: s.data.map((d) => d.value),
        })),
      };
    } else {
      const isBar = viz === "bar" || viz === "histogram" || viz === "state_timeline";
      const isArea = viz === "area" || viz === "timeseries";
      option = {
        tooltip: {
          trigger: "axis",
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: isDark ? "#f1f5f9" : "#0f172a", fontSize: 12 },
        },
        grid: { top: 14, left: 44, right: 14, bottom: 26 },
        xAxis: {
          type: "category",
          data: xLabels,
          axisLabel: { color: textColor, fontSize: 10 },
          axisLine: { lineStyle: { color: splitLineColor } },
        },
        yAxis: {
          type: "value",
          axisLabel: { color: textColor, fontSize: 10 },
          splitLine: { lineStyle: { color: splitLineColor } },
        },
        series: [
          {
            name: panel.metric_name,
            type: isBar ? "bar" : "line",
            smooth: !isBar,
            showSymbol: false,
            data: yValues,
            itemStyle: { color: accentPrimary, borderRadius: isBar ? [4, 4, 0, 0] : 0 },
            lineStyle: { width: 2.2, color: accentPrimary },
            areaStyle: isArea
              ? {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: `${accentPrimary}44` },
                  { offset: 1, color: `${accentSecondary}08` },
                ]),
              }
              : undefined,
          },
        ],
      };
    }

    chart.setOption({
      animation: true,
      animationDuration: 750,
      animationDurationUpdate: 450,
      animationEasing: "cubicOut",
      animationEasingUpdate: "cubicInOut",
      ...option,
    });

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(chartRef.current);

    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [panel, telemetry, theme, isNotConfigured, viz]);

  if (isNotConfigured) {
    return (
      <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]/50 p-4 text-center">
        <Info className="mb-1.5 h-5 w-5 text-[var(--text-muted)]" />
        <div className="text-xs font-semibold text-[var(--text-secondary)]">Monitoring Not Configured</div>
        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
          Enable Azure Diagnostic Settings / Monitor agent on this resource to stream live metrics.
        </div>
      </div>
    );
  }

  if (viz === "stat" || viz === "status_panel") {
    const warnThreshold = Number(panel.thresholds?.warning ?? NaN);
    const critThreshold = Number(panel.thresholds?.critical ?? NaN);
    const dir = String(panel.thresholds?.direction ?? "above");
    const val = telemetry?.current;
    let valueTone = "text-[var(--text-primary)]";
    if (val !== null && val !== undefined && !Number.isNaN(critThreshold)) {
      const isCrit = dir === "below" ? val < critThreshold : val > critThreshold;
      const isWarn = !Number.isNaN(warnThreshold) && (dir === "below" ? val < warnThreshold : val > warnThreshold);
      if (isCrit) valueTone = "text-rose-600 dark:text-rose-400";
      else if (isWarn) valueTone = "text-amber-600 dark:text-amber-400";
      else valueTone = "text-emerald-600 dark:text-emerald-400";
    }

    return (
      <div className="flex h-full flex-col justify-between py-1">
        <div className={`text-2xl font-bold tracking-tight tabular-nums ${valueTone}`}>
          {formatMetricValue(val, panel.unit)}
        </div>
        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span>Avg: {formatMetricValue(telemetry?.average, panel.unit)}</span>
          <span>Peak: {formatMetricValue(telemetry?.max, panel.unit)}</span>
        </div>
      </div>
    );
  }

  if (viz === "alert_panel") {
    const items = telemetry?.items || [];
    if (items.length === 0) {
      return (
        <div className="flex h-full items-center justify-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4" />
          <span>0 Active Alerts</span>
        </div>
      );
    }
    return (
      <div className="h-full space-y-1.5 overflow-y-auto pr-1">
        {items.map((a, idx) => (
          <div key={String(a.id || idx)} className="flex items-start gap-2 rounded-md bg-[var(--bg-subtle)] p-2 text-xs">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-[var(--text-primary)]">{String(a.title)}</div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {String(a.severity)} • {String(a.source)}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (viz === "table" || viz === "logs") {
    const rows = telemetry?.rows || [];
    if (rows.length === 0) {
      return <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">No recent events recorded</div>;
    }
    return (
      <div className="h-full overflow-auto text-xs">
        <table className="w-full text-left">
          <thead className="border-b border-[var(--border-hairline)] text-[10px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="py-1 pr-2">Resource</th>
              <th className="py-1 pr-2">Change</th>
              <th className="py-1">By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="py-1.5 pr-2 font-medium text-[var(--text-primary)]">{String(r.resource)}</td>
                <td className="py-1.5 pr-2 text-[var(--text-secondary)]">{String(r.change)}</td>
                <td className="py-1.5 text-[var(--text-muted)]">{String(r.by)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return <div ref={chartRef} className="h-full w-full min-h-[120px]" />;
}

export function EChartBox({
  buildOption,
  deps,
  className = "h-56 w-full",
}: {
  buildOption: () => echarts.EChartsOption | null;
  deps: React.DependencyList;
  className?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = boxRef.current;
    const option = buildOption();
    if (!el || !option) return;

    const chart = echarts.init(el);
    chart.setOption({
      animation: true,
      animationDuration: 700,
      animationEasing: "cubicOut",
      ...option,
    });
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(el);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return <div ref={boxRef} className={className} />;
}
