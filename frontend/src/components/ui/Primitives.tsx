import React, { useEffect, useState } from "react";

export function AnimatedNumber({
  value,
  prefix = "",
  suffix = "",
  decimals = 0,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const start = display;
    const diff = value - start;
    if (Math.abs(diff) < 0.01) {
      setDisplay(value);
      return;
    }
    const duration = 420;
    const startTime = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(start + diff * eased);
      if (progress < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setDisplay(value);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const formatted =
    decimals > 0
      ? display.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : Math.round(display).toLocaleString();

  return (
    <span className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  let cls = "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
  let pulse = false;
  if (["healthy", "healthy posture", "on budget", "mitigated", "success", "connected", "succeeded", "completed", "approved", "valid", "resolved", "confirmed", "enabled"].includes(s)) {
    cls = "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60";
    pulse = ["healthy", "healthy posture", "connected"].includes(s);
  } else if (["warning", "degraded", "suggested", "acknowledged", "action required", "optimization available", "renewal window", "expiring <= 15d", "expiring <= 30d", "expiring soon", "inferred", "partial"].includes(s)) {
    cls = "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60";
    pulse = ["warning", "degraded"].includes(s);
  } else if (["critical", "critical risk", "critical — expired", "unhealthy", "error", "fired", "expired", "expiring <= 7d", "failed", "rejected", "sev-1"].includes(s)) {
    cls = "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60";
    pulse = ["critical", "critical risk", "critical — expired", "unhealthy", "fired"].includes(s);
  } else if (["demo", "high", "sev-2"].includes(s)) {
    cls = "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60";
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${pulse ? "animate-pulse" : ""}`} />
      {status}
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  badge,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
      <div>
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="mt-0.5 text-sm text-[var(--text-muted)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  hint,
  icon,
  tone = "neutral",
  spark,
  loading = false,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  tone?: "neutral" | "good" | "warn" | "danger" | "accent";
  spark?: number[];
  loading?: boolean;
}) {
  const accentMap = {
    neutral: "text-[var(--text-primary)]",
    good: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    danger: "text-rose-600 dark:text-rose-400",
    accent: "text-[var(--accent-primary)]",
  };
  const iconBoxMap = {
    neutral: "bg-slate-100 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300",
    good: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400",
    warn: "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400",
    danger: "bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400",
    accent: "bg-[var(--accent-soft)] text-[var(--accent-primary)]",
  };
  const barColorMap = {
    neutral: "bg-slate-400/60",
    good: "bg-emerald-500/80",
    warn: "bg-amber-500/80",
    danger: "bg-rose-500/80",
    accent: "bg-[var(--accent-primary)]",
  };

  if (loading) {
    return (
      <div className="aaiop-card flex h-full flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="aaiop-skeleton h-3.5 w-28" />
          <div className="aaiop-skeleton h-7 w-7 rounded-md" />
        </div>
        <div className="mt-3 flex items-end justify-between gap-2">
          <div className="space-y-1.5">
            <div className="aaiop-skeleton h-7 w-20" />
            <div className="aaiop-skeleton h-3 w-24" />
          </div>
          <div className="aaiop-skeleton h-8 w-10" />
        </div>
      </div>
    );
  }

  return (
    <div className="aaiop-card aaiop-card-hover animate-fade-in flex h-full flex-col justify-between p-4">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-muted)]">
        <span className="truncate">{label}</span>
        {icon && <span className={`shrink-0 rounded-lg p-1.5 ${iconBoxMap[tone]}`}>{icon}</span>}
      </div>
      <div className="mt-2.5 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className={`text-2xl font-semibold tracking-tight tabular-nums ${accentMap[tone]}`}>
            {typeof value === "number" ? <AnimatedNumber value={value} /> : value}
          </div>
          {hint && <div className="mt-1 truncate text-xs text-[var(--text-muted)]">{hint}</div>}
        </div>
        {spark && spark.length > 0 && (
          <div className="flex h-8 shrink-0 items-end gap-0.5">
            {spark.map((v, i) => (
              <div
                key={i}
                className={`w-1.5 rounded-t transition-all duration-300 ${barColorMap[tone]}`}
                style={{ height: `${Math.max(18, Math.min(100, v))}%` }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function GridLoadingSkeleton({
  variant = "cards",
  count = 3,
}: {
  variant?: "kpi" | "charts" | "cards" | "table";
  count?: number;
}) {
  if (variant === "kpi") {
    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: count }).map((_, i) => (
          <KpiTile key={i} label="" value="" loading />
        ))}
      </div>
    );
  }

  if (variant === "charts") {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="aaiop-card p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="aaiop-skeleton h-4 w-36" />
              <div className="aaiop-skeleton h-5 w-16 rounded-full" />
            </div>
            <div className="flex h-48 items-end gap-2 rounded-lg bg-[var(--bg-subtle)]/55 p-4">
              {[42, 68, 55, 84, 62, 90, 48, 74].map((h, bIdx) => (
                <div key={bIdx} className="aaiop-skeleton flex-1" style={{ height: `${h}%` }} />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === "table") {
    return (
      <div className="aaiop-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="aaiop-skeleton h-4 w-44" />
          <div className="flex gap-2">
            <div className="aaiop-skeleton h-7 w-32" />
            <div className="aaiop-skeleton h-7 w-24" />
          </div>
        </div>
        <div className="divide-y divide-[var(--border-hairline)] p-4 space-y-3">
          {Array.from({ length: count }).map((_, i) => (
            <div key={i} className="grid grid-cols-5 gap-3 pt-2 first:pt-0">
              <div className="aaiop-skeleton h-4" />
              <div className="aaiop-skeleton h-4" />
              <div className="aaiop-skeleton h-4" />
              <div className="aaiop-skeleton h-4" />
              <div className="aaiop-skeleton h-4" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="aaiop-card space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1.5">
              <div className="aaiop-skeleton h-4 w-36" />
              <div className="aaiop-skeleton h-3 w-24" />
            </div>
            <div className="aaiop-skeleton h-5 w-16 rounded-full" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="aaiop-skeleton h-11" />
            <div className="aaiop-skeleton h-11" />
            <div className="aaiop-skeleton h-11" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function GridUpdatingBadge({ active, label = "Refreshing grid telemetry..." }: { active: boolean; label?: string }) {
  if (!active) return null;
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-primary)]">
      <span className="h-2 w-2 animate-ping rounded-full bg-[var(--accent-primary)]" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="aaiop-card animate-fade-in flex flex-col items-center justify-center p-10 text-center">
      {icon && <div className="mb-3 rounded-full bg-[var(--bg-subtle)] p-3 text-[var(--text-muted)]">{icon}</div>}
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
