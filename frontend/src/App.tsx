import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppProvider } from "./contexts/AppContext";
import { AppShell } from "./components/layout/AppShell";
import { GlobalDashboardPage } from "./pages/GlobalDashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { OnboardingWizardPage } from "./modules/onboarding/OnboardingWizardPage";
import { DashboardWorkspacePage } from "./modules/dashboards/DashboardWorkspacePage";
import { TopologyPage } from "./modules/applications/TopologyPage";
import {
  AzureConnectionsPage,
  DiscoveryPage,
  MappingPage,
  SubscriptionsPage,
} from "./modules/connections/AzureConnectionPages";
import { DatabaseIntelligencePage, InfrastructureMonitoringPage } from "./modules/monitoring/MonitoringPages";
import { CertificatesPage, CostPage, SecurityPage, SrePage } from "./modules/sre/SreSecurityCostCertPages";
import {
  AiAssistantPage,
  AlertsIncidentsPage,
  AuditLogsPage,
  DriftChangesPage,
  PlatformSettingsPage,
  ReportsPage,
} from "./modules/incidents/OpsAndAiPages";
import { AnsibleFleetPage } from "./modules/automation/AnsibleFleetPage";
import { AdminAccessPage } from "./modules/admin/AdminAccessPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="*"
              element={
                <AppShell>
                  <Routes>
                    <Route path="/" element={<GlobalDashboardPage />} />
                    <Route path="/portfolio" element={<PortfolioPage />} />
                    <Route path="/onboarding" element={<OnboardingWizardPage />} />
                    <Route path="/connections" element={<AzureConnectionsPage />} />
                    <Route path="/subscriptions" element={<SubscriptionsPage />} />
                    <Route path="/discovery" element={<DiscoveryPage />} />
                    <Route path="/mapping" element={<MappingPage />} />
                    <Route path="/topology" element={<TopologyPage />} />
                    <Route path="/dashboards" element={<DashboardWorkspacePage />} />
                    <Route path="/dashboards/:dashboardId" element={<DashboardWorkspacePage />} />
                    <Route path="/infrastructure" element={<InfrastructureMonitoringPage />} />
                    <Route path="/sre" element={<SrePage />} />
                    <Route path="/security" element={<SecurityPage />} />
                    <Route path="/cost" element={<CostPage />} />
                    <Route path="/certificates" element={<CertificatesPage />} />
                    <Route path="/databases" element={<DatabaseIntelligencePage />} />
                    <Route path="/alerts" element={<AlertsIncidentsPage />} />
                    <Route path="/automation" element={<AnsibleFleetPage />} />
                    <Route path="/drift" element={<DriftChangesPage mode="drift" />} />
                    <Route path="/changes" element={<DriftChangesPage mode="changes" />} />
                    <Route path="/assistant" element={<AiAssistantPage />} />
                    <Route path="/reports" element={<ReportsPage />} />
                    <Route path="/audit" element={<AuditLogsPage />} />
                    <Route path="/settings" element={<PlatformSettingsPage />} />
                    <Route path="/admin/access" element={<AdminAccessPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </AppShell>
              }
            />
          </Routes>
        </BrowserRouter>
      </AppProvider>
    </QueryClientProvider>
  );
}

export default App;
