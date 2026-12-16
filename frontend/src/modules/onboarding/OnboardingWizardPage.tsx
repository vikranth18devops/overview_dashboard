import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  Loader2,
  Play,
  Rocket,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import { PageHeader, StatusBadge } from "../../components/ui/Primitives";
import { PaginationBar, usePagination } from "../../components/ui/Pagination";
import type { AzureResource, AzureResourceGroup, AzureSubscription, MappingSuggestion } from "../../types";

const STEPS = [
  "1. Subscription & Resource Group",
  "2. Discovery & Classification",
  "3. ARM Analysis",
  "4. Resource Mapping",
  "5. Complete",
];

interface DiscoveryJobResponse {
  id: string;
  status: string;
  total_resources: number;
  discovered_resources: number;
  analysed_resources: number;
  failed_resources: number;
  category_breakdown: Record<string, number>;
  duration_seconds: number;
  completed_at?: string;
  is_demo: boolean;
}

function deriveAppFromResourceGroups(rgs: string[]): { name: string; code: string } {
  if (rgs.length === 0) return { name: "", code: "" };
  const primary = rgs[0].replace(/^rg-/i, "");
  const code = `${primary.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}-${Date.now().toString().slice(-3)}`;
  const words = primary
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return {
    name: `${words.join(" ")} Application`,
    code,
  };
}

