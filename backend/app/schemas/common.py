from datetime import datetime
from typing import Any, Optional
from uuid import UUID
from pydantic import BaseModel, Field


class AzureConnectionCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=200)
    auth_method: str = Field(..., pattern="^(service_principal|managed_identity|entra_id|portal_token|demo)$")
    azure_tenant_id: str = Field(..., min_length=4, max_length=64)
    client_id: Optional[str] = None
    client_secret: Optional[str] = None


class AzureConnectionOut(BaseModel):
    id: UUID
    name: str
    auth_method: str
    azure_tenant_id: str
    client_id: Optional[str] = None
    has_secret: bool = False
    status: str
    last_validated_at: Optional[datetime] = None
    last_error: Optional[str] = None
    permissions_scope: list[str] = []
    is_demo: bool


class DiscoveryStartRequest(BaseModel):
    connection_id: Optional[UUID] = None
    application_id: Optional[UUID] = None
    subscription_ids: list[str] = Field(..., min_length=1)
    resource_groups: list[str] = []


class ApplicationOnboardRequest(BaseModel):
    app_code: str = Field(..., min_length=2, max_length=100)
    name: str = Field(..., min_length=2, max_length=200)
    description: Optional[str] = None
    business_owner: Optional[str] = None
    technical_owner: Optional[str] = None
    support_team: Optional[str] = None
    environment: str = "production"
    business_criticality: str = "Mission Critical"
    business_unit: Optional[str] = None
    application_url: Optional[str] = None
    sla_target: float = Field(default=99.9, ge=50.0, le=100.0)
    tags: dict[str, Any] = {}
    subscription_ids: list[str] = []
    resource_groups: list[str] = []
    discovery_interval_minutes: int = Field(default=30, ge=5, le=1440)
    periodic_discovery_enabled: bool = True
    mappings: list[dict[str, Any]] = []


class ApplicationUpdateRequest(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    business_owner: Optional[str] = None
    technical_owner: Optional[str] = None
    support_team: Optional[str] = None
    environment: Optional[str] = None
    business_criticality: Optional[str] = None
    business_unit: Optional[str] = None
    application_url: Optional[str] = None
    sla_target: Optional[float] = None
    tags: Optional[dict[str, Any]] = None
    discovery_interval_minutes: Optional[int] = None
    periodic_discovery_enabled: Optional[bool] = None


class MappingSuggestRequest(BaseModel):
    subscription_ids: list[str] = []
    resource_groups: list[str] = []
    manual_resource_id: Optional[UUID] = None
    component_type: Optional[str] = None
    is_shared: bool = False


class MappingUpdateRequest(BaseModel):
    component_type: Optional[str] = None
    mapping_status: Optional[str] = Field(default=None, pattern="^(suggested|approved|rejected|excluded)$")
    is_shared: Optional[bool] = None
    shared_allocation_pct: Optional[float] = Field(default=None, ge=1.0, le=100.0)


class DependencyCreateRequest(BaseModel):
    source_resource_id: UUID
    target_resource_id: UUID
    relationship_type: str = "connects_to"
    evidence: Optional[str] = None


class DashboardCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    description: Optional[str] = None
    template_slug: Optional[str] = None
    auto_generate: bool = True
    theme: str = "light"


class PanelPayload(BaseModel):
    id: Optional[UUID] = None
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    row_group: str = "Custom Panels"
    data_source: str = "azure_monitor"
    subscription_id: Optional[str] = None
    resource_group: Optional[str] = None
    resource_id: Optional[UUID] = None
    component_type: Optional[str] = None
    metric_namespace: Optional[str] = None
    metric_name: str
    aggregation: str = "Average"
    time_grain: str = "PT5M"
    visualization: str = "timeseries"
    unit: str = "Percent"
    thresholds: dict[str, Any] = {}
    legend_config: dict[str, Any] = {"show": True}
    refresh_interval: Optional[str] = None
    grid_x: int = 0
    grid_y: int = 0
    grid_w: int = 6
    grid_h: int = 4


class DashboardUpdateRequest(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    time_range: Optional[str] = None
    refresh_interval: Optional[str] = None
    theme: Optional[str] = None
    panels: Optional[list[PanelPayload]] = None
    variables: Optional[dict[str, str]] = None
    save_note: Optional[str] = "Layout and configuration updated"


class MetricQueryRequest(BaseModel):
    application_id: Optional[UUID] = None
    resource_id: Optional[UUID] = None
    data_source: str = "azure_monitor"
    metric_name: str
    unit: str = "Percent"
    time_range: str = "1h"
    aggregation: str = "Average"
    time_grain: str = "PT5M"


class SloCreateRequest(BaseModel):
    application_id: UUID
    name: str
    sli_type: str = Field(..., pattern="^(availability|latency|error_rate)$")
    target_percentage: float = Field(..., ge=50.0, le=100.0)
    latency_threshold_ms: Optional[float] = None
    window_days: int = Field(default=30, ge=1, le=365)


class IncidentCreateRequest(BaseModel):
    application_id: Optional[UUID] = None
    title: str
    description: Optional[str] = None
    severity: str = "SEV-2"
    assigned_to: Optional[str] = None


class AiAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=1500)
    application_id: Optional[UUID] = None


class NotificationCreateRequest(BaseModel):
    name: str
    channel_type: str = Field(..., pattern="^(email|teams|slack|webhook)$")
    target: str
    events: list[str] = []
    enabled: bool = True
