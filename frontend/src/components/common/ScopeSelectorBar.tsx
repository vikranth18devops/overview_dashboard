import React, { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Layers, MapPin, Radar } from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../contexts/AppContext";
import type { AzureResourceGroup, AzureSubscription } from "../../types";

export function ScopeSelectorBar({
  subscriptionId,
  resourceGroup,
  location,
  onSubscriptionChange,
  onResourceGroupChange,
  onLocationChange,
  extra,
  allowAll = false,
}: {
  subscriptionId: string;
  resourceGroup: string;
  location?: string;
  onSubscriptionChange: (subId: string) => void;
  onResourceGroupChange: (rgName: string) => void;
  onLocationChange?: (loc: string) => void;
  extra?: React.ReactNode;
  allowAll?: boolean;
}) {
  const { tenantId, selectedSubscription, selectedResourceGroup, selectedLocation, setSelectedLocation, locations: globalLocations } = useApp();
  const prevGlobalSub = useRef<string>(selectedSubscription);
  const prevGlobalRg = useRef<string>(selectedResourceGroup);
  const prevGlobalLoc = useRef<string>(selectedLocation);

  // Sync automatically when user selects Subscription, Resource Group, or Location globally in the Top Bar
  useEffect(() => {
    const subChanged = prevGlobalSub.current !== selectedSubscription;
    const rgChanged = prevGlobalRg.current !== selectedResourceGroup;
    const locChanged = prevGlobalLoc.current !== selectedLocation;
    prevGlobalSub.current = selectedSubscription;
    prevGlobalRg.current = selectedResourceGroup;
    prevGlobalLoc.current = selectedLocation;

    if (selectedSubscription !== "all" && selectedSubscription !== subscriptionId) {
      onSubscriptionChange(selectedSubscription);
    } else if (subChanged && selectedSubscription === "all" && allowAll && subscriptionId !== "") {
      onSubscriptionChange("");
    }

    if (selectedResourceGroup !== "all" && selectedResourceGroup !== resourceGroup) {
      onResourceGroupChange(selectedResourceGroup);
    } else if ((rgChanged || subChanged) && selectedResourceGroup === "all" && allowAll && resourceGroup !== "") {
      onResourceGroupChange("");
    }

    if (onLocationChange) {
      if (selectedLocation !== "all" && selectedLocation !== (location || "")) {
        onLocationChange(selectedLocation);
      } else if (locChanged && selectedLocation === "all" && (location || "") !== "") {
        onLocationChange("");
      }
    }
  }, [selectedSubscription, selectedResourceGroup, selectedLocation, allowAll]);

  const subsQuery = useQuery({
    queryKey: ["scope-subs", tenantId],
    queryFn: () => api.get<{ items: AzureSubscription[] }>("/azure/subscriptions?enabled_only=true"),
  });

  const rgsQuery = useQuery({
    queryKey: ["scope-rgs", tenantId, subscriptionId],
    queryFn: () =>
      api.get<{ items: AzureResourceGroup[] }>(
        `/azure/resource-groups?enabled_only=true${subscriptionId ? `&subscription_ids=${encodeURIComponent(subscriptionId)}` : ""}`
      ),
    enabled: Boolean(subscriptionId) || allowAll,
  });

  const availableLocations = Array.from(
    new Set((rgsQuery.data?.items || []).map((g) => g.location).filter(Boolean).concat(globalLocations))
  ).sort();

  const effectiveLocation = location !== undefined ? location : selectedLocation === "all" ? "" : selectedLocation;

  return (
    <div className="aaiop-card flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
          <Layers className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <span>Azure Scope:</span>
        </div>

        <select
          aria-label="Select Azure Subscription"
          value={subscriptionId}
          onChange={(e) => {
            onSubscriptionChange(e.target.value);
            onResourceGroupChange("");
          }}
          className="aaiop-input h-8 min-w-[200px] px-2.5 text-xs"
        >
          <option value="">{allowAll ? "All Subscriptions (Overall)" : "Select Subscription..."}</option>
          {(subsQuery.data?.items || []).map((s) => (
            <option key={s.subscription_id} value={s.subscription_id}>
              {s.display_name}
            </option>
          ))}
        </select>

        <select
          aria-label="Select Resource Group"
          value={resourceGroup}
          disabled={!subscriptionId && !allowAll}
          onChange={(e) => onResourceGroupChange(e.target.value)}
          className="aaiop-input h-8 min-w-[200px] px-2.5 text-xs disabled:opacity-50"
        >
          <option value="">
            {allowAll
              ? subscriptionId
                ? "All Resource Groups"
                : "All Resource Groups (Overall)"
              : subscriptionId
              ? "Select Resource Group..."
              : "Select Subscription first..."}
          </option>
          {(rgsQuery.data?.items || []).map((rg) => (
            <option key={rg.id} value={rg.name}>
              {rg.name} ({rg.location})
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <select
            aria-label="Select Azure Location"
            value={effectiveLocation}
            onChange={(e) => {
              const nextLoc = e.target.value;
              if (onLocationChange) {
                onLocationChange(nextLoc);
              } else {
                setSelectedLocation(nextLoc || "all");
              }
            }}
            className="aaiop-input h-8 min-w-[145px] px-2.5 text-xs"
          >
            <option value="">All Locations ({availableLocations.length})</option>
            {availableLocations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </div>
      </div>

      {extra && <div className="flex items-center gap-2">{extra}</div>}
    </div>
  );
}

export function ScopeRequiredPrompt({ moduleName }: { moduleName: string }) {
  return (
    <div className="aaiop-card animate-fade-in flex flex-col items-center justify-center p-12 text-center">
      <div className="mb-3 rounded-full bg-[var(--accent-soft)] p-3 text-[var(--accent-primary)]">
        <Radar className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">
        Select Subscription & Resource Group to View {moduleName}
      </h3>
      <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">
        Choose an Azure Subscription and Resource Group in the top bar or above to load scoped metrics, logs, charts, and operational insights.
      </p>
    </div>
  );
}
