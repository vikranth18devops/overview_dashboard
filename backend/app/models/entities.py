import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, JSONType


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class Tenant(Base, TimestampMixin):
    __tablename__ = "tenants"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    azure_tenant_id: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    domain: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class AzureConnection(Base, TimestampMixin):
    __tablename__ = "azure_connections"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    auth_method: Mapped[str] = mapped_column(String(50), nullable=False)  # service_principal | managed_identity | entra_id | demo
    azure_tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    client_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    encrypted_client_secret: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="connected", nullable=False)  # connected | disconnected | error | demo
    last_validated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    permissions_scope: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Subscription(Base, TimestampMixin):
    __tablename__ = "subscriptions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    connection_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_connections.id", ondelete="SET NULL"), nullable=True)
    subscription_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    azure_tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    state: Mapped[str] = mapped_column(String(40), default="Enabled", nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    spending_limit: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    tags: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (UniqueConstraint("tenant_id", "subscription_id", name="uq_tenant_subscription"),)


class ResourceGroup(Base, TimestampMixin):
    __tablename__ = "resource_groups"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    subscription_id_fk: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("subscriptions.id", ondelete="CASCADE"), index=True)
    azure_subscription_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    azure_id: Mapped[str] = mapped_column(String(512), nullable=False)
    location: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    tags: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (UniqueConstraint("tenant_id", "azure_subscription_id", "name", name="uq_tenant_sub_rg"),)


class Application(Base, TimestampMixin):
    __tablename__ = "applications"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    app_code: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    business_owner: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    technical_owner: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    support_team: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    environment: Mapped[str] = mapped_column(String(60), default="production", nullable=False)
    business_criticality: Mapped[str] = mapped_column(String(40), default="Mission Critical", nullable=False)
    business_unit: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    application_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    sla_target: Mapped[float] = mapped_column(Float, default=99.9, nullable=False)
    tags: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    health_status: Mapped[str] = mapped_column(String(32), default="Healthy", nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    discovery_interval_minutes: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    periodic_discovery_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_discovery_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    environments: Mapped[list["ApplicationEnvironment"]] = relationship(back_populates="application", cascade="all, delete-orphan")
    components: Mapped[list["ApplicationComponent"]] = relationship(back_populates="application", cascade="all, delete-orphan")


class ApplicationEnvironment(Base, TimestampMixin):
    __tablename__ = "application_environments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    subscription_ids: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    resource_group_names: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    application: Mapped["Application"] = relationship(back_populates="environments")


class ApplicationComponent(Base, TimestampMixin):
    __tablename__ = "application_components"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    component_type: Mapped[str] = mapped_column(String(64), nullable=False)  # Frontend, Backend, API, Database, Cache, Messaging, Storage, Networking, Security, Monitoring, Shared Infrastructure
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    application: Mapped["Application"] = relationship(back_populates="components")


class AzureResource(Base, TimestampMixin):
    __tablename__ = "azure_resources"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    azure_resource_id: Mapped[str] = mapped_column(String(1024), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    resource_type: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    category: Mapped[str] = mapped_column(String(64), index=True, nullable=False)  # COMPUTE, DATABASE, NETWORKING, STORAGE, SECURITY, MONITORING, INTEGRATION, BACKUP, OTHER
    subscription_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    resource_group: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    location: Mapped[str] = mapped_column(String(64), nullable=False)
    sku: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    provisioning_state: Mapped[str] = mapped_column(String(64), default="Succeeded", nullable=False)
    health_status: Mapped[str] = mapped_column(String(32), default="Healthy", nullable=False)
    monitoring_configured: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    tags: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    properties: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    available_metrics: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (UniqueConstraint("tenant_id", "azure_resource_id", name="uq_tenant_azure_resource"),)


class ApplicationResourceMapping(Base, TimestampMixin):
    __tablename__ = "application_resource_mappings"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True)
    resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="CASCADE"), index=True)
    component_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("application_components.id", ondelete="SET NULL"), nullable=True)
    component_type: Mapped[str] = mapped_column(String(64), nullable=False)
    mapping_status: Mapped[str] = mapped_column(String(32), default="suggested", nullable=False)  # suggested | approved | rejected | excluded
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    shared_allocation_pct: Mapped[float] = mapped_column(Float, default=100.0, nullable=False)
    confidence_score: Mapped[float] = mapped_column(Float, default=0.85, nullable=False)
    evidence: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    reviewed_by: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)

    __table_args__ = (UniqueConstraint("application_id", "resource_id", name="uq_app_resource_mapping"),)


