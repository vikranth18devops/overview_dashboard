import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as echarts from "echarts";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
} from "@xyflow/react";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Box,
  Check,
  Copy,
  Cpu,
  Database,
  GitFork,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  MessageSquare,
  Network,
  Orbit,
  Play,
  Plus,
  Search,
  Server,
  Shield,
  Sparkles,
  Webhook,
  X,
  Zap,
} from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { PageHeader, StatusBadge, TabContentTransition } from "../../components/ui/Primitives";
import type { ApplicationSummary, AzureResourceGroup, AzureSubscription } from "../../types";

type ArchTierKey = "edge" | "integration" | "compute" | "data" | "governance";
type ArchPattern = "2-tier" | "3-tier" | "multi-tier";

interface TopologyIssue {
  id: string;
  severity: "error" | "warning";
  source: string;
  title: string;
  detail: string;
  recommended_action: string;
  detected_at?: string | null;
}

interface TopologyNodeData {
  id: string;
  name: string;
  resource_type: string;
  category: string;
  component_type: string;
  arch_tier?: ArchTierKey;
  health_status: string;
  sku?: string | null;
  monitoring_configured?: boolean;
  is_shared: boolean;
  subscription_id: string;
  resource_group: string;
  location: string;
  warning_count?: number;
  error_count?: number;
  issues?: TopologyIssue[];
  position: { x: number; y: number };
}

interface TopologyEdgeData {
  id: string;
  source: string;
  target: string;
  relationship_type: string;
  confidence: string;
  evidence?: string;
  is_manual: boolean;
}

interface TopologySummary {
  total_nodes: number;
  total_edges: number;
  healthy_nodes: number;
  warning_nodes: number;
  error_nodes: number;
  confirmed_edges: number;
  inferred_edges: number;
  detected_architecture: ArchPattern;
}

interface TopologyResponse {
  nodes: TopologyNodeData[];
  edges: TopologyEdgeData[];
  detected_architecture?: ArchPattern;
  summary?: TopologySummary;
}

function getEdgeColor(relType: string, confidence: string): string {
  if (confidence === "inferred") return "#94a3b8";
  if (relType === "routes_to") return "#0284c7";
  if (relType === "reads_secrets") return "#d97706";
  if (relType === "monitored_by") return "#7c3aed";
  return "#10b981";
}

function AnimatedIntegrationEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style = {},
  markerEnd,
  data,
}: EdgeProps) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const relType = String((data as Record<string, unknown>)?.relationship_type || "connects_to");
  const confidence = String((data as Record<string, unknown>)?.confidence || "confirmed");
  const animateFlow = Boolean((data as Record<string, unknown>)?.animateFlow ?? true);
  const strokeColor = getEdgeColor(relType, confidence);

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          ...style,
          stroke: strokeColor,
          strokeWidth: 2,
          strokeDasharray: confidence === "inferred" ? "6 5" : undefined,
        }}
      />
      {animateFlow && (
        <circle r="3.5" fill={strokeColor} className="drop-shadow-sm">
          <animateMotion dur={confidence === "confirmed" ? "2.4s" : "4s"} repeatCount="indefinite" path={edgePath} />
        </circle>
      )}
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
          }}
          className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] shadow-xs"
        >
          {relType}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const EDGE_TYPES = { animatedIntegration: AnimatedIntegrationEdge };

function getResourceVisual(componentType: string, resourceType: string): {
  icon: React.ReactNode;
  badgeBg: string;
  iconColor: string;
} {
  const rtype = (resourceType || "").toLowerCase();
  const comp = (componentType || "").toLowerCase();

  if (rtype.includes("keyvault")) {
    return { icon: <KeyRound className="h-4 w-4" />, badgeBg: "bg-amber-100 dark:bg-amber-950/70", iconColor: "text-amber-600 dark:text-amber-300" };
  }
  if (rtype.includes("containerservice") || rtype.includes("managedclusters")) {
    return { icon: <Cpu className="h-4 w-4" />, badgeBg: "bg-indigo-100 dark:bg-indigo-950/70", iconColor: "text-indigo-600 dark:text-indigo-300" };
  }
  if (rtype.includes("apimanagement")) {
    return { icon: <Webhook className="h-4 w-4" />, badgeBg: "bg-cyan-100 dark:bg-cyan-950/70", iconColor: "text-cyan-600 dark:text-cyan-300" };
  }
  if (rtype.includes("cache/redis") || comp === "cache") {
    return { icon: <Zap className="h-4 w-4" />, badgeBg: "bg-rose-100 dark:bg-rose-950/70", iconColor: "text-rose-600 dark:text-rose-300" };
  }
  if (rtype.includes("servicebus") || rtype.includes("eventgrid") || comp === "messaging") {
    return { icon: <MessageSquare className="h-4 w-4" />, badgeBg: "bg-purple-100 dark:bg-purple-950/70", iconColor: "text-purple-600 dark:text-purple-300" };
  }
  if (comp === "frontend" || rtype.includes("web/sites")) {
    return { icon: <Globe className="h-4 w-4" />, badgeBg: "bg-sky-100 dark:bg-sky-950/70", iconColor: "text-sky-600 dark:text-sky-300" };
  }
  if (comp === "database" || rtype.includes("sql") || rtype.includes("postgres") || rtype.includes("documentdb")) {
    return { icon: <Database className="h-4 w-4" />, badgeBg: "bg-emerald-100 dark:bg-emerald-950/70", iconColor: "text-emerald-600 dark:text-emerald-300" };
  }
  if (comp === "storage" || rtype.includes("storage")) {
    return { icon: <HardDrive className="h-4 w-4" />, badgeBg: "bg-teal-100 dark:bg-teal-950/70", iconColor: "text-teal-600 dark:text-teal-300" };
  }
  if (comp === "networking" || rtype.includes("network")) {
    return { icon: <Network className="h-4 w-4" />, badgeBg: "bg-blue-100 dark:bg-blue-950/70", iconColor: "text-blue-600 dark:text-blue-300" };
  }
  if (comp === "security") {
    return { icon: <Shield className="h-4 w-4" />, badgeBg: "bg-amber-100 dark:bg-amber-950/70", iconColor: "text-amber-600 dark:text-amber-300" };
  }
  if (comp === "monitoring" || rtype.includes("insights") || rtype.includes("operationalinsights")) {
    return { icon: <Activity className="h-4 w-4" />, badgeBg: "bg-violet-100 dark:bg-violet-950/70", iconColor: "text-violet-600 dark:text-violet-300" };
  }
  if (comp === "shared infrastructure") {
    return { icon: <Layers className="h-4 w-4" />, badgeBg: "bg-slate-200 dark:bg-slate-800", iconColor: "text-slate-700 dark:text-slate-300" };
  }
  if (comp === "backend" || comp === "api") {
    return { icon: <Server className="h-4 w-4" />, badgeBg: "bg-sky-100 dark:bg-sky-950/70", iconColor: "text-sky-600 dark:text-sky-300" };
  }
  return { icon: <Box className="h-4 w-4" />, badgeBg: "bg-slate-100 dark:bg-slate-800", iconColor: "text-slate-600 dark:text-slate-300" };
}

