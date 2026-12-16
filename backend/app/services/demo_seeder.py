from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy.orm import Session

from app.azure.demo_catalog import (
    DEMO_RESOURCE_GROUPS,
    DEMO_SUBSCRIPTIONS,
    DEMO_TENANT,
)
from app.core.security import DEFAULT_DEMO_TENANT_UUID
from app.dashboards.engine import ensure_builtin_templates, generate_application_dashboard
from app.discovery.engine import run_discovery_job
from app.mapping.engine import suggest_application_mappings
from app.models.entities import (
    AlertEvent,
    AlertRule,
    Application,
    ApplicationEnvironment,
    AuditLog,
    AzureConnection,
    AzureResource,
    Certificate,
    ConfigurationChange,
    CostRecord,
    Incident,
    NotificationConfiguration,
    ResourceGroup,
    SecurityFinding,
    SloDefinition,
    Subscription,
    Tenant,
)


def ensure_demo_workspace_seeded(db: Session) -> None:
    """
    Idempotently seeds Demo Mode workspace data so users can immediately explore
    AAIOP when live Azure credentials are not configured.
    Every seeded record carries is_demo=True and is never mixed with real telemetry.
    """
    ensure_builtin_templates(db)

    tenant_uuid = UUID(DEFAULT_DEMO_TENANT_UUID)
    tenant = db.query(Tenant).filter(Tenant.id == tenant_uuid).first()
    if tenant is None:
        tenant = Tenant(
            id=tenant_uuid,
            azure_tenant_id=DEMO_TENANT["azure_tenant_id"],
            name=DEMO_TENANT["name"],
            domain=DEMO_TENANT["domain"],
            is_demo=True,
            is_active=True,
        )
        db.add(tenant)
        db.flush()

    conn = db.query(AzureConnection).filter(AzureConnection.tenant_id == tenant.id, AzureConnection.is_demo.is_(True)).first()
    if conn is None:
        conn = AzureConnection(
            tenant_id=tenant.id,
            name="Contoso Demo Azure Environment",
            auth_method="demo",
            azure_tenant_id=DEMO_TENANT["azure_tenant_id"],
            client_id="demo-sp-readonly",
            status="demo",
            last_validated_at=datetime.now(timezone.utc),
            permissions_scope=["Demo Read-Only Simulation (No live Azure credentials)"],
            is_demo=True,
        )
        db.add(conn)
        db.flush()

    sub_map: dict[str, Subscription] = {}
    for s in DEMO_SUBSCRIPTIONS:
        sub = db.query(Subscription).filter(Subscription.tenant_id == tenant.id, Subscription.subscription_id == s["subscription_id"]).first()
        if sub is None:
            sub = Subscription(
                tenant_id=tenant.id,
                connection_id=conn.id,
                subscription_id=s["subscription_id"],
                display_name=s["display_name"],
                azure_tenant_id=s["azure_tenant_id"],
                state=s["state"],
                spending_limit=s["spending_limit"],
                tags=s["tags"],
                is_demo=True,
            )
            db.add(sub)
            db.flush()
        sub_map[s["subscription_id"]] = sub

    for rg in DEMO_RESOURCE_GROUPS:
        existing_rg = (
            db.query(ResourceGroup)
            .filter(
                ResourceGroup.tenant_id == tenant.id,
                ResourceGroup.azure_subscription_id == rg["azure_subscription_id"],
                ResourceGroup.name == rg["name"],
            )
            .first()
        )
        if existing_rg is None:
            db.add(
                ResourceGroup(
                    tenant_id=tenant.id,
                    subscription_id_fk=sub_map[rg["azure_subscription_id"]].id,
                    azure_subscription_id=rg["azure_subscription_id"],
                    name=rg["name"],
                    azure_id=f"/subscriptions/{rg['azure_subscription_id']}/resourceGroups/{rg['name']}",
                    location=rg["location"],
                    resource_count=rg["resource_count"],
                    tags=rg["tags"],
                    is_demo=True,
                )
            )
    db.flush()

    now = datetime.now(timezone.utc)
    # Check if flagship demo application already exists
    app = db.query(Application).filter(Application.tenant_id == tenant.id, Application.app_code == "checkout-prod").first()
    if app is None:
        app = Application(
            tenant_id=tenant.id,
            app_code="checkout-prod",
            name="Contoso Checkout Platform",
            description="Tier-1 e-commerce checkout, API gateway, AKS microservices, and Azure SQL / PostgreSQL ledger.",
            business_owner="Priya Nair (VP Digital Commerce)",
            technical_owner="Marcus Vance (Principal Architect)",
            support_team="SRE Commerce Pod A",
            environment="production",
            business_criticality="Mission Critical",
            business_unit="Digital Commerce",
            application_url="https://checkout.contoso.com",
            sla_target=99.95,
            tags={"tier": "tier-1", "costCenter": "CC-4100", "compliance": "PCI-DSS"},
            health_status="Healthy",
            discovery_interval_minutes=30,
            periodic_discovery_enabled=True,
            is_demo=True,
        )
        db.add(app)
        db.flush()

        db.add(
            ApplicationEnvironment(
                tenant_id=tenant.id,
                application_id=app.id,
                name="production",
                subscription_ids=[s["subscription_id"] for s in DEMO_SUBSCRIPTIONS],
                resource_group_names=["rg-checkout-prod-eus", "rg-checkout-data-eus", "rg-shared-network-eus"],
                is_primary=True,
            )
        )

        run_discovery_job(
            db,
            tenant_id=tenant.id,
            subscription_ids=[s["subscription_id"] for s in DEMO_SUBSCRIPTIONS],
            resource_groups=["rg-checkout-prod-eus", "rg-checkout-data-eus", "rg-shared-network-eus"],
            connection=conn,
            application_id=app.id,
        )

        mappings = suggest_application_mappings(
            db,
            application=app,
            subscription_ids=[s["subscription_id"] for s in DEMO_SUBSCRIPTIONS],
            resource_groups=["rg-checkout-prod-eus", "rg-checkout-data-eus", "rg-shared-network-eus"],
            reviewed_by="architect@contoso.onmicrosoft.com",
        )
        for m in mappings:
            m.mapping_status = "approved"
            m.reviewed_by = "architect@contoso.onmicrosoft.com"
        db.flush()

        generate_application_dashboard(db, application=app, is_default=True)

        db.add_all([
            SloDefinition(
                tenant_id=tenant.id,
                application_id=app.id,
                name="Checkout API Availability SLO",
                sli_type="availability",
                target_percentage=99.95,
                window_days=30,
                current_sli_value=99.96,
                measurement_valid=True,
                is_demo=True,
            ),
            SloDefinition(
                tenant_id=tenant.id,
                application_id=app.id,
                name="Checkout P95 Latency < 250ms",
                sli_type="latency",
                target_percentage=99.0,
                latency_threshold_ms=250.0,
                window_days=30,
                current_sli_value=99.18,
                measurement_valid=True,
                is_demo=True,
            ),
        ])

        resources = db.query(AzureResource).filter(AzureResource.tenant_id == tenant.id).all()
        by_name = {r.name: r for r in resources}

        rule_cpu = AlertRule(
            tenant_id=tenant.id,
            application_id=app.id,
            resource_id=by_name.get("aks-checkout-api").id if by_name.get("aks-checkout-api") else None,
            name="AKS Node CPU > 80%",
            source="azure_monitor",
            severity="Warning",
            metric_name="node_cpu_usage_percentage",
            threshold=80.0,
            operator="GreaterThan",
        )
        db.add(rule_cpu)
        db.flush()

        db.add_all([
            AlertEvent(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("aks-checkout-api").id if by_name.get("aks-checkout-api") else None,
                alert_rule_id=rule_cpu.id,
                title="AKS pod restart spike detected in checkout-api pool",
                description="2 pods restarted in namespace checkout-prod within 15m window.",
                source="azure_monitor",
                severity="Warning",
                status="Fired",
                triggered_at=now - timedelta(minutes=24),
                is_demo=True,
            ),
            AlertEvent(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("kv-checkout-prod").id if by_name.get("kv-checkout-prod") else None,
                title="Certificate expiry threshold reached (< 15 days)",
                description="TLS certificate cert-checkout-contoso-com expires within 12 days.",
                source="platform_analytical",
                severity="Critical",
                status="Fired",
                triggered_at=now - timedelta(hours=3),
                is_demo=True,
            ),
        ])

        db.add(
            Incident(
                tenant_id=tenant.id,
                application_id=app.id,
                title="Elevated P95 latency on Checkout API Gateway",
                description="Transient spike in Redis connection wait times during promotional traffic burst.",
                severity="SEV-2",
                status="Resolved",
                assigned_to="SRE Commerce Pod A",
                detected_at=now - timedelta(days=2, hours=4),
                acknowledged_at=now - timedelta(days=2, hours=3, minutes=54),
                resolved_at=now - timedelta(days=2, hours=3, minutes=18),
                mttd_minutes=4.0,
                mttr_minutes=42.0,
                is_demo=True,
            )
        )

        db.add_all([
            SecurityFinding(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("kv-checkout-prod").id if by_name.get("kv-checkout-prod") else None,
                title="Key Vault should restrict public network access via Private Endpoint",
                description="kv-checkout-prod allows public network access instead of Private Link.",
                severity="High",
                category="Network Security",
                compliance_standard="CIS Microsoft Azure 2.0",
                remediation="Disable publicNetworkAccess and attach a Private Endpoint in snet-pe.",
                status="Open",
                is_public_exposure=True,
                is_demo=True,
            ),
            SecurityFinding(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("nsg-app-tier-eus").id if by_name.get("nsg-app-tier-eus") else None,
                title="NSG rule Allow-SSH-22-AuditNeeded permits broad management port exposure",
                description="Port 22 inbound rule requires JIT or Bastion restriction.",
                severity="Critical",
                category="Public Exposure",
                compliance_standard="Microsoft Cloud Security Benchmark",
                remediation="Remove inbound port 22 rule and enforce Azure Bastion / JIT VM Access.",
                status="Open",
                is_public_exposure=True,
                is_demo=True,
            ),
            SecurityFinding(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("aks-checkout-api").id if by_name.get("aks-checkout-api") else None,
                title="AKS cluster should enable Private Cluster API server endpoint",
                description="API server endpoint is publicly reachable with authorized IP ranges.",
                severity="Medium",
                category="Defender Recommendation",
                compliance_standard="Azure Security Benchmark",
                remediation="Migrate control plane to Private Link AKS cluster or tighten authorized IP ranges.",
                status="Open",
                is_public_exposure=False,
                is_demo=True,
            ),
        ])

        db.add_all([
            Certificate(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("kv-checkout-prod").id if by_name.get("kv-checkout-prod") else None,
                name="cert-checkout-contoso-com",
                issuer="DigiCert Global G2 TLS RSA SHA256",
                thumbprint="9A8B7C6D5E4F3A2B1C0D9E8F7A6B5C4D3E2F1A0B",
                valid_from=now - timedelta(days=353),
                expiry_date=now + timedelta(days=12),
                source="Azure Key Vault (kv-checkout-prod)",
                environment="production",
                status="Expiring Soon",
                is_demo=True,
            ),
            Certificate(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("agw-checkout-prod").id if by_name.get("agw-checkout-prod") else None,
                name="cert-api-gateway-wildcard",
                issuer="Sectigo RSA Domain Validation CA",
                thumbprint="1F2E3D4C5B6A79887766554433221100AABBCCDD",
                valid_from=now - timedelta(days=360),
                expiry_date=now + timedelta(days=5),
                source="Application Gateway SSL Binding",
                environment="production",
                status="Expiring Soon",
                is_demo=True,
            ),
            Certificate(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("kv-checkout-prod").id if by_name.get("kv-checkout-prod") else None,
                name="cert-signing-internal-mtls",
                issuer="Contoso Enterprise Issuing CA",
                thumbprint="AABBCCDDEEFF00112233445566778899AABBCCDD",
                valid_from=now - timedelta(days=90),
                expiry_date=now + timedelta(days=275),
                source="Azure Key Vault (kv-checkout-prod)",
                environment="production",
                status="Valid",
                is_demo=True,
            ),
            Certificate(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("kv-checkout-prod").id if by_name.get("kv-checkout-prod") else None,
                name="cert-legacy-webhook-2025",
                issuer="Let's Encrypt R3",
                thumbprint="00112233445566778899AABBCCDDEEFF00112233",
                valid_from=now - timedelta(days=120),
                expiry_date=now - timedelta(days=4),
                source="Azure Key Vault (kv-checkout-prod)",
                environment="production",
                status="Expired",
                is_demo=True,
            ),
        ])

        cost_weights = [
            ("aks-checkout-api", "API", 94.5, False, None),
            ("sql-checkout-db", "Database", 78.2, False, None),
            ("agw-checkout-prod", "Networking", 36.4, False, None),
            ("apim-checkout-gateway", "API", 52.0, False, None),
            ("app-checkout-web-prod", "Frontend", 28.6, False, None),
            ("pg-checkout-ledger", "Database", 41.2, False, None),
            ("redis-checkout-cache", "Cache", 22.8, False, None),
            ("vnet-enterprise-hub-eus", "Shared Infrastructure", 18.5, True, "Proportional resource-count split (35%)"),
            ("law-enterprise-core", "Monitoring", 24.0, True, "Shared workspace ingestion split (35%)"),
        ]
        for day_offset in range(14):
            usage_dt = now - timedelta(days=13 - day_offset)
            jitter = 1.0 + ((day_offset % 4) - 1.5) * 0.04
            for rname, comp, base_amt, is_est, method in cost_weights:
                res = by_name.get(rname)
                if not res:
                    continue
                db.add(
                    CostRecord(
                        tenant_id=tenant.id,
                        application_id=app.id,
                        resource_id=res.id,
                        subscription_id=res.subscription_id,
                        resource_group=res.resource_group,
                        component_type=comp,
                        usage_date=usage_dt,
                        amount=round(base_amt * jitter, 2),
                        currency="USD",
                        is_estimated_allocation=is_est,
                        allocation_method=method,
                        is_demo=True,
                    )
                )

        db.add(
            ConfigurationChange(
                tenant_id=tenant.id,
                application_id=app.id,
                resource_id=by_name.get("aks-checkout-api").id if by_name.get("aks-checkout-api") else None,
                resource_name="aks-checkout-api",
                change_type="activity_log",
                field_path="agentPoolProfiles[0].count",
                previous_value="5",
                new_value="6",
                changed_by="azure-autoscale-controller",
                is_unexpected=False,
                detected_at=now - timedelta(hours=5),
                is_demo=True,
            )
        )

        db.add(
            NotificationConfiguration(
                tenant_id=tenant.id,
                name="Commerce SRE Teams Webhook",
                channel_type="teams",
                target="https://contoso.webhook.office.com/webhookb2/sre-commerce",
                events=["critical_alert", "cert_expiring_15d", "drift_detected"],
                enabled=True,
            )
        )

        db.add(
            AuditLog(
                tenant_id=tenant.id,
                actor_email="system@aaiop.local",
                actor_role="Platform Administrator",
                action="demo_workspace.initialized",
                entity_type="Tenant",
                entity_id=str(tenant.id),
                details={"application": "Contoso Checkout Platform", "is_demo": True},
                status="success",
            )
        )

    # Seed 2nd and 3rd demo applications so portfolio & multi-app dashboards are rich out of the box
    extra_apps_spec = [
        {
            "app_code": "orders-weu",
            "name": "Orders Fulfillment AKS",
            "description": "West Europe distributed order orchestration on AKS with Cosmos DB multi-region writes.",
            "business_owner": "Elena Rostova (Head of Supply Chain)",
            "technical_owner": "Devon Brooks (Staff SRE)",
            "support_team": "Orders Platform Pod",
            "environment": "production",
            "business_criticality": "Mission Critical",
            "business_unit": "Supply Chain & Fulfillment",
            "application_url": "https://orders.contoso.com",
            "sla_target": 99.95,
            "subs": [DEMO_SUBSCRIPTIONS[1]["subscription_id"]],
            "rgs": ["rg-aks-orders-weu"],
            "costs": [("aks-orders-prod-weu", "Backend", 112.0), ("cosmos-orders-weu", "Database", 84.5), ("appi-orders-weu", "Monitoring", 19.2)],
        },
        {
            "app_code": "billing-stg",
            "name": "Customer Identity & Billing Portal",
            "description": "Staging environment for invoice generation, customer portal App Service, and Azure SQL billing store.",
            "business_owner": "Liam O'Connor (FinTech Ops)",
            "technical_owner": "Nadia Kim (Cloud Architect)",
            "support_team": "Billing Engineering",
            "environment": "staging",
            "business_criticality": "Business Essential",
            "business_unit": "Finance Systems",
            "application_url": "https://billing-stg.contoso.com",
            "sla_target": 99.5,
            "subs": [DEMO_SUBSCRIPTIONS[1]["subscription_id"]],
            "rgs": ["rg-billing-stg-eus"],
            "costs": [("app-billing-portal-stg", "Frontend", 32.0), ("sql-billing-stg", "Database", 45.0), ("stbillinginvoices", "Storage", 11.4)],
        },
    ]

    for spec in extra_apps_spec:
        if db.query(Application).filter(Application.tenant_id == tenant.id, Application.app_code == spec["app_code"]).first():
            continue
        extra_app = Application(
            tenant_id=tenant.id,
            app_code=spec["app_code"],
            name=spec["name"],
            description=spec["description"],
            business_owner=spec["business_owner"],
            technical_owner=spec["technical_owner"],
            support_team=spec["support_team"],
            environment=spec["environment"],
            business_criticality=spec["business_criticality"],
            business_unit=spec["business_unit"],
            application_url=spec["application_url"],
            sla_target=spec["sla_target"],
            tags={"demo": "true", "env": spec["environment"]},
            health_status="Healthy",
            discovery_interval_minutes=30,
            periodic_discovery_enabled=True,
            is_demo=True,
        )
        db.add(extra_app)
        db.flush()

        db.add(
            ApplicationEnvironment(
                tenant_id=tenant.id,
                application_id=extra_app.id,
                name=spec["environment"],
                subscription_ids=spec["subs"],
                resource_group_names=spec["rgs"],
                is_primary=True,
            )
        )
        run_discovery_job(
            db,
            tenant_id=tenant.id,
            subscription_ids=spec["subs"],
            resource_groups=spec["rgs"],
            connection=conn,
            application_id=extra_app.id,
        )
        extra_maps = suggest_application_mappings(
            db,
            application=extra_app,
            subscription_ids=spec["subs"],
            resource_groups=spec["rgs"],
            reviewed_by="architect@contoso.onmicrosoft.com",
        )
        for em in extra_maps:
            em.mapping_status = "approved"
        db.flush()
        generate_application_dashboard(db, application=extra_app, is_default=True)
        db.add(
            SloDefinition(
                tenant_id=tenant.id,
                application_id=extra_app.id,
                name=f"{extra_app.name} Availability SLO",
                sli_type="availability",
                target_percentage=spec["sla_target"],
                window_days=30,
                current_sli_value=min(99.97, spec["sla_target"] + 0.03),
                measurement_valid=True,
                is_demo=True,
            )
        )
        all_res = {r.name: r for r in db.query(AzureResource).filter(AzureResource.tenant_id == tenant.id).all()}
        for day_offset in range(14):
            usage_dt = now - timedelta(days=13 - day_offset)
            jitter = 1.0 + ((day_offset % 3) - 1.0) * 0.05
            for rname, comp, base_amt in spec["costs"]:
                res = all_res.get(rname)
                if not res:
                    continue
                db.add(
                    CostRecord(
                        tenant_id=tenant.id,
                        application_id=extra_app.id,
                        resource_id=res.id,
                        subscription_id=res.subscription_id,
                        resource_group=res.resource_group,
                        component_type=comp,
                        usage_date=usage_dt,
                        amount=round(base_amt * jitter, 2),
                        currency="USD",
                        is_estimated_allocation=False,
                        is_demo=True,
                    )
                )

    db.commit()