class ResourceDependency(Base, TimestampMixin):
    __tablename__ = "resource_dependencies"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    source_resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="CASCADE"), index=True)
    target_resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="CASCADE"), index=True)
    relationship_type: Mapped[str] = mapped_column(String(80), nullable=False)  # routes_to | connects_to | reads_secrets | monitored_by | hosted_in | backs_up
    confidence: Mapped[str] = mapped_column(String(32), default="confirmed", nullable=False)  # confirmed | inferred
    evidence: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_manual: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class ResourceConfiguration(Base, TimestampMixin):
    __tablename__ = "resource_configurations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="CASCADE"), index=True)
    discovery_job_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("discovery_jobs.id", ondelete="SET NULL"), nullable=True)
    config_hash: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    arm_configuration: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    network_configuration: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    security_configuration: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    monitoring_configuration: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class DiscoveryJob(Base, TimestampMixin):
    __tablename__ = "discovery_jobs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="SET NULL"), nullable=True)
    connection_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_connections.id", ondelete="SET NULL"), nullable=True)
    subscription_ids: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    resource_groups: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="pending", nullable=False)  # pending | running | completed | partial | failed
    total_resources: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    discovered_resources: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    analysed_resources: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failed_resources: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    category_breakdown: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    duration_seconds: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class DiscoveryJobResult(Base, TimestampMixin):
    __tablename__ = "discovery_job_results"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    discovery_job_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("discovery_jobs.id", ondelete="CASCADE"), index=True)
    resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(32), default="analysed", nullable=False)
    change_type: Mapped[str] = mapped_column(String(32), default="unchanged", nullable=False)  # new | updated | unchanged | deleted
    analysis_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class ResourceMetric(Base, TimestampMixin):
    __tablename__ = "resource_metrics"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="CASCADE"), index=True)
    metric_namespace: Mapped[str] = mapped_column(String(150), nullable=False)
    metric_name: Mapped[str] = mapped_column(String(150), index=True, nullable=False)
    aggregation: Mapped[str] = mapped_column(String(32), default="Average", nullable=False)
    unit: Mapped[str] = mapped_column(String(32), default="Percent", nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    value: Mapped[float] = mapped_column(Float, nullable=False)
    dimensions: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (Index("ix_metric_lookup", "resource_id", "metric_name", "timestamp"),)


class DashboardTemplate(Base, TimestampMixin):
    __tablename__ = "dashboard_templates"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    target_categories: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    panel_definitions: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)