function OrbitalTopologyGraph({
  nodes,
  edges,
  theme,
  animateFlow,
  searchTerm,
  selectedNodeId,
  onSelectNode,
  onSelectEdge,
}: {
  nodes: TopologyNodeData[];
  edges: TopologyEdgeData[];
  theme: "light" | "dark";
  animateFlow: boolean;
  searchTerm: string;
  selectedNodeId?: string;
  onSelectNode: (node: TopologyNodeData) => void;
  onSelectEdge?: (edge: TopologyEdgeData) => void;
}) {
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chartRef.current;
    if (!el || nodes.length === 0) return;

    const chart = echarts.init(el);
    const isDark = theme === "dark";
    const css = getComputedStyle(document.documentElement);
    const accentPrimary = css.getPropertyValue("--accent-primary").trim() || "#1d4ed8";
    const accentSecondary = css.getPropertyValue("--accent-secondary").trim() || "#0284c7";
    const q = searchTerm.trim().toLowerCase();

    const degreeMap: Record<string, number> = {};
    edges.forEach((e) => {
      degreeMap[e.source] = (degreeMap[e.source] || 0) + 1;
      degreeMap[e.target] = (degreeMap[e.target] || 0) + 1;
    });

    const categories = Array.from(new Set(nodes.map((n) => n.component_type))).map((c) => ({ name: c }));
    const catIdx = Object.fromEntries(categories.map((c, idx) => [c.name, idx]));

    chart.setOption({
      animation: true,
      animationDuration: 1000,
      animationDurationUpdate: 850,
      animationEasingUpdate: "quinticInOut",
      tooltip: {
        trigger: "item",
        backgroundColor: isDark ? "#0f172a" : "#ffffff",
        borderColor: isDark ? "#334155" : "#cbd5e1",
        textStyle: { color: isDark ? "#f8fafc" : "#0f172a", fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { dataType?: string; data?: Record<string, unknown> };
          if (p.dataType === "edge") {
            return `<strong>${p.data?.sourceName}</strong> → <strong>${p.data?.targetName}</strong><br/>Flow: ${p.data?.relType} (${p.data?.confidence})`;
          }
          const errCount = Number(p.data?.error_count || 0);
          const warnCount = Number(p.data?.warning_count || 0);
          const issueLine =
            errCount > 0 || warnCount > 0
              ? `<br/><span style="color:${errCount > 0 ? "#ef4444" : "#f59e0b"}">${errCount} errors • ${warnCount} warnings</span>`
              : "";
          return `<strong>${p.data?.name}</strong><br/>${p.data?.component_type} • ${p.data?.health_status}${issueLine}<br/>${p.data?.rg} (${p.data?.loc})`;
        },
      },
      legend: {
        top: 8,
        type: "scroll",
        textStyle: { color: isDark ? "#cbd5e1" : "#334155", fontSize: 11 },
      },
      color: [accentPrimary, accentSecondary, "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316"],
      series: [
        {
          type: "graph",
          layout: "circular",
          circular: { rotateLabel: true },
          roam: true,
          draggable: true,
          center: ["50%", "54%"],
          radius: "66%",
          edgeSymbol: ["none", "arrow"],
          edgeSymbolSize: [4, 9],
          categories,
          emphasis: {
            focus: "adjacency",
            lineStyle: { width: 3.5 },
          },
          label: {
            show: true,
            position: "right",
            fontSize: 11,
            fontWeight: 600,
            color: isDark ? "#f8fafc" : "#0f172a",
          },
          labelLayout: { hideOverlap: true },
          lineStyle: {
            curveness: 0.28,
            opacity: 0.78,
          },
          data: nodes.map((n) => {
            const matched = q && (n.name.toLowerCase().includes(q) || n.component_type.toLowerCase().includes(q));
            const isSelected = selectedNodeId === n.id;
            const errCount = n.error_count || 0;
            const warnCount = n.warning_count || 0;
            const healthBorder =
              errCount > 0 || (n.health_status !== "Healthy" && n.health_status !== "Degraded" && n.health_status !== "Warning")
                ? "#e11d48"
                : warnCount > 0 || n.health_status === "Degraded" || n.health_status === "Warning"
                ? "#f59e0b"
                : "#10b981";
            return {
              id: n.id,
              name: n.name,
              component_type: n.component_type,
              health_status: n.health_status,
              error_count: errCount,
              warning_count: warnCount,
              rg: n.resource_group,
              loc: n.location,
              category: catIdx[n.component_type] ?? 0,
              symbolSize: Math.min(44, Math.max(22, 20 + (degreeMap[n.id] || 0) * 4 + (isSelected || matched ? 6 : 0))),
              itemStyle: {
                borderColor: isSelected || matched ? accentPrimary : healthBorder,
                borderWidth: isSelected || matched || errCount > 0 ? 3.5 : 2.2,
                shadowBlur: isSelected || matched || animateFlow ? 12 : 4,
                shadowColor: isSelected || matched ? accentPrimary : `${healthBorder}55`,
              },
            };
          }),
          links: edges.map((e) => {
            const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
            const strokeColor = getEdgeColor(e.relationship_type, e.confidence);
            return {
              edgeId: e.id,
              source: e.source,
              target: e.target,
              sourceName: byId[e.source]?.name || e.source,
              targetName: byId[e.target]?.name || e.target,
              relType: e.relationship_type,
              confidence: e.confidence,
              lineStyle: {
                color: strokeColor,
                width: e.confidence === "confirmed" ? 2.2 : 1.4,
                type: e.confidence === "inferred" ? "dashed" : "solid",
              },
            };
          }),
        },
      ],
    });

    chart.on("click", (params: unknown) => {
      const p = params as { dataType?: string; data?: { id?: string; edgeId?: string } };
      if (p.dataType === "node" && p.data?.id) {
        const found = nodes.find((n) => n.id === p.data?.id);
        if (found) onSelectNode(found);
      } else if (p.dataType === "edge" && p.data?.edgeId && onSelectEdge) {
        const foundEdge = edges.find((e) => e.id === p.data?.edgeId);
        if (foundEdge) onSelectEdge(foundEdge);
      }
    });

    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(el);
    return () => {
      obs.disconnect();
      chart.dispose();
    };
  }, [nodes, edges, theme, animateFlow, searchTerm, selectedNodeId, onSelectNode, onSelectEdge]);

  return <div ref={chartRef} className="h-[580px] w-full" />;
}

interface TierBucketDef {
  id: string;
  title: string;
  subtitle: string;
  tierKeys: ArchTierKey[];
}

function resolveNodeArchTier(n: TopologyNodeData): ArchTierKey {
  if (n.arch_tier) return n.arch_tier;
  const c = (n.component_type || "").toLowerCase();
  const r = (n.resource_type || "").toLowerCase();
  if (["frontend", "networking"].includes(c) || r.includes("appgateway") || r.includes("frontdoor") || r.includes("loadbalancer") || r.includes("network") || r.includes("web/staticsites")) {
    return "edge";
  }
  if (["api", "messaging"].includes(c) || r.includes("apimanagement") || r.includes("servicebus") || r.includes("eventgrid")) {
    return "integration";
  }
  if (["backend", "compute"].includes(c) || r.includes("web/sites") || r.includes("containerservice") || r.includes("virtualmachines")) {
    return "compute";
  }
  if (["database", "cache", "storage"].includes(c) || r.includes("sql") || r.includes("postgres") || r.includes("mysql") || r.includes("documentdb") || r.includes("redis") || r.includes("storage")) {
    return "data";
  }
  return "governance";
}

function getTierDefinitions(pattern: ArchPattern): TierBucketDef[] {
  if (pattern === "2-tier") {
    return [
      {
        id: "client-app",
        title: "1. Client, Edge & App Tier",
        subtitle: "Frontends, gateways & app runtime",
        tierKeys: ["edge", "integration", "compute"],
      },
      {
        id: "data-ops",
        title: "2. Data, Messaging & Ops Tier",
        subtitle: "Databases, storage, vaults & telemetry",
        tierKeys: ["data", "governance"],
      },
    ];
  }
  if (pattern === "3-tier") {
    return [
      {
        id: "presentation",
        title: "1. Presentation & Ingress",
        subtitle: "Frontends, gateways & network edge",
        tierKeys: ["edge", "integration"],
      },
      {
        id: "application",
        title: "2. Application & Compute",
        subtitle: "App Services, AKS, Functions & VMs",
        tierKeys: ["compute"],
      },
      {
        id: "data-shared",
        title: "3. Data & Shared Services",
        subtitle: "Databases, cache, Key Vault & telemetry",
        tierKeys: ["data", "governance"],
      },
    ];
  }
  return [
    {
      id: "edge",
      title: "1. Edge & Ingress",
      subtitle: "Frontends, DNS & App Gateways",
      tierKeys: ["edge"],
    },
    {
      id: "integration",
      title: "2. API & Integration",
      subtitle: "APIM, Service Bus & Event Grid",
      tierKeys: ["integration"],
    },
    {
      id: "compute",
      title: "3. Compute Mesh",
      subtitle: "AKS, App Services & Functions",
      tierKeys: ["compute"],
    },
    {
      id: "data",
      title: "4. Data & Cache",
      subtitle: "SQL, Postgres, Cosmos, Redis & Storage",
      tierKeys: ["data"],
    },
    {
      id: "governance",
      title: "5. Security & Telemetry",
      subtitle: "Key Vault, App Insights & Monitor",
      tierKeys: ["governance"],
    },
  ];
}

