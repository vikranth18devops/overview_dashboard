import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as echarts from "echarts";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Eye,
  FileCode2,
  Layers,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Terminal,
  Upload,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { EChartBox } from "../../charts/EChartPanel";
import { ScopeSelectorBar } from "../../components/common/ScopeSelectorBar";
import { PaginationBar, usePagination } from "../../components/ui/Pagination";
import {
  GridLoadingSkeleton,
  GridUpdatingBadge,
  KpiTile,
  PageHeader,
  StatusBadge,
  TabContentTransition,
} from "../../components/ui/Primitives";

interface FleetHost {
  id: string;
  hostname: string;
  ip_address: string;
  os_family: "linux" | "windows";
  os_distribution: string;
  os_version: string;
  architecture: string;
  connection_protocol: string;
  port: number;
  ansible_user: string;
  subscription_id?: string;
  resource_group?: string;
  location: string;
  environment: string;
  status: string;
  installed_tools: string[];
  tags: Record<string, string>;
  is_demo: boolean;
}

interface AutomationTool {
  id: string;
  name: string;
  category: string;
  description: string;
  version: string;
  os_recipes: Record<string, { manager: string; package: string; repo: string; service?: string | null }>;
}

interface HostExecutionResult {
  host_id: string;
  hostname: string;
  ip_address: string;
  os_family: string;
  os_label: string;
  protocol: string;
  status: string;
  duration_ms: number;
  packages_resolved: Array<{
    tool_id: string;
    tool_name: string;
    os_label: string;
    package_manager: string;
    package: string;
    repository: string;
    service?: string | null;
    version: string;
  }>;
  stdout_lines: string[];
}

interface ExecutionJob {
  id: string;
  job_name: string;
  tool_ids: string[];
  execution_mode: string;
  forks: number;
  serial_batch: string;
  inventory_ini: string;
  playbook_yaml: string;
  status: string;
  total_hosts: number;
  succeeded_hosts: number;
  changed_hosts: number;
  failed_hosts: number;
  duration_seconds: number;
  host_results: HostExecutionResult[];
  triggered_by: string;
  started_at: string;
  is_demo: boolean;
}

