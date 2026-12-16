import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  Box,
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  MessageSquare,
  Network,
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
import { PageHeader, StatusBadge } from "../../components/ui/Primitives";
import type { ApplicationSummary, AzureResourceGroup, AzureSubscription } from "../../types";

interface TopologyNodeData {
  id: string;
  name: string;
  resource_type: string;
  category: string;
  component_type: string;
  health_status: string;
  is_shared: boolean;
  subscription_id: string;
  resource_group: string;
  location: string;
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

export function TopologyPage() {
  const { tenantId, theme, selectedLocation, locations } = useApp();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const [scopeMode, setScopeMode] = useState<"application" | "azure_scope">(
    searchParams.get("appId") ? "application" : "application"
  );
  const [selectedAppId, setSelectedAppId] = useState(searchParams.get("appId") || "");
  const [selectedSubId, setSelectedSubId] = useState("");
  const [selectedRg, setSelectedRg] = useState("");
  const [selectedLoc, setSelectedLoc] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [animateFlow, setAnimateFlow] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedNode, setSelectedNode] = useState<TopologyNodeData | null>(null);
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
        return api.get<{ nodes: TopologyNodeData[]; edges: TopologyEdgeData[] }>(`/azure/topology?${params.toString()}`);
      }
      const params = new URLSearchParams();
      if (selectedSubId) params.set("subscription_id", selectedSubId);
      if (selectedRg) params.set("resource_group", selectedRg);
      if (selectedLoc) params.set("location", selectedLoc);
      return api.get<{ nodes: TopologyNodeData[]; edges: TopologyEdgeData[] }>(
        `/applications/${selectedAppId}/topology?${params.toString()}`
      );
    },
    enabled: scopeMode === "azure_scope" || Boolean(selectedAppId),
  });

  const nodes: Node[] = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return (topoQuery.data?.nodes || []).map((n) => {
      const matched = q && (n.name.toLowerCase().includes(q) || n.component_type.toLowerCase().includes(q));
      const healthBorder =
        n.health_status === "Healthy"
          ? "#10b981"
          : n.health_status === "Degraded" || n.health_status === "Warning"
          ? "#f59e0b"
          : "#e11d48";
      const visual = getResourceVisual(n.component_type, n.resource_type);

      return {
        id: n.id,
        position: n.position,
        data: {
          label: (
            <div className="flex items-start gap-2.5 text-left transition-transform duration-200 hover:scale-[1.02]">
              <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${visual.badgeBg} ${visual.iconColor}`}>
                {visual.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                    {n.component_type}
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
              </div>
            </div>
          ),
        },
        style: {
          width: 245,
          padding: "8px 10px",
          borderRadius: 10,
          background: theme === "dark" ? "#111622" : "#ffffff",
          color: theme === "dark" ? "#f1f5f9" : "#0f172a",
          border: `2px solid ${matched ? "#0284c7" : healthBorder}`,
          boxShadow: matched ? "0 0 0 3px rgba(2, 132, 199, 0.28)" : "0 2px 10px -4px rgba(15,23,42,0.12)",
        },
      };
    });
  }, [topoQuery.data, searchTerm, theme, animateFlow]);

  const edges: Edge[] = useMemo(() => {
    return (topoQuery.data?.edges || []).map((e) => {
      const color = getEdgeColor(e.relationship_type, e.confidence);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: "animatedIntegration",
        data: {
          relationship_type: e.relationship_type,
          confidence: e.confidence,
          animateFlow,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      };
    });
  }, [topoQuery.data, animateFlow]);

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
                className={`rounded-md px-2.5 py-1 font-medium ${scopeMode === "application" ? "bg-sky-600 text-white" : "text-[var(--text-secondary)]"}`}
              >
                By Application
              </button>
              <button
                onClick={() => setScopeMode("azure_scope")}
                className={`rounded-md px-2.5 py-1 font-medium ${scopeMode === "azure_scope" ? "bg-sky-600 text-white" : "text-[var(--text-secondary)]"}`}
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
                  ? "border-sky-400 bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                  : "border-[var(--border-hairline)]"
              }`}
              title="Toggle live data-flow packet animation"
            >
              {animateFlow ? <Sparkles className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {animateFlow ? "Flow On" : "Flow Off"}
            </button>

            <button
              onClick={() => setShowAddEdge(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Dependency
            </button>
          </div>
        }
      />

      {/* Icon & Integration Legend Bar */}
      <div className="aaiop-card flex flex-wrap items-center justify-between gap-3 px-3.5 py-2 text-[11px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[var(--text-muted)]">Components:</span>
          <span className="inline-flex items-center gap-1"><Globe className="h-3.5 w-3.5 text-sky-600" /> Web</span>
          <span className="inline-flex items-center gap-1"><Webhook className="h-3.5 w-3.5 text-cyan-600" /> APIM</span>
          <span className="inline-flex items-center gap-1"><Cpu className="h-3.5 w-3.5 text-indigo-600" /> AKS</span>
          <span className="inline-flex items-center gap-1"><Database className="h-3.5 w-3.5 text-emerald-600" /> DB</span>
          <span className="inline-flex items-center gap-1"><Zap className="h-3.5 w-3.5 text-rose-600" /> Cache</span>
          <span className="inline-flex items-center gap-1"><MessageSquare className="h-3.5 w-3.5 text-purple-600" /> Bus</span>
          <span className="inline-flex items-center gap-1"><KeyRound className="h-3.5 w-3.5 text-amber-600" /> Key Vault</span>
          <span className="inline-flex items-center gap-1"><Activity className="h-3.5 w-3.5 text-violet-600" /> Insights</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[10px]">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-600" /> routes_to</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-600" /> connects_to</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-violet-600" /> monitored_by</span>
          <span className="font-medium text-[var(--text-primary)]">{nodes.length} nodes • {edges.length} integrations</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <div className="aaiop-card h-[580px] overflow-hidden lg:col-span-3">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            edgeTypes={EDGE_TYPES}
            fitView
            onNodeClick={(_, node) => {
              const found = (topoQuery.data?.nodes || []).find((n) => n.id === node.id) || null;
              setSelectedNode(found);
            }}
          >
            <Background gap={16} size={1} color={theme === "dark" ? "#1e293b" : "#e2e8f0"} />
            <Controls />
            <MiniMap />
          </ReactFlow>
        </div>

        <div className="aaiop-card p-4 text-xs">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-semibold">Resource & Integration Inspector</span>
            {selectedNode && <button onClick={() => setSelectedNode(null)}><X className="h-4 w-4" /></button>}
          </div>
          {!selectedNode ? (
            <div className="space-y-3 text-[var(--text-muted)]">
              <p>Click any node in the topology map to inspect its upstream/downstream integrations and Azure scope.</p>
              <div className="rounded-md bg-[var(--bg-subtle)] p-2.5 text-[11px]">
                <div className="font-semibold text-[var(--text-primary)]">Animated Flow Legend</div>
                <div className="mt-1">• Moving pulse dot: Live integration traffic flow</div>
                <div>• Dashed grey line: Inferred dependency</div>
                <div>• Border color: Healthy (green), Degraded (amber), Unhealthy (red)</div>
              </div>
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
              <div className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                <div>Type: <strong>{selectedNode.resource_type}</strong></div>
                <div>Component: <strong>{selectedNode.component_type}</strong></div>
                <div>Resource Group: <strong>{selectedNode.resource_group}</strong></div>
                <div>Region: <strong>{selectedNode.location}</strong></div>
              </div>
              <div>
                <div className="mb-1 font-semibold">Upstream Integrations ({upstream.length})</div>
                {upstream.length === 0 ? (
                  <div className="text-[var(--text-muted)]">None</div>
                ) : (
                  upstream.map((u) => (
                    <div key={u.edge.id} className="mb-1 rounded bg-[var(--bg-subtle)] p-1.5">
                      <div className="font-medium">{u.node.name}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{u.edge.relationship_type} • {u.edge.confidence}</div>
                    </div>
                  ))
                )}
              </div>
              <div>
                <div className="mb-1 font-semibold">Downstream Integrations ({downstream.length})</div>
                {downstream.length === 0 ? (
                  <div className="text-[var(--text-muted)]">None</div>
                ) : (
                  downstream.map((d) => (
                    <div key={d.edge.id} className="mb-1 rounded bg-[var(--bg-subtle)] p-1.5">
                      <div className="font-medium">{d.node.name}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{d.edge.relationship_type} • {d.edge.confidence}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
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
              <button onClick={handleAddDependency} className="rounded-lg bg-sky-600 px-3.5 py-1.5 font-semibold text-white">Save Dependency</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
