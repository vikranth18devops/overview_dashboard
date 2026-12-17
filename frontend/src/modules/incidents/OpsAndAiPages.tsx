import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, Download, Plus, Send, X } from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { GridLoadingSkeleton, GridUpdatingBadge, KpiTile, PageHeader, StatusBadge } from "../../components/ui/Primitives";
import { PaginationBar, usePagination } from "../../components/ui/Pagination";
import type { ApplicationSummary } from "../../types";

export function AlertsIncidentsPage() {
  const { tenantId, isReadOnly } = useApp();
  const queryClient = useQueryClient();
  const [showIncModal, setShowIncModal] = useState(false);
  const [incForm, setIncForm] = useState({ title: "", description: "", severity: "SEV-2", assigned_to: "SRE On-Call" });

  const alertsQuery = useQuery({
    queryKey: ["alerts-list", tenantId],
    queryFn: () =>
      api.get<{
        items: Array<{ id: string; title: string; description?: string; source: string; severity: string; status: string; triggered_at: string }>;
      }>("/alerts"),
  });

  const incQuery = useQuery({
    queryKey: ["incidents-list", tenantId],
    queryFn: () =>
      api.get<{
        items: Array<{ id: string; title: string; severity: string; status: string; assigned_to?: string; mttr_minutes?: number; detected_at: string }>;
      }>("/incidents"),
  });
  const incPage = usePagination(incQuery.data?.items || [], 8);

  const handleAck = async (id: string) => {
    await api.post(`/alerts/${id}/acknowledge`);
    await queryClient.invalidateQueries({ queryKey: ["alerts-list"] });
    await queryClient.invalidateQueries({ queryKey: ["top-alerts"] });
  };

  const handleResolveAlert = async (id: string) => {
    await api.post(`/alerts/${id}/resolve`);
    await queryClient.invalidateQueries({ queryKey: ["alerts-list"] });
    await queryClient.invalidateQueries({ queryKey: ["top-alerts"] });
  };

  const handleCreateIncident = async () => {
    if (!incForm.title) return;
    await api.post("/incidents", incForm);
    setShowIncModal(false);
    setIncForm({ title: "", description: "", severity: "SEV-2", assigned_to: "SRE On-Call" });
    await queryClient.invalidateQueries({ queryKey: ["incidents-list"] });
  };

  const handleResolveIncident = async (id: string) => {
    await api.put(`/incidents/${id}/resolve`);
    await queryClient.invalidateQueries({ queryKey: ["incidents-list"] });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Alerts & Incident Management"
        subtitle="Manage Azure Monitor alerts separately from platform analytical alerts, acknowledge triggers, and track incident MTTR."
        actions={
          <div className="flex items-center gap-2">
            <GridUpdatingBadge active={alertsQuery.isFetching || incQuery.isFetching} label="Refreshing alerts..." />
            {!isReadOnly && (
              <button onClick={() => setShowIncModal(true)} className="aaiop-btn-primary">
                <Plus className="h-3.5 w-3.5" />
                <span>Create Incident</span>
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiTile
          label="Active Alerts"
          value={(alertsQuery.data?.items || []).filter((a) => a.status !== "Resolved").length}
          tone="warn"
          spark={[30, 50, 45, 35, 25]}
          loading={alertsQuery.isLoading}
        />
        <KpiTile
          label="Critical Alerts"
          value={(alertsQuery.data?.items || []).filter((a) => a.severity === "Critical" && a.status !== "Resolved").length}
          tone="danger"
          loading={alertsQuery.isLoading}
        />
        <KpiTile
          label="Open Incidents"
          value={(incQuery.data?.items || []).filter((i) => i.status !== "Resolved").length}
          tone="accent"
          loading={incQuery.isLoading}
        />
        <KpiTile
          label="Resolved Alerts"
          value={(alertsQuery.data?.items || []).filter((a) => a.status === "Resolved").length}
          tone="good"
          loading={alertsQuery.isLoading}
        />
      </div>

      {alertsQuery.isLoading ? (
        <GridLoadingSkeleton variant="table" count={4} />
      ) : (
      <div className="aaiop-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">Alerts Feed</div>
        <div className="divide-y divide-[var(--border-hairline)]">
          {(alertsQuery.data?.items || []).map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusBadge status={a.severity} />
                  <span className="font-semibold">{a.title}</span>
                  <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium">
                    {a.source === "azure_monitor" ? "Azure Monitor Alert" : "Platform Analytical Alert"}
                  </span>
                </div>
                {a.description && <div className="text-[var(--text-muted)]">{a.description}</div>}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={a.status} />
                {a.status === "Fired" && !isReadOnly && (
                  <button onClick={() => handleAck(a.id)} className="rounded border border-[var(--border-hairline)] px-2.5 py-1 hover:bg-[var(--bg-subtle)]">
                    Acknowledge
                  </button>
                )}
                {a.status !== "Resolved" && !isReadOnly && (
                  <button onClick={() => handleResolveAlert(a.id)} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-medium text-white">
                    <Check className="h-3 w-3" /> Resolve
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {incQuery.isLoading ? (
        <GridLoadingSkeleton variant="table" count={4} />
      ) : (
      <div className="aaiop-card overflow-x-auto">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">Incidents</div>
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-2">Incident</th>
              <th className="px-4 py-2">Severity</th>
              <th className="px-4 py-2">Assigned</th>
              <th className="px-4 py-2">MTTR</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {incPage.pagedItems.map((i) => (
              <tr key={i.id}>
                <td className="px-4 py-2.5 font-semibold">{i.title}</td>
                <td className="px-4 py-2.5"><StatusBadge status={i.severity} /></td>
                <td className="px-4 py-2.5">{i.assigned_to || "Unassigned"}</td>
                <td className="px-4 py-2.5 tabular-nums">{i.mttr_minutes ? `${i.mttr_minutes}m` : "—"}</td>
                <td className="px-4 py-2.5"><StatusBadge status={i.status} /></td>
                <td className="px-4 py-2.5">
                  {i.status !== "Resolved" && !isReadOnly ? (
                    <button onClick={() => handleResolveIncident(i.id)} className="rounded border border-[var(--border-hairline)] px-2.5 py-1 hover:bg-[var(--bg-subtle)]">
                      Resolve
                    </button>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">View Only</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={incPage.page}
          pageSize={incPage.pageSize}
          totalItems={incPage.totalItems}
          totalPages={incPage.totalPages}
          onPageChange={incPage.setPage}
          onPageSizeChange={incPage.setPageSize}
        />
      </div>
      )}

      {showIncModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="aaiop-card w-full max-w-md p-5 text-xs shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Create Incident</span>
              <button onClick={() => setShowIncModal(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <input value={incForm.title} onChange={(e) => setIncForm({ ...incForm, title: e.target.value })} placeholder="Incident title" className="aaiop-input h-8 w-full px-2.5" />
              <select value={incForm.severity} onChange={(e) => setIncForm({ ...incForm, severity: e.target.value })} className="aaiop-input h-8 w-full px-2">
                <option value="SEV-1">SEV-1</option>
                <option value="SEV-2">SEV-2</option>
                <option value="SEV-3">SEV-3</option>
              </select>
              <input value={incForm.assigned_to} onChange={(e) => setIncForm({ ...incForm, assigned_to: e.target.value })} placeholder="Assigned team/owner" className="aaiop-input h-8 w-full px-2.5" />
              <textarea rows={3} value={incForm.description} onChange={(e) => setIncForm({ ...incForm, description: e.target.value })} placeholder="Impact summary" className="aaiop-input w-full p-2.5" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowIncModal(false)} className="aaiop-card px-3 py-1.5">Cancel</button>
              <button onClick={handleCreateIncident} className="aaiop-btn-primary h-8 px-3.5">Create</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function DriftChangesPage({ mode = "drift" }: { mode?: "drift" | "changes" }) {
  const { tenantId } = useApp();
  const driftQuery = useQuery({
    queryKey: ["drift-changes", tenantId],
    queryFn: () =>
      api.get<{
        items: Array<{
          id: string;
          resource_name: string;
          change_type: string;
          field_path: string;
          previous_value?: string;
          new_value?: string;
          changed_by?: string;
          is_unexpected: boolean;
          detected_at: string;
        }>;
      }>("/drift"),
  });
  const driftPage = usePagination(driftQuery.data?.items || [], 8);

  return (
    <div className="space-y-5">
      <PageHeader
        title={mode === "drift" ? "Configuration Drift Detection" : "Change Intelligence & Activity Log"}
        subtitle="Snapshot comparisons across discovery runs and Azure Activity Log events to catch unexpected infrastructure drift."
        actions={<GridUpdatingBadge active={driftQuery.isFetching} label="Refreshing drift..." />}
      />
      {driftQuery.isLoading ? (
        <GridLoadingSkeleton variant="table" count={6} />
      ) : (
      <div className="aaiop-card overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-2">Resource</th>
              <th className="px-4 py-2">Change Type</th>
              <th className="px-4 py-2">Field</th>
              <th className="px-4 py-2">Previous → New</th>
              <th className="px-4 py-2">Actor</th>
              <th className="px-4 py-2">Detected</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {driftPage.pagedItems.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-2.5 font-semibold">{c.resource_name}</td>
                <td className="px-4 py-2.5">
                  <StatusBadge status={c.is_unexpected ? "Warning" : c.change_type} />
                </td>
                <td className="px-4 py-2.5 font-mono text-[11px]">{c.field_path}</td>
                <td className="px-4 py-2.5 text-[var(--text-secondary)]">
                  {c.previous_value || "—"} → {c.new_value || "—"}
                </td>
                <td className="px-4 py-2.5">{c.changed_by || "System"}</td>
                <td className="px-4 py-2.5 text-[var(--text-muted)]">{new Date(c.detected_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={driftPage.page}
          pageSize={driftPage.pageSize}
          totalItems={driftPage.totalItems}
          totalPages={driftPage.totalPages}
          onPageChange={driftPage.setPage}
          onPageSizeChange={driftPage.setPageSize}
        />
      </div>
      )}
    </div>
  );
}

const SAMPLE_QUESTIONS = [
  "What resources belong to this application?",
  "Which resources are unhealthy?",
  "Which certificates are expiring?",
  "What is the current monthly Azure cost?",
  "What changed in the infrastructure?",
  "Which databases are connected?",
  "What are the SRE risks?",
  "Which resources have no monitoring?",
  "Which security findings require attention?",
];

export function AiAssistantPage() {
  const { tenantId } = useApp();
  const [selectedAppId, setSelectedAppId] = useState("");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; text: string; sources?: string[] }>>([
    {
      role: "assistant",
      text: "Ask me anything about your onboarded Azure application. Every response is grounded strictly in live backend inventory, telemetry, certificates, cost, security, and SLO records.",
    },
  ]);

  const appsQuery = useQuery({
    queryKey: ["ai-apps", tenantId],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });

  const effectiveAppId = selectedAppId || appsQuery.data?.items?.[0]?.id || "";

  const sendQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setMessages((m) => [...m, { role: "user", text: trimmed }]);
    setInput("");
    setLoading(true);
    try {
      const res = await api.post<{ answer: string; sources: string[] }>("/ai/ask", {
        question: trimmed,
        application_id: effectiveAppId || undefined,
      });
      setMessages((m) => [...m, { role: "assistant", text: res.answer, sources: res.sources }]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", text: e instanceof Error ? e.message : "Failed to query assistant" }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI Application Assistant"
        subtitle="Context-aware operational assistant retrieving real inventory, cost, certificate, SRE, and security facts."
        actions={
          <select value={effectiveAppId} onChange={(e) => setSelectedAppId(e.target.value)} className="aaiop-input h-8 px-2.5 text-xs">
            {(appsQuery.data?.items || []).map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {SAMPLE_QUESTIONS.map((q) => (
          <button
            key={q}
            onClick={() => sendQuestion(q)}
            className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-medium transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
          >
            {q}
          </button>
        ))}
      </div>

      <div className="aaiop-card flex h-[480px] flex-col overflow-hidden">
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          {messages.map((m, idx) => (
            <div key={idx} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-2xl whitespace-pre-wrap rounded-xl px-3.5 py-2.5 ${
                  m.role === "user"
                    ? "bg-[var(--accent-solid)] text-white"
                    : "border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                }`}
              >
                {m.role === "assistant" && (
                  <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase text-[var(--accent-primary)]">
                    <Bot className="h-3.5 w-3.5" /> AAIOP Grounded Assistant
                  </div>
                )}
                <div>{m.text}</div>
                {m.sources && m.sources.length > 0 && (
                  <div className="mt-1.5 text-[10px] text-[var(--text-muted)]">Sources: {m.sources.join(", ")}</div>
                )}
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="flex items-center gap-2 border-t border-[var(--border-hairline)] p-3"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about resources, unhealthy services, expiring certs, cost, drift, or SRE risks..."
            className="aaiop-input h-9 flex-1 px-3 text-xs"
          />
          <button
            type="submit"
            disabled={loading}
            className="aaiop-btn-primary h-9 px-4 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            Ask
          </button>
        </form>
      </div>
    </div>
  );
}

export function ReportsPage() {
  const { tenantId } = useApp();
  const appsQuery = useQuery({
    queryKey: ["report-apps", tenantId],
    queryFn: () => api.get<{ items: ApplicationSummary[] }>("/applications"),
  });
  const reportPage = usePagination(appsQuery.data?.items || [], 8);

  const exportCsv = () => {
    const apps = appsQuery.data?.items || [];
    const header = "AppCode,Name,Environment,Health,Resources,Alerts,SecurityFindings,MonthlyCostUSD\n";
    const rows = apps
      .map((a) => `${a.app_code},"${a.name}",${a.environment},${a.health_status},${a.total_resources},${a.active_alerts},${a.security_findings},${a.monthly_cost_usd}`)
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "aaiop-executive-portfolio-report.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Executive & SRE Reports"
        subtitle="Exportable application reliability, cost, security, and inventory summaries."
        actions={
          <button onClick={exportCsv} className="aaiop-btn-primary h-8 px-3.5">
            <Download className="h-3.5 w-3.5" />
            Export Portfolio CSV
          </button>
        }
      />

      <div className="aaiop-card overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-2">Application</th>
              <th className="px-4 py-2">Environment</th>
              <th className="px-4 py-2">SLA Target</th>
              <th className="px-4 py-2">Resources</th>
              <th className="px-4 py-2">Security Findings</th>
              <th className="px-4 py-2">Monthly Cost</th>
              <th className="px-4 py-2">Health</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {reportPage.pagedItems.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2.5 font-semibold">{a.name}</td>
                <td className="px-4 py-2.5">{a.environment}</td>
                <td className="px-4 py-2.5 tabular-nums">{a.sla_target}%</td>
                <td className="px-4 py-2.5 tabular-nums">{a.total_resources}</td>
                <td className="px-4 py-2.5 tabular-nums">{a.security_findings}</td>
                <td className="px-4 py-2.5 tabular-nums">${a.monthly_cost_usd.toLocaleString()}</td>
                <td className="px-4 py-2.5"><StatusBadge status={a.health_status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={reportPage.page}
          pageSize={reportPage.pageSize}
          totalItems={reportPage.totalItems}
          totalPages={reportPage.totalPages}
          onPageChange={reportPage.setPage}
          onPageSizeChange={reportPage.setPageSize}
        />
      </div>
    </div>
  );
}

interface AuditLogItem {
  id: string;
  actor_email: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  details?: Record<string, unknown>;
  status: string;
  created_at: string;
}

function describeAuditOutcome(item: AuditLogItem) {
  const s = item.status.toLowerCase();
  if (s === "success" || s === "ok") {
    return {
      tone: "success" as const,
      title: `Success — ${item.action} completed`,
      details: `Actor ${item.actor_email} (${item.actor_role}) successfully executed '${item.action}' against ${item.entity_type}.`,
      recommendation: "Verify periodic audit retention and role least-privilege assignments remain accurate.",
      fix: "No remediation needed — action succeeded as authorized.",
    };
  }
  return {
    tone: "error" as const,
    title: `${item.status} — ${item.action} did not complete`,
    details: `Action '${item.action}' on ${item.entity_type} by ${item.actor_email} (${item.actor_role}) resulted in status '${item.status}'.`,
    recommendation: "Review user RBAC role permissions in Platform Settings / Entra ID and inspect details payload below.",
    fix: "If expected, elevate caller to Application Owner or Platform Administrator, or retry after resolving validation errors.",
  };
}

export function AuditLogsPage() {
  const { tenantId } = useApp();
  const [selectedAudit, setSelectedAudit] = useState<AuditLogItem | null>(null);
  const logsQuery = useQuery({
    queryKey: ["audit-logs", tenantId],
    queryFn: () =>
      api.get<{
        items: AuditLogItem[];
      }>("/audit"),
  });
  const logsPage = usePagination(logsQuery.data?.items || [], 10);

  return (
    <div className="space-y-5">
      <PageHeader title="Audit Logs" subtitle="Immutable trail of authentication, RBAC changes, onboarding, discovery runs, and dashboard modifications. Click any row to inspect details." />
      <div className="aaiop-card overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-2">Timestamp</th>
              <th className="px-4 py-2">Actor</th>
              <th className="px-4 py-2">Role</th>
              <th className="px-4 py-2">Action</th>
              <th className="px-4 py-2">Entity</th>
              <th className="px-4 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {logsPage.pagedItems.map((l) => (
              <tr
                key={l.id}
                onClick={() => setSelectedAudit(l)}
                className="aaiop-row-hover cursor-pointer"
              >
                <td className="px-4 py-2.5 text-[var(--text-muted)]">{new Date(l.created_at).toLocaleString()}</td>
                <td className="px-4 py-2.5 font-medium text-[var(--accent-primary)]">{l.actor_email}</td>
                <td className="px-4 py-2.5">{l.actor_role}</td>
                <td className="px-4 py-2.5 font-mono text-[11px]">{l.action}</td>
                <td className="px-4 py-2.5">{l.entity_type}</td>
                <td className="px-4 py-2.5"><StatusBadge status={l.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={logsPage.page}
          pageSize={logsPage.pageSize}
          totalItems={logsPage.totalItems}
          totalPages={logsPage.totalPages}
          onPageChange={logsPage.setPage}
          onPageSizeChange={logsPage.setPageSize}
        />
      </div>

      {selectedAudit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={() => setSelectedAudit(null)}
        >
          <div
            className="aaiop-card flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold">{selectedAudit.action}</span>
                  <StatusBadge status={selectedAudit.status} />
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {new Date(selectedAudit.created_at).toLocaleString()}
                </div>
              </div>
              <button
                aria-label="Close audit details"
                onClick={() => setSelectedAudit(null)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 overflow-y-auto p-5 text-xs">
              {(() => {
                const info = describeAuditOutcome(selectedAudit);
                return (
                  <div
                    className={`rounded-lg border p-3 ${
                      info.tone === "success"
                        ? "border-emerald-300 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/35 dark:text-emerald-100"
                        : "border-rose-300 bg-rose-50/75 text-rose-950 dark:border-rose-900 dark:bg-rose-950/35 dark:text-rose-100"
                    }`}
                  >
                    <div className="font-bold">{info.title}</div>
                    <p className="mt-1">{info.details}</p>
                    <div className="mt-2 grid grid-cols-1 gap-2 border-t border-current/15 pt-2 sm:grid-cols-2">
                      <div>
                        <span className="font-semibold">Recommendation: </span>
                        {info.recommendation}
                      </div>
                      <div>
                        <span className="font-semibold">Fix / Action: </span>
                        {info.fix}
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-[var(--border-hairline)] p-2.5">
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Actor</div>
                  <div className="mt-0.5 font-medium">{selectedAudit.actor_email}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{selectedAudit.actor_role}</div>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] p-2.5">
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Target Entity</div>
                  <div className="mt-0.5 font-medium">{selectedAudit.entity_type}</div>
                  <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {selectedAudit.entity_id || "—"}
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Audit Event Payload
                </div>
                <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
                  {JSON.stringify(selectedAudit, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function PlatformSettingsPage() {
  const { tenantId, theme, setTheme, mockDataEnabled, mockDataInfo, toggleMockData, togglingMockData, isReadOnly } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: "", channel_type: "teams", target: "" });

  const notifQuery = useQuery({
    queryKey: ["notif-configs", tenantId],
    queryFn: () => api.get<{ items: Array<{ id: string; name: string; channel_type: string; target: string; enabled: boolean }> }>("/settings/notifications"),
  });

  const handleAddChannel = async () => {
    if (!form.name || !form.target) return;
    await api.post("/settings/notifications", { ...form, events: ["critical_alert", "cert_expiring_15d"], enabled: true });
    setForm({ name: "", channel_type: "teams", target: "" });
    await queryClient.invalidateQueries({ queryKey: ["notif-configs"] });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Platform Settings"
        subtitle="Configure mock data mode, UI theme preferences, notification channels, and discovery policies."
        actions={
          <button
            type="button"
            onClick={() => navigate("/admin/access")}
            className="aaiop-btn-primary h-8 px-3"
          >
            Admin Access & Tab Visibility →
          </button>
        }
      />

      <div className="aaiop-card p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">Mock Data & Demo Environment</h3>
              <StatusBadge status={mockDataEnabled ? "Demo" : "Disabled"} />
            </div>
            <p className="mt-1 text-[var(--text-muted)]">
              Toggle sample Azure subscriptions, onboarded applications, telemetry, alerts, certificates, and FinOps cost records.
              When disabled, all mock records are hidden so only live connected Azure tenants appear.
            </p>
            {mockDataInfo && (
              <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)]">
                <span>Demo Apps: <strong>{mockDataInfo.demo_applications}</strong></span>
                <span>Demo Subscriptions: <strong>{mockDataInfo.demo_subscriptions}</strong></span>
                <span>Demo Resources: <strong>{mockDataInfo.demo_resources}</strong></span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isReadOnly ? (
              <span className="rounded-md bg-[var(--bg-subtle)] px-3 py-1.5 font-medium text-[var(--text-muted)]">
                Read-Only: Admin required to toggle mock data
              </span>
            ) : (
              <>
                <button
                  type="button"
                  disabled={togglingMockData}
                  onClick={() => toggleMockData(true)}
                  className={`rounded-lg border px-3.5 py-2 font-semibold transition-colors ${
                    mockDataEnabled
                      ? "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-white"
                      : "border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  Enable Mock Data
                </button>
                <button
                  type="button"
                  disabled={togglingMockData}
                  onClick={() => toggleMockData(false)}
                  className={`rounded-lg border px-3.5 py-2 font-semibold transition-colors ${
                    !mockDataEnabled
                      ? "border-slate-500 bg-slate-700 text-white"
                      : "border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  Disable Mock Data
                </button>
                <button
                  type="button"
                  disabled={togglingMockData}
                  onClick={() => toggleMockData(true, true)}
                  className="rounded-lg border border-[var(--border-hairline)] px-3.5 py-2 font-medium hover:bg-[var(--bg-subtle)]"
                >
                  Reseed Mock Data
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="aaiop-card p-4 text-xs">
          <h3 className="mb-2 text-sm font-semibold">Interface Theme</h3>
          <p className="mb-3 text-[var(--text-muted)]">Choose between the lightweight Crisp Cloud Light theme or Grafana-inspired Dark Observability mode.</p>
          <div className="flex gap-2">
            <button
              onClick={() => setTheme("light")}
              className={`rounded-lg border px-4 py-2 font-semibold transition-colors ${theme === "light" ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]" : "border-[var(--border-hairline)]"}`}
            >
              DropX Light (Default)
            </button>
            <button
              onClick={() => setTheme("dark")}
              className={`rounded-lg border px-4 py-2 font-semibold transition-colors ${theme === "dark" ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]" : "border-[var(--border-hairline)]"}`}
            >
              DropX Dark Mode
            </button>
          </div>
        </div>

        <div className="aaiop-card p-4 text-xs">
          <h3 className="mb-3 text-sm font-semibold">Alert & Certificate Notification Channels</h3>
          <div className="mb-3 space-y-2">
            {(notifQuery.data?.items || []).map((n) => (
              <div key={n.id} className="flex items-center justify-between rounded bg-[var(--bg-subtle)] p-2">
                <div>
                  <div className="font-semibold">{n.name} ({n.channel_type})</div>
                  <div className="truncate text-[11px] text-[var(--text-muted)]">{n.target}</div>
                </div>
                <StatusBadge status={n.enabled ? "Healthy" : "Warning"} />
              </div>
            ))}
          </div>
          {!isReadOnly && (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Channel name" className="aaiop-input h-8 px-2" />
                <select value={form.channel_type} onChange={(e) => setForm({ ...form, channel_type: e.target.value })} className="aaiop-input h-8 px-2">
                  <option value="teams">Teams</option>
                  <option value="slack">Slack</option>
                  <option value="email">Email</option>
                  <option value="webhook">Webhook</option>
                </select>
                <input value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} placeholder="Webhook URL or email" className="aaiop-input h-8 px-2" />
              </div>
              <button onClick={handleAddChannel} className="aaiop-btn-primary mt-2.5 h-8 px-3">
                Add Notification Channel
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