export function AnsibleFleetPage() {
  const { tenantId, theme, selectedSubscription, selectedResourceGroup, selectedLocation, isReadOnly } = useApp();
  const queryClient = useQueryClient();

  const [subscriptionId, setSubscriptionId] = useState(selectedSubscription !== "all" ? selectedSubscription : "");
  const [resourceGroup, setResourceGroup] = useState(selectedResourceGroup !== "all" ? selectedResourceGroup : "");
  const [location, setLocation] = useState(selectedLocation !== "all" ? selectedLocation : "");
  const [osFilter, setOsFilter] = useState<"all" | "linux" | "windows">("all");
  const [hostSearch, setHostSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"installer" | "playbook" | "jobs">("installer");

  const [selectedHostIds, setSelectedHostIds] = useState<string[]>([]);
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>(["azure_monitor_agent", "node_exporter"]);
  const [useCustomTool, setUseCustomTool] = useState(false);
  const [customTool, setCustomTool] = useState({
    name: "",
    debian_package: "",
    rhel_package: "",
    windows_package: "",
  });
  const [executionMode, setExecutionMode] = useState<"managed_simulation" | "dry_run" | "live_ansible">("managed_simulation");
  const [forks, setForks] = useState(20);
  const [serialBatch, setSerialBatch] = useState("100%");
  const [executing, setExecuting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [selectedJob, setSelectedJob] = useState<ExecutionJob | null>(null);
  const [selectedHostResult, setSelectedHostResult] = useState<HostExecutionResult | null>(null);

  const [showAddHost, setShowAddHost] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvContent, setCsvContent] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [csvUpdateExisting, setCsvUpdateExisting] = useState(true);
  const [csvAutoSelect, setCsvAutoSelect] = useState(true);
  const [importingCsv, setImportingCsv] = useState(false);
  const [csvResult, setCsvResult] = useState<{
    total_rows: number;
    created_count: number;
    updated_count: number;
    skipped_count: number;
    error_count: number;
    errors: Array<{ row: number; hostname: string; reason: string }>;
  } | null>(null);
  const [hostForm, setHostForm] = useState({
    hostname: "",
    ip_address: "",
    os_family: "linux" as "linux" | "windows",
    os_distribution: "Ubuntu",
    os_version: "22.04",
    location: "eastus",
    environment: "production",
    ansible_user: "azureuser",
  });

  const fleetQuery = useQuery({
    queryKey: ["automation-fleet", tenantId, subscriptionId, resourceGroup, location],
    queryFn: () => {
      const p = new URLSearchParams();
      if (subscriptionId) p.set("subscription_id", subscriptionId);
      if (resourceGroup) p.set("resource_group", resourceGroup);
      if (location) p.set("location", location);
      const qs = p.toString();
      return api.get<{
        items: FleetHost[];
        summary: {
          total_servers: number;
          linux_servers: number;
          windows_servers: number;
          online_servers: number;
          os_breakdown: Array<{ os: string; count: number }>;
        };
        ansible_binary_available: boolean;
        is_demo: boolean;
      }>(qs ? `/automation/fleet?${qs}` : "/automation/fleet");
    },
  });

  const toolsQuery = useQuery({
    queryKey: ["automation-tools", tenantId],
    queryFn: () => api.get<{ items: AutomationTool[]; ansible_binary_available: boolean }>("/automation/tools"),
  });

  const jobsQuery = useQuery({
    queryKey: ["automation-jobs", tenantId],
    queryFn: () => api.get<{ items: ExecutionJob[] }>("/automation/jobs"),
  });

  const allHosts = fleetQuery.data?.items || [];
  const filteredHosts = useMemo(() => {
    const q = hostSearch.trim().toLowerCase();
    return allHosts.filter((h) => {
      if (osFilter !== "all" && h.os_family !== osFilter) return false;
      if (
        q &&
        !h.hostname.toLowerCase().includes(q) &&
        !h.ip_address.toLowerCase().includes(q) &&
        !`${h.os_distribution} ${h.os_version}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allHosts, osFilter, hostSearch]);

  const effectiveHostIds = selectedHostIds.length > 0 ? selectedHostIds : filteredHosts.map((h) => h.id);
  const effectiveToolIds = useMemo(
    () => (useCustomTool && customTool.name.trim() ? [...selectedToolIds, "custom"] : selectedToolIds),
    [selectedToolIds, useCustomTool, customTool.name]
  );

  const previewQuery = useQuery({
    queryKey: ["automation-preview", tenantId, effectiveHostIds, effectiveToolIds, serialBatch, customTool],
    queryFn: () =>
      api.post<{
        target_count: number;
        inventory_ini: string;
        playbook_yaml: string;
        compatibility_matrix: Array<{
          host_id: string;
          hostname: string;
          os_family: string;
          os_label: string;
          transport: string;
          plans: Array<{
            tool_id: string;
            tool_name: string;
            package_manager: string;
            package: string;
            repository: string;
          }>;
        }>;
      }>("/automation/preview", {
        host_ids: effectiveHostIds,
        tool_ids: effectiveToolIds,
        serial_batch: serialBatch,
        custom_tool: useCustomTool && customTool.name.trim() ? customTool : undefined,
      }),
    enabled: effectiveHostIds.length > 0 && effectiveToolIds.length > 0 && activeTab === "playbook",
  });

  const hostsPage = usePagination(filteredHosts, 8);
  const jobsPage = usePagination(jobsQuery.data?.items || [], 6);

  const toggleHost = (id: string) => {
    setSelectedHostIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleTool = (id: string) => {
    setSelectedToolIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectPreset = (kind: "all" | "linux" | "windows" | "clear") => {
    if (kind === "clear") {
      setSelectedHostIds([]);
      return;
    }
    if (kind === "all") {
      setSelectedHostIds(filteredHosts.map((h) => h.id));
      return;
    }
    setSelectedHostIds(filteredHosts.filter((h) => h.os_family === kind).map((h) => h.id));
  };

  const handleExecute = async () => {
    setActionError(null);
    if (effectiveHostIds.length === 0) {
      setActionError("Select at least one Linux or Windows server.");
      return;
    }
    if (effectiveToolIds.length === 0) {
      setActionError("Select at least one tool to install.");
      return;
    }
    setExecuting(true);
    try {
      const job = await api.post<ExecutionJob>("/automation/execute", {
        host_ids: effectiveHostIds,
        tool_ids: effectiveToolIds,
        execution_mode: executionMode,
        forks,
        serial_batch: serialBatch,
        custom_tool: useCustomTool && customTool.name.trim() ? customTool : undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["automation-jobs"] });
      await queryClient.invalidateQueries({ queryKey: ["automation-fleet"] });
      setSelectedJob(job);
      setSelectedHostResult(job.host_results[0] || null);
      setActiveTab("jobs");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to execute Ansible provisioning job.");
    } finally {
      setExecuting(false);
    }
  };

  const handleRegisterHost = async () => {
    setActionError(null);
    if (!hostForm.hostname.trim() || !hostForm.ip_address.trim()) {
      setActionError("Hostname and IP address are required.");
      return;
    }
    try {
      await api.post("/automation/fleet/hosts", {
        ...hostForm,
        subscription_id: subscriptionId || undefined,
        resource_group: resourceGroup || undefined,
      });
      setShowAddHost(false);
      setHostForm({
        hostname: "",
        ip_address: "",
        os_family: "linux",
        os_distribution: "Ubuntu",
        os_version: "22.04",
        location: "eastus",
        environment: "production",
        ansible_user: "azureuser",
      });
      await queryClient.invalidateQueries({ queryKey: ["automation-fleet"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to register server.");
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const parsedCsvPreview = useMemo(() => {
    const text = csvContent.replace(/^\uFEFF/, "").trim();
    if (!text) return { headers: [] as string[], rows: [] as string[][] };
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return { headers: [], rows: [] };
    const splitLine = (line: string) =>
      line.split(",").map((cell) => cell.trim().replace(/^"(.*)"$/, "$1"));
    return {
      headers: splitLine(lines[0]),
      rows: lines.slice(1).map(splitLine),
    };
  }, [csvContent]);

  const handleCsvFileSelect = async (file: File | undefined) => {
    if (!file) return;
    setCsvFileName(file.name);
    setCsvResult(null);
    const text = await file.text();
    setCsvContent(text);
  };

  const handleDownloadCsvTemplate = () => {
    const sampleCsv = [
      "hostname,ip_address,os_family,os_distribution,os_version,connection_protocol,port,ansible_user,subscription_id,resource_group,location,environment",
      `srv-web-ubuntu-01,10.10.12.10,linux,Ubuntu,22.04,ssh,22,azureuser,${subscriptionId},${resourceGroup || "rg-checkout-prod-eus"},${location || "eastus"},production`,
      `srv-api-ubuntu-02,10.10.12.11,linux,Ubuntu,24.04,ssh,22,azureuser,${subscriptionId},${resourceGroup || "rg-checkout-prod-eus"},${location || "eastus"},production`,
      `srv-etl-rhel-01,10.20.14.20,linux,RHEL,9.4,ssh,22,cloud-user,${subscriptionId},${resourceGroup || "rg-aks-orders-weu"},westeurope,production`,
      `srv-iis-win22-01,10.30.15.30,windows,Windows Server,2022,winrm,5986,azureadmin,${subscriptionId},${resourceGroup || "rg-billing-stg-eus"},${location || "eastus"},staging`,
      `srv-erp-win19-01,10.30.15.31,windows,Windows Server,2019,winrm,5985,Administrator,${subscriptionId},${resourceGroup || "rg-billing-stg-eus"},${location || "eastus"},production`,
    ].join("\n");
    downloadFile("aaiop-servers-template.csv", sampleCsv);
  };

  const handleImportCsv = async () => {
    setActionError(null);
    if (!csvContent.trim()) {
      setActionError("Select or paste a CSV server list first.");
      return;
    }
    setImportingCsv(true);
    try {
      const res = await api.post<{
        total_rows: number;
        created_count: number;
        updated_count: number;
        skipped_count: number;
        error_count: number;
        errors: Array<{ row: number; hostname: string; reason: string }>;
        imported_host_ids: string[];
      }>("/automation/fleet/import-csv", {
        csv_content: csvContent,
        update_existing: csvUpdateExisting,
        default_subscription_id: subscriptionId || undefined,
        default_resource_group: resourceGroup || undefined,
        default_location: location || "eastus",
      });
      setCsvResult(res);
      await queryClient.invalidateQueries({ queryKey: ["automation-fleet"] });
      if (csvAutoSelect && res.imported_host_ids.length > 0) {
        setSelectedHostIds(res.imported_host_ids);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to import CSV server list.");
    } finally {
      setImportingCsv(false);
    }
  };

  const sum = fleetQuery.data?.summary;
  const activeJob = selectedJob || jobsQuery.data?.items?.[0] || null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ansible Fleet Automation (Multi-OS Tool Installer)"
        subtitle="One-click OS-version-aware software provisioning across N Linux (SSH: apt / dnf) and Windows Server (WinRM: choco / MSI) nodes."
        badge={
          <div className="flex items-center gap-2">
            {fleetQuery.data?.is_demo && (
              <span className="aaiop-badge-accent rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
                DEMO FLEET SIMULATION
              </span>
            )}
            <GridUpdatingBadge active={fleetQuery.isFetching || executing} label={executing ? "Running Ansible playbook..." : "Refreshing fleet..."} />
          </div>
        }
        actions={
          !isReadOnly ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => {
                  setCsvResult(null);
                  setShowCsvModal(true);
                }}
                className="aaiop-btn-secondary"
              >
                <Upload className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                <span>Upload CSV</span>
              </button>
              <button onClick={() => setShowAddHost(true)} className="aaiop-btn-secondary">
                <Plus className="h-3.5 w-3.5" />
                <span>Register Server</span>
              </button>
              <button
                onClick={handleExecute}
                disabled={executing || effectiveHostIds.length === 0 || effectiveToolIds.length === 0}
                className="aaiop-btn-primary disabled:opacity-50"
              >
                {executing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                <span>{executing ? "Installing..." : `Install on ${effectiveHostIds.length} Servers (1-Click)`}</span>
              </button>
            </div>
          ) : (
            <span className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
              Read-Only Mode (Execution & Server Edits Disabled)
            </span>
          )
        }
      />

      {actionError && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
          {actionError}
        </div>
      )}

      <ScopeSelectorBar
        allowAll
        subscriptionId={subscriptionId}
        resourceGroup={resourceGroup}
        location={location}
        onSubscriptionChange={setSubscriptionId}
        onResourceGroupChange={setResourceGroup}
        onLocationChange={setLocation}
      />

      {/* Fleet KPI Summary */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Managed Servers (N)"
          value={sum?.total_servers ?? 0}
          hint={`${sum?.online_servers ?? 0} online & reachable`}
          icon={<Server className="h-4 w-4" />}
          tone="accent"
          spark={[4, 6, 7, 8, sum?.total_servers ?? 8]}
          loading={fleetQuery.isLoading}
        />
        <KpiTile
          label="Linux Nodes (SSH)"
          value={sum?.linux_servers ?? 0}
          hint="Ubuntu • RHEL • Debian"
          icon={<Terminal className="h-4 w-4" />}
          tone="good"
          spark={[3, 4, 4, 5, sum?.linux_servers ?? 5]}
          loading={fleetQuery.isLoading}
        />
        <KpiTile
          label="Windows Nodes (WinRM)"
          value={sum?.windows_servers ?? 0}
          hint="Server 2022 • Server 2019"
          icon={<Monitor className="h-4 w-4" />}
          tone="accent"
          spark={[1, 2, 2, 3, sum?.windows_servers ?? 3]}
          loading={fleetQuery.isLoading}
        />
        <KpiTile
          label="Playbook Executions"
          value={jobsQuery.data?.items.length ?? 0}
          hint={fleetQuery.data?.ansible_binary_available ? "Live ansible-playbook ready" : "Built-in OS YAML engine"}
          icon={<Layers className="h-4 w-4" />}
          spark={[1, 2, 4, 5, Math.max(1, jobsQuery.data?.items.length ?? 1)]}
          loading={jobsQuery.isLoading}
        />
      </div>

      {/* OS Breakdown Chart + How Ansible OS-Aware Flow Works */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="aaiop-card aaiop-card-hover p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold">
            <span>Fleet Breakdown by OS & Version</span>
            <span className="text-[11px] text-[var(--text-muted)]">{sum?.total_servers ?? 0} total</span>
          </div>
          <EChartBox
            className="h-44 w-full"
            deps={[sum, theme]}
            buildOption={() => {
              const items = sum?.os_breakdown || [];
              if (!items.length) return null;
              const isDark = theme === "dark";
              const css = getComputedStyle(document.documentElement);
              const pCol = css.getPropertyValue("--accent-primary").trim() || "#4f46e5";
              const sCol = css.getPropertyValue("--accent-secondary").trim() || "#0ea5e9";
              return {
                tooltip: { trigger: "axis" },
                grid: { top: 12, left: 28, right: 12, bottom: 38 },
                xAxis: {
                  type: "category",
                  data: items.map((x) => x.os),
                  axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 9, rotate: 18 },
                },
                yAxis: {
                  type: "value",
                  minInterval: 1,
                  axisLabel: { color: isDark ? "#94a3b8" : "#64748b", fontSize: 10 },
                  splitLine: { lineStyle: { color: isDark ? "#1e293b" : "#f1f5f9" } },
                },
                series: [
                  {
                    type: "bar",
                    barWidth: 22,
                    data: items.map((x) => x.count),
                    itemStyle: {
                      borderRadius: [5, 5, 0, 0],
                      color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                        { offset: 0, color: pCol },
                        { offset: 1, color: sCol },
                      ]),
                    },
                  },
                ],
              };
            }}
          />
        </div>

        <div className="aaiop-card p-4 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">How One-Click Multi-OS Ansible Provisioning Works</h2>
            <span className="aaiop-badge-accent rounded-full px-2.5 py-0.5 text-[10px] font-semibold">
              Idempotent • Agentless SSH & WinRM
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-4">
            {[
              {
                step: "1. Dynamic Inventory",
                detail: "Groups N hosts by SSH (Linux) vs WinRM (Windows) plus OS version.",
              },
              {
                step: "2. Gather OS Facts",
                detail: "Ansible reads ansible_os_family & distribution_version per server.",
              },
              {
                step: "3. OS Conditional Branch",
                detail: "Auto-routes Ubuntu/Debian -> apt, RHEL -> dnf, Windows 2019/2022 -> choco/MSI.",
              },
              {
                step: "4. Parallel Fan-Out",
                detail: "Executes across N nodes concurrently with rolling batches & Play Recap logs.",
              },
            ].map((item) => (
              <div key={item.step} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 p-3">
                <div className="font-semibold text-[var(--accent-primary)]">{item.step}</div>
                <div className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">{item.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Internal Workspace Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] text-xs">
        {[
          { id: "installer" as const, label: `1-Click Installer (${effectiveHostIds.length} targets, ${effectiveToolIds.length} tools)` },
          { id: "playbook" as const, label: "Generated Playbook & Dynamic Inventory (YAML)" },
          { id: "jobs" as const, label: `Execution History & Logs (${jobsQuery.data?.items.length ?? 0})` },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`border-b-2 px-3.5 py-2 font-semibold transition-colors ${
              activeTab === tab.id
                ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <TabContentTransition
        tabKey={activeTab}
        isLoading={fleetQuery.isLoading}
        variant={activeTab === "jobs" ? "table" : "cards"}
        count={3}
        label={
          activeTab === "playbook"
            ? "Compiling OS-conditional Ansible playbook..."
            : activeTab === "jobs"
            ? "Loading Play Recap & host execution logs..."
            : "Loading multi-OS server fleet..."
        }
      >
        {activeTab === "installer" && (
          <div className="space-y-4">
            {/* Execution Configuration Bar */}
            <div className="aaiop-card flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 font-medium">
                  <span className="text-[var(--text-muted)]">Mode:</span>
                  <select
                    value={executionMode}
                    onChange={(e) => setExecutionMode(e.target.value as typeof executionMode)}
                    className="aaiop-input h-8 px-2 text-xs"
                  >
                    <option value="managed_simulation">Managed Execution (Playbook + State)</option>
                    <option value="dry_run">Ansible Check Mode (--check --diff)</option>
                    <option value="live_ansible">Live ansible-playbook Subprocess</option>
                  </select>
                </label>

                <label className="flex items-center gap-1.5 font-medium">
                  <span className="text-[var(--text-muted)]">Parallel Forks:</span>
                  <select value={forks} onChange={(e) => setForks(Number(e.target.value))} className="aaiop-input h-8 px-2 text-xs">
                    {[5, 10, 20, 50, 100].map((f) => (
                      <option key={f} value={f}>{f} concurrent hosts</option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center gap-1.5 font-medium">
                  <span className="text-[var(--text-muted)]">Rolling Batch:</span>
                  <select value={serialBatch} onChange={(e) => setSerialBatch(e.target.value)} className="aaiop-input h-8 px-2 text-xs">
                    <option value="100%">100% (All at once)</option>
                    <option value="50%">50% Rolling Waves</option>
                    <option value="25%">25% Canary First</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button onClick={() => setActiveTab("playbook")} className="aaiop-btn-secondary h-8">
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Preview YAML & Matrix</span>
                </button>
                <button
                  onClick={handleExecute}
                  disabled={executing || effectiveHostIds.length === 0 || effectiveToolIds.length === 0}
                  className="aaiop-btn-primary h-8 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Run on {effectiveHostIds.length} Servers</span>
                </button>
              </div>
            </div>

            {/* Target Servers Selection Table */}
            <div className="aaiop-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">Step 1: Select Target Servers ({effectiveHostIds.length} targeted)</span>
                  {(["all", "linux", "windows"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setOsFilter(f)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        osFilter === f
                          ? "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-white"
                          : "border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {f === "all" ? `All (${allHosts.length})` : f === "linux" ? `Linux (${sum?.linux_servers ?? 0})` : `Windows (${sum?.windows_servers ?? 0})`}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <input
                      value={hostSearch}
                      onChange={(e) => setHostSearch(e.target.value)}
                      placeholder="Filter host, IP, OS..."
                      className="aaiop-input h-7.5 w-44 pl-8 pr-2 text-xs"
                    />
                  </div>
                  <button type="button" onClick={() => selectPreset("all")} className="aaiop-btn-secondary h-7.5 px-2 text-[11px]">
                    Select All
                  </button>
                  <button type="button" onClick={() => selectPreset("linux")} className="aaiop-btn-secondary h-7.5 px-2 text-[11px]">
                    Only Linux
                  </button>
                  <button type="button" onClick={() => selectPreset("windows")} className="aaiop-btn-secondary h-7.5 px-2 text-[11px]">
                    Only Windows
                  </button>
                  {selectedHostIds.length > 0 && (
                    <button type="button" onClick={() => selectPreset("clear")} className="text-[11px] font-medium text-[var(--text-muted)] hover:underline">
                      Reset ({selectedHostIds.length})
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="w-10 px-4 py-2">Pick</th>
                      <th className="px-4 py-2">Server / IP</th>
                      <th className="px-4 py-2">OS Distribution & Version</th>
                      <th className="px-4 py-2">Transport</th>
                      <th className="px-4 py-2">Azure RG / Region</th>
                      <th className="px-4 py-2">Installed Tools</th>
                      <th className="px-4 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {hostsPage.pagedItems.map((h) => {
                      const checked = selectedHostIds.length === 0 ? true : selectedHostIds.includes(h.id);
                      return (
                        <tr
                          key={h.id}
                          onClick={() => toggleHost(h.id)}
                          className={`aaiop-row-hover cursor-pointer ${checked && selectedHostIds.length > 0 ? "bg-[var(--accent-soft)]/50" : ""}`}
                        >
                          <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleHost(h.id)}
                              className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-[var(--text-primary)]">{h.hostname}</div>
                            <div className="font-mono text-[11px] text-[var(--text-muted)]">{h.ip_address}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                h.os_family === "windows"
                                  ? "aaiop-badge-accent"
                                  : "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60"
                              }`}
                            >
                              {h.os_distribution} {h.os_version}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] uppercase text-[var(--text-muted)]">
                            {h.connection_protocol}:{h.port} ({h.ansible_user})
                          </td>
                          <td className="px-4 py-2.5 text-[11px]">
                            <div>{h.resource_group || "On-Prem / Arc"}</div>
                            <div className="text-[var(--text-muted)]">{h.location} • {h.environment}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {(h.installed_tools || []).length === 0 ? (
                                <span className="text-[11px] text-[var(--text-muted)]">None</span>
                              ) : (
                                h.installed_tools.map((tid) => (
                                  <span key={tid} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium">
                                    {tid}
                                  </span>
                                ))
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={h.status === "online" ? "Healthy" : "Warning"} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={hostsPage.page}
                pageSize={hostsPage.pageSize}
                totalItems={hostsPage.totalItems}
                totalPages={hostsPage.totalPages}
                onPageChange={hostsPage.setPage}
                onPageSizeChange={hostsPage.setPageSize}
              />
            </div>

            {/* Tool Selection Catalog */}
            <div className="aaiop-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">Step 2: Select Tools to Install (OS-Version Adaptive Packages)</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Each tool automatically resolves the right package manager (`apt`, `dnf`, `choco` / `win_package`) and repo per server OS version.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-subtle)]">
                  <input
                    type="checkbox"
                    checked={useCustomTool}
                    onChange={(e) => setUseCustomTool(e.target.checked)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>+ Add Custom Tool Package</span>
                </label>
              </div>

              {useCustomTool && (
                <div className="aaiop-banner-gradient grid grid-cols-1 gap-2.5 p-3 text-xs sm:grid-cols-4">
                  <input
                    value={customTool.name}
                    onChange={(e) => setCustomTool({ ...customTool, name: e.target.value })}
                    placeholder="Display Name (e.g. Datadog / jq)"
                    className="aaiop-input h-8 px-2.5"
                  />
                  <input
                    value={customTool.debian_package}
                    onChange={(e) => setCustomTool({ ...customTool, debian_package: e.target.value })}
                    placeholder="Ubuntu/Debian apt pkg"
                    className="aaiop-input h-8 px-2.5"
                  />
                  <input
                    value={customTool.rhel_package}
                    onChange={(e) => setCustomTool({ ...customTool, rhel_package: e.target.value })}
                    placeholder="RHEL/Rocky dnf pkg"
                    className="aaiop-input h-8 px-2.5"
                  />
                  <input
                    value={customTool.windows_package}
                    onChange={(e) => setCustomTool({ ...customTool, windows_package: e.target.value })}
                    placeholder="Windows choco/MSI pkg"
                    className="aaiop-input h-8 px-2.5"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {(toolsQuery.data?.items || []).map((tool) => {
                  const selected = selectedToolIds.includes(tool.id);
                  return (
                    <div
                      key={tool.id}
                      onClick={() => toggleTool(tool.id)}
                      className={`cursor-pointer rounded-xl border p-3.5 text-xs transition-all ${
                        selected
                          ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]/55 shadow-xs"
                          : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selected}
                            readOnly
                            className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
                          />
                          <div>
                            <div className="font-semibold text-[var(--text-primary)]">{tool.name}</div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              {tool.category} • v{tool.version}
                            </div>
                          </div>
                        </div>
                        <Wrench className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                      </div>
                      <p className="mt-2 text-[11px] text-[var(--text-secondary)]">{tool.description}</p>
                      <div className="mt-2.5 space-y-1 border-t border-[var(--border-hairline)] pt-2 font-mono text-[10px] text-[var(--text-muted)]">
                        <div>Ubuntu/Deb: <strong className="text-[var(--text-primary)]">{tool.os_recipes.ubuntu.manager} install {tool.os_recipes.ubuntu.package}</strong></div>
                        <div>RHEL/Rocky: <strong className="text-[var(--text-primary)]">{tool.os_recipes.rhel.manager} install {tool.os_recipes.rhel.package}</strong></div>
                        <div>Windows: <strong className="text-[var(--text-primary)]">{tool.os_recipes.windows.manager} {tool.os_recipes.windows.package}</strong></div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeTab === "playbook" && (
          <div className="space-y-4">
            {previewQuery.isLoading ? (
              <GridLoadingSkeleton variant="table" count={4} />
            ) : !previewQuery.data ? (
              <div className="aaiop-card p-6 text-center text-xs text-[var(--text-muted)]">
                Select at least one target server and one tool on the 1-Click Installer tab to compile the OS-aware playbook.
              </div>
            ) : (
              <>
                <div className="aaiop-card overflow-hidden">
                  <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">
                    Resolved OS-Version Package Matrix ({previewQuery.data.target_count} servers)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                        <tr>
                          <th className="px-4 py-2">Host</th>
                          <th className="px-4 py-2">OS & Version</th>
                          <th className="px-4 py-2">Transport</th>
                          <th className="px-4 py-2">Resolved OS Packages & Repositories</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {previewQuery.data.compatibility_matrix.map((row) => (
                          <tr key={row.host_id}>
                            <td className="px-4 py-2.5 font-semibold">{row.hostname}</td>
                            <td className="px-4 py-2.5">{row.os_label}</td>
                            <td className="px-4 py-2.5 font-mono text-[11px]">{row.transport}</td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap gap-1.5">
                                {row.plans.map((p) => (
                                  <span key={p.tool_id} className="aaiop-badge-accent rounded px-2 py-0.5 font-mono text-[10px]">
                                    {p.package_manager}: {p.package}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="aaiop-card overflow-hidden">
                    <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5 text-xs font-semibold">
                      <span>Dynamic Inventory (inventory.ini)</span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => copyText("inv", previewQuery.data.inventory_ini)}
                          className="aaiop-btn-secondary h-7 px-2 text-[11px]"
                        >
                          {copiedKey === "inv" ? <Check className="h-3 w-3 text-emerald-600" /> : <ClipboardCopy className="h-3 w-3" />}
                          <span>{copiedKey === "inv" ? "Copied" : "Copy"}</span>
                        </button>
                        <button
                          onClick={() => downloadFile("inventory.ini", previewQuery.data.inventory_ini)}
                          className="aaiop-btn-secondary h-7 px-2 text-[11px]"
                        >
                          <Download className="h-3 w-3" />
                          <span>.ini</span>
                        </button>
                      </div>
                    </div>
                    <pre className="max-h-96 overflow-auto bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-emerald-300">
                      {previewQuery.data.inventory_ini}
                    </pre>
                  </div>

                  <div className="aaiop-card overflow-hidden">
                    <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5 text-xs font-semibold">
                      <span>OS-Conditional Playbook (playbook.yml)</span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => copyText("pb", previewQuery.data.playbook_yaml)}
                          className="aaiop-btn-secondary h-7 px-2 text-[11px]"
                        >
                          {copiedKey === "pb" ? <Check className="h-3 w-3 text-emerald-600" /> : <ClipboardCopy className="h-3 w-3" />}
                          <span>{copiedKey === "pb" ? "Copied" : "Copy"}</span>
                        </button>
                        <button
                          onClick={() => downloadFile("playbook.yml", previewQuery.data.playbook_yaml)}
                          className="aaiop-btn-secondary h-7 px-2 text-[11px]"
                        >
                          <Download className="h-3 w-3" />
                          <span>.yml</span>
                        </button>
                      </div>
                    </div>
                    <pre className="max-h-96 overflow-auto bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-sky-300">
                      {previewQuery.data.playbook_yaml}
                    </pre>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "jobs" && (
          <div className="space-y-4">
            <div className="aaiop-card overflow-hidden">
              <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-semibold">
                Ansible Provisioning Execution History ({jobsPage.totalItems})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-2">Job Name</th>
                      <th className="px-4 py-2">Mode / Forks</th>
                      <th className="px-4 py-2">Targets</th>
                      <th className="px-4 py-2">Play Recap</th>
                      <th className="px-4 py-2">Duration</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2 text-right">Logs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {jobsPage.pagedItems.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          No Ansible execution runs yet. Select servers & tools and click Install (1-Click).
                        </td>
                      </tr>
                    ) : (
                      jobsPage.pagedItems.map((job) => (
                        <tr
                          key={job.id}
                          onClick={() => {
                            setSelectedJob(job);
                            setSelectedHostResult(job.host_results[0] || null);
                          }}
                          className={`aaiop-row-hover cursor-pointer ${activeJob?.id === job.id ? "bg-[var(--accent-soft)]/50" : ""}`}
                        >
                          <td className="px-4 py-2.5">
                            <div className="font-semibold">{job.job_name}</div>
                            <div className="text-[10px] text-[var(--text-muted)]">{new Date(job.started_at).toLocaleString()} • {job.triggered_by}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            {job.execution_mode} (f={job.forks})
                          </td>
                          <td className="px-4 py-2.5 tabular-nums">{job.total_hosts} hosts</td>
                          <td className="px-4 py-2.5 text-[11px] tabular-nums">
                            <span className="text-emerald-600 font-semibold">ok={job.succeeded_hosts}</span>{" "}
                            • <span className="text-amber-600 font-semibold">changed={job.changed_hosts}</span>{" "}
                            • <span className="text-rose-600 font-semibold">failed={job.failed_hosts}</span>
                          </td>
                          <td className="px-4 py-2.5 tabular-nums">{job.duration_seconds}s</td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={job.status === "completed" ? "Completed" : job.status === "failed" ? "Failed" : "Warning"} />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <span className="aaiop-link inline-flex items-center gap-1 text-[11px]">
                              <Eye className="h-3.5 w-3.5" /> Inspect
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={jobsPage.page}
                pageSize={jobsPage.pageSize}
                totalItems={jobsPage.totalItems}
                totalPages={jobsPage.totalPages}
                onPageChange={jobsPage.setPage}
                onPageSizeChange={jobsPage.setPageSize}
              />
            </div>

            {activeJob && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="aaiop-card overflow-hidden">
                  <div className="border-b border-[var(--border-hairline)] px-4 py-2.5 text-xs font-semibold">
                    Per-Host Results ({activeJob.host_results.length})
                  </div>
                  <div className="max-h-80 divide-y divide-[var(--border-hairline)] overflow-y-auto text-xs">
                    {activeJob.host_results.map((hr) => {
                      const active = (selectedHostResult?.host_id || activeJob.host_results[0]?.host_id) === hr.host_id;
                      return (
                        <button
                          key={hr.host_id}
                          type="button"
                          onClick={() => setSelectedHostResult(hr)}
                          className={`flex w-full items-center justify-between px-4 py-2.5 text-left transition-colors ${
                            active ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          <div>
                            <div className="font-semibold">{hr.hostname}</div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              {hr.os_label} • {hr.protocol.toUpperCase()} • {hr.duration_ms}ms
                            </div>
                          </div>
                          <StatusBadge status={hr.status === "changed" || hr.status === "ok" ? "Healthy" : "Failed"} />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="aaiop-card overflow-hidden lg:col-span-2">
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5 text-xs font-semibold">
                    <span>
                      Ansible Task Output: {(selectedHostResult || activeJob.host_results[0])?.hostname || "—"}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {(selectedHostResult || activeJob.host_results[0])?.os_label}
                    </span>
                  </div>
                  <pre className="max-h-80 overflow-auto bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-emerald-300">
                    {((selectedHostResult || activeJob.host_results[0])?.stdout_lines || []).join("\n")}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </TabContentTransition>

      {/* Register Host Modal */}
      {showAddHost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowAddHost(false)}>
          <div className="aaiop-card w-full max-w-md p-5 text-xs shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Register Linux / Windows Target Server</span>
              <button onClick={() => setShowAddHost(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium">Hostname</label>
                  <input
                    value={hostForm.hostname}
                    onChange={(e) => setHostForm({ ...hostForm, hostname: e.target.value })}
                    placeholder="vm-app-node-09"
                    className="aaiop-input h-8 w-full px-2.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">Private / Mgmt IP</label>
                  <input
                    value={hostForm.ip_address}
                    onChange={(e) => setHostForm({ ...hostForm, ip_address: e.target.value })}
                    placeholder="10.10.2.50"
                    className="aaiop-input h-8 w-full px-2.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium">OS Family</label>
                  <select
                    value={hostForm.os_family}
                    onChange={(e) => {
                      const fam = e.target.value as "linux" | "windows";
                      setHostForm({
                        ...hostForm,
                        os_family: fam,
                        os_distribution: fam === "windows" ? "Windows Server" : "Ubuntu",
                        os_version: fam === "windows" ? "2022" : "22.04",
                        ansible_user: fam === "windows" ? "azureadmin" : "azureuser",
                      });
                    }}
                    className="aaiop-input h-8 w-full px-2"
                  >
                    <option value="linux">Linux (SSH)</option>
                    <option value="windows">Windows (WinRM)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium">Distribution</label>
                  <select
                    value={hostForm.os_distribution}
                    onChange={(e) => setHostForm({ ...hostForm, os_distribution: e.target.value })}
                    className="aaiop-input h-8 w-full px-2"
                  >
                    {hostForm.os_family === "windows" ? (
                      <option value="Windows Server">Windows Server</option>
                    ) : (
                      <>
                        <option value="Ubuntu">Ubuntu</option>
                        <option value="RHEL">RHEL</option>
                        <option value="Debian">Debian</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium">OS Version</label>
                  <input
                    value={hostForm.os_version}
                    onChange={(e) => setHostForm({ ...hostForm, os_version: e.target.value })}
                    placeholder={hostForm.os_family === "windows" ? "2022 / 2019" : "22.04 / 24.04 / 9.4"}
                    className="aaiop-input h-8 w-full px-2.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium">SSH / WinRM User</label>
                  <input
                    value={hostForm.ansible_user}
                    onChange={(e) => setHostForm({ ...hostForm, ansible_user: e.target.value })}
                    className="aaiop-input h-8 w-full px-2.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">Region</label>
                  <input
                    value={hostForm.location}
                    onChange={(e) => setHostForm({ ...hostForm, location: e.target.value })}
                    className="aaiop-input h-8 w-full px-2.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">Environment</label>
                  <select
                    value={hostForm.environment}
                    onChange={(e) => setHostForm({ ...hostForm, environment: e.target.value })}
                    className="aaiop-input h-8 w-full px-2"
                  >
                    <option value="production">production</option>
                    <option value="staging">staging</option>
                    <option value="development">development</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowAddHost(false)} className="aaiop-btn-secondary h-8">Cancel</button>
              <button onClick={handleRegisterHost} className="aaiop-btn-primary h-8">Add to Fleet</button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk CSV Server List Upload Modal */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]" onClick={() => setShowCsvModal(false)}>
          <div className="aaiop-card flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden text-xs shadow-2xl animate-tab-enter" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold">Upload Server List (CSV) — Linux & Windows Fleet</h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Bulk-import any N servers with OS family, distro & version so Ansible provisions them in one click.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={handleDownloadCsvTemplate} className="aaiop-btn-secondary h-7.5 px-2.5 text-[11px]">
                  <Download className="h-3.5 w-3.5" />
                  <span>Download Sample CSV</span>
                </button>
                <button onClick={() => setShowCsvModal(false)} className="rounded-lg p-1.5 hover:bg-[var(--bg-subtle)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
              {/* File Drop / Picker */}
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleCsvFileSelect(e.dataTransfer.files?.[0]);
                }}
                className="aaiop-banner-gradient flex cursor-pointer flex-col items-center justify-center gap-1.5 border-dashed p-5 text-center transition-opacity hover:opacity-90"
              >
                <Upload className="h-5 w-5 text-[var(--accent-primary)]" />
                <div className="font-semibold text-[var(--text-primary)]">
                  {csvFileName ? `Selected: ${csvFileName}` : "Drop your .csv file here or click to browse"}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Required columns: <code>hostname, ip_address</code> • Optional: <code>os_family, os_distribution, os_version, port, ansible_user, resource_group, location, environment</code>
                </div>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => handleCsvFileSelect(e.target.files?.[0])}
                />
              </label>

              {/* Paste / Edit CSV Content */}
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
                  <span>CSV Content Preview / Direct Paste</span>
                  <span>{parsedCsvPreview.rows.length} data rows detected</span>
                </div>
                <textarea
                  rows={5}
                  value={csvContent}
                  onChange={(e) => {
                    setCsvResult(null);
                    setCsvContent(e.target.value);
                  }}
                  placeholder={`hostname,ip_address,os_family,os_distribution,os_version,ansible_user\nsrv-app-01,10.10.2.51,linux,Ubuntu,22.04,azureuser\nsrv-win-01,10.10.3.60,windows,Windows Server,2022,azureadmin`}
                  className="aaiop-input w-full p-2.5 font-mono text-[11px]"
                />
              </div>

              {/* Parsed Table Preview */}
              {parsedCsvPreview.headers.length > 0 && parsedCsvPreview.rows.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)]">
                  <div className="bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] font-semibold">
                    Parsed Preview (showing first {Math.min(5, parsedCsvPreview.rows.length)} of {parsedCsvPreview.rows.length} rows)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-[var(--border-hairline)] text-[10px] uppercase text-[var(--text-muted)]">
                        <tr>
                          {parsedCsvPreview.headers.slice(0, 7).map((h, i) => (
                            <th key={i} className="px-3 py-1.5">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {parsedCsvPreview.rows.slice(0, 5).map((r, rIdx) => (
                          <tr key={rIdx}>
                            {parsedCsvPreview.headers.slice(0, 7).map((_, cIdx) => (
                              <td key={cIdx} className="px-3 py-1.5 font-mono">{r[cIdx] || "—"}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Import Options */}
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={csvUpdateExisting}
                    onChange={(e) => setCsvUpdateExisting(e.target.checked)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>Update existing servers if hostname matches</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={csvAutoSelect}
                    onChange={(e) => setCsvAutoSelect(e.target.checked)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>Auto-select uploaded servers for 1-click installation</span>
                </label>
              </div>

              {/* Result Feedback */}
              {csvResult && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50/75 p-3 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <div className="font-semibold">
                    CSV Import Complete: {csvResult.created_count} created • {csvResult.updated_count} updated • {csvResult.skipped_count} skipped • {csvResult.error_count} errors
                  </div>
                  {csvResult.errors.length > 0 && (
                    <ul className="mt-1.5 list-disc pl-4 text-[11px] text-rose-700 dark:text-rose-300">
                      {csvResult.errors.slice(0, 5).map((e, i) => (
                        <li key={i}>Row {e.row} ({e.hostname || "no hostname"}): {e.reason}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3">
              <button type="button" onClick={() => setShowCsvModal(false)} className="aaiop-btn-secondary h-8">
                {csvResult ? "Done" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={importingCsv || !csvContent.trim()}
                onClick={handleImportCsv}
                className="aaiop-btn-primary h-8 disabled:opacity-50"
              >
                {importingCsv ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>{importingCsv ? "Importing..." : `Import ${parsedCsvPreview.rows.length || ""} Servers`}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
