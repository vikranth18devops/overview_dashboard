export interface TabCatalogItem {
  key: string;
  route: string;
  label: string;
  group: string;
  description: string;
}

export interface RoleTabPolicy {
  enabled_tabs: string[];
  detail_permissions: Record<string, boolean>;
  description?: string;
}

export interface ManagedEndUser {
  id: string;
  display_name: string;
  email: string;
  role: string;
  is_active: boolean;
  view_all_details: boolean;
  use_custom_tabs: boolean;
  enabled_tabs: string[];
  department: string;
}

export interface TabAccessPolicyResponse {
  catalog: TabCatalogItem[];
  roles: Record<string, RoleTabPolicy>;
  users: ManagedEndUser[];
}

export interface UserSession {
  user_id: string;
  email: string;
  display_name: string;
  role: string;
  tenant_id: string;
  auth_mode: string;
  permissions: string[];
  available_roles: string[];
  enabled_tabs?: string[];
  detail_permissions?: Record<string, boolean>;
  tab_catalog?: TabCatalogItem[];
  is_active?: boolean;
}

export interface TenantInfo {
  id: string;
  azure_tenant_id: string;
  name: string;
  domain?: string;
  is_demo: boolean;
}

export interface AzureConnection {
  id: string;
  name: string;
  auth_method: string;
  azure_tenant_id: string;
  client_id?: string;
  has_secret: boolean;
  status: string;
  last_validated_at?: string;
  last_error?: string;
  permissions_scope: string[];
  is_demo: boolean;
}

export interface AzureSubscription {
  id: string;
  subscription_id: string;
  display_name: string;
  azure_tenant_id: string;
  state: string;
  is_enabled: boolean;
  spending_limit?: string;
  tags: Record<string, string>;
  is_demo: boolean;
}

export interface AzureResourceGroup {
  id: string;
  azure_subscription_id: string;
  name: string;
  azure_id: string;
  location: string;
  resource_count: number;
  is_enabled: boolean;
  tags: Record<string, string>;
  is_demo: boolean;
}

export interface AzureResource {
  id: string;
  azure_resource_id: string;
  name: string;
  resource_type: string;
  category: string;
  subscription_id: string;
  resource_group: string;
  location: string;
  sku?: string;
  provisioning_state: string;
  health_status: string;
  monitoring_configured: boolean;
  tags: Record<string, string>;
  properties: Record<string, unknown>;
  available_metrics: Array<{ namespace: string; name: string; unit: string; aggregations: string[] }>;
  is_demo: boolean;
  last_seen_at?: string;
  analysis_status?: string;
  change_type?: string;
}

export interface ApplicationSummary {
  id: string;
  app_code: string;
  name: string;
  description?: string;
  business_owner?: string;
  technical_owner?: string;
  support_team?: string;
  environment: string;
  business_criticality: string;
  business_unit?: string;
  application_url?: string;
  sla_target: number;
  tags: Record<string, unknown>;
  health_status: string;
  is_enabled: boolean;
  subscription_count: number;
  resource_group_count: number;
  total_resources: number;
  active_alerts: number;
  security_findings: number;
  monthly_cost_usd: number;
  default_dashboard_id?: string;
  last_discovery_at?: string;
  periodic_discovery_enabled: boolean;
  discovery_interval_minutes: number;
  is_demo: boolean;
}

export interface MappingSuggestion {
  id?: string;
  resource_id: string;
  resource_name: string;
  resource_type: string;
  category: string;
  subscription_id: string;
  resource_group: string;
  location: string;
  health_status: string;
  component_type: string;
  mapping_status: "suggested" | "approved" | "rejected" | "excluded";
  is_shared: boolean;
  shared_allocation_pct: number;
  confidence_score: number;
  evidence: string[];
  reviewed_by?: string;
  is_demo: boolean;
}

export interface DashboardPanel {
  id: string;
  dashboard_id: string;
  title: string;
  description?: string;
  row_group: string;
  data_source: string;
  subscription_id?: string;
  resource_group?: string;
  resource_id?: string;
  component_type?: string;
  metric_namespace?: string;
  metric_name: string;
  aggregation: string;
  time_grain: string;
  visualization: string;
  unit: string;
  thresholds: Record<string, unknown>;
  legend_config: Record<string, unknown>;
  refresh_interval?: string;
  grid_x: number;
  grid_y: number;
  grid_w: number;
  grid_h: number;
}

export interface DashboardVariable {
  id: string;
  name: string;
  label: string;
  variable_type: string;
  current_value?: string;
  options: string[];
}

export interface Dashboard {
  id: string;
  application_id?: string;
  title: string;
  description?: string;
  is_default: boolean;
  time_range: string;
  refresh_interval: string;
  theme: string;
  version: number;
  version_history: Array<{ version: number; saved_at: string; saved_by?: string; note?: string }>;
  panels: DashboardPanel[];
  variables: DashboardVariable[];
  annotations: Array<{ id: string; title: string; description?: string; category: string; annotated_at: string }>;
  updated_at: string;
}

export interface TelemetryResult {
  status: string;
  is_demo: boolean;
  metric_name: string;
  unit: string;
  current: number | null;
  average?: number;
  max?: number;
  series: Array<{ timestamp: string; value: number }>;
  multi_series?: Array<{ name: string; data: Array<{ timestamp: string; value: number }> }>;
  items?: Array<Record<string, unknown>>;
  breakdown?: Array<{ name: string; value: number }>;
  rows?: Array<Record<string, unknown>>;
}
