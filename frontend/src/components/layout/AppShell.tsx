import React, { useMemo, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AppWindow,
  Bell,
  Bot,
  Boxes,
  ChevronRight,
  Cloud,
  Cpu,
  Database,
  DollarSign,
  FileBarChart2,
  GitBranch,
  GitCompare,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  Network,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  ShieldAlert,
  Sun,
  UserCheck,
} from "lucide-react";
import { useApp, type ColorPalette } from "../../contexts/AppContext";
import { api } from "../../services/api";

interface NavGroup {
  label: string;
  items: Array<{ to: string; label: string; icon: React.ReactNode }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview & Apps",
    items: [
      { to: "/", label: "Global Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
      { to: "/portfolio", label: "Application Portfolio", icon: <AppWindow className="h-4 w-4" /> },
      { to: "/onboarding", label: "Application Onboarding", icon: <Rocket className="h-4 w-4" /> },
    ],
  },
  {
    label: "Azure & Inventory",
    items: [
      { to: "/connections", label: "Azure Connections", icon: <Cloud className="h-4 w-4" /> },
      { to: "/subscriptions", label: "Subscriptions", icon: <Layers className="h-4 w-4" /> },
      { to: "/discovery", label: "Resource Discovery", icon: <Radar className="h-4 w-4" /> },
      { to: "/mapping", label: "Resource Mapping", icon: <Boxes className="h-4 w-4" /> },
      { to: "/topology", label: "Architecture & Dependencies", icon: <Network className="h-4 w-4" /> },
    ],
  },
  {
    label: "Observability",
    items: [
      { to: "/dashboards", label: "Observability Dashboards", icon: <Activity className="h-4 w-4" /> },
      { to: "/infrastructure", label: "Infrastructure Monitoring", icon: <Cpu className="h-4 w-4" /> },
      { to: "/sre", label: "SRE Management", icon: <ShieldCheck className="h-4 w-4" /> },
      { to: "/databases", label: "Database Intelligence", icon: <Database className="h-4 w-4" /> },
    ],
  },
  {
    label: "Governance & FinOps",
    items: [
      { to: "/security", label: "Security & Compliance", icon: <ShieldAlert className="h-4 w-4" /> },
      { to: "/cost", label: "Cost Intelligence", icon: <DollarSign className="h-4 w-4" /> },
      { to: "/certificates", label: "Certificate Management", icon: <KeyRound className="h-4 w-4" /> },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/alerts", label: "Alerts & Incidents", icon: <Bell className="h-4 w-4" /> },
      { to: "/drift", label: "Configuration Drift", icon: <GitCompare className="h-4 w-4" /> },
      { to: "/changes", label: "Change Intelligence", icon: <GitBranch className="h-4 w-4" /> },
    ],
  },
  {
    label: "Intelligence & System",
    items: [
      { to: "/assistant", label: "AI Application Assistant", icon: <Bot className="h-4 w-4" /> },
      { to: "/reports", label: "Reports", icon: <FileBarChart2 className="h-4 w-4" /> },
      { to: "/audit", label: "Audit Logs", icon: <History className="h-4 w-4" /> },
      { to: "/settings", label: "Platform Settings", icon: <Settings className="h-4 w-4" /> },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    theme,
    toggleTheme,
    colorPalette,
    setColorPalette,
    role,
    setRole,
    tenantId,
    setTenantId,
    selectedSubscription,
    setSelectedSubscription,
    selectedEnvironment,
    setSelectedEnvironment,
    globalSearch,
    setGlobalSearch,
    user,
    tenants,
    subscriptions,
    resourceGroups,
    locations,
    selectedResourceGroup,
    setSelectedResourceGroup,
    selectedLocation,
    setSelectedLocation,
    isDemoMode,
    mockDataEnabled,
    toggleMockData,
    togglingMockData,
  } = useApp();

  const [collapsed, setCollapsed] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(() => {
    const saved = localStorage.getItem("aaiop_sidebar_visible");
    return saved === null ? true : saved === "true";
  });
  const [mobileOpen, setMobileOpen] = useState(false);

  const toggleSidebarVisible = () => {
    setSidebarVisible((prev) => {
      const next = !prev;
      localStorage.setItem("aaiop_sidebar_visible", String(next));
      return next;
    });
  };

  const toggleFocusMode = () => {
    setFocusMode((prev) => {
      const next = !prev;
      setSidebarVisible(!next);
      return next;
    });
  };
  const [notifOpen, setNotifOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const alertsQuery = useQuery({
    queryKey: ["top-alerts", tenantId],
    queryFn: () => api.get<{ items: Array<{ id: string; title: string; severity: string; status: string; triggered_at: string }> }>("/alerts"),
  });

  const activeAlerts = (alertsQuery.data?.items || []).filter((a) => a.status !== "Resolved");

  const activeGroup = useMemo(() => {
    return (
      NAV_GROUPS.find((g) =>
        g.items.some((i) => i.to === location.pathname || (i.to !== "/" && location.pathname.startsWith(i.to)))
      ) || NAV_GROUPS[0]
    );
  }, [location.pathname]);

  const breadcrumb = useMemo(() => {
    const allItems = NAV_GROUPS.flatMap((g) => g.items);
    const match = allItems.find((i) => i.to === location.pathname || (i.to !== "/" && location.pathname.startsWith(i.to)));
    return match?.label || "Workspace";
  }, [location.pathname]);

  const sidebarContent = (
    <div
      className="flex h-full w-full flex-col text-[var(--menubar-text)]"
      style={{
        background: "linear-gradient(180deg, var(--menubar-bg) 0%, var(--menubar-sub-bg) 100%)",
      }}
    >
      <div className="flex h-14 items-center justify-between border-b border-[var(--menubar-border)] px-3.5">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-sm"
            style={{ background: "linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))" }}
          >
            AZ
          </div>
          {!collapsed && (
            <div className="min-w-0 animate-fade-in">
              <div className="truncate text-sm font-bold tracking-tight text-[var(--menubar-text)]">
                AAIOP
              </div>
              <div className="truncate text-[10px] font-medium text-[var(--menubar-muted)]">Azure Intelligence</div>
            </div>
          )}
        </div>
        <div className="hidden items-center gap-1 lg:flex">
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="rounded-md p-1.5 text-[var(--menubar-muted)] transition-colors hover:bg-[var(--menubar-pill-bg)] hover:text-[var(--menubar-text)]"
            title={collapsed ? "Expand menu width" : "Compact icon rail"}
          >
            {collapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--menubar-muted)]/75">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  onClick={() => setMobileOpen(false)}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    `group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-all duration-200 ${
                      isActive
                        ? "bg-[var(--menubar-active-bg)] text-[var(--menubar-active-text)] shadow-sm"
                        : "text-[var(--menubar-muted)] hover:translate-x-0.5 hover:bg-[var(--menubar-pill-bg)] hover:text-[var(--menubar-text)]"
                    }`
                  }
                >
                  <span className="shrink-0 transition-transform duration-200 group-hover:scale-105">{item.icon}</span>
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {!collapsed && (
        <div className="border-t border-[var(--menubar-border)] p-3 text-xs">
          <div className="flex items-center justify-between text-[var(--menubar-muted)]">
            <span>Mode</span>
            <span className="rounded-full bg-[var(--menubar-pill-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--menubar-text)]">
              {isDemoMode ? "DEMO MODE" : "LIVE AZURE"}
            </span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Animated Left Menu Bar (smooth hide/show + collapse) */}
      <aside
        aria-label="Left Navigation Menu"
        className={`hidden shrink-0 overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:block ${
          !sidebarVisible
            ? "w-0 -translate-x-4 border-r-0 opacity-0 pointer-events-none"
            : collapsed
            ? "w-16 translate-x-0 border-r border-[var(--menubar-border)] opacity-100"
            : "w-60 translate-x-0 border-r border-[var(--menubar-border)] opacity-100"
        }`}
      >
        <div className={`h-full ${collapsed ? "w-16" : "w-60"}`}>{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 animate-fade-in border-r border-[var(--menubar-border)] bg-[var(--menubar-bg)] shadow-2xl">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/40 backdrop-blur-[1px]" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Enterprise Top Menubar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--menubar-border)] bg-[var(--menubar-bg)] px-4 text-[var(--menubar-text)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-[var(--menubar-muted)] hover:bg-[var(--menubar-pill-bg)] lg:hidden"
              title="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Desktop Hide / Show Left Menu Bar Animated Toggle */}
            <button
              type="button"
              onClick={toggleSidebarVisible}
              aria-pressed={sidebarVisible}
              aria-label={sidebarVisible ? "Hide left menu bar" : "Show left menu bar"}
              title={sidebarVisible ? "Hide left menu bar" : "Show left menu bar"}
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] px-2.5 text-xs font-medium text-[var(--menubar-text)] transition-all duration-200 hover:bg-[var(--menubar-pill-bg)] lg:inline-flex"
            >
              {sidebarVisible ? (
                <PanelLeftClose className="h-3.5 w-3.5 text-[var(--menubar-active-bg)] transition-transform duration-200" />
              ) : (
                <PanelLeftOpen className="h-3.5 w-3.5 text-[var(--menubar-active-bg)] transition-transform duration-200" />
              )}
              <span className="hidden 2xl:inline">{sidebarVisible ? "Hide Menu" : "Show Menu"}</span>
            </button>

            {!sidebarVisible && (
              <div
                onClick={() => navigate("/")}
                className="flex cursor-pointer items-center gap-2 pr-2 animate-fade-in"
              >
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-xs"
                  style={{ background: "linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))" }}
                >
                  AZ
                </div>
                <div className="hidden sm:block">
                  <div className="text-xs font-bold leading-tight text-[var(--menubar-text)]">AAIOP</div>
                  <div className="text-[10px] font-medium text-[var(--menubar-muted)]">Azure Platform</div>
                </div>
              </div>
            )}

            <div className="hidden items-center gap-1.5 text-xs text-[var(--menubar-muted)] xl:flex">
              <span>{activeGroup.label}</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="font-semibold text-[var(--menubar-text)]">{breadcrumb}</span>
            </div>

            <div className="relative ml-1 hidden md:block">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--menubar-muted)]" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && globalSearch.trim()) {
                    navigate("/portfolio");
                  }
                }}
                placeholder="Search apps, resources..."
                className="h-8 w-40 rounded-lg border border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] pl-8 pr-3 text-xs text-[var(--menubar-text)] placeholder:text-[var(--menubar-muted)]/70 focus:outline-none lg:w-48"
              />
            </div>
          </div>

          {/* Global Palette, Focus Mode, Role, Alerts & Theme */}
          <div className="flex items-center gap-2">
            {/* Color Theme Palette Selector */}
            <div className="hidden items-center gap-1 rounded-lg border border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] px-2 h-8 sm:inline-flex" title="Switch App & Menubar Color Theme">
              <Palette className="h-3.5 w-3.5 text-[var(--menubar-active-bg)]" />
              <select
                aria-label="Color Theme Selector"
                value={colorPalette}
                onChange={(e) => setColorPalette(e.target.value as ColorPalette)}
                className="bg-transparent text-xs font-medium text-[var(--menubar-text)] focus:outline-none"
              >
                <option value="focus" className="bg-slate-900 text-white">Nordic Cobalt Focus</option>
                <option value="emerald" className="bg-slate-900 text-white">Emerald Teal</option>
                <option value="sunset" className="bg-slate-900 text-white">Sunset Slate</option>
                <option value="indigo" className="bg-slate-900 text-white">Aurora Indigo</option>
              </select>
            </div>

            {/* Focus Mode Button */}
            <button
              type="button"
              onClick={toggleFocusMode}
              title={focusMode ? "Exit Focus Mode" : "Focus Mode — hide chrome for uninterrupted telemetry"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-all ${
                focusMode
                  ? "border-[var(--menubar-active-bg)] bg-[var(--menubar-active-bg)] text-[var(--menubar-active-text)]"
                  : "border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] text-[var(--menubar-text)] hover:bg-[var(--menubar-pill-bg)]"
              }`}
            >
              {focusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5 text-[var(--menubar-active-bg)]" />}
              <span className="hidden md:inline">{focusMode ? "Exit Focus" : "Focus"}</span>
            </button>

            {/* RBAC Role Switcher */}
            <div className="hidden items-center gap-1 rounded-lg border border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] px-2 h-8 lg:flex">
              <UserCheck className="h-3.5 w-3.5 text-[var(--menubar-active-bg)]" />
              <select
                aria-label="RBAC Role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="bg-transparent text-xs font-medium text-[var(--menubar-text)] focus:outline-none"
              >
                {(user?.available_roles || [
                  "Platform Administrator",
                  "Azure Administrator",
                  "Application Owner",
                  "SRE Engineer",
                  "Security Engineer",
                  "Read-only Viewer",
                ]).map((r) => (
                  <option key={r} value={r} className="bg-slate-900 text-white">
                    {r}
                  </option>
                ))}
              </select>
            </div>

            {/* Notification Centre */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative rounded-lg border border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] p-1.5 text-[var(--menubar-muted)] hover:bg-[var(--menubar-pill-bg)] hover:text-[var(--menubar-text)]"
                title="Notifications"
              >
                <Bell className="h-4 w-4" />
                {activeAlerts.length > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">
                    {activeAlerts.length}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="aaiop-card absolute right-0 top-10 z-50 w-80 p-3 text-[var(--text-primary)] shadow-lg">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold">Active Alert Notifications</span>
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        navigate("/alerts");
                      }}
                      className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      View all
                    </button>
                  </div>
                  {activeAlerts.length === 0 ? (
                    <div className="py-4 text-center text-xs text-[var(--text-muted)]">No active alerts</div>
                  ) : (
                    <div className="space-y-2">
                      {activeAlerts.slice(0, 5).map((a) => (
                        <div key={a.id} className="rounded-md bg-[var(--bg-subtle)] p-2 text-xs">
                          <div className="font-medium text-[var(--text-primary)]">{a.title}</div>
                          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            {a.severity} • {a.status}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Theme Toggle */}
            <button
              onClick={toggleTheme}
              className="rounded-lg border border-[var(--menubar-border)] bg-[var(--menubar-input-bg)] p-1.5 text-[var(--menubar-muted)] hover:bg-[var(--menubar-pill-bg)] hover:text-[var(--menubar-text)]"
              title={theme === "light" ? "Switch to Dark Canvas" : "Switch to Light Canvas"}
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4 text-amber-400" />}
            </button>
          </div>
        </header>

        {/* Clean Uncluttered Azure Context Strip (hidden in Focus Mode) */}
        {!focusMode && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Azure Context:
              </span>
              <select
                aria-label="Tenant Selector"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="aaiop-input h-7 max-w-[165px] px-2 text-xs"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Subscription Selector"
                value={selectedSubscription}
                onChange={(e) => setSelectedSubscription(e.target.value)}
                className="aaiop-input h-7 max-w-[185px] px-2 text-xs"
              >
                <option value="all">All Subscriptions ({subscriptions.length})</option>
                {subscriptions.map((s) => (
                  <option key={s.subscription_id} value={s.subscription_id}>
                    {s.display_name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Resource Group Selector"
                value={selectedResourceGroup}
                onChange={(e) => setSelectedResourceGroup(e.target.value)}
                className="aaiop-input h-7 max-w-[180px] px-2 text-xs"
              >
                <option value="all">All RGs ({resourceGroups.length})</option>
                {resourceGroups.map((rg) => (
                  <option key={rg.id} value={rg.name}>
                    {rg.name} ({rg.location})
                  </option>
                ))}
              </select>

              <select
                aria-label="Location Selector"
                value={selectedLocation}
                onChange={(e) => setSelectedLocation(e.target.value)}
                className="aaiop-input h-7 max-w-[140px] px-2 text-xs"
              >
                <option value="all">All Locations ({locations.length})</option>
                {locations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>

              <select
                aria-label="Environment Selector"
                value={selectedEnvironment}
                onChange={(e) => setSelectedEnvironment(e.target.value)}
                className="aaiop-input h-7 px-2 text-xs"
              >
                <option value="all">All Envs</option>
                <option value="production">Production</option>
                <option value="staging">Staging</option>
                <option value="development">Development</option>
              </select>
            </div>

            {/* Mock Data Enable / Disable Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={mockDataEnabled}
              disabled={togglingMockData}
              onClick={() => toggleMockData(!mockDataEnabled)}
              title={mockDataEnabled ? "Mock Data Enabled — click to disable sample data" : "Mock Data Disabled — click to enable sample data"}
              className="inline-flex h-7 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
            >
              <span>Mock Data</span>
              <span
                className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                  mockDataEnabled ? "bg-[var(--accent-primary)]" : "bg-slate-400 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    mockDataEnabled ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>
          </div>
        )}

        {/* Scrollable Workspace */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
