import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Cloud, Eye, Layers, Play, Plus, RefreshCw, Shield, Trash2, X } from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { GridLoadingSkeleton, GridUpdatingBadge, PageHeader, StatusBadge } from "../../components/ui/Primitives";
import { PaginationBar, usePagination } from "../../components/ui/Pagination";
import type {
  ApplicationSummary,
  AzureConnection,
  AzureResource,
  AzureResourceGroup,
  AzureSubscription,
  MappingSuggestion,
} from "../../types";

export function AzureConnectionsPage() {
  const { tenantId, isReadOnly, isTabEnabled } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    auth_method: "service_principal",
    azure_tenant_id: "",
    client_id: "",
    client_secret: "",
  });

  const connsQuery = useQuery({
    queryKey: ["azure-connections", tenantId],
    queryFn: () => api.get<{ items: AzureConnection[] }>("/azure/connections"),
  });

  const subsQuery = useQuery({
    queryKey: ["azure-conn-subs", tenantId],
    queryFn: () => api.get<{ items: AzureSubscription[] }>("/azure/subscriptions"),
  });

  const handleCreate = async () => {
    setError(null);
    try {
      const created = await api.post<AzureConnection>("/azure/connections", form);
      setShowModal(false);
      setForm({ name: "", auth_method: "service_principal", azure_tenant_id: "", client_id: "", client_secret: "" });
      await queryClient.invalidateQueries();
      if ((created.status === "connected" || created.status === "demo") && isTabEnabled("subscriptions")) {
        navigate("/subscriptions", { state: { justAuthenticated: true } });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create connection");
    }
  };

  const handleTest = async (id: string) => {
    const res = await api.post<{ status: string }>(`/azure/connections/${id}/test`);
    await queryClient.invalidateQueries();
    if ((res.status === "connected" || res.status === "demo") && isTabEnabled("subscriptions")) {
      navigate("/subscriptions", { state: { justAuthenticated: true } });
    }
  };

  const handleDelete = async (id: string) => {
    await api.delete(`/azure/connections/${id}`);
    await queryClient.invalidateQueries({ queryKey: ["azure-connections"] });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Azure Tenant Connections"
        subtitle="Connect Microsoft Entra ID tenants via Service Principal, Managed Identity, or Demo Mode. Client secrets are encrypted at rest and never returned to the frontend."
        actions={
          <div className="flex items-center gap-2">
            <GridUpdatingBadge active={connsQuery.isFetching} label="Refreshing..." />
            {!isReadOnly && (
              <button onClick={() => setShowModal(true)} className="aaiop-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>Add Azure Connection</span>
              </button>
            )}
          </div>
        }
      />

      {connsQuery.isLoading ? (
        <GridLoadingSkeleton variant="cards" count={2} />
      ) : (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {(connsQuery.data?.items || []).map((c) => (
          <div key={c.id} className="aaiop-card p-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="rounded-lg bg-[var(--accent-soft)] p-2 text-[var(--accent-primary)]">
                  <Cloud className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold">{c.name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Method: {c.auth_method} • Tenant: {c.azure_tenant_id}
                  </div>
                </div>
              </div>
              <StatusBadge status={c.status} />
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {c.permissions_scope.map((p) => (
                <span key={p} className="inline-flex items-center gap-1 rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px]">
                  <Shield className="h-3 w-3 text-emerald-600" />
                  {p}
                </span>
              ))}
            </div>

            {c.last_error && (
              <div className="mt-2 rounded bg-rose-50 p-2 text-[11px] text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                {c.last_error}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
              <span className="text-[11px] text-[var(--text-muted)]">
                Validated: {c.last_validated_at ? new Date(c.last_validated_at).toLocaleString() : "Never"} •{" "}
                <strong>{(subsQuery.data?.items || []).length}</strong> subscriptions
              </span>
              <div className="flex items-center gap-1.5">
                {isTabEnabled("subscriptions") && (
                  <button
                    onClick={() => navigate("/subscriptions")}
                    className="inline-flex items-center gap-1 rounded border border-[var(--accent-primary)]/40 bg-[var(--accent-soft)] px-2.5 py-1 font-semibold text-[var(--accent-primary)] hover:opacity-90"
                  >
                    <Layers className="h-3 w-3" />
                    View Subscriptions →
                  </button>
                )}
                {!isReadOnly && (
                  <>
                    <button
                      onClick={() => handleTest(c.id)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 py-1 font-medium hover:bg-[var(--bg-subtle)]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Test / Reconnect
                    </button>
                    <button
                      onClick={() => handleDelete(c.id)}
                      className="rounded border border-[var(--border-hairline)] p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card w-full max-w-md p-5 text-xs shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">New Azure Connection</span>
              <button onClick={() => setShowModal(false)}><X className="h-4 w-4" /></button>
            </div>
            {error && <div className="mb-3 rounded bg-rose-50 p-2 text-rose-700">{error}</div>}
            <div className="space-y-3">
              <div>
                <label className="mb-1 block font-medium">Connection Name</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Production Entra Tenant" className="aaiop-input h-8 w-full px-2.5" />
              </div>
              <div>
                <label className="mb-1 block font-medium">Authentication Method</label>
                <select value={form.auth_method} onChange={(e) => setForm({ ...form, auth_method: e.target.value })} className="aaiop-input h-8 w-full px-2">
                  <option value="service_principal">Service Principal (Client Secret)</option>
                  <option value="entra_id">Microsoft Entra ID App</option>
                  <option value="managed_identity">Azure Managed Identity</option>
                  <option value="demo">Demo Simulation</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">Azure Tenant ID (Directory ID)</label>
                <input value={form.azure_tenant_id} onChange={(e) => setForm({ ...form, azure_tenant_id: e.target.value })} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" className="aaiop-input h-8 w-full px-2.5" />
              </div>
              {form.auth_method !== "managed_identity" && (
                <div>
                  <label className="mb-1 block font-medium">Client ID (Application ID)</label>
                  <input value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} className="aaiop-input h-8 w-full px-2.5" />
                </div>
              )}
              {(form.auth_method === "service_principal" || form.auth_method === "entra_id") && (
                <div>
                  <label className="mb-1 block font-medium">Client Secret (Encrypted at Rest)</label>
                  <input type="password" value={form.client_secret} onChange={(e) => setForm({ ...form, client_secret: e.target.value })} className="aaiop-input h-8 w-full px-2.5" />
                </div>
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowModal(false)} className="aaiop-card px-3 py-1.5">Cancel</button>
              <button onClick={handleCreate} className="aaiop-btn-primary h-8 px-3.5">Connect & Validate</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function SubscriptionsPage() {
  const { tenantId, tenants, setTenantId, isReadOnly } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const authNavState = (location.state as {
    justAuthenticated?: boolean;
    syncSummary?: { subscriptions_synced: number; resource_groups_synced: number; resources_discovered: number };
    tenant?: { name: string; azure_tenant_id: string };
  } | null) || null;
  const [selectedSub, setSelectedSub] = useState<string>("");
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [liveSyncNotice, setLiveSyncNotice] = useState<string | null>(null);

  const subsQuery = useQuery({
    queryKey: ["subs-page", tenantId],
    queryFn: () => api.get<{ items: AzureSubscription[] }>("/azure/subscriptions"),
  });

  const rgsQuery = useQuery({
    queryKey: ["rgs-page", tenantId, selectedSub],
    queryFn: () =>
      api.get<{ items: AzureResourceGroup[] }>(
        selectedSub ? `/azure/resource-groups?subscription_ids=${selectedSub}` : "/azure/resource-groups"
      ),
  });

  const handleToggleSub = async (subRowId: string, nextEnabled: boolean) => {
    setTogglingId(subRowId);
    try {
      await api.put(`/azure/subscriptions/${subRowId}/toggle`, { is_enabled: nextEnabled });
      await queryClient.invalidateQueries();
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleRg = async (rgId: string, nextEnabled: boolean) => {
    setTogglingId(rgId);
    try {
      await api.put(`/azure/resource-groups/${rgId}/toggle`, { is_enabled: nextEnabled });
      await queryClient.invalidateQueries();
    } finally {
      setTogglingId(null);
    }
  };

  const handleEnableAll = async () => {
    setTogglingId("all");
    try {
      await api.post("/azure/scope/enable-all");
      await queryClient.invalidateQueries();
    } finally {
      setTogglingId(null);
    }
  };

  const handleLiveSync = async () => {
    setTogglingId("live-sync");
    setLiveSyncNotice(null);
    try {
      const res = await api.post<{ message: string }>("/azure/sync-live");
      setLiveSyncNotice(res.message);
      await queryClient.invalidateQueries();
    } catch (err) {
      setLiveSyncNotice(err instanceof Error ? err.message : "Live Azure sync failed");
    } finally {
      setTogglingId(null);
    }
  };

  const currentTenant = tenants.find((t) => t.id === tenantId);
  const subs = subsQuery.data?.items || [];
  const rgs = rgsQuery.data?.items || [];
  const subNameById = Object.fromEntries(subs.map((s) => [s.subscription_id, s.display_name]));
  const subsPage = usePagination(subs, 8);
  const rgsPage = usePagination(rgs, 8);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Azure Subscriptions & Resource Groups"
        subtitle="Manage enabled/disabled scope for Azure subscriptions and resource groups in tabular view."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <GridUpdatingBadge active={subsQuery.isFetching || rgsQuery.isFetching || togglingId === "live-sync"} label="Refreshing scope..." />
            {!isReadOnly && currentTenant && !currentTenant.is_demo && (
              <button
                onClick={handleLiveSync}
                disabled={togglingId === "live-sync"}
                className="aaiop-btn-secondary"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${togglingId === "live-sync" ? "animate-spin" : ""}`} />
                <span>Re-Sync Live from Azure</span>
              </button>
            )}
            {!isReadOnly && subs.length > 0 && (
              <button
                onClick={handleEnableAll}
                disabled={togglingId === "all"}
                className="aaiop-btn-primary"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Enable All Subscriptions & RGs</span>
              </button>
            )}
          </div>
        }
      />

      {authNavState?.justAuthenticated && (
        <div className="aaiop-card flex flex-wrap items-center justify-between gap-2 border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Azure authentication succeeded for{" "}
              <strong>{authNavState.tenant?.name || currentTenant?.name || "Active Tenant"}</strong>
              {authNavState.syncSummary
                ? ` — ${authNavState.syncSummary.subscriptions_synced} subscriptions, ${authNavState.syncSummary.resource_groups_synced} resource groups, ${authNavState.syncSummary.resources_discovered} resources loaded.`
                : "."}
            </span>
          </div>
          <button onClick={() => navigate("/")} className="font-semibold underline hover:opacity-80">
            Open Global Dashboard →
          </button>
        </div>
      )}

      {currentTenant && (
        <div className="aaiop-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-primary)]">
              <Cloud className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                <span>{currentTenant.name}</span>
                <StatusBadge status={currentTenant.is_demo ? "Demo" : "Connected"} />
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Directory ID: <span className="font-mono">{currentTenant.azure_tenant_id}</span>
                {currentTenant.domain ? ` • ${currentTenant.domain}` : ""}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <span>Subscriptions: <strong>{subs.length}</strong></span>
            <span>•</span>
            <span>Resource Groups: <strong>{rgs.length}</strong></span>
          </div>
        </div>
      )}

      {liveSyncNotice && (
        <div className="aaiop-card border-[var(--accent-primary)]/40 bg-[var(--accent-soft)]/50 px-4 py-2.5 text-xs font-medium text-[var(--text-primary)]">
          {liveSyncNotice}
        </div>
      )}

      {!subsQuery.isLoading && subs.length === 0 && (
        <div className="aaiop-card border-amber-300 bg-amber-50/70 p-4 text-xs dark:border-amber-800 dark:bg-amber-950/30">
          <div className="font-semibold text-amber-900 dark:text-amber-200">
            {currentTenant && !currentTenant.is_demo
              ? `Connected Directory "${currentTenant.name}" (${currentTenant.azure_tenant_id}) returned 0 active Azure subscriptions`
              : "No subscriptions found in the active tenant"}
          </div>
          <p className="mt-1 text-amber-800/90 dark:text-amber-300/90">
            {currentTenant && !currentTenant.is_demo
              ? `Azure Resource Manager (management.azure.com/subscriptions) returned an empty list for ${currentTenant.domain || currentTenant.azure_tenant_id}. Confirm your account holds at least Reader access to an active subscription under this directory in portal.azure.com, or sign in with the Tenant ID that owns your subscription.`
              : "Enable Mock Data or connect an Azure tenant to view subscriptions."}
          </p>
          {currentTenant && !currentTenant.is_demo && (
            <div className="mt-3 flex flex-wrap gap-2">
              {!isReadOnly && (
                <button onClick={handleLiveSync} disabled={togglingId === "live-sync"} className="aaiop-btn-primary h-8 px-3">
                  Re-Sync Live from Azure
                </button>
              )}
              <button
                onClick={async () => {
                  setTenantId("11111111-1111-4111-8111-111111111111");
                  await api.post("/settings/mock-data", { enabled: true }).catch(() => {});
                  await queryClient.invalidateQueries();
                }}
                className="aaiop-btn-secondary h-8 px-3"
              >
                Switch to Demo Environment
              </button>
            </div>
          )}
        </div>
      )}

      {subsQuery.isLoading ? (
        <GridLoadingSkeleton variant="table" count={4} />
      ) : (
      <div className="aaiop-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="text-xs font-semibold">Azure Subscriptions ({subs.length})</span>
          {selectedSub && (
            <button
              onClick={() => setSelectedSub("")}
              className="aaiop-link text-xs"
            >
              Show Resource Groups for All Subscriptions
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2">Subscription Name</th>
                <th className="px-4 py-2">Subscription ID</th>
                <th className="px-4 py-2">Tenant ID</th>
                <th className="px-4 py-2">Azure State</th>
                <th className="px-4 py-2">Platform Status</th>
                <th className="px-4 py-2 text-right">Enable / Disable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {subsPage.pagedItems.map((s) => (
                <tr
                  key={s.id}
                  onClick={() => setSelectedSub(selectedSub === s.subscription_id ? "" : s.subscription_id)}
                  className={`aaiop-row-hover cursor-pointer ${
                    selectedSub === s.subscription_id ? "bg-[var(--accent-soft)]/70" : ""
                  }`}
                >
                  <td className="px-4 py-2.5 font-semibold">
                    <div className="flex items-center gap-2">
                      <span>{s.display_name}</span>
                      {s.is_demo && (
                        <span className="aaiop-badge-accent rounded px-1.5 py-0.5 text-[10px] font-semibold">
                          DEMO
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">{s.subscription_id}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">{s.azure_tenant_id}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={s.state} /></td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={s.is_enabled ? "Healthy" : "Disabled"} />
                  </td>
                  <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                    {isReadOnly ? (
                      <span className="text-[11px] text-[var(--text-muted)]">Read-Only</span>
                    ) : (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={s.is_enabled}
                          disabled={togglingId === s.id}
                          onClick={() => handleToggleSub(s.id, !s.is_enabled)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            s.is_enabled ? "bg-emerald-600" : "bg-slate-400 dark:bg-slate-600"
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                              s.is_enabled ? "translate-x-4" : "translate-x-1"
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          disabled={togglingId === s.id}
                          onClick={() => handleToggleSub(s.id, !s.is_enabled)}
                          className="rounded border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-subtle)]"
                        >
                          {s.is_enabled ? "Disable" : "Enable"}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={subsPage.page}
          pageSize={subsPage.pageSize}
          totalItems={subsPage.totalItems}
          totalPages={subsPage.totalPages}
          onPageChange={subsPage.setPage}
          onPageSizeChange={subsPage.setPageSize}
        />
      </div>
      )}

      {/* Resource Groups Table */}
      {rgsQuery.isLoading ? (
        <GridLoadingSkeleton variant="table" count={4} />
      ) : (
      <div className="aaiop-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="text-xs font-semibold">
            Resource Groups ({rgs.length}) {selectedSub ? `— Filtered to ${subNameById[selectedSub] || selectedSub}` : ""}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2">Resource Group</th>
                <th className="px-4 py-2">Subscription</th>
                <th className="px-4 py-2">Region</th>
                <th className="px-4 py-2">Resources</th>
                <th className="px-4 py-2">Platform Status</th>
                <th className="px-4 py-2 text-right">Enable / Disable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {rgsPage.pagedItems.map((rg) => (
                <tr key={rg.id} className="hover:bg-[var(--bg-subtle)]/40">
                  <td className="px-4 py-2.5 font-semibold">{rg.name}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{subNameById[rg.azure_subscription_id] || "Subscription"}</div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">{rg.azure_subscription_id}</div>
                  </td>
                  <td className="px-4 py-2.5">{rg.location}</td>
                  <td className="px-4 py-2.5 tabular-nums">{rg.resource_count}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={rg.is_enabled ? "Healthy" : "Disabled"} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {isReadOnly ? (
                      <span className="text-[11px] text-[var(--text-muted)]">Read-Only</span>
                    ) : (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={rg.is_enabled}
                          disabled={togglingId === rg.id}
                          onClick={() => handleToggleRg(rg.id, !rg.is_enabled)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            rg.is_enabled ? "bg-emerald-600" : "bg-slate-400 dark:bg-slate-600"
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                              rg.is_enabled ? "translate-x-4" : "translate-x-1"
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          disabled={togglingId === rg.id}
                          onClick={() => handleToggleRg(rg.id, !rg.is_enabled)}
                          className="rounded border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-subtle)]"
                        >
                          {rg.is_enabled ? "Disable" : "Enable"}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={rgsPage.page}
          pageSize={rgsPage.pageSize}
          totalItems={rgsPage.totalItems}
          totalPages={rgsPage.totalPages}
          onPageChange={rgsPage.setPage}
          onPageSizeChange={rgsPage.setPageSize}
        />
      </div>
      )}
    </div>
  );
}

export function DiscoveryPage() {
  const { tenantId, subscriptions, isReadOnly } = useApp();
  const queryClient = useQueryClient();
  const [catFilter, setCatFilter] = useState("");
  const [inspected, setInspected] = useState<Record<string, unknown> | null>(null);
  const [running, setRunning] = useState(false);

  const jobsQuery = useQuery({
    queryKey: ["discovery-jobs", tenantId],
    queryFn: () => api.get<{ items: Array<{ id: string; status: string; total_resources: number; analysed_resources: number; duration_seconds: number; started_at: string; is_demo: boolean }> }>("/discovery/jobs"),
  });

  const resourcesQuery = useQuery({
    queryKey: ["discovery-resources", tenantId, catFilter],
    queryFn: () => api.get<{ items: AzureResource[] }>(catFilter ? `/azure/resources?category=${catFilter}` : "/azure/resources"),
  });
  const resourcesPage = usePagination(resourcesQuery.data?.items || [], 8);

  const handleRescan = async () => {
    if (!subscriptions.length) return;
    setRunning(true);
    try {
      await api.post("/discovery/start", {
        subscription_ids: subscriptions.map((s) => s.subscription_id),
        resource_groups: [],
      });
      await queryClient.invalidateQueries({ queryKey: ["discovery-jobs"] });
      await queryClient.invalidateQueries({ queryKey: ["discovery-resources"] });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Resource Discovery & Inventory"
        subtitle="Azure Resource Graph discovery engine, ARM configuration analysis, and continuous rescan history."
        actions={
          !isReadOnly ? (
            <button
              onClick={handleRescan}
              disabled={running}
              className="aaiop-btn-primary h-8 px-3.5 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? "Scanning..." : "Run Estate Rescan"}
            </button>
          ) : undefined
        }
      />

      <div className="aaiop-card p-4">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Recent Discovery Jobs</h3>
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
          {(jobsQuery.data?.items || []).slice(0, 6).map((j) => (
            <div key={j.id} className="rounded-lg bg-[var(--bg-subtle)] p-3 text-xs">
              <div className="flex items-center justify-between">
                <StatusBadge status={j.status} />
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">{j.duration_seconds}s</span>
              </div>
              <div className="mt-2 font-semibold tabular-nums">{j.analysed_resources} / {j.total_resources} analysed</div>
              <div className="text-[11px] text-[var(--text-muted)]">{new Date(j.started_at).toLocaleString()}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="aaiop-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="text-xs font-semibold">Discovered Azure Resources ({resourcesQuery.data?.items.length ?? 0})</span>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="aaiop-input h-7 px-2 text-xs">
            <option value="">All Categories</option>
            {["COMPUTE", "DATABASE", "NETWORKING", "STORAGE", "SECURITY", "MONITORING", "INTEGRATION", "BACKUP"].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2">Resource</th>
                <th className="px-4 py-2">Category</th>
                <th className="px-4 py-2">Resource Group</th>
                <th className="px-4 py-2">Health</th>
                <th className="px-4 py-2">Monitoring</th>
                <th className="px-4 py-2">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {resourcesPage.pagedItems.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{r.resource_type}</div>
                  </td>
                  <td className="px-4 py-2.5">{r.category}</td>
                  <td className="px-4 py-2.5">{r.resource_group} ({r.location})</td>
                  <td className="px-4 py-2.5"><StatusBadge status={r.health_status} /></td>
                  <td className="px-4 py-2.5">{r.monitoring_configured ? "Configured" : "Not Configured"}</td>
                  <td className="px-4 py-2.5">
                    <button
                      onClick={async () => {
                        const cfg = await api.get<Record<string, unknown>>(`/azure/resources/${r.id}/configuration`);
                        setInspected(cfg);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2 py-1 hover:bg-[var(--bg-subtle)]"
                    >
                      <Eye className="h-3 w-3" /> Config
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={resourcesPage.page}
          pageSize={resourcesPage.pageSize}
          totalItems={resourcesPage.totalItems}
          totalPages={resourcesPage.totalPages}
          onPageChange={resourcesPage.setPage}
          onPageSizeChange={resourcesPage.setPageSize}
        />
      </div>

      {inspected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card max-h-[85vh] w-full max-w-2xl overflow-auto p-5 text-xs shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">ARM Configuration Snapshot</span>
              <button onClick={() => setInspected(null)}><X className="h-4 w-4" /></button>
            </div>
            <pre className="rounded bg-[var(--bg-subtle)] p-3 text-[11px]">{JSON.stringify(inspected, null, 2)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function MappingPage() {
  const { tenantId, isReadOnly } = useApp();
  const queryClient = useQueryClient();
  const [selectedAppId, setSelectedAppId] = useState("");

  const appsQuery = useQuery({
    queryKey: ["map-apps", tenantId],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const effectiveAppId = selectedAppId || appsQuery.data?.items?.[0]?.id || "";

  const mapQuery = useQuery({
    queryKey: ["app-mappings", effectiveAppId],
    queryFn: () => api.get<{ component_types: string[]; items: MappingSuggestion[] }>(`/applications/${effectiveAppId}/mappings`),
    enabled: Boolean(effectiveAppId),
  });
  const mapPage = usePagination(mapQuery.data?.items || [], 8);

  const handleUpdate = async (mappingId: string, patch: Record<string, unknown>) => {
    await api.put(`/mappings/${mappingId}`, patch);
    await queryClient.invalidateQueries({ queryKey: ["app-mappings", effectiveAppId] });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Application Resource Mapping"
        subtitle="Review, approve, reclassify, or mark shared Azure resources across application components."
        actions={
          <select value={effectiveAppId} onChange={(e) => setSelectedAppId(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
            {(appsQuery.data?.items || []).map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        }
      />

      <div className="aaiop-card overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-2">Resource</th>
              <th className="px-4 py-2">Component</th>
              <th className="px-4 py-2">Shared</th>
              <th className="px-4 py-2">Confidence & Evidence</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {mapPage.pagedItems.map((m) => (
              <tr key={m.id}>
                <td className="px-4 py-2.5">
                  <div className="font-semibold">{m.resource_name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{m.resource_type}</div>
                </td>
                <td className="px-4 py-2.5">
                  <select
                    disabled={isReadOnly}
                    value={m.component_type}
                    onChange={(e) => m.id && handleUpdate(m.id, { component_type: e.target.value })}
                    className="aaiop-input h-7 px-2 text-xs disabled:opacity-65"
                  >
                    {(mapQuery.data?.component_types || []).map((ct) => (
                      <option key={ct} value={ct}>{ct}</option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-2.5">
                  <button
                    disabled={isReadOnly}
                    onClick={() => m.id && handleUpdate(m.id, { is_shared: !m.is_shared })}
                    className="rounded border border-[var(--border-hairline)] px-2 py-0.5 text-[11px] disabled:opacity-65"
                  >
                    {m.is_shared ? `Shared (${m.shared_allocation_pct}%)` : "Dedicated"}
                  </button>
                </td>
                <td className="px-4 py-2.5">
                  <div className="font-semibold text-[var(--accent-primary)]">{Math.round(m.confidence_score * 100)}%</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{m.evidence[0]}</div>
                </td>
                <td className="px-4 py-2.5"><StatusBadge status={m.mapping_status} /></td>
                <td className="px-4 py-2.5">
                  {isReadOnly ? (
                    <span className="text-[11px] text-[var(--text-muted)]">Read-Only</span>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => m.id && handleUpdate(m.id, { mapping_status: "approved" })}
                        className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      >
                        <CheckCircle2 className="h-3 w-3" /> Approve
                      </button>
                      <button
                        onClick={() => m.id && handleUpdate(m.id, { mapping_status: "excluded" })}
                        className="rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Exclude
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={mapPage.page}
          pageSize={mapPage.pageSize}
          totalItems={mapPage.totalItems}
          totalPages={mapPage.totalPages}
          onPageChange={mapPage.setPage}
          onPageSizeChange={mapPage.setPageSize}
        />
      </div>
    </div>
  );
}
