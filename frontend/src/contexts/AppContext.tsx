import React, { createContext, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setApiAuthToken, setApiContext } from "../services/api";
import type { AzureResourceGroup, AzureSubscription, TenantInfo, UserSession } from "../types";

interface MockDataSummary {
  enabled: boolean;
  demo_applications: number;
  demo_resources: number;
  demo_subscriptions: number;
}

export type LayoutMode = "tabs" | "sidebar" | "compact";

export interface AuthSyncBanner {
  tenantName: string;
  azureTenantId: string;
  subs: number;
  rgs: number;
  resources: number;
  warnings: string[];
}

interface AppContextValue {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  toggleTheme: () => void;
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
  role: string;
  setRole: (role: string) => void;
  userEmail: string;
  setUserEmail: (email: string) => void;
  enabledTabs: string[] | null;
  detailPermissions: Record<string, boolean>;
  isTabEnabled: (tabKey: string) => boolean;
  isReadOnly: boolean;
  refreshAccessSession: () => Promise<void>;
  signInWithSession: (opts: { email: string; role: string; display_name?: string }) => Promise<UserSession>;
  signInWithAzurePortal: (opts: {
    auth_method: string;
    connection_name?: string;
    azure_tenant_id?: string;
    client_id?: string;
    client_secret?: string;
    access_token?: string;
    email?: string;
    role?: string;
    auto_sync?: boolean;
  }) => Promise<{
    user: UserSession;
    tenant: TenantInfo;
    sync_summary: {
      connection_status: string;
      subscriptions_synced: number;
      resource_groups_synced: number;
      resources_discovered: number;
      discovery_job_id?: string | null;
      sync_warnings: string[];
    };
  }>;
  completeAzurePortalSession: (res: {
    access_token: string;
    user: UserSession;
    tenant: TenantInfo;
    sync_summary: {
      connection_status: string;
      subscriptions_synced: number;
      resource_groups_synced: number;
      resources_discovered: number;
      discovery_job_id?: string | null;
      sync_warnings: string[];
    };
  }) => Promise<void>;
  signOut: () => void;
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
  oauthCompleting: boolean;
  recentAuthBanner: AuthSyncBanner | null;
  dismissAuthBanner: () => void;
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
  const [role, setRoleState] = useState<string>(() => localStorage.getItem("aaiop_role") || "Platform Administrator");
  const [userEmail, setUserEmailState] = useState<string>(() => localStorage.getItem("aaiop_user_email") || "");
  const [tenantId, setTenantIdState] = useState<string>(
    () => localStorage.getItem("aaiop_tenant_id") || "11111111-1111-4111-8111-111111111111"
  );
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
  const [oauthCompleting, setOauthCompleting] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).has("az_handoff");
  });
  const [recentAuthBanner, setRecentAuthBanner] = useState<AuthSyncBanner | null>(null);

  const setTheme = (t: "light" | "dark") => {
    setThemeState(t);
    localStorage.setItem("aaiop_theme", t);
  };

  const toggleTheme = () => setTheme(theme === "light" ? "dark" : "light");

  const setLayoutMode = (m: LayoutMode) => {
    setLayoutModeState(m);
    localStorage.setItem("aaiop_layout_mode", m);
  };

  const setRole = (nextRole: string) => {
    setApiAuthToken(null);
    setRoleState(nextRole);
    localStorage.setItem("aaiop_role", nextRole);
    setUserEmailState("");
    localStorage.removeItem("aaiop_user_email");
    setApiContext(nextRole, tenantId, "");
  };

  const setUserEmail = (nextEmail: string) => {
    setApiAuthToken(null);
    const cleaned = nextEmail.trim();
    setUserEmailState(cleaned);
    if (cleaned) {
      localStorage.setItem("aaiop_user_email", cleaned);
    } else {
      localStorage.removeItem("aaiop_user_email");
    }
    setApiContext(role, tenantId, cleaned);
  };

  const setTenantId = (nextTid: string) => {
    setTenantIdState(nextTid);
    localStorage.setItem("aaiop_tenant_id", nextTid);
    setSelectedSubscriptionState("all");
    setSelectedResourceGroup("all");
    setSelectedLocation("all");
    setApiContext(role, nextTid, userEmail);
  };

  const setSelectedSubscription = (subId: string) => {
    setSelectedSubscriptionState(subId);
    setSelectedResourceGroup("all");
  };

  const refreshContextData = async () => {
    try {
      const [me, tRes, sRes, mockRes, rgRes] = await Promise.all([
        api.get<UserSession>("/auth/me"),
        api.get<{ items: TenantInfo[] }>("/azure/tenants"),
        api.get<{ items: AzureSubscription[] }>("/azure/subscriptions?enabled_only=true"),
        api.get<MockDataSummary>("/settings/mock-data"),
        api.get<{ items: AzureResourceGroup[] }>("/azure/resource-groups?enabled_only=true"),
      ]);
      setUser(me);
      setTenants(tRes.items);
      setSubscriptions(sRes.items);
      setMockDataInfo(mockRes);
      setResourceGroups(rgRes.items);
    } catch {
      // handled cleanly in view states
    }
  };

  useEffect(() => {
    if (oauthCompleting) return;
    const subQuery = selectedSubscription !== "all" ? `&subscription_ids=${encodeURIComponent(selectedSubscription)}` : "";
    api
      .get<{ items: AzureResourceGroup[] }>(`/azure/resource-groups?enabled_only=true${subQuery}`)
      .then((res) => setResourceGroups(res.items))
      .catch(() => setResourceGroups([]));
  }, [selectedSubscription, tenantId, mockDataInfo?.enabled, oauthCompleting]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.removeAttribute("data-palette");
    localStorage.removeItem("aaiop_palette");
  }, [theme]);

  useEffect(() => {
    if (oauthCompleting) return;
    setApiContext(role, tenantId, userEmail);
    refreshContextData();
  }, [role, tenantId, userEmail, oauthCompleting]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const handoffId = params.get("az_handoff");
    if (!handoffId) return;

    const cleanUrl = `${window.location.pathname || "/"}${window.location.hash || ""}`;
    window.history.replaceState({}, "", cleanUrl);

    let cancelled = false;
    (async () => {
      try {
        const res = await api.post<{
          access_token: string;
          user: UserSession;
          tenant: TenantInfo;
          sync_summary: {
            connection_status: string;
            subscriptions_synced: number;
            resource_groups_synced: number;
            resources_discovered: number;
            discovery_job_id?: string | null;
            sync_warnings: string[];
          };
        }>("/auth/azure-oauth/exchange", { handoff_id: handoffId });
        if (cancelled) return;
        await completeAzurePortalSession(res);
        setRecentAuthBanner({
          tenantName: res.tenant.name,
          azureTenantId: res.tenant.azure_tenant_id,
          subs: res.sync_summary.subscriptions_synced,
          rgs: res.sync_summary.resource_groups_synced,
          resources: res.sync_summary.resources_discovered,
          warnings: res.sync_summary.sync_warnings || [],
        });
      } catch {
        // Ignore stale handoff; standard session context resumes cleanly
      } finally {
        if (!cancelled) setOauthCompleting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const refreshAccessSession = async () => {
    await refreshContextData();
    await queryClient.invalidateQueries({ queryKey: ["tab-access-policy"] });
  };

  const signInWithSession = async (opts: { email: string; role: string; display_name?: string }) => {
    setApiAuthToken(null);
    setApiContext(opts.role, tenantId, opts.email);
    const res = await api.post<{ access_token: string; token_type: string; user: UserSession }>("/auth/session", {
      email: opts.email,
      role: opts.role,
      display_name: opts.display_name || "",
      tenant_id: tenantId,
    });
    setApiAuthToken(res.access_token);
    setRoleState(res.user.role);
    localStorage.setItem("aaiop_role", res.user.role);
    setUserEmailState(res.user.email);
    localStorage.setItem("aaiop_user_email", res.user.email);
    setApiContext(res.user.role, tenantId, res.user.email);
    setUser(res.user);
    await refreshContextData();
    await queryClient.invalidateQueries();
    return res.user;
  };

  const completeAzurePortalSession = async (res: {
    access_token: string;
    user: UserSession;
    tenant: TenantInfo;
    sync_summary: {
      connection_status: string;
      subscriptions_synced: number;
      resource_groups_synced: number;
      resources_discovered: number;
      discovery_job_id?: string | null;
      sync_warnings: string[];
    };
  }) => {
    const newTid = res.user.tenant_id;
    setApiAuthToken(res.access_token);
    setTenantIdState(newTid);
    localStorage.setItem("aaiop_tenant_id", newTid);
    setRoleState(res.user.role);
    localStorage.setItem("aaiop_role", res.user.role);
    setUserEmailState(res.user.email);
    localStorage.setItem("aaiop_user_email", res.user.email);
    setSelectedSubscriptionState("all");
    setSelectedResourceGroup("all");
    setSelectedLocation("all");
    setApiContext(res.user.role, newTid, res.user.email);
    setUser(res.user);
    await refreshContextData();
    await queryClient.invalidateQueries();
    await queryClient.refetchQueries({ type: "active" });
  };

  const signInWithAzurePortal = async (opts: {
    auth_method: string;
    connection_name?: string;
    azure_tenant_id?: string;
    client_id?: string;
    client_secret?: string;
    access_token?: string;
    email?: string;
    role?: string;
    auto_sync?: boolean;
  }) => {
    setApiAuthToken(null);
    const res = await api.post<{
      access_token: string;
      token_type: string;
      user: UserSession;
      tenant: TenantInfo;
      sync_summary: {
        connection_status: string;
        subscriptions_synced: number;
        resource_groups_synced: number;
        resources_discovered: number;
        discovery_job_id?: string | null;
        sync_warnings: string[];
      };
    }>("/auth/azure-login", opts);
    await completeAzurePortalSession(res);
    return res;
  };

  const signOut = () => {
    const defaultTid = "11111111-1111-4111-8111-111111111111";
    setApiAuthToken(null);
    setUserEmailState("");
    localStorage.removeItem("aaiop_user_email");
    setRoleState("End User");
    localStorage.setItem("aaiop_role", "End User");
    setTenantIdState(defaultTid);
    localStorage.setItem("aaiop_tenant_id", defaultTid);
    setSelectedSubscriptionState("all");
    setSelectedResourceGroup("all");
    setSelectedLocation("all");
    setApiContext("End User", defaultTid, "");
  };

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

  const mockDataEnabled = mockDataInfo ? mockDataInfo.enabled : false;
  const isDemoMode = mockDataEnabled && (tenants.some((t) => t.id === tenantId && t.is_demo) || subscriptions.some((s) => s.is_demo));
  const locations = Array.from(new Set(resourceGroups.map((rg) => rg.location).filter(Boolean))).sort();
  const enabledTabs = user?.enabled_tabs ?? null;
  const detailPermissions = user?.detail_permissions ?? { view_all_details: true };
  const effectiveRole = user?.role || role;
  const isReadOnly = effectiveRole === "End User" || effectiveRole === "Read-only Viewer";
  const isTabEnabled = (tabKey: string) => {
    if (!enabledTabs) return true;
    return enabledTabs.includes(tabKey);
  };

  return (
    <AppContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme,
        layoutMode,
        setLayoutMode,
        role,
        setRole,
        userEmail,
        setUserEmail,
        enabledTabs,
        detailPermissions,
        isTabEnabled,
        isReadOnly,
        refreshAccessSession,
        signInWithSession,
        signInWithAzurePortal,
        completeAzurePortalSession,
        signOut,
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
        oauthCompleting,
        recentAuthBanner,
        dismissAuthBanner: () => setRecentAuthBanner(null),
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