function buildTierBuckets(pattern: ArchPattern, rawNodes: TopologyNodeData[], rawEdges: TopologyEdgeData[]) {
  const defs = getTierDefinitions(pattern);
  const degreeMap: Record<string, number> = {};
  rawEdges.forEach((e) => {
    degreeMap[e.source] = (degreeMap[e.source] || 0) + 1;
    degreeMap[e.target] = (degreeMap[e.target] || 0) + 1;
  });

  const bucketMap: Record<string, TopologyNodeData[]> = {};
  defs.forEach((d) => {
    bucketMap[d.id] = [];
  });

  rawNodes.forEach((n) => {
    const tk = resolveNodeArchTier(n);
    const targetDef = defs.find((d) => d.tierKeys.includes(tk)) || defs[defs.length - 1];
    bucketMap[targetDef.id].push(n);
  });

  return defs.map((d) => {
    const sorted = [...bucketMap[d.id]].sort((a, b) => {
      const sevA = (a.error_count || 0) * 10 + (a.warning_count || 0);
      const sevB = (b.error_count || 0) * 10 + (b.warning_count || 0);
      if (sevB !== sevA) return sevB - sevA;
      return (degreeMap[b.id] || 0) - (degreeMap[a.id] || 0) || a.name.localeCompare(b.name);
    });
    return { ...d, items: sorted };
  });
}

function formatFlowVerb(relType: string): string {
  const map: Record<string, string> = {
    routes_to: "Routes HTTP traffic →",
    connects_to: "Queries / reads →",
    reads_secrets: "Reads secrets →",
    monitored_by: "Streams telemetry →",
    publishes_to: "Publishes events →",
    subscribes_to: "Consumes events →",
    caches_in: "Reads/writes cache →",
    secures: "Secures & fronts →",
  };
  return map[relType] || `${relType.replace(/_/g, " ")} →`;
}

interface SwimlaneConnectorGeom {
  edge: TopologyEdgeData;
  path: string;
  color: string;
  highlighted: boolean;
  dimmed: boolean;
}

