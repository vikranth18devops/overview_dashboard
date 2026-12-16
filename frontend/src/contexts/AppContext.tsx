import React, { createContext, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setApiContext } from "../services/api";
import type { AzureResourceGroup, AzureSubscription, TenantInfo, UserSession } from "../types";

interface MockDataSummary {
  enabled: boolean;
  demo_applications: number;
  demo_resources: number;
  demo_subscriptions: number;
}

export type LayoutMode = "tabs" | "sidebar" | "compact";
export type ColorPalette = "focus" | "emerald" | "sunset" | "indigo";

interface AppContextValue {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  toggleTheme: () => void;
  colorPalette: ColorPalette;
  setColorPalette: (palette: ColorPalette) => void;
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
  role: string;
  setRole: (role: string) => void;
  tenantId: string;
  setTenantId: (id: string) => void;
  selectedSubscription: string;
  setSelectedSubscription: (subId: string) => void;
  selectedResourceGroup: string;
  setSelectedResourceGroup: (rgName: string) => void;
  selectedLocation: string;
  setSelectedLocation: (loc: string) => void;
  selectedEnvironment: string;
  setSelectedEnvironment: (env: string) => void;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  user: UserSession | null;
  tenants: TenantInfo[];
  subscriptions: AzureSubscription[];
  resourceGroups: AzureResourceGroup[];
  locations: string[];
  isDemoMode: boolean;
  mockDataEnabled: boolean;
  mockDataInfo: MockDataSummary | null;
  toggleMockData: (enabled?: boolean, reseed?: boolean) => Promise<void>;
  togglingMockData: boolean;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [theme, setThemeState] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("aaiop_theme");
    return saved === "dark" ? "dark" : "light";
  });
  const [layoutMode, setLayoutModeState] = useState<LayoutMode>(() => {
    const saved = localStorage.getItem("aaiop_layout_mode");
    return saved === "sidebar" || saved === "compact" ? saved : "tabs";
  });
  const [colorPalette, setColorPaletteState] = useState<ColorPalette>(() => {
    const saved = localStorage.getItem("aaiop_palette");
    return saved === "emerald" || saved === "sunset" || saved === "indigo" ? saved : "focus";
  });
  const [role, setRoleState] = useState<string>(() => localStorage.getItem("aaiop_role") || "Platform Administrator");
  const [tenantId, setTenantIdState] = useState<string>("11111111-1111-4111-8111-111111111111");
  const [selectedSubscription, setSelectedSubscriptionState] = useState<string>("all");
  const [selectedResourceGroup, setSelectedResourceGroup] = useState<string>("all");
  const [selectedLocation, setSelectedLocation] = useState<string>("all");
  const [selectedEnvironment, setSelectedEnvironment] = useState<string>("all");
  const [globalSearch, setGlobalSearch] = useState<string>("");
  const [user, setUser] = useState<UserSession | null>(null);
  const [tenants, setTenants] = useState<TenantInfo[]>([]);
  const [subscriptions, setSubscriptions] = useState<AzureSubscription[]>([]);
  const [resourceGroups, setResourceGroups] = useState<AzureResourceGroup[]>([]);
  const [mockDataInfo, setMockDataInfo] = useState<MockDataSummary | null>(null);
  const [togglingMockData, setTogglingMockData] = useState(false);

  const setTheme = (t: "light" | "dark") => {
    setThemeState(t);
    localStorage.setItem("aaiop_theme", t);
  };

  const toggleTheme = () => setTheme(theme === "light" ? "dark" : "light");

  const setLayoutMode = (m: LayoutMode) => {
    setLayoutModeState(m);
    localStorage.setItem("aaiop_layout_mode", m);
  };

  const setColorPalette = (p: ColorPalette) => {
    setColorPaletteState(p);
    localStorage.setItem("aaiop_palette", p);
  };

  const setRole = (nextRole: string) => {
    setRoleState(nextRole);
    localStorage.setItem("aaiop_role", nextRole);
    setApiContext(nextRole, tenantId);
  };

  const setTenantId = (nextTid: string) => {
    setTenantIdState(nextTid);
    setApiContext(role, nextTid);
  };

  const setSelectedSubscription = (subId: string) => {
    setSelectedSubscriptionState(subId);
    setSelectedResourceGroup("all");
  };

  const refreshContextData = async () => {
    try {
      const [me, tRes, sRes, mockRes] = await Promise.all([
        api.get<UserSession>("/auth/me"),
        api.get<{ items: TenantInfo[] }>("/azure/tenants"),
        api.get<{ items: AzureSubscription[] }>("/azure/subscriptions?enabled_only=true"),
        api.get<MockDataSummary>("/settings/mock-data"),
      ]);
      setUser(me);
      setTenants(tRes.items);
      setSubscriptions(sRes.items);
      setMockDataInfo(mockRes);
    } catch {
      // handled cleanly in view states
    }
  };

  useEffect(() => {
    const subQuery = selectedSubscription !== "all" ? `&subscription_ids=${encodeURIComponent(selectedSubscription)}` : "";
    api
      .get<{ items: AzureResourceGroup[] }>(`/azure/resource-groups?enabled_only=true${subQuery}`)
      .then((res) => setResourceGroups(res.items))
      .catch(() => setResourceGroups([]));
  }, [selectedSubscription, tenantId, mockDataInfo?.enabled]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.setAttribute("data-palette", colorPalette);
  }, [theme, colorPalette]);

  useEffect(() => {
    setApiContext(role, tenantId);
    refreshContextData();
  }, [role, tenantId]);

  const toggleMockData = async (nextEnabled?: boolean, reseed = false) => {
    const target = nextEnabled !== undefined ? nextEnabled : !(mockDataInfo?.enabled ?? true);
    setTogglingMockData(true);
    try {
      const res = await api.post<MockDataSummary>("/settings/mock-data", {
        enabled: target,
        reseed,
      });
      setMockDataInfo(res);
      await refreshContextData();
      await queryClient.invalidateQueries();
    } finally {
      setTogglingMockData(false);
    }
  };

  const mockDataEnabled = mockDataInfo?.enabled ?? true;
  const isDemoMode = mockDataEnabled && (tenants.some((t) => t.id === tenantId && t.is_demo) || subscriptions.some((s) => s.is_demo));
  const locations = Array.from(new Set(resourceGroups.map((rg) => rg.location).filter(Boolean))).sort();

  return (
    <AppContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme,
        colorPalette,
        setColorPalette,
        layoutMode,
        setLayoutMode,
        role,
        setRole,
        tenantId,
        setTenantId,
        selectedSubscription,
        setSelectedSubscription,
        selectedResourceGroup,
        setSelectedResourceGroup,
        selectedLocation,
        setSelectedLocation,
        selectedEnvironment,
        setSelectedEnvironment,
        globalSearch,
        setGlobalSearch,
        user,
        tenants,
        subscriptions,
        resourceGroups,
        locations,
        isDemoMode,
        mockDataEnabled,
        mockDataInfo,
        toggleMockData,
        togglingMockData,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
