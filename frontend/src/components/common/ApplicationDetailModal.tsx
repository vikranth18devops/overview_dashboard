import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  DollarSign,
  Edit3,
  ExternalLink,
  KeyRound,
  Layers,
  Network,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { LogsAndTelemetryPanel } from "./LogsAndTelemetryPanel";
import { KpiTile, StatusBadge, TabContentTransition } from "../ui/Primitives";
import { PaginationBar, usePagination } from "../ui/Pagination";
import type { ApplicationSummary, MappingSuggestion } from "../../types";

export interface AppDetailResponse extends ApplicationSummary {
  environments: Array<{
    id: string;
    name: string;
    subscription_ids: string[];
    resource_group_names: string[];
  }>;
  components: Array<{
    id: string;
    name: string;
    component_type: string;
  }>;
}

export function ApplicationDetailModal({
  appId,
  onClose,
}: {
  appId: string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isReadOnly } = useApp();
  const [detailTab, setDetailTab] = useState<"overview" | "resources" | "governance" | "logs">("overview");
  const [editingOwners, setEditingOwners] = useState(false);
  const [savingOwners, setSavingOwners] = useState(false);
  const [copiedOwner, setCopiedOwner] = useState(false);
  const [ownerForm, setOwnerForm] = useState({
    business_owner: "",
    technical_owner: "",
    support_team: "",
    business_unit: "",
    application_url: "",
    sla_target: 99.9,
    description: "",
  });

  useEffect(() => {
    setDetailTab("overview");
    setEditingOwners(false);
    setCopiedOwner(false);
  }, [appId]);

  useEffect(() => {
    if (!appId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [appId, onClose]);

  const detailQuery = useQuery({
    queryKey: ["portfolio-app-detail", appId],
    queryFn: () => api.get<AppDetailResponse>(`/applications/${appId}`),
    enabled: Boolean(appId),
  });

  const detailMappingsQuery = useQuery({
    queryKey: ["portfolio-app-mappings", appId],
    queryFn: () => api.get<{ items: MappingSuggestion[] }>(`/applications/${appId}/mappings`),
    enabled: Boolean(appId),
  });

  const detailAlertsQuery = useQuery({
    queryKey: ["portfolio-app-alerts", appId],
    queryFn: () =>
      api.get<{ items: Array<{ id: string; title: string; severity: string; status: string; source: string }> }>(
        `/alerts?application_id=${appId}`
      ),
    enabled: Boolean(appId),
  });

  const detailSecurityQuery = useQuery({
    queryKey: ["portfolio-app-sec", appId],
    queryFn: () =>
      api.get<{ items: Array<{ id: string; title: string; severity: string; status: string; resource_name?: string }> }>(
        `/security?application_id=${appId}`
      ),
    enabled: Boolean(appId),
  });

  const detailCertsQuery = useQuery({
    queryKey: ["portfolio-app-certs", appId],
    queryFn: () =>
      api.get<{ items: Array<{ id: string; name: string; status: string; days_remaining: number; source: string }> }>(
        `/certificates?application_id=${appId}`
      ),
    enabled: Boolean(appId),
  });

  const detailSreQuery = useQuery({
    queryKey: ["portfolio-app-sre", appId],
    queryFn: () =>
      api.get<{
        slos: Array<{
          id: string;
          name: string;
          target_percentage: number;
          current_sli_value: number | null;
          error_budget_remaining_pct: number | null;
        }>;
      }>(`/sre?application_id=${appId}`),
    enabled: Boolean(appId),
  });

  const detailMappingsPagination = usePagination(detailMappingsQuery.data?.items || [], 6);
  const detailApp = detailQuery.data;

  if (!appId) return null;

  const startEditingOwners = () => {
    if (!detailApp) return;
    setOwnerForm({
      business_owner: detailApp.business_owner || "",
      technical_owner: detailApp.technical_owner || "",
      support_team: detailApp.support_team || "",
      business_unit: detailApp.business_unit || "",
      application_url: detailApp.application_url || "",
      sla_target: detailApp.sla_target || 99.9,
      description: detailApp.description || "",
    });
    setEditingOwners(true);
  };

  const handleSaveOwners = async () => {
    if (!detailApp) return;
    setSavingOwners(true);
    try {
      await api.put(`/applications/${detailApp.id}`, ownerForm);
      setEditingOwners(false);
      await queryClient.invalidateQueries({ queryKey: ["portfolio-app-detail", detailApp.id] });
      await queryClient.invalidateQueries({ queryKey: ["portfolio-apps"] });
      await queryClient.invalidateQueries({ queryKey: ["applications"] });
    } finally {
      setSavingOwners(false);
    }
  };

  const copyOwnerReference = () => {
    if (!detailApp) return;
    const summary = [
      `Application: ${detailApp.name} (${detailApp.app_code})`,
      `Environment: ${detailApp.environment} | Criticality: ${detailApp.business_criticality} | SLA: ${detailApp.sla_target}%`,
      `Business Owner: ${detailApp.business_owner || "Not specified"}`,
      `Technical Owner: ${detailApp.technical_owner || "Not specified"}`,
      `Support Team: ${detailApp.support_team || "Not specified"}`,
      `Business Unit: ${detailApp.business_unit || "Enterprise"}`,
      `URL: ${detailApp.application_url || "Not specified"}`,
    ].join("\n");
    navigator.clipboard?.writeText(summary);
    setCopiedOwner(true);
    setTimeout(() => setCopiedOwner(false), 1600);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px] animate-fade-in"
      onClick={onClose}
    >
      <div
        className="aaiop-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden shadow-2xl animate-tab-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold">{detailApp?.name || "Loading application..."}</h2>
              {detailApp && <StatusBadge status={detailApp.is_enabled ? detailApp.health_status : "Disabled"} />}
              {detailApp?.is_demo && (
                <span className="aaiop-badge-accent rounded px-1.5 py-0.5 text-[10px] font-semibold">
                  DEMO
                </span>
              )}
            </div>
            {detailApp && (
              <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                Code: {detailApp.app_code} • Environment: {detailApp.environment} • Criticality: {detailApp.business_criticality} • SLA Target: {detailApp.sla_target}%
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {detailApp && (
              <>
                <button
                  onClick={() => {
                    onClose();
                    navigate(`/topology?appId=${detailApp.id}`);
                  }}
                  className="aaiop-btn-secondary h-8 px-2.5"
                >
                  <Network className="h-3.5 w-3.5" /> Topology
                </button>
                <button
                  onClick={() => {
                    onClose();
                    navigate(`/dashboards/${detailApp.default_dashboard_id || ""}?appId=${detailApp.id}`);
                  }}
                  className="aaiop-btn-primary h-8 px-3"
                >
                  <Activity className="h-3.5 w-3.5" /> Open Dashboard
                </button>
              </>
            )}
            <button
              onClick={onClose}
              aria-label="Close application details"
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-1 overflow-x-auto border-b border-[var(--border-hairline)] px-5 pt-2 text-xs">
          {[
            { id: "overview", label: "Overview & Owner Info" },
            { id: "resources", label: `Mapped Resources (${detailMappingsQuery.data?.items.length ?? 0})` },
            { id: "governance", label: "SRE, Security, Certs & Alerts" },
            { id: "logs", label: "Logs & Telemetry" },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setDetailTab(t.id as typeof detailTab)}
              className={`whitespace-nowrap border-b-2 px-3 py-2 font-medium transition-colors ${
                detailTab === t.id
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 text-xs">
          <TabContentTransition
            tabKey={detailTab}
            isLoading={detailQuery.isLoading}
            variant={detailTab === "resources" ? "table" : detailTab === "logs" ? "charts" : "cards"}
            count={3}
            label={`Loading ${detailTab} view...`}
          >
            {detailApp && detailTab === "overview" && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <KpiTile
                    label="Mapped Resources"
                    value={detailApp.total_resources}
                    icon={<Layers className="h-4 w-4" />}
                    tone="accent"
                  />
                  <KpiTile
                    label="Monthly Cost"
                    value={`$${detailApp.monthly_cost_usd.toLocaleString()}`}
                    icon={<DollarSign className="h-4 w-4" />}
                  />
                  <KpiTile
                    label="Active Alerts"
                    value={detailApp.active_alerts}
                    icon={<AlertTriangle className="h-4 w-4" />}
                    tone={detailApp.active_alerts > 0 ? "warn" : "good"}
                  />
                  <KpiTile
                    label="Security Findings"
                    value={detailApp.security_findings}
                    icon={<ShieldAlert className="h-4 w-4" />}
                    tone={detailApp.security_findings > 0 ? "danger" : "good"}
                  />
                </div>

                <div className="aaiop-banner-gradient flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <div className="flex items-center gap-2 font-semibold text-[var(--accent-primary)]">
                    <UserCheck className="h-4 w-4" />
                    <span>Application Owner & Reference Directory</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={copyOwnerReference}
                      className="aaiop-btn-secondary h-7 px-2.5 text-[11px]"
                    >
                      {copiedOwner ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedOwner ? "Copied Reference" : "Copy Reference"}</span>
                    </button>
                    {!editingOwners && !isReadOnly && (
                      <button
                        type="button"
                        onClick={startEditingOwners}
                        className="aaiop-btn-primary h-7 px-2.5 text-[11px]"
                      >
                        <Edit3 className="h-3 w-3" />
                        <span>Edit Owner Details</span>
                      </button>
                    )}
                  </div>
                </div>

                {editingOwners ? (
                  <div className="aaiop-card space-y-3 p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">Business Owner</label>
                        <input
                          value={ownerForm.business_owner}
                          onChange={(e) => setOwnerForm({ ...ownerForm, business_owner: e.target.value })}
                          placeholder="e.g. Sarah Jenkins (VP Commerce)"
                          className="aaiop-input h-8 w-full px-2.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">Technical Owner</label>
                        <input
                          value={ownerForm.technical_owner}
                          onChange={(e) => setOwnerForm({ ...ownerForm, technical_owner: e.target.value })}
                          placeholder="e.g. Alex Rivera (Principal SRE)"
                          className="aaiop-input h-8 w-full px-2.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">Support Team / Escalation DL</label>
                        <input
                          value={ownerForm.support_team}
                          onChange={(e) => setOwnerForm({ ...ownerForm, support_team: e.target.value })}
                          placeholder="e.g. sre-checkout@contoso.com"
                          className="aaiop-input h-8 w-full px-2.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">Business Unit</label>
                        <input
                          value={ownerForm.business_unit}
                          onChange={(e) => setOwnerForm({ ...ownerForm, business_unit: e.target.value })}
                          className="aaiop-input h-8 w-full px-2.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">Application URL</label>
                        <input
                          value={ownerForm.application_url}
                          onChange={(e) => setOwnerForm({ ...ownerForm, application_url: e.target.value })}
                          className="aaiop-input h-8 w-full px-2.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium">SLA Target (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={ownerForm.sla_target}
                          onChange={(e) => setOwnerForm({ ...ownerForm, sla_target: Number(e.target.value) })}
                          className="aaiop-input h-8 w-full px-2.5"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium">Application Reference Notes / Description</label>
                      <textarea
                        rows={2}
                        value={ownerForm.description}
                        onChange={(e) => setOwnerForm({ ...ownerForm, description: e.target.value })}
                        className="aaiop-input w-full p-2.5"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingOwners(false)} className="aaiop-btn-secondary h-8">
                        Cancel
                      </button>
                      <button type="button" disabled={savingOwners} onClick={handleSaveOwners} className="aaiop-btn-primary h-8">
                        {savingOwners ? "Saving..." : "Save Owner Details"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {detailApp.description && (
                      <div className="rounded-lg bg-[var(--bg-subtle)] p-3 text-[var(--text-secondary)]">
                        {detailApp.description}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                        <div className="text-[10px] uppercase text-[var(--text-muted)]">Business Owner</div>
                        <div className="mt-1 font-semibold">{detailApp.business_owner || "Not specified"}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                        <div className="text-[10px] uppercase text-[var(--text-muted)]">Technical Owner</div>
                        <div className="mt-1 font-semibold">{detailApp.technical_owner || "Not specified"}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                        <div className="text-[10px] uppercase text-[var(--text-muted)]">Support Team</div>
                        <div className="mt-1 font-semibold">{detailApp.support_team || "Not specified"}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                        <div className="text-[10px] uppercase text-[var(--text-muted)]">Business Unit</div>
                        <div className="mt-1 font-semibold">{detailApp.business_unit || "Enterprise"}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                        <div className="text-[10px] uppercase text-[var(--text-muted)]">Application URL</div>
                        <div className="mt-1 flex items-center gap-1 font-semibold text-[var(--accent-primary)]">
                          {detailApp.application_url ? (
                            <a href={detailApp.application_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                              {detailApp.application_url} <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            "Not specified"
                          )}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                        <div className="text-[10px] uppercase text-[var(--text-muted)]">Continuous Discovery</div>
                        <div className="mt-1 font-semibold">
                          {detailApp.periodic_discovery_enabled ? `Every ${detailApp.discovery_interval_minutes} min` : "Disabled"}
                        </div>
                      </div>
                    </div>
                  </>
                )}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                    <div className="mb-2 font-semibold">Azure Subscriptions & Resource Groups</div>
                    {(detailApp.environments || []).map((env) => (
                      <div key={env.id} className="space-y-1.5">
                        <div>
                          <span className="text-[var(--text-muted)]">Subscriptions:</span>{" "}
                          <span className="font-mono text-[11px]">{(env.subscription_ids || []).join(", ") || "—"}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)]">Resource Groups:</span>{" "}
                          <span className="font-semibold">{(env.resource_group_names || []).join(", ") || "—"}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                    <div className="mb-2 font-semibold">Components & Tags</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(detailApp.components || []).map((c) => (
                        <span key={c.id} className="aaiop-badge-accent rounded px-2 py-0.5 font-medium">
                          {c.component_type}
                        </span>
                      ))}
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {Object.entries(detailApp.tags || {}).map(([k, v]) => (
                        <span key={k} className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px]">
                          {k}={String(v)}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {detailTab === "resources" && (
              <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)]">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                      <tr>
                        <th className="px-3 py-2">Resource</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2">Component</th>
                        <th className="px-3 py-2">Resource Group / Region</th>
                        <th className="px-3 py-2">Confidence</th>
                        <th className="px-3 py-2">Health</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {detailMappingsPagination.pagedItems.map((m) => (
                        <tr key={m.id || m.resource_id}>
                          <td className="px-3 py-2">
                            <div className="font-semibold">{m.resource_name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{m.resource_type}</div>
                          </td>
                          <td className="px-3 py-2">{m.category}</td>
                          <td className="px-3 py-2">
                            {m.component_type} {m.is_shared ? `(Shared ${m.shared_allocation_pct}%)` : ""}
                          </td>
                          <td className="px-3 py-2">{m.resource_group} ({m.location})</td>
                          <td className="px-3 py-2 font-semibold text-[var(--accent-primary)] tabular-nums">{Math.round(m.confidence_score * 100)}%</td>
                          <td className="px-3 py-2"><StatusBadge status={m.health_status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={detailMappingsPagination.page}
                  pageSize={detailMappingsPagination.pageSize}
                  totalItems={detailMappingsPagination.totalItems}
                  totalPages={detailMappingsPagination.totalPages}
                  onPageChange={detailMappingsPagination.setPage}
                  onPageSizeChange={detailMappingsPagination.setPageSize}
                />
              </div>
            )}

            {detailTab === "governance" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                  <div className="mb-2 flex items-center gap-1.5 font-semibold">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    SRE SLOs ({detailSreQuery.data?.slos.length ?? 0})
                  </div>
                  <div className="space-y-2">
                    {(detailSreQuery.data?.slos || []).map((s) => (
                      <div key={s.id} className="rounded bg-[var(--bg-subtle)] p-2">
                        <div className="font-semibold">{s.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Target: {s.target_percentage}% • Current: {s.current_sli_value ?? "N/A"}% • Error Budget: {s.error_budget_remaining_pct ?? "N/A"}%
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                  <div className="mb-2 flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    Alerts ({detailAlertsQuery.data?.items.length ?? 0})
                  </div>
                  <div className="space-y-2">
                    {(detailAlertsQuery.data?.items || []).length === 0 ? (
                      <div className="text-[var(--text-muted)]">No alerts recorded for this application.</div>
                    ) : (
                      (detailAlertsQuery.data?.items || []).map((a) => (
                        <div key={a.id} className="flex items-center justify-between rounded bg-[var(--bg-subtle)] p-2">
                          <span className="font-medium">{a.title}</span>
                          <StatusBadge status={a.severity} />
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                  <div className="mb-2 flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-4 w-4 text-rose-500" />
                    Security Findings ({detailSecurityQuery.data?.items.length ?? 0})
                  </div>
                  <div className="space-y-2">
                    {(detailSecurityQuery.data?.items || []).length === 0 ? (
                      <div className="text-[var(--text-muted)]">No open security findings.</div>
                    ) : (
                      (detailSecurityQuery.data?.items || []).map((f) => (
                        <div key={f.id} className="rounded bg-[var(--bg-subtle)] p-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{f.title}</span>
                            <StatusBadge status={f.severity} />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] p-3.5">
                  <div className="mb-2 flex items-center justify-between font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <KeyRound className="h-4 w-4 text-amber-600" />
                      Certificates ({detailCertsQuery.data?.items.length ?? 0})
                    </span>
                    <span className="inline-flex items-center gap-1 text-[var(--accent-primary)]">
                      <DollarSign className="h-3.5 w-3.5" />
                      ${detailApp?.monthly_cost_usd.toLocaleString()}/mo
                    </span>
                  </div>
                  <div className="space-y-2">
                    {(detailCertsQuery.data?.items || []).length === 0 ? (
                      <div className="text-[var(--text-muted)]">No certificates discovered for this application.</div>
                    ) : (
                      (detailCertsQuery.data?.items || []).map((c) => (
                        <div key={c.id} className="flex items-center justify-between rounded bg-[var(--bg-subtle)] p-2">
                          <span>{c.name} ({c.days_remaining}d)</span>
                          <StatusBadge status={c.status} />
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {detailApp && detailTab === "logs" && (
              <LogsAndTelemetryPanel applicationId={detailApp.id} />
            )}
          </TabContentTransition>
        </div>
      </div>
    </div>
  );
}