export function OnboardingWizardPage() {
  const { tenantId } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showMeta, setShowMeta] = useState(false);

  // Optional Application Info (auto-derived from selected Resource Group if left blank)
  const [appInfo, setAppInfo] = useState({
    name: "",
    app_code: "",
    description: "",
    business_owner: "Cloud Platform Owner",
    technical_owner: "Principal Azure Architect",
    support_team: "Platform SRE",
    environment: "production",
    business_criticality: "Mission Critical",
    business_unit: "Digital Engineering",
    application_url: "",
    sla_target: 99.95,
    tagsText: "source=onboarding-wizard",
    discovery_interval_minutes: 30,
    periodic_discovery_enabled: true,
  });

  // Subscription & Resource Group selection
  const [subSearch, setSubSearch] = useState("");
  const [selectedSubs, setSelectedSubs] = useState<string[]>([]);
  const [rgSearch, setRgSearch] = useState("");
  const [selectedRgs, setSelectedRgs] = useState<string[]>([]);
  const [subDropdownOpen, setSubDropdownOpen] = useState(false);
  const [rgDropdownOpen, setRgDropdownOpen] = useState(false);

  // Discovery, Classification, ARM Analysis & Mapping
  const [fetching, setFetching] = useState(false);
  const [quickCompleting, setQuickCompleting] = useState(false);
  const [discoveryJob, setDiscoveryJob] = useState<DiscoveryJobResponse | null>(null);
  const [discoveredResources, setDiscoveredResources] = useState<AzureResource[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [inspectedResource, setInspectedResource] = useState<{
    resource: AzureResource;
    configuration: Record<string, unknown>;
  } | null>(null);

  const [mappings, setMappings] = useState<MappingSuggestion[]>([]);
  const [componentTypes, setComponentTypes] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const filteredDiscovered = useMemo(
    () => discoveredResources.filter((r) => categoryFilter === "ALL" || r.category === categoryFilter),
    [discoveredResources, categoryFilter]
  );
  const discoveredPage = usePagination(filteredDiscovered, 8);
  const mappingsPage = usePagination(mappings, 8);

  const subsQuery = useQuery({
    queryKey: ["wizard-subs", tenantId],
    queryFn: () => api.get<{ items: AzureSubscription[] }>("/azure/subscriptions?enabled_only=true"),
  });

  const rgsQuery = useQuery({
    queryKey: ["wizard-rgs", tenantId, selectedSubs.join(",")],
    queryFn: () =>
      api.get<{ items: AzureResourceGroup[] }>(
        `/azure/resource-groups?enabled_only=true&subscription_ids=${encodeURIComponent(selectedSubs.join(","))}`
      ),
    enabled: selectedSubs.length > 0,
  });

  const filteredSubs = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    if (!q) return [];
    return (subsQuery.data?.items || []).filter(
      (s) => s.display_name.toLowerCase().includes(q) || s.subscription_id.toLowerCase().includes(q)
    );
  }, [subsQuery.data, subSearch]);

  const filteredRgs = useMemo(() => {
    if (selectedSubs.length === 0) return [];
    const q = rgSearch.trim().toLowerCase();
    const items = rgsQuery.data?.items || [];
    if (!q) return items;
    return items.filter(
      (g) => g.name.toLowerCase().includes(q) || g.location.toLowerCase().includes(q)
    );
  }, [rgsQuery.data, rgSearch, selectedSubs.length]);

  const toggleSub = (id: string) => {
    setSelectedSubs((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length === 0) {
        setSelectedRgs([]);
      }
      return next;
    });
  };

  const toggleRg = (name: string) => {
    setSelectedRgs((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const resolveEffectiveAppMeta = () => {
    const derived = deriveAppFromResourceGroups(selectedRgs);
    return {
      name: appInfo.name.trim() || derived.name,
      app_code: appInfo.app_code.trim() || derived.code,
    };
  };

  const runFetchDiscoveryAndMappings = async () => {
    const effective = resolveEffectiveAppMeta();
    const job = await api.post<DiscoveryJobResponse>("/discovery/start", {
      subscription_ids: selectedSubs,
      resource_groups: selectedRgs,
    });
    setDiscoveryJob(job);

    const details = await api.get<{ items: AzureResource[] }>(`/discovery/${job.id}/resources`);
    setDiscoveredResources(details.items);

    const mapRes = await api.post<{ component_types: string[]; items: MappingSuggestion[] }>("/mapping/preview", {
      app_code: effective.app_code,
      name: effective.name,
      subscription_ids: selectedSubs,
      resource_groups: selectedRgs,
    });
    setComponentTypes(mapRes.component_types);
    const autoApproved = mapRes.items.map((m) => ({
      ...m,
      mapping_status: m.mapping_status === "excluded" ? ("excluded" as const) : ("approved" as const),
    }));
    setMappings(autoApproved);
    return { effective, autoApproved };
  };

  // Streamlined 1: Fetch data and advance to inspect/review tabs
  const handleFetchAndReview = async () => {
    setError(null);
    setFetching(true);
    try {
      await runFetchDiscoveryAndMappings();
      setStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discovery failed");
    } finally {
      setFetching(false);
    }
  };

  // Streamlined 2: Select Subscription + Resource Group -> Fetch Data & Complete Immediately
  const handleFetchAndComplete = async () => {
    setError(null);
    setQuickCompleting(true);
    try {
      const { effective, autoApproved } = await runFetchDiscoveryAndMappings();
      await submitOnboarding(effective.name, effective.app_code, autoApproved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch and complete onboarding");
      setQuickCompleting(false);
    }
  };

  const handleInspectResource = async (resId: string) => {
    try {
      const detail = await api.get<{ resource: AzureResource; configuration: Record<string, unknown> }>(
        `/azure/resources/${resId}/configuration`
      );
      setInspectedResource(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load resource configuration");
    }
  };

  const updateMappingRow = (idx: number, patch: Partial<MappingSuggestion>) => {
    setMappings((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  };

  const submitOnboarding = async (nameOverride?: string, codeOverride?: string, mappingsOverride?: MappingSuggestion[]) => {
    const effective = resolveEffectiveAppMeta();
    const finalName = nameOverride || effective.name;
    const finalCode = codeOverride || effective.app_code;
    const finalMappings = (mappingsOverride || mappings).filter(
      (m) => m.mapping_status !== "excluded" && m.mapping_status !== "rejected"
    );

    const parsedTags: Record<string, string> = {};
    appInfo.tagsText.split(",").forEach((pair) => {
      const [k, v] = pair.split("=").map((s) => s.trim());
      if (k && v) parsedTags[k] = v;
    });

    const res = await api.post<{ application: { id: string }; dashboard_id: string }>("/applications", {
      app_code: finalCode,
      name: finalName,
      description: appInfo.description || `Auto-onboarded from resource group(s): ${selectedRgs.join(", ")}`,
      business_owner: appInfo.business_owner,
      technical_owner: appInfo.technical_owner,
      support_team: appInfo.support_team,
      environment: appInfo.environment,
      business_criticality: appInfo.business_criticality,
      business_unit: appInfo.business_unit,
      application_url: appInfo.application_url,
      sla_target: Number(appInfo.sla_target),
      tags: parsedTags,
      subscription_ids: selectedSubs,
      resource_groups: selectedRgs,
      discovery_interval_minutes: Number(appInfo.discovery_interval_minutes),
      periodic_discovery_enabled: appInfo.periodic_discovery_enabled,
      mappings: finalMappings,
    });
    await queryClient.invalidateQueries();
    navigate(`/dashboards/${res.dashboard_id}?appId=${res.application.id}`);
  };

  const handleCompleteOnboarding = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await submitOnboarding();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete onboarding");
      setSubmitting(false);
    }
  };

  const effectivePreview = resolveEffectiveAppMeta();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Application Onboarding Wizard"
        subtitle="Select your Azure Subscription and Resource Group(s) to automatically fetch resources, map components, and generate a dedicated Grafana-style dashboard."
      />

      {/* Stepper */}
      <div className="aaiop-card overflow-x-auto p-3">
        <div className="flex min-w-[680px] items-center justify-between gap-2">
          {STEPS.map((label, idx) => {
            const active = idx === step;
            const done = idx < step;
            return (
              <button
                key={label}
                onClick={() => (idx <= step || discoveryJob !== null) && setStep(idx)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-sky-600 text-white"
                    : done
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {done && <Check className="h-3.5 w-3.5" />}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="aaiop-card p-5">
        {step === 0 && (
          <div className="space-y-5">
            {/* Subscription Search / Type & Select */}
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold">1. Search or Type Azure Subscription Name / ID</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Type a subscription name or ID to filter and select ({selectedSubs.length} selected).
                </p>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  value={subSearch}
                  onFocus={() => subSearch.trim() && setSubDropdownOpen(true)}
                  onChange={(e) => {
                    setSubSearch(e.target.value);
                    setSubDropdownOpen(e.target.value.trim().length > 0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && filteredSubs.length > 0) {
                      e.preventDefault();
                      const first = filteredSubs[0];
                      if (!selectedSubs.includes(first.subscription_id)) {
                        toggleSub(first.subscription_id);
                      }
                      setSubSearch("");
                      setSubDropdownOpen(false);
                    }
                  }}
                  placeholder="Type subscription name or subscription ID (results appear as you type)..."
                  className="aaiop-input h-9 w-full pl-9 pr-3 text-xs"
                />
                {subDropdownOpen && subSearch.trim().length > 0 && (
                  <div className="aaiop-card absolute z-30 mt-1 max-h-52 w-full overflow-y-auto p-1 shadow-lg">
                    {filteredSubs.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-[var(--text-muted)]">
                        No enabled subscriptions match "{subSearch.trim()}"
                      </div>
                    ) : (
                      filteredSubs.map((sub) => {
                        const selected = selectedSubs.includes(sub.subscription_id);
                        return (
                          <button
                            key={sub.subscription_id}
                            type="button"
                            onClick={() => {
                              toggleSub(sub.subscription_id);
                              setSubSearch("");
                              setSubDropdownOpen(false);
                            }}
                            className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)] ${
                              selected ? "bg-sky-50 dark:bg-sky-950/40" : ""
                            }`}
                          >
                            <div>
                              <div className="font-semibold">{sub.display_name}</div>
                              <div className="font-mono text-[10px] text-[var(--text-muted)]">{sub.subscription_id}</div>
                            </div>
                            <StatusBadge status={selected ? "Approved" : sub.state} />
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Selected Subscription Chips */}
              {selectedSubs.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedSubs.map((sid) => {
                    const subObj = (subsQuery.data?.items || []).find((s) => s.subscription_id === sid);
                    return (
                      <span
                        key={sid}
                        className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-xs font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200"
                      >
                        <span>{subObj ? `${subObj.display_name} (${sid.slice(0, 8)}…)` : sid}</span>
                        <button type="button" onClick={() => toggleSub(sid)} className="hover:text-rose-600">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              {/* Matching Subscriptions appear ONLY when user types */}
              {subSearch.trim().length > 0 && filteredSubs.length > 0 && (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {filteredSubs.map((sub) => {
                    const selected = selectedSubs.includes(sub.subscription_id);
                    return (
                      <div
                        key={sub.subscription_id}
                        onClick={() => {
                          toggleSub(sub.subscription_id);
                          setSubSearch("");
                          setSubDropdownOpen(false);
                        }}
                        className={`cursor-pointer rounded-lg border p-3 transition-colors ${
                          selected
                            ? "border-sky-500 bg-sky-50/70 dark:bg-sky-950/30"
                            : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 text-xs font-semibold">
                              <input type="checkbox" checked={selected} readOnly className="h-3.5 w-3.5 accent-sky-600" />
                              <span>{sub.display_name}</span>
                            </div>
                            <div className="mt-1 pl-5 font-mono text-[11px] text-[var(--text-muted)]">{sub.subscription_id}</div>
                          </div>
                          <StatusBadge status={sub.state} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Resource Group Search / Type & Select */}
            <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
              <div>
                <h2 className="text-sm font-semibold">2. Search or Type Resource Group Name</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Type a resource group name and press Enter or pick from suggestions ({selectedRgs.length} selected).
                </p>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  value={rgSearch}
                  disabled={selectedSubs.length === 0}
                  onFocus={() => setRgDropdownOpen(true)}
                  onChange={(e) => {
                    setRgSearch(e.target.value);
                    setRgDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && rgSearch.trim()) {
                      e.preventDefault();
                      const match = filteredRgs[0]?.name || rgSearch.trim();
                      if (!selectedRgs.includes(match)) {
                        toggleRg(match);
                      }
                      setRgSearch("");
                      setRgDropdownOpen(false);
                    }
                  }}
                  placeholder={
                    selectedSubs.length === 0
                      ? "Select a subscription first..."
                      : "Type resource group name (e.g. rg-checkout-prod-eus) and press Enter..."
                  }
                  className="aaiop-input h-9 w-full pl-9 pr-3 text-xs disabled:opacity-50"
                />
                {rgDropdownOpen && selectedSubs.length > 0 && (filteredRgs.length > 0 || rgSearch.trim().length > 0) && (
                  <div className="aaiop-card absolute z-30 mt-1 max-h-52 w-full overflow-y-auto p-1 shadow-lg">
                    {filteredRgs.map((rg) => {
                      const selected = selectedRgs.includes(rg.name);
                      return (
                        <button
                          key={rg.id}
                          type="button"
                          onClick={() => {
                            toggleRg(rg.name);
                            setRgSearch("");
                            setRgDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)] ${
                            selected ? "bg-sky-50 dark:bg-sky-950/40" : ""
                          }`}
                        >
                          <div>
                            <div className="font-semibold">{rg.name}</div>
                            <div className="text-[10px] text-[var(--text-muted)]">{rg.location} • {rg.resource_count} resources</div>
                          </div>
                          {selected && <Check className="h-3.5 w-3.5 text-sky-600" />}
                        </button>
                      );
                    })}
                    {rgSearch.trim() && !filteredRgs.some((g) => g.name.toLowerCase() === rgSearch.trim().toLowerCase()) && (
                      <button
                        type="button"
                        onClick={() => {
                          toggleRg(rgSearch.trim());
                          setRgSearch("");
                          setRgDropdownOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-sky-600 hover:bg-[var(--bg-subtle)]"
                      >
                        <span>Use typed resource group: <strong>{rgSearch.trim()}</strong></span>
                        <span>Press Enter</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {selectedRgs.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedRgs.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-1 text-xs font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200"
                    >
                      {name}
                      <button type="button" onClick={() => toggleRg(name)} className="hover:text-rose-600">
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {selectedSubs.length === 0 ? (
                <div className="rounded-lg bg-[var(--bg-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                  Select at least one subscription above to load its resource groups.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
                  {filteredRgs.map((rg) => {
                    const selected = selectedRgs.includes(rg.name);
                    return (
                      <div
                        key={rg.id}
                        onClick={() => toggleRg(rg.name)}
                        className={`cursor-pointer rounded-lg border p-3 transition-colors ${
                          selected
                            ? "border-sky-500 bg-sky-50/70 dark:bg-sky-950/30"
                            : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold">{rg.name}</div>
                            <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                              {rg.location} • {rg.resource_count} resources
                            </div>
                          </div>
                          <input type="checkbox" checked={selected} readOnly className="h-4 w-4 shrink-0 accent-sky-600" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Optional Metadata Toggle */}
            <div className="border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setShowMeta((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 hover:underline"
              >
                {showMeta ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                Optional: Customize Application Name, Owners & SLA (auto-filled from Resource Group if omitted)
              </button>

              {showMeta && (
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium">Application Name</label>
                    <input
                      value={appInfo.name}
                      onChange={(e) => setAppInfo({ ...appInfo, name: e.target.value })}
                      placeholder={effectivePreview.name || "Auto-generated from RG"}
                      className="aaiop-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Application ID / Code</label>
                    <input
                      value={appInfo.app_code}
                      onChange={(e) => setAppInfo({ ...appInfo, app_code: e.target.value })}
                      placeholder={effectivePreview.app_code || "Auto-generated from RG"}
                      className="aaiop-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Environment</label>
                    <select
                      value={appInfo.environment}
                      onChange={(e) => setAppInfo({ ...appInfo, environment: e.target.value })}
                      className="aaiop-input h-8 w-full px-2 text-xs"
                    >
                      <option value="production">Production</option>
                      <option value="staging">Staging</option>
                      <option value="development">Development</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Business Owner</label>
                    <input
                      value={appInfo.business_owner}
                      onChange={(e) => setAppInfo({ ...appInfo, business_owner: e.target.value })}
                      className="aaiop-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Technical Owner</label>
                    <input
                      value={appInfo.technical_owner}
                      onChange={(e) => setAppInfo({ ...appInfo, technical_owner: e.target.value })}
                      className="aaiop-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">SLA Target (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={appInfo.sla_target}
                      onChange={(e) => setAppInfo({ ...appInfo, sla_target: Number(e.target.value) })}
                      className="aaiop-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Action Bar right on Step 0 */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--bg-subtle)] p-3.5 text-xs">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  {selectedRgs.length > 0
                    ? `Ready to fetch data for: ${effectivePreview.name}`
                    : "Select at least one Subscription and Resource Group to continue"}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Automatically discovers Azure resources, classifies components, extracts ARM dependencies, and builds your dashboard.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleFetchAndReview}
                  disabled={selectedSubs.length === 0 || selectedRgs.length === 0 || fetching || quickCompleting}
                  className="aaiop-card inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold hover:bg-[var(--bg-surface)] disabled:opacity-40"
                >
                  {fetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 text-sky-600" />}
                  {fetching ? "Fetching Data..." : "Fetch Data & Review"}
                </button>
                <button
                  onClick={handleFetchAndComplete}
                  disabled={selectedSubs.length === 0 || selectedRgs.length === 0 || fetching || quickCompleting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-40"
                >
                  {quickCompleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                  {quickCompleting ? "Fetching & Completing..." : "Fetch & Complete Onboarding"}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">2. Discovered & Classified Resources</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Fetched {discoveredResources.length} resources in {discoveryJob?.duration_seconds ?? 0}s across {selectedRgs.join(", ")}.
                </p>
              </div>
              <button
                onClick={handleCompleteOnboarding}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
              >
                <Rocket className="h-3.5 w-3.5" />
                Complete & Generate Dashboard
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {["ALL", ...Object.keys(discoveryJob?.category_breakdown || {})].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${
                    categoryFilter === cat
                      ? "border-sky-500 bg-sky-600 text-white"
                      : "border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {cat} {cat !== "ALL" ? `(${discoveryJob?.category_breakdown[cat] ?? 0})` : `(${discoveredResources.length})`}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-3 py-2">Resource Name</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Resource Group</th>
                    <th className="px-3 py-2">Location</th>
                    <th className="px-3 py-2">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {discoveredPage.pagedItems.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 font-semibold">{r.name}</td>
                        <td className="px-3 py-2">{r.category}</td>
                        <td className="px-3 py-2 text-[var(--text-muted)]">{r.resource_type}</td>
                        <td className="px-3 py-2">{r.resource_group}</td>
                        <td className="px-3 py-2">{r.location}</td>
                        <td className="px-3 py-2"><StatusBadge status={r.provisioning_state} /></td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <PaginationBar
                page={discoveredPage.page}
                pageSize={discoveredPage.pageSize}
                totalItems={discoveredPage.totalItems}
                totalPages={discoveredPage.totalPages}
                onPageChange={discoveredPage.setPage}
                onPageSizeChange={discoveredPage.setPageSize}
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-sm font-semibold">3. ARM Resource Configuration & Telemetry Readiness</h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="space-y-2 lg:col-span-2">
                {discoveredResources.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] p-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold">{r.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {r.category} • {r.resource_type} • Monitoring:{" "}
                        <span className={r.monitoring_configured ? "text-emerald-600" : "text-amber-600"}>
                          {r.monitoring_configured ? "Configured" : "Not Configured"}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => handleInspectResource(r.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Inspect ARM
                    </button>
                  </div>
                ))}
              </div>
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 p-3.5 text-xs">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold">Configuration Inspector</span>
                  {inspectedResource && (
                    <button onClick={() => setInspectedResource(null)}>
                      <X className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    </button>
                  )}
                </div>
                {!inspectedResource ? (
                  <div className="py-10 text-center text-[var(--text-muted)]">
                    Click "Inspect ARM" on any resource to view its configuration and supported metrics.
                  </div>
                ) : (
                  <pre className="max-h-72 overflow-auto rounded bg-[var(--bg-surface)] p-2 text-[11px]">
                    {JSON.stringify(inspectedResource.configuration, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">4. Intelligent Application Resource Mapping</h2>
                <p className="text-xs text-[var(--text-muted)]">Adjust component types, shared flags, or exclusions before completing.</p>
              </div>
              <button
                onClick={runFetchDiscoveryAndMappings}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-subtle)]"
              >
                <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                Refresh Mappings
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-3 py-2">Resource</th>
                    <th className="px-3 py-2">Component</th>
                    <th className="px-3 py-2">Shared</th>
                    <th className="px-3 py-2">Confidence & Evidence</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {mappingsPage.pagedItems.map((m) => {
                    const idx = mappings.findIndex((x) => x.resource_id === m.resource_id);
                    return (
                    <tr key={m.resource_id}>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{m.resource_name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{m.resource_type}</div>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={m.component_type}
                          onChange={(e) => updateMappingRow(idx, { component_type: e.target.value })}
                          className="aaiop-input h-7 px-2 text-xs"
                        >
                          {componentTypes.map((ct) => (
                            <option key={ct} value={ct}>{ct}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={m.is_shared}
                          onChange={(e) => updateMappingRow(idx, { is_shared: e.target.checked })}
                          className="accent-sky-600"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-sky-600 tabular-nums">{Math.round(m.confidence_score * 100)}%</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{m.evidence[0]}</div>
                      </td>
                      <td className="px-3 py-2"><StatusBadge status={m.mapping_status} /></td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => updateMappingRow(idx, { mapping_status: "approved" })}
                            className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          >
                            <CheckCircle2 className="h-3 w-3" /> Include
                          </button>
                          <button
                            onClick={() => updateMappingRow(idx, { mapping_status: "excluded" })}
                            className="rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          >
                            Exclude
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
              <PaginationBar
                page={mappingsPage.page}
                pageSize={mappingsPage.pageSize}
                totalItems={mappingsPage.totalItems}
                totalPages={mappingsPage.totalPages}
                onPageChange={mappingsPage.setPage}
                onPageSizeChange={mappingsPage.setPageSize}
              />
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-sm font-semibold">5. Complete Onboarding & Generate Dashboard</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
              <div className="rounded-lg bg-[var(--bg-subtle)] p-4">
                <div className="font-semibold">Application</div>
                <div className="mt-2 space-y-1">
                  <div>Name: <strong>{effectivePreview.name}</strong></div>
                  <div>Code: <strong>{effectivePreview.app_code}</strong></div>
                  <div>Environment: <strong>{appInfo.environment}</strong></div>
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-subtle)] p-4">
                <div className="font-semibold">Azure Scope</div>
                <div className="mt-2 space-y-1">
                  <div>Subscriptions: <strong>{selectedSubs.length}</strong></div>
                  <div>Resource Groups: <strong>{selectedRgs.join(", ")}</strong></div>
                  <div>Mapped Resources: <strong>{mappings.filter((m) => m.mapping_status === "approved").length}</strong></div>
                </div>
              </div>
              <div className="rounded-lg bg-sky-50 p-4 dark:bg-sky-950/30">
                <div className="font-semibold text-sky-700 dark:text-sky-300">Auto-Generated Outputs</div>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-sky-900 dark:text-sky-200">
                  <li>Portfolio entry & component mappings</li>
                  <li>Architecture topology graph</li>
                  <li>Dedicated Grafana-style dashboard</li>
                </ul>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                onClick={handleCompleteOnboarding}
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
                {submitting ? "Completing..." : "Complete Onboarding & Open Dashboard"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Step Footer */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
          className="aaiop-card inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" />
          Back
        </button>

        {step > 0 && step < STEPS.length - 1 && (
          <button
            onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
          >
            Next Step
            <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