class Dashboard(Base, TimestampMixin):
    __tablename__ = "dashboards"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    template_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("dashboard_templates.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    time_range: Mapped[str] = mapped_column(String(32), default="1h", nullable=False)
    refresh_interval: Mapped[str] = mapped_column(String(32), default="30s", nullable=False)
    theme: Mapped[str] = mapped_column(String(24), default="light", nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    version_history: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    panels: Mapped[list["DashboardPanel"]] = relationship(back_populates="dashboard", cascade="all, delete-orphan")
    variables: Mapped[list["DashboardVariable"]] = relationship(back_populates="dashboard", cascade="all, delete-orphan")


class DashboardPanel(Base, TimestampMixin):
    __tablename__ = "dashboard_panels"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    dashboard_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("dashboards.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    row_group: Mapped[str] = mapped_column(String(64), default="Application Overview", nullable=False)
    data_source: Mapped[str] = mapped_column(String(64), default="azure_monitor", nullable=False)
    subscription_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    resource_group: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    component_type: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    metric_namespace: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    metric_name: Mapped[str] = mapped_column(String(150), nullable=False)
    aggregation: Mapped[str] = mapped_column(String(32), default="Average", nullable=False)
    time_grain: Mapped[str] = mapped_column(String(16), default="PT5M", nullable=False)
    visualization: Mapped[str] = mapped_column(String(40), default="timeseries", nullable=False)
    unit: Mapped[str] = mapped_column(String(32), default="Percent", nullable=False)
    thresholds: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    legend_config: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    refresh_interval: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    grid_x: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    grid_y: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    grid_w: Mapped[int] = mapped_column(Integer, default=6, nullable=False)
    grid_h: Mapped[int] = mapped_column(Integer, default=4, nullable=False)

    dashboard: Mapped["Dashboard"] = relationship(back_populates="panels")


class DashboardVariable(Base, TimestampMixin):
    __tablename__ = "dashboard_variables"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    dashboard_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("dashboards.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    variable_type: Mapped[str] = mapped_column(String(64), nullable=False)  # subscription | resource_group | environment | resource | resource_type | component | region
    current_value: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    options: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)

    dashboard: Mapped["Dashboard"] = relationship(back_populates="variables")


class DashboardPermission(Base, TimestampMixin):
    __tablename__ = "dashboard_permissions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    dashboard_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("dashboards.id", ondelete="CASCADE"), index=True)
    role_name: Mapped[str] = mapped_column(String(64), nullable=False)
    can_view: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    can_edit: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class DataSource(Base, TimestampMixin):
    __tablename__ = "data_sources"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    source_type: Mapped[str] = mapped_column(String(64), nullable=False)  # azure_monitor | log_analytics | app_insights | cost_management | defender
    config: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)


class MetricDefinition(Base, TimestampMixin):
    __tablename__ = "metric_definitions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    resource_type: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    metric_namespace: Mapped[str] = mapped_column(String(150), nullable=False)
    metric_name: Mapped[str] = mapped_column(String(150), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    unit: Mapped[str] = mapped_column(String(32), default="Count", nullable=False)
    supported_aggregations: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    supported_grains: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)


class MetricQueryHistory(Base, TimestampMixin):
    __tablename__ = "metric_query_history"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    executed_by: Mapped[str] = mapped_column(String(200), nullable=False)
    query_payload: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    result_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)


class AlertRule(Base, TimestampMixin):
    __tablename__ = "alert_rules"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    source: Mapped[str] = mapped_column(String(40), default="platform_analytical", nullable=False)  # azure_monitor | platform_analytical
    severity: Mapped[str] = mapped_column(String(24), default="Warning", nullable=False)
    metric_name: Mapped[str] = mapped_column(String(150), nullable=False)
    threshold: Mapped[float] = mapped_column(Float, nullable=False)
    operator: Mapped[str] = mapped_column(String(16), default="GreaterThan", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class AlertEvent(Base, TimestampMixin):
    __tablename__ = "alert_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    alert_rule_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("alert_rules.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    source: Mapped[str] = mapped_column(String(40), default="azure_monitor", nullable=False)  # azure_monitor | platform_analytical
    severity: Mapped[str] = mapped_column(String(24), default="Warning", nullable=False)  # Critical | Warning | Informational
    status: Mapped[str] = mapped_column(String(32), default="Fired", nullable=False)  # Fired | Acknowledged | Resolved
    acknowledged_by: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    triggered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class SecurityFinding(Base, TimestampMixin):
    __tablename__ = "security_findings"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    severity: Mapped[str] = mapped_column(String(24), default="High", nullable=False)  # Critical | High | Medium | Low
    category: Mapped[str] = mapped_column(String(64), default="Defender Recommendation", nullable=False)
    compliance_standard: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    remediation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="Open", nullable=False)  # Open | Mitigated | Dismissed
    is_public_exposure: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Certificate(Base, TimestampMixin):
    __tablename__ = "certificates"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    issuer: Mapped[str] = mapped_column(String(255), nullable=False)
    thumbprint: Mapped[str] = mapped_column(String(128), nullable=False)
    valid_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expiry_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(80), default="Azure Key Vault", nullable=False)
    environment: Mapped[str] = mapped_column(String(64), default="production", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="Valid", nullable=False)  # Valid | Expiring Soon | Expired
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class CostRecord(Base, TimestampMixin):
    __tablename__ = "cost_records"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    subscription_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    resource_group: Mapped[str] = mapped_column(String(200), nullable=False)
    component_type: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    usage_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    currency: Mapped[str] = mapped_column(String(10), default="USD", nullable=False)
    is_estimated_allocation: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    allocation_method: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Incident(Base, TimestampMixin):
    __tablename__ = "incidents"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    severity: Mapped[str] = mapped_column(String(24), default="SEV-2", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="Open", nullable=False)  # Open | Investigating | Mitigated | Resolved
    assigned_to: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    acknowledged_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    mttr_minutes: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    mttd_minutes: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class SloDefinition(Base, TimestampMixin):
    __tablename__ = "slo_definitions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    sli_type: Mapped[str] = mapped_column(String(40), nullable=False)  # availability | latency | error_rate
    target_percentage: Mapped[float] = mapped_column(Float, default=99.9, nullable=False)
    latency_threshold_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    window_days: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    current_sli_value: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    measurement_valid: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class ConfigurationChange(Base, TimestampMixin):
    __tablename__ = "configuration_changes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    resource_name: Mapped[str] = mapped_column(String(255), nullable=False)
    change_type: Mapped[str] = mapped_column(String(40), nullable=False)  # added | modified | deleted | activity_log
    field_path: Mapped[str] = mapped_column(String(255), nullable=False)
    previous_value: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    new_value: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    changed_by: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    is_unexpected: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class DashboardAnnotation(Base, TimestampMixin):
    __tablename__ = "dashboard_annotations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    dashboard_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("dashboards.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    category: Mapped[str] = mapped_column(String(40), default="deployment", nullable=False)
    annotated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class NotificationConfiguration(Base, TimestampMixin):
    __tablename__ = "notification_configurations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    channel_type: Mapped[str] = mapped_column(String(40), nullable=False)  # email | teams | slack | webhook
    target: Mapped[str] = mapped_column(String(300), nullable=False)
    events: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class AuditLog(Base, TimestampMixin):
    __tablename__ = "audit_logs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    actor_email: Mapped[str] = mapped_column(String(200), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    entity_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    details: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="success", nullable=False)