function SwimlaneTopologyView({
  buckets,
  rawNodes,
  rawEdges,
  animateFlow,
  searchTerm,
  focusId,
  selectedEdgeId,
  hoveredNodeId,
  setHoveredNodeId,
  onSelectNode,
  onSelectEdge,
  pattern,
}: {
  buckets: Array<TierBucketDef & { items: TopologyNodeData[] }>;
  rawNodes: TopologyNodeData[];
  rawEdges: TopologyEdgeData[];
  animateFlow: boolean;
  searchTerm: string;
  focusId?: string;
  selectedEdgeId?: string;
  hoveredNodeId: string | null;
  setHoveredNodeId: (id: string | null) => void;
  onSelectNode: (n: TopologyNodeData) => void;
  onSelectEdge: (e: TopologyEdgeData) => void;
  pattern: ArchPattern;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [connectors, setConnectors] = useState<SwimlaneConnectorGeom[]>([]);
  const [svgSize, setSvgSize] = useState({ width: 900, height: 540 });

  const connectedIds = useMemo(() => {
    const ids = new Set<string>();
    if (focusId) {
      ids.add(focusId);
      rawEdges.forEach((e) => {
        if (e.source === focusId) ids.add(e.target);
        if (e.target === focusId) ids.add(e.source);
      });
    }
    return ids;
  }, [focusId, rawEdges]);

  const recomputeLines = useMemo(
    () => () => {
      const gridEl = gridRef.current;
      if (!gridEl) return;
      const gridRect = gridEl.getBoundingClientRect();
      setSvgSize({ width: Math.max(gridEl.scrollWidth, 760), height: Math.max(gridEl.scrollHeight, 480) });

      const tierIndexById: Record<string, number> = {};
      buckets.forEach((b, bIdx) => {
        b.items.forEach((item) => {
          tierIndexById[item.id] = bIdx;
        });
      });

      const next: SwimlaneConnectorGeom[] = [];
      rawEdges.forEach((edge, idx) => {
        const srcEl = cardRefs.current[edge.source];
        const tgtEl = cardRefs.current[edge.target];
        if (!srcEl || !tgtEl) return;

        const sr = srcEl.getBoundingClientRect();
        const tr = tgtEl.getBoundingClientRect();
        const sTier = tierIndexById[edge.source] ?? 0;
        const tTier = tierIndexById[edge.target] ?? 0;

        let x1: number;
        let y1: number;
        let x2: number;
        let y2: number;
        let path: string;

        if (sTier < tTier) {
          x1 = sr.right - gridRect.left;
          y1 = sr.top - gridRect.top + sr.height / 2;
          x2 = tr.left - gridRect.left - 3;
          y2 = tr.top - gridRect.top + tr.height / 2;
          const dx = Math.max(42, (x2 - x1) * 0.48);
          path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        } else if (sTier > tTier) {
          x1 = sr.left - gridRect.left;
          y1 = sr.top - gridRect.top + sr.height * 0.65;
          x2 = tr.right - gridRect.left + 3;
          y2 = tr.top - gridRect.top + tr.height * 0.65;
          const arcLift = 36 + (idx % 3) * 14;
          const cx = (x1 + x2) / 2;
          const cy = Math.min(y1, y2) - arcLift;
          path = `M ${x1} ${y1} Q ${cx} ${cy}, ${x2} ${y2}`;
        } else {
          x1 = sr.right - gridRect.left - 8;
          y1 = sr.top - gridRect.top + sr.height / 2;
          x2 = tr.right - gridRect.left - 8;
          y2 = tr.top - gridRect.top + tr.height / 2;
          const bulge = Math.max(x1, x2) + 34 + (idx % 2) * 12;
          path = `M ${x1} ${y1} C ${bulge} ${y1}, ${bulge} ${y2}, ${x2} ${y2}`;
        }

        const isEdgeSelected = selectedEdgeId === edge.id;
        const touchesFocus = Boolean(focusId && (edge.source === focusId || edge.target === focusId));
        const highlighted = isEdgeSelected || touchesFocus;
        const dimmed = Boolean((focusId || selectedEdgeId) && !highlighted);

        next.push({
          edge,
          path,
          color: getEdgeColor(edge.relationship_type, edge.confidence),
          highlighted,
          dimmed,
        });
      });

      setConnectors(next);
    },
    [buckets, rawEdges, focusId, selectedEdgeId]
  );

  useEffect(() => {
    const raf = requestAnimationFrame(recomputeLines);
    const timer = window.setTimeout(recomputeLines, 280);
    const gridEl = gridRef.current;
    const obs = gridEl ? new ResizeObserver(recomputeLines) : null;
    if (gridEl && obs) obs.observe(gridEl);
    window.addEventListener("resize", recomputeLines);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      obs?.disconnect();
      window.removeEventListener("resize", recomputeLines);
    };
  }, [recomputeLines, rawNodes.length]);

  const q = searchTerm.trim().toLowerCase();
  const minWidthClass =
    pattern === "2-tier"
      ? "min-w-[640px] grid-cols-2"
      : pattern === "3-tier"
      ? "min-w-[820px] grid-cols-3"
      : "min-w-[1060px] grid-cols-5";

  return (
    <div ref={containerRef} className="h-[580px] overflow-auto p-4">
      <div ref={gridRef} className={`relative grid gap-5 ${minWidthClass}`}>
        <svg
          width={svgSize.width}
          height={svgSize.height}
          className="pointer-events-none absolute left-0 top-0 z-10 overflow-visible"
        >
          <defs>
            {connectors.map((c) => (
              <marker
                key={`marker-${c.edge.id}`}
                id={`arrow-${c.edge.id.replace(/[^a-zA-Z0-9_-]/g, "")}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={c.color} />
              </marker>
            ))}
          </defs>
          {connectors.map((c) => {
            const safeId = c.edge.id.replace(/[^a-zA-Z0-9_-]/g, "");
            return (
              <g key={c.edge.id} style={{ opacity: c.dimmed ? 0.18 : c.highlighted ? 1 : 0.72 }}>
                <path
                  d={c.path}
                  fill="none"
                  stroke={c.color}
                  strokeWidth={c.highlighted ? 2.8 : 1.7}
                  strokeDasharray={c.edge.confidence === "inferred" ? "5 4" : undefined}
                  markerEnd={`url(#arrow-${safeId})`}
                />
                <path
                  d={c.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  className="pointer-events-auto cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onSelectEdge(c.edge);
                  }}
                >
                  <title>{`${c.edge.relationship_type} (${c.edge.confidence}) — click to inspect data flow`}</title>
                </path>
                {animateFlow && !c.dimmed && (
                  <circle r={c.highlighted ? 4 : 3} fill={c.color}>
                    <animateMotion dur={c.highlighted ? "1.6s" : "2.5s"} repeatCount="indefinite" path={c.path} />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>

        {buckets.map((tier, tIdx) => (
          <div key={tier.id} className="relative z-20 flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/65 p-3">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-[var(--accent-primary)]">{tier.title}</div>
                <div className="truncate text-[10px] text-[var(--text-muted)]">{tier.subtitle}</div>
              </div>
              {tIdx < buckets.length - 1 && (
                <ArrowRight className={`h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)] ${animateFlow ? "animate-pulse" : ""}`} />
              )}
            </div>
            <div className="space-y-3">
              {tier.items.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-hairline)] p-4 text-center text-[11px] text-[var(--text-muted)]">
                  No resources in tier
                </div>
              ) : (
                tier.items.map((n, idx) => {
                  const vis = getResourceVisual(n.component_type, n.resource_type);
                  const isFocused = hoveredNodeId === n.id || focusId === n.id;
                  const isAdjacent = focusId ? connectedIds.has(n.id) : true;
                  const isSearched = q && (n.name.toLowerCase().includes(q) || n.component_type.toLowerCase().includes(q));
                  const inboundEdges = rawEdges.filter((e) => e.target === n.id);
                  const outboundEdges = rawEdges.filter((e) => e.source === n.id);
                  const errCount = n.error_count || 0;
                  const warnCount = n.warning_count || 0;
                  const healthColor =
                    errCount > 0 || (n.health_status !== "Healthy" && n.health_status !== "Degraded" && n.health_status !== "Warning")
                      ? "#e11d48"
                      : warnCount > 0 || n.health_status === "Degraded" || n.health_status === "Warning"
                      ? "#f59e0b"
                      : "#10b981";
                  return (
                    <div
                      key={n.id}
                      ref={(el) => {
                        cardRefs.current[n.id] = el;
                      }}
                      onMouseEnter={() => setHoveredNodeId(n.id)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                      onClick={() => onSelectNode(n)}
                      style={{
                        animationDelay: `${idx * 40}ms`,
                        borderColor:
                          isFocused || isSearched
                            ? "var(--accent-primary)"
                            : errCount > 0
                            ? "#e11d48"
                            : warnCount > 0
                            ? "#f59e0b"
                            : undefined,
                      }}
                      className={`aaiop-card aaiop-card-hover animate-fade-in cursor-pointer p-2.5 text-xs transition-all duration-200 ${
                        !isAdjacent ? "opacity-35 scale-[0.98]" : "opacity-100"
                      } ${isFocused ? "ring-2 ring-[var(--accent-primary)]/40" : ""}`}
                    >
                      <div className="flex items-start gap-2">
                        <div className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${vis.badgeBg} ${vis.iconColor}`}>
                          {vis.icon}
                          {animateFlow && (
                            <span
                              className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full animate-ping opacity-75"
                              style={{ backgroundColor: healthColor }}
                            />
                          )}
                          <span
                            className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-white dark:border-slate-900"
                            style={{ backgroundColor: healthColor }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-[var(--text-primary)]">{n.name}</div>
                          <div className="truncate text-[10px] text-[var(--text-muted)]">
                            {n.component_type} • {n.location || "eastus"}
                          </div>
                        </div>
                      </div>

                      {(errCount > 0 || warnCount > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {errCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/80 dark:text-rose-300">
                              <AlertOctagon className="h-3 w-3" />
                              {errCount} Error{errCount > 1 ? "s" : ""}
                            </span>
                          )}
                          {warnCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              {warnCount} Warn
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-2 flex items-center justify-between border-t border-[var(--border-hairline)] pt-1.5 text-[10px] text-[var(--text-muted)]">
                        <span>{inboundEdges.length} in • {outboundEdges.length} out</span>
                        <span className="font-semibold" style={{ color: healthColor }}>{n.health_status}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TopologyPage() {
  const { tenantId, theme, selectedLocation, locations, isReadOnly } = useApp();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const [scopeMode, setScopeMode] = useState<"application" | "azure_scope">(
    searchParams.get("appId") ? "application" : "application"
  );
  const [topoView, setTopoView] = useState<"flow" | "swimlane" | "orbital">("swimlane");
  const [archMode, setArchMode] = useState<"auto" | ArchPattern>("auto");
  const [issueFilter, setIssueFilter] = useState<"all" | "issues" | "error" | "warning">("all");
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedAppId, setSelectedAppId] = useState(searchParams.get("appId") || "");
  const [selectedSubId, setSelectedSubId] = useState("");
  const [selectedRg, setSelectedRg] = useState("");
  const [selectedLoc, setSelectedLoc] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [animateFlow, setAnimateFlow] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedNode, setSelectedNode] = useState<TopologyNodeData | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<TopologyEdgeData | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const [showAddEdge, setShowAddEdge] = useState(false);
  const [edgeForm, setEdgeForm] = useState({ source_resource_id: "", target_resource_id: "", relationship_type: "connects_to", evidence: "" });

  const appsQuery = useQuery({
    queryKey: ["topo-apps", tenantId],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const subsQuery = useQuery({
    queryKey: ["topo-subs", tenantId],
    queryFn: () => api.get<{ items: AzureSubscription[] }>("/azure/subscriptions?enabled_only=true"),
  });

  const rgsQuery = useQuery({
    queryKey: ["topo-rgs", tenantId, selectedSubId],
    queryFn: () =>
      api.get<{ items: AzureResourceGroup[] }>(
        selectedSubId ? `/azure/resource-groups?enabled_only=true&subscription_ids=${selectedSubId}` : "/azure/resource-groups?enabled_only=true"
      ),
  });

  useEffect(() => {
    if (!selectedAppId && appsQuery.data?.items?.length) {
      setSelectedAppId(appsQuery.data.items[0].id);
    }
  }, [appsQuery.data, selectedAppId]);

  const topoQuery = useQuery({
    queryKey: ["topology", scopeMode, selectedAppId, selectedSubId, selectedRg, selectedLoc],
    queryFn: () => {
      if (scopeMode === "azure_scope") {
        const params = new URLSearchParams();
        if (selectedSubId) params.set("subscription_id", selectedSubId);
        if (selectedRg) params.set("resource_group", selectedRg);
        if (selectedLoc) params.set("location", selectedLoc);
        return api.get<TopologyResponse>(`/azure/topology?${params.toString()}`);
      }
      const params = new URLSearchParams();
      if (selectedSubId) params.set("subscription_id", selectedSubId);
      if (selectedRg) params.set("resource_group", selectedRg);
      if (selectedLoc) params.set("location", selectedLoc);
      return api.get<TopologyResponse>(
        `/applications/${selectedAppId}/topology?${params.toString()}`
      );
    },
    enabled: scopeMode === "azure_scope" || Boolean(selectedAppId),
  });

  const detectedArch: ArchPattern = topoQuery.data?.detected_architecture || "multi-tier";
  const effectivePattern: ArchPattern = archMode === "auto" ? detectedArch : archMode;

  const filteredRawNodes = useMemo(() => {
    const all = topoQuery.data?.nodes || [];
    if (issueFilter === "all") return all;
    if (issueFilter === "error") return all.filter((n) => (n.error_count || 0) > 0 || (n.health_status !== "Healthy" && n.health_status !== "Degraded" && n.health_status !== "Warning"));
    if (issueFilter === "warning") return all.filter((n) => (n.warning_count || 0) > 0 || n.health_status === "Degraded" || n.health_status === "Warning");
    return all.filter((n) => (n.error_count || 0) > 0 || (n.warning_count || 0) > 0 || n.health_status !== "Healthy");
  }, [topoQuery.data, issueFilter]);

  const filteredRawEdges = useMemo(() => {
    const allEdges = topoQuery.data?.edges || [];
    if (issueFilter === "all") return allEdges;
    const allowed = new Set(filteredRawNodes.map((n) => n.id));
    return allEdges.filter((e) => allowed.has(e.source) && allowed.has(e.target));
  }, [topoQuery.data, issueFilter, filteredRawNodes]);

  const tierBuckets = useMemo(
    () => buildTierBuckets(effectivePattern, filteredRawNodes, filteredRawEdges),
    [effectivePattern, filteredRawNodes, filteredRawEdges]
  );

  const flowPositionMap = useMemo(() => {
    const pos: Record<string, { x: number; y: number }> = {};
    tierBuckets.forEach((bucket, colIdx) => {
      bucket.items.forEach((item, rowIdx) => {
        pos[item.id] = {
          x: colIdx * 310 + 40,
          y: rowIdx * 140 + 40,
        };
      });
    });
    return pos;
  }, [tierBuckets]);

  const allTopologyIssues = useMemo(() => {
    const list: Array<{ node: TopologyNodeData; issue: TopologyIssue }> = [];
    (topoQuery.data?.nodes || []).forEach((n) => {
      (n.issues || []).forEach((issue) => {
        list.push({ node: n, issue });
      });
    });
    return list.sort((a, b) => (a.issue.severity === "error" ? -1 : 1) - (b.issue.severity === "error" ? -1 : 1));
  }, [topoQuery.data]);

  const summaryCounts = useMemo(() => {
    const s = topoQuery.data?.summary;
    const nodesList = topoQuery.data?.nodes || [];
    if (s) return s;
    const errNodes = nodesList.filter((n) => (n.error_count || 0) > 0).length;
    const warnNodes = nodesList.filter((n) => (n.error_count || 0) === 0 && (n.warning_count || 0) > 0).length;
    return {
      total_nodes: nodesList.length,
      total_edges: (topoQuery.data?.edges || []).length,
      healthy_nodes: Math.max(0, nodesList.length - errNodes - warnNodes),
      warning_nodes: warnNodes,
      error_nodes: errNodes,
      confirmed_edges: (topoQuery.data?.edges || []).filter((e) => e.confidence === "confirmed").length,
      inferred_edges: (topoQuery.data?.edges || []).filter((e) => e.confidence === "inferred").length,
      detected_architecture: detectedArch,
    };
  }, [topoQuery.data, detectedArch]);

  const copyTextNotice = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice(key);
      window.setTimeout(() => setCopiedNotice(null), 2000);
    } catch {
      setCopiedNotice(key);
    }
  };

  const buildStakeholderSummary = (focusNode?: TopologyNodeData | null) => {
    const appName =
      scopeMode === "application"
        ? appsQuery.data?.items?.find((a) => a.id === selectedAppId)?.name || "Application"
        : selectedRg || selectedSubId || "Azure Scope";

    if (focusNode) {
      const nodeIssues = focusNode.issues || [];
      const lines = [
        `[Azure Incident & Architecture Notice] ${appName} — ${focusNode.name}`,
        `Resource: ${focusNode.name} (${focusNode.resource_type}) | Health: ${focusNode.health_status} | Region: ${focusNode.location}`,
        `Architecture Tier: ${resolveNodeArchTier(focusNode).toUpperCase()} (${effectivePattern.toUpperCase()} view)`,
        `Dependencies: ${upstream.length} upstream -> ${focusNode.name} -> ${downstream.length} downstream`,
      ];
      if (nodeIssues.length === 0) {
        lines.push("Status: No active warnings or critical errors detected on this resource.");
      } else {
        lines.push("Active Warnings & Errors:");
        nodeIssues.forEach((iss, i) => {
          lines.push(`${i + 1}. [${iss.severity.toUpperCase()} - ${iss.source}] ${iss.title}: ${iss.detail}`);
          lines.push(`   Recommended Action: ${iss.recommended_action}`);
        });
      }
      return lines.join("\n");
    }

    const lines = [
      `[Azure Service Health Summary] ${appName} (${effectivePattern.toUpperCase()} Architecture)`,
      `Scope: ${summaryCounts.total_nodes} resources, ${summaryCounts.total_edges} integration links (${summaryCounts.healthy_nodes} healthy, ${summaryCounts.warning_nodes} with warnings, ${summaryCounts.error_nodes} with errors).`,
    ];
    if (allTopologyIssues.length === 0) {
      lines.push("All discovered resources and integration links are operating normally.");
    } else {
      lines.push("Details Requiring User Communication / Action:");
      allTopologyIssues.slice(0, 8).forEach(({ node, issue }, idx) => {
        lines.push(`${idx + 1}. ${node.name} [${issue.severity.toUpperCase()} - ${issue.source}] ${issue.title}: ${issue.detail}`);
        lines.push(`   Fix: ${issue.recommended_action}`);
      });
    }
    return lines.join("\n");
  };

  const nodes: Node[] = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return filteredRawNodes.map((n) => {
      const matched = q && (n.name.toLowerCase().includes(q) || n.component_type.toLowerCase().includes(q));
      const errCount = n.error_count || 0;
      const warnCount = n.warning_count || 0;
      const healthBorder =
        errCount > 0 || (n.health_status !== "Healthy" && n.health_status !== "Degraded" && n.health_status !== "Warning")
          ? "#e11d48"
          : warnCount > 0 || n.health_status === "Degraded" || n.health_status === "Warning"
          ? "#f59e0b"
          : "#10b981";
      const visual = getResourceVisual(n.component_type, n.resource_type);
      const tierLabel = resolveNodeArchTier(n);

      return {
        id: n.id,
        position: flowPositionMap[n.id] || n.position,
        data: {
          label: (
            <div className="flex items-start gap-2.5 text-left transition-transform duration-200 hover:scale-[1.02]">
              <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${visual.badgeBg} ${visual.iconColor}`}>
                {visual.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
                    {tierLabel} • {n.component_type}
                  </span>
                  <span className="flex items-center gap-1">
                    <span
                      className={`h-2 w-2 rounded-full ${animateFlow ? "animate-pulse" : ""}`}
                      style={{ backgroundColor: healthBorder }}
                    />
                    {n.is_shared && (
                      <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        SHARED
                      </span>
                    )}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-xs font-semibold">{n.name}</div>
                <div className="truncate text-[10px] opacity-70">{n.resource_group} • {n.location || "eastus"} • {n.health_status}</div>
                {(errCount > 0 || warnCount > 0) && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {errCount > 0 && (
                      <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                        {errCount} Error{errCount > 1 ? "s" : ""}
                      </span>
                    )}
                    {warnCount > 0 && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        {warnCount} Warn
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ),
        },
        style: {
          width: 256,
          padding: "8px 10px",
          borderRadius: 10,
          background: theme === "dark" ? "#111622" : "#ffffff",
          color: theme === "dark" ? "#f1f5f9" : "#0f172a",
          border: `2px solid ${matched ? "#0284c7" : healthBorder}`,
          boxShadow: matched ? "0 0 0 3px rgba(2, 132, 199, 0.28)" : "0 2px 10px -4px rgba(15,23,42,0.12)",
        },
      };
    });
  }, [filteredRawNodes, flowPositionMap, searchTerm, theme, animateFlow]);

  const edges: Edge[] = useMemo(() => {
    return filteredRawEdges.map((e) => {
      const color = getEdgeColor(e.relationship_type, e.confidence);
      const isSelected = selectedEdge?.id === e.id;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: "animatedIntegration",
        selected: isSelected,
        data: {
          relationship_type: e.relationship_type,
          confidence: e.confidence,
          animateFlow,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      };
    });
  }, [filteredRawEdges, animateFlow, selectedEdge]);

  const upstream = useMemo(() => {
    if (!selectedNode) return [];
    const byId = Object.fromEntries((topoQuery.data?.nodes || []).map((n) => [n.id, n]));
    return (topoQuery.data?.edges || [])
      .filter((e) => e.target === selectedNode.id)
      .map((e) => ({ edge: e, node: byId[e.source] }))
      .filter((x) => x.node);
  }, [selectedNode, topoQuery.data]);

  const downstream = useMemo(() => {
    if (!selectedNode) return [];
    const byId = Object.fromEntries((topoQuery.data?.nodes || []).map((n) => [n.id, n]));
    return (topoQuery.data?.edges || [])
      .filter((e) => e.source === selectedNode.id)
      .map((e) => ({ edge: e, node: byId[e.target] }))
      .filter((x) => x.node);
  }, [selectedNode, topoQuery.data]);

  const handleAddDependency = async () => {
    const targetAppId = selectedAppId || appsQuery.data?.items?.[0]?.id;
    if (!targetAppId || !edgeForm.source_resource_id || !edgeForm.target_resource_id) return;
    await api.post(`/applications/${targetAppId}/dependencies`, edgeForm);
    setShowAddEdge(false);
    await queryClient.invalidateQueries({ queryKey: ["topology"] });
  };

  const selectedVisual = selectedNode ? getResourceVisual(selectedNode.component_type, selectedNode.resource_type) : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Application Architecture & Dependency Map"
        subtitle="Filter by Application, Subscription, and Resource Group to visualize live animated resource integrations and upstream/downstream dependencies."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border-hairline)] p-0.5 text-xs">
              <button
                onClick={() => setScopeMode("application")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${scopeMode === "application" ? "bg-[var(--accent-solid)] text-white" : "text-[var(--text-secondary)]"}`}
              >
                By Application
              </button>
              <button
                onClick={() => setScopeMode("azure_scope")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${scopeMode === "azure_scope" ? "bg-[var(--accent-solid)] text-white" : "text-[var(--text-secondary)]"}`}
              >
                By Sub & RG
              </button>
            </div>

            {scopeMode === "application" && (
              <select value={selectedAppId} onChange={(e) => setSelectedAppId(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
                {(appsQuery.data?.items || []).map((a) => (
                  <option key={a.id} value={a.id}>
                    App: {a.name}
                  </option>
                ))}
              </select>
            )}

            <select
              value={selectedSubId}
              onChange={(e) => {
                setSelectedSubId(e.target.value);
                setSelectedRg("");
              }}
              className="aaiop-input h-8 px-2.5 text-xs"
            >
              <option value="">All Subscriptions</option>
              {(subsQuery.data?.items || []).map((s) => (
                <option key={s.subscription_id} value={s.subscription_id}>
                  Sub: {s.display_name}
                </option>
              ))}
            </select>

            <select value={selectedRg} onChange={(e) => setSelectedRg(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
              <option value="">All Resource Groups</option>
              {(rgsQuery.data?.items || []).map((rg) => (
                <option key={rg.id} value={rg.name}>
                  RG: {rg.name} ({rg.location})
                </option>
              ))}
            </select>

            <select value={selectedLoc} onChange={(e) => setSelectedLoc(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
              <option value="">All Locations</option>
              {locations.map((loc) => (
                <option key={loc} value={loc}>
                  Loc: {loc}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Highlight node..."
                className="aaiop-input h-8 w-36 pl-8 pr-2 text-xs"
              />
            </div>

            <button
              onClick={() => setAnimateFlow((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
                animateFlow
                  ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                  : "border-[var(--border-hairline)]"
              }`}
              title="Toggle live data-flow packet animation"
            >
              {animateFlow ? <Sparkles className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {animateFlow ? "Flow On" : "Flow Off"}
            </button>

            {!isReadOnly && (
              <button
                onClick={() => setShowAddEdge(true)}
                className="aaiop-btn-primary h-8 px-3"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Dependency
              </button>
            )}
          </div>
        }
      />

      {/* Architecture Mode, View Switcher, Issue Filter & Data-Flow Legend */}
      <div className="aaiop-card flex flex-col gap-2.5 px-3.5 py-2.5 text-[11px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTopoView("swimlane")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  topoView === "swimlane" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span>Animated Swimlanes</span>
              </button>
              <button
                type="button"
                onClick={() => setTopoView("flow")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  topoView === "flow" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <GitFork className="h-3.5 w-3.5" />
                <span>Flow Graph</span>
              </button>
              <button
                type="button"
                onClick={() => setTopoView("orbital")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  topoView === "orbital" ? "bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Orbit className="h-3.5 w-3.5" />
                <span>Orbital Radar</span>
              </button>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
              <span className="px-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Architecture:
              </span>
              {(
                [
                  { id: "auto", label: `Auto (${detectedArch.toUpperCase()})` },
                  { id: "2-tier", label: "2-Tier" },
                  { id: "3-tier", label: "3-Tier" },
                  { id: "multi-tier", label: "Multi-Tier" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setArchMode(opt.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    archMode === opt.id
                      ? "bg-[var(--accent-solid)] text-white"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => setIssueFilter("all")}
              className={`rounded-md border px-2 py-1 font-medium transition-colors ${
                issueFilter === "all"
                  ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                  : "border-[var(--border-hairline)] text-[var(--text-secondary)]"
              }`}
            >
              All ({summaryCounts.total_nodes})
            </button>
            <button
              type="button"
              onClick={() => setIssueFilter(issueFilter === "error" ? "all" : "error")}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold transition-colors ${
                issueFilter === "error"
                  ? "border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300"
                  : "border-[var(--border-hairline)] text-rose-600 dark:text-rose-400"
              }`}
            >
              <AlertOctagon className="h-3 w-3" />
              Errors ({summaryCounts.error_nodes})
            </button>
            <button
              type="button"
              onClick={() => setIssueFilter(issueFilter === "warning" ? "all" : "warning")}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold transition-colors ${
                issueFilter === "warning"
                  ? "border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "border-[var(--border-hairline)] text-amber-700 dark:text-amber-400"
              }`}
            >
              <AlertTriangle className="h-3 w-3" />
              Warnings ({summaryCounts.warning_nodes})
            </button>
            <span className="rounded-md bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
              Healthy ({summaryCounts.healthy_nodes})
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[10px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1"><Globe className="h-3 w-3 text-sky-600" /> Web</span>
            <span className="inline-flex items-center gap-1"><Webhook className="h-3 w-3 text-cyan-600" /> APIM</span>
            <span className="inline-flex items-center gap-1"><Cpu className="h-3 w-3 text-indigo-600" /> AKS</span>
            <span className="inline-flex items-center gap-1"><Database className="h-3 w-3 text-emerald-600" /> DB</span>
            <span className="inline-flex items-center gap-1"><Zap className="h-3 w-3 text-rose-600" /> Cache</span>
            <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3 text-purple-600" /> Bus</span>
            <span className="inline-flex items-center gap-1"><KeyRound className="h-3 w-3 text-amber-600" /> Key Vault</span>
            <span className="inline-flex items-center gap-1"><Activity className="h-3 w-3 text-violet-600" /> Insights</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-600" /> routes_to</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-600" /> connects_to</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-600" /> reads_secrets</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-violet-600" /> monitored_by</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {nodes.length} resources • {edges.length} data-flow links ({summaryCounts.confirmed_edges} confirmed)
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <div className="aaiop-card min-h-[580px] overflow-hidden lg:col-span-3">
          <TabContentTransition
            tabKey={`${topoView}-${effectivePattern}-${issueFilter}`}
            isLoading={topoQuery.isLoading}
            variant="charts"
            count={3}
            durationMs={240}
            label={
              topoView === "orbital"
                ? "Rendering animated orbital dependency radar..."
                : topoView === "swimlane"
                ? `Aligning ${effectivePattern.toUpperCase()} architecture swimlanes & live data flows...`
                : `Aligning ${effectivePattern.toUpperCase()} React Flow topology...`
            }
          >
            {topoView === "flow" ? (
              <div className="h-[580px] w-full">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  edgeTypes={EDGE_TYPES}
                  fitView
                  onNodeClick={(_, node) => {
                    const found = filteredRawNodes.find((n) => n.id === node.id) || null;
                    setSelectedNode(found);
                    setSelectedEdge(null);
                  }}
                  onEdgeClick={(_, edge) => {
                    const found = filteredRawEdges.find((e) => e.id === edge.id) || null;
                    setSelectedEdge(found);
                    setSelectedNode(null);
                  }}
                >
                  <Background gap={16} size={1} color={theme === "dark" ? "#1e293b" : "#e2e8f0"} />
                  <Controls />
                  <MiniMap />
                </ReactFlow>
              </div>
            ) : topoView === "orbital" ? (
              <OrbitalTopologyGraph
                nodes={filteredRawNodes}
                edges={filteredRawEdges}
                theme={theme}
                animateFlow={animateFlow}
                searchTerm={searchTerm}
                selectedNodeId={selectedNode?.id}
                onSelectNode={(n) => {
                  setSelectedNode(n);
                  setSelectedEdge(null);
                }}
                onSelectEdge={(e) => {
                  setSelectedEdge(e);
                  setSelectedNode(null);
                }}
              />
            ) : (
              <SwimlaneTopologyView
                buckets={tierBuckets}
                rawNodes={filteredRawNodes}
                rawEdges={filteredRawEdges}
                animateFlow={animateFlow}
                searchTerm={searchTerm}
                focusId={hoveredNodeId || selectedNode?.id}
                selectedEdgeId={selectedEdge?.id}
                hoveredNodeId={hoveredNodeId}
                setHoveredNodeId={setHoveredNodeId}
                onSelectNode={(n) => {
                  setSelectedNode(n);
                  setSelectedEdge(null);
                }}
                onSelectEdge={(e) => {
                  setSelectedEdge(e);
                  setSelectedNode(null);
                }}
                pattern={effectivePattern}
              />
            )}
          </TabContentTransition>
        </div>

        <div className="aaiop-card flex max-h-[580px] flex-col overflow-hidden p-4 text-xs">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
            <span className="font-semibold">
              {selectedEdge
                ? "Integration & Data-Flow Inspector"
                : selectedNode
                ? "Resource Diagnostics & Flow"
                : "Architecture Advisories & Flow"}
            </span>
            {(selectedNode || selectedEdge) && (
              <button
                onClick={() => {
                  setSelectedNode(null);
                  setSelectedEdge(null);
                }}
                title="Back to summary advisories"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto pr-1">
            {selectedEdge ? (
              (() => {
                const byId = Object.fromEntries((topoQuery.data?.nodes || []).map((n) => [n.id, n]));
                const srcNode = byId[selectedEdge.source];
                const tgtNode = byId[selectedEdge.target];
                const linkIssues = [...(srcNode?.issues || []).map((i) => ({ node: srcNode, issue: i })), ...(tgtNode?.issues || []).map((i) => ({ node: tgtNode, issue: i }))];
                const linkReport = [
                  `[Integration Link Notice] ${srcNode?.name || selectedEdge.source} -> ${tgtNode?.name || selectedEdge.target}`,
                  `Flow Type: ${formatFlowVerb(selectedEdge.relationship_type)} (${selectedEdge.relationship_type})`,
                  `Verification: ${selectedEdge.confidence} | Source Evidence: ${selectedEdge.evidence || "ARM reference"}`,
                  linkIssues.length
                    ? `Active Risks on Link (${linkIssues.length}): ${linkIssues.map((x) => `[${x.issue.severity.toUpperCase()}] ${x.node?.name}: ${x.issue.title}`).join("; ")}`
                    : "Link Risk Status: Both endpoints are healthy with no active errors or warnings.",
                ].join("\n");
                return (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--accent-primary)]">
                        Live Data-Flow Path
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                        <button
                          type="button"
                          onClick={() => {
                            if (srcNode) {
                              setSelectedNode(srcNode);
                              setSelectedEdge(null);
                            }
                          }}
                          className="truncate underline decoration-dotted hover:text-[var(--accent-primary)]"
                        >
                          {srcNode?.name || selectedEdge.source}
                        </button>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
                        <button
                          type="button"
                          onClick={() => {
                            if (tgtNode) {
                              setSelectedNode(tgtNode);
                              setSelectedEdge(null);
                            }
                          }}
                          className="truncate underline decoration-dotted hover:text-[var(--accent-primary)]"
                        >
                          {tgtNode?.name || selectedEdge.target}
                        </button>
                      </div>
                      <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                        {formatFlowVerb(selectedEdge.relationship_type)} ({selectedEdge.relationship_type})
                      </div>
                    </div>

                    <div className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                      <div>Verification: <strong className="uppercase">{selectedEdge.confidence}</strong></div>
                      <div>Origin: <strong>{selectedEdge.is_manual ? "Manual Architectural Mapping" : "Auto-Discovered ARM / Runtime"}</strong></div>
                      <div>Evidence: <strong>{selectedEdge.evidence || "Azure Resource Manager configuration reference"}</strong></div>
                    </div>

                    <div>
                      <div className="mb-1.5 font-semibold">Impact & Warnings Along This Link ({linkIssues.length})</div>
                      {linkIssues.length === 0 ? (
                        <div className="rounded-md bg-emerald-500/10 p-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                          Both endpoints report no active alerts, security findings, or expiring certificates.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {linkIssues.map(({ node, issue }) => (
                            <div
                              key={`${node?.id}-${issue.id}`}
                              className={`rounded-md border p-2 text-[11px] ${
                                issue.severity === "error"
                                  ? "border-rose-500/40 bg-rose-500/10"
                                  : "border-amber-500/40 bg-amber-500/10"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 font-semibold">
                                <span className="truncate">{node?.name}: {issue.title}</span>
                                <span className="uppercase text-[9px]">{issue.severity}</span>
                              </div>
                              <div className="mt-1 text-[10px] opacity-90">{issue.detail}</div>
                              <div className="mt-1 text-[10px] font-medium text-[var(--text-primary)]">
                                Fix: {issue.recommended_action}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => copyTextNotice("edge", linkReport)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11px] font-medium hover:border-[var(--accent-primary)]"
                    >
                      {copiedNotice === "edge" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedNotice === "edge" ? "Copied Link Impact Notice" : "Copy Integration Impact for Users"}
                    </button>
                  </div>
                );
              })()
            ) : !selectedNode ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-[11px]">
                  <div className="flex items-center justify-between font-semibold text-[var(--text-primary)]">
                    <span>Detected Architecture</span>
                    <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent-primary)]">
                      {detectedArch.toUpperCase()}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--text-muted)]">
                    Aligned into {tierBuckets.length} architectural tiers based on discovered Azure resources and links. Click any card or link line to inspect flow & impact.
                  </p>
                </div>

                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Warnings & Errors ({allTopologyIssues.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => copyTextNotice("summary", buildStakeholderSummary(null))}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2 py-1 text-[10px] font-medium hover:border-[var(--accent-primary)]"
                  >
                    {copiedNotice === "summary" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedNotice === "summary" ? "Copied!" : "Copy User Update"}
                  </button>
                </div>

                {allTopologyIssues.length === 0 ? (
                  <div className="rounded-lg bg-emerald-500/10 p-3 text-[11px] text-emerald-700 dark:text-emerald-300">
                    All {summaryCounts.total_nodes} resources and {summaryCounts.total_edges} integration links in this scope are healthy with no open warnings or errors.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {allTopologyIssues.map(({ node, issue }) => (
                      <div
                        key={`${node.id}-${issue.id}`}
                        onClick={() => setSelectedNode(node)}
                        className={`cursor-pointer rounded-lg border p-2.5 text-[11px] transition-colors hover:brightness-95 ${
                          issue.severity === "error"
                            ? "border-rose-500/40 bg-rose-500/10"
                            : "border-amber-500/40 bg-amber-500/10"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
                            {issue.severity === "error" ? (
                              <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            )}
                            <span className="truncate">{node.name}</span>
                          </span>
                          <span className="shrink-0 rounded bg-black/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase dark:bg-white/10">
                            {issue.source}
                          </span>
                        </div>
                        <div className="mt-1 font-medium text-[var(--text-primary)]">{issue.title}</div>
                        <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">{issue.detail}</div>
                        <div className="mt-1 text-[10px] font-medium text-[var(--accent-primary)]">
                          Action: {issue.recommended_action}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {selectedVisual && (
                      <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${selectedVisual.badgeBg} ${selectedVisual.iconColor}`}>
                        {selectedVisual.icon}
                      </div>
                    )}
                    <span className="truncate text-sm font-semibold">{selectedNode.name}</span>
                  </div>
                  <StatusBadge status={selectedNode.health_status} />
                </div>

                <div className="space-y-1 rounded-lg bg-[var(--bg-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
                  <div>Architecture Tier: <strong className="uppercase">{resolveNodeArchTier(selectedNode)}</strong></div>
                  <div>Type: <strong>{selectedNode.resource_type}</strong></div>
                  <div>Component: <strong>{selectedNode.component_type}</strong>{selectedNode.sku ? ` • SKU: ${selectedNode.sku}` : ""}</div>
                  <div>Resource Group: <strong>{selectedNode.resource_group}</strong></div>
                  <div>Region: <strong>{selectedNode.location}</strong></div>
                  <div>Monitoring: <strong>{selectedNode.monitoring_configured === false ? "Not Configured" : "Enabled"}</strong></div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-semibold">
                      Warnings & Errors ({(selectedNode.issues || []).length})
                    </span>
                    <button
                      type="button"
                      onClick={() => copyTextNotice("node", buildStakeholderSummary(selectedNode))}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2 py-0.5 text-[10px] font-medium hover:border-[var(--accent-primary)]"
                    >
                      {copiedNotice === "node" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      {copiedNotice === "node" ? "Copied!" : "Copy User Notice"}
                    </button>
                  </div>
                  {(selectedNode.issues || []).length === 0 ? (
                    <div className="rounded-md bg-emerald-500/10 p-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                      No active warnings, alerts, or security findings on this resource.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(selectedNode.issues || []).map((iss) => (
                        <div
                          key={iss.id}
                          className={`rounded-md border p-2 text-[11px] ${
                            iss.severity === "error"
                              ? "border-rose-500/40 bg-rose-500/10"
                              : "border-amber-500/40 bg-amber-500/10"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 font-semibold">
                            <span>{iss.title}</span>
                            <span className="rounded bg-black/10 px-1 py-0.5 text-[9px] uppercase dark:bg-white/10">
                              {iss.source}
                            </span>
                          </div>
                          <div className="mt-1 text-[10px] text-[var(--text-secondary)]">{iss.detail}</div>
                          <div className="mt-1 text-[10px] font-medium text-[var(--text-primary)]">
                            Recommended Fix: {iss.recommended_action}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 font-semibold">Inbound Flows ({upstream.length})</div>
                  {upstream.length === 0 ? (
                    <div className="text-[var(--text-muted)]">Entry / Ingress resource (no inbound dependencies)</div>
                  ) : (
                    upstream.map((u) => (
                      <div
                        key={u.edge.id}
                        onClick={() => {
                          setSelectedEdge(u.edge);
                          setSelectedNode(null);
                        }}
                        className="mb-1 cursor-pointer rounded bg-[var(--bg-subtle)] p-1.5 hover:ring-1 hover:ring-[var(--accent-primary)]"
                      >
                        <div className="flex items-center justify-between font-medium">
                          <span>{u.node.name} → this</span>
                          <span className="text-[10px] text-[var(--accent-primary)]">{u.edge.confidence}</span>
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">{formatFlowVerb(u.edge.relationship_type)}</div>
                      </div>
                    ))
                  )}
                </div>

                <div>
                  <div className="mb-1 font-semibold">Outbound Flows ({downstream.length})</div>
                  {downstream.length === 0 ? (
                    <div className="text-[var(--text-muted)]">Terminal tier (no outbound dependencies)</div>
                  ) : (
                    downstream.map((d) => (
                      <div
                        key={d.edge.id}
                        onClick={() => {
                          setSelectedEdge(d.edge);
                          setSelectedNode(null);
                        }}
                        className="mb-1 cursor-pointer rounded bg-[var(--bg-subtle)] p-1.5 hover:ring-1 hover:ring-[var(--accent-primary)]"
                      >
                        <div className="flex items-center justify-between font-medium">
                          <span>this → {d.node.name}</span>
                          <span className="text-[10px] text-[var(--accent-primary)]">{d.edge.confidence}</span>
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">{formatFlowVerb(d.edge.relationship_type)}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {showAddEdge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card w-full max-w-md p-5 text-xs shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Add Manual Dependency</span>
              <button onClick={() => setShowAddEdge(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block font-medium">Source Resource</label>
                <select
                  value={edgeForm.source_resource_id}
                  onChange={(e) => setEdgeForm({ ...edgeForm, source_resource_id: e.target.value })}
                  className="aaiop-input h-8 w-full px-2"
                >
                  <option value="">Select source...</option>
                  {(topoQuery.data?.nodes || []).map((n) => (
                    <option key={n.id} value={n.id}>{n.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Target Resource</label>
                <select
                  value={edgeForm.target_resource_id}
                  onChange={(e) => setEdgeForm({ ...edgeForm, target_resource_id: e.target.value })}
                  className="aaiop-input h-8 w-full px-2"
                >
                  <option value="">Select target...</option>
                  {(topoQuery.data?.nodes || []).map((n) => (
                    <option key={n.id} value={n.id}>{n.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Relationship Type</label>
                <select
                  value={edgeForm.relationship_type}
                  onChange={(e) => setEdgeForm({ ...edgeForm, relationship_type: e.target.value })}
                  className="aaiop-input h-8 w-full px-2"
                >
                  <option value="connects_to">connects_to</option>
                  <option value="routes_to">routes_to</option>
                  <option value="reads_secrets">reads_secrets</option>
                  <option value="monitored_by">monitored_by</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Evidence / Notes</label>
                <input
                  value={edgeForm.evidence}
                  onChange={(e) => setEdgeForm({ ...edgeForm, evidence: e.target.value })}
                  placeholder="Architecture review confirmation"
                  className="aaiop-input h-8 w-full px-2.5"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowAddEdge(false)} className="aaiop-card px-3 py-1.5">Cancel</button>
              <button onClick={handleAddDependency} className="aaiop-btn-primary h-8 px-3.5">Save Dependency</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