class PlatformPreference(Base, TimestampMixin):
    __tablename__ = "platform_preferences"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    value: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)

    __table_args__ = (UniqueConstraint("tenant_id", "key", name="uq_tenant_pref_key"),)


class FleetServer(Base, TimestampMixin):
    __tablename__ = "fleet_servers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    resource_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("azure_resources.id", ondelete="SET NULL"), nullable=True)
    hostname: Mapped[str] = mapped_column(String(180), nullable=False)
    ip_address: Mapped[str] = mapped_column(String(80), nullable=False)
    os_family: Mapped[str] = mapped_column(String(24), nullable=False)  # linux | windows
    os_distribution: Mapped[str] = mapped_column(String(64), nullable=False)  # Ubuntu | RHEL | Debian | Windows Server
    os_version: Mapped[str] = mapped_column(String(64), nullable=False)  # 22.04 | 24.04 | 9.4 | 12 | 2022 | 2019
    architecture: Mapped[str] = mapped_column(String(32), default="x86_64", nullable=False)
    connection_protocol: Mapped[str] = mapped_column(String(24), default="ssh", nullable=False)  # ssh | winrm
    port: Mapped[int] = mapped_column(Integer, default=22, nullable=False)
    ansible_user: Mapped[str] = mapped_column(String(80), default="azureuser", nullable=False)
    subscription_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    resource_group: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    location: Mapped[str] = mapped_column(String(64), default="eastus", nullable=False)
    environment: Mapped[str] = mapped_column(String(32), default="production", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="online", nullable=False)
    installed_tools: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    tags: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (UniqueConstraint("tenant_id", "hostname", name="uq_fleet_tenant_host"),)


class AnsibleExecutionJob(Base, TimestampMixin):
    __tablename__ = "ansible_execution_jobs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    job_name: Mapped[str] = mapped_column(String(180), nullable=False)
    tool_ids: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    target_host_ids: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    execution_mode: Mapped[str] = mapped_column(String(32), default="managed_simulation", nullable=False)  # live_ansible | dry_run | managed_simulation
    forks: Mapped[int] = mapped_column(Integer, default=20, nullable=False)
    serial_batch: Mapped[str] = mapped_column(String(32), default="100%", nullable=False)
    inventory_ini: Mapped[str] = mapped_column(Text, default="", nullable=False)
    playbook_yaml: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="completed", nullable=False)
    total_hosts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    succeeded_hosts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    changed_hosts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failed_hosts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_seconds: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    host_results: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    triggered_by: Mapped[str] = mapped_column(String(180), default="admin@contoso.onmicrosoft.com", nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
