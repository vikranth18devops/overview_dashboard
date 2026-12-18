import os
import tempfile
import pytest
from fastapi.testclient import TestClient

# Use isolated temp SQLite database for tests
_tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db.name}"
os.environ["DISCOVERY_ENABLE_SCHEDULER"] = "false"

from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health_and_demo_seed(client: TestClient):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "healthy"

    overview = client.get("/api/monitoring/overview")
    assert overview.status_code == 200
    kpis = overview.json()["kpis"]
    assert kpis["applications"] >= 1
    assert kpis["total_resources"] >= 15
    assert overview.json()["is_demo"] is True


def test_rbac_blocks_readonly_viewer_mutations(client: TestClient):
    res = client.post(
        "/api/azure/connections",
        headers={"X-AAIOP-Role": "Read-only Viewer"},
        json={
            "name": "Unauthorized Conn",
            "auth_method": "demo",
            "azure_tenant_id": "72f988bf-86f1-41af-91ab-2d7cd011db47",
        },
    )
    assert res.status_code == 403


def test_secret_never_exposed_in_connection_api(client: TestClient):
    res = client.post(
        "/api/azure/connections",
        json={
            "name": "Demo Tenant Conn 2",
            "auth_method": "demo",
            "azure_tenant_id": "72f988bf-86f1-41af-91ab-2d7cd011db47",
            "client_id": "sp-1234",
            "client_secret": "super-secret-value-never-return",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert "super-secret-value-never-return" not in str(body)
    assert "encrypted_client_secret" not in body


def test_discovery_mapping_and_onboarding_flow(client: TestClient):
    subs = client.get("/api/azure/subscriptions").json()["items"]
    assert len(subs) >= 2
    sub_id = subs[1]["subscription_id"]

    rgs = client.get(f"/api/azure/resource-groups?subscription_ids={sub_id}").json()["items"]
    assert len(rgs) >= 1

    job_res = client.post(
        "/api/discovery/start",
        json={"subscription_ids": [sub_id], "resource_groups": ["rg-aks-orders-weu"]},
    )
    assert job_res.status_code == 200
    job = job_res.json()
    assert job["status"] == "completed"
    assert job["total_resources"] >= 2

    preview = client.post(
        "/api/mapping/preview",
        json={
            "app_code": "orders-weu",
            "name": "Orders Fulfillment AKS",
            "subscription_ids": [sub_id],
            "resource_groups": ["rg-aks-orders-weu"],
        },
    )
    assert preview.status_code == 200
    mappings = preview.json()["items"]
    assert len(mappings) >= 2

    onboard = client.post(
        "/api/applications",
        json={
            "app_code": "orders-weu",
            "name": "Orders Fulfillment AKS",
            "description": "West Europe order processing cluster",
            "business_owner": "Alex Chen",
            "technical_owner": "Samira Patel",
            "support_team": "Orders SRE",
            "environment": "production",
            "business_criticality": "Mission Critical",
            "sla_target": 99.9,
            "subscription_ids": [sub_id],
            "resource_groups": ["rg-aks-orders-weu"],
            "mappings": mappings,
        },
    )
    assert onboard.status_code == 201
    dash_id = onboard.json()["dashboard_id"]
    app_id = onboard.json()["application"]["id"]

    dash = client.get(f"/api/dashboards/{dash_id}").json()
    assert len(dash["panels"]) >= 6
    assert any("AKS" in p["title"] for p in dash["panels"])

    # Add, clone, and duplicate dashboard
    add_p = client.post(
        f"/api/dashboards/{dash_id}/panels",
        json={
            "title": "Custom Pod Memory",
            "metric_name": "node_memory_working_set_percentage",
            "visualization": "area",
            "unit": "Percent",
            "grid_x": 0,
            "grid_y": 20,
            "grid_w": 6,
            "grid_h": 4,
        },
    )
    assert add_p.status_code == 201
    panel_id = add_p.json()["id"]

    clone_p = client.post(f"/api/panels/{panel_id}/clone")
    assert clone_p.status_code == 201

    dup = client.post(f"/api/dashboards/{dash_id}/duplicate")
    assert dup.status_code == 201
    assert "(Copy)" in dup.json()["title"]

    metrics = client.get(f"/api/applications/{app_id}/metrics?time_range=6h")
    assert metrics.status_code == 200
    assert len(metrics.json()["panels"]) >= 5


def test_unmonitored_resource_reports_not_configured(client: TestClient):
    res_list = client.get("/api/azure/resources?search=rsv-checkout-backup").json()["items"]
    assert len(res_list) == 1
    rsv = res_list[0]
    assert rsv["monitoring_configured"] is False

    telemetry = client.post(
        "/api/metrics/query",
        json={
            "resource_id": rsv["id"],
            "metric_name": "BackupHealth",
            "unit": "Count",
            "time_range": "1h",
        },
    )
    assert telemetry.status_code == 200
    assert telemetry.json()["status"] == "Monitoring Not Configured"
    assert telemetry.json()["series"] == []


def test_intelligence_modules_and_ai_assistant(client: TestClient):
    apps = client.get("/api/applications").json()["items"]
    checkout = next(a for a in apps if a["app_code"] == "checkout-prod")

    topo = client.get(f"/api/applications/{checkout['id']}/topology").json()
    assert len(topo["nodes"]) >= 8
    assert len(topo["edges"]) >= 4

    sre = client.get(f"/api/sre?application_id={checkout['id']}").json()
    assert len(sre["slos"]) >= 2

    sec = client.get(f"/api/security?application_id={checkout['id']}").json()
    assert sec["summary"]["open_findings"] >= 2

    cost = client.get(f"/api/cost?application_id={checkout['id']}").json()
    assert cost["summary"]["projected_monthly_usd"] > 0

    certs = client.get(f"/api/certificates?application_id={checkout['id']}").json()
    assert certs["summary"]["expired"] >= 1
    assert certs["summary"]["within_15d"] >= 1

    ai_cert = client.post(
        "/api/ai/ask",
        json={"application_id": checkout["id"], "question": "Which certificates are expiring?"},
    )
    assert ai_cert.status_code == 200
    assert "cert-checkout-contoso-com" in ai_cert.json()["answer"]

    ai_cost = client.post(
        "/api/ai/ask",
        json={"application_id": checkout["id"], "question": "What is the current monthly Azure cost?"},
    )
    assert ai_cost.status_code == 200
    assert "USD" in ai_cost.json()["answer"]


def test_mock_data_enable_disable_toggle(client: TestClient):
    status_res = client.get("/api/settings/mock-data")
    assert status_res.status_code == 200
    assert status_res.json()["enabled"] is True
    assert status_res.json()["demo_applications"] >= 3

    # Disable mock data
    off_res = client.post("/api/settings/mock-data", json={"enabled": False})
    assert off_res.status_code == 200
    assert off_res.json()["enabled"] is False

    apps_off = client.get("/api/applications").json()["items"]
    assert len(apps_off) == 0

    subs_off = client.get("/api/azure/subscriptions").json()["items"]
    assert len(subs_off) == 0

    overview_off = client.get("/api/monitoring/overview").json()
    assert overview_off["mock_data_enabled"] is False
    assert overview_off["kpis"]["applications"] == 0

    # Re-enable mock data
    on_res = client.post("/api/settings/mock-data", json={"enabled": True})
    assert on_res.status_code == 200
    assert on_res.json()["enabled"] is True

    apps_on = client.get("/api/applications").json()["items"]
    assert len(apps_on) >= 3


def test_subscription_and_rg_enable_disable_toggles(client: TestClient):
    before_overview = client.get("/api/monitoring/overview").json()["kpis"]
    before_apps = client.get("/api/applications").json()["items"]
    assert len(before_apps) >= 3

    subs = client.get("/api/azure/subscriptions").json()["items"]
    assert len(subs) >= 2
    # Disable second subscription (Contoso Shared Platform & Data) -> should update overview, apps, resources, cost
    shared_sub = next(s for s in subs if "Shared" in s["display_name"])

    dis_sub = client.put(f"/api/azure/subscriptions/{shared_sub['id']}/toggle", json={"is_enabled": False})
    assert dis_sub.status_code == 200
    assert dis_sub.json()["is_enabled"] is False

    enabled_subs = client.get("/api/azure/subscriptions?enabled_only=true").json()["items"]
    assert all(s["id"] != shared_sub["id"] for s in enabled_subs)

    after_apps = client.get("/api/applications").json()["items"]
    assert len(after_apps) < len(before_apps)

    after_overview = client.get("/api/monitoring/overview").json()["kpis"]
    assert after_overview["total_resources"] < before_overview["total_resources"]
    assert after_overview["monthly_cost_run_rate_usd"] < before_overview["monthly_cost_run_rate_usd"]

    # Re-enable subscription -> full counts restored
    en_sub = client.put(f"/api/azure/subscriptions/{shared_sub['id']}/toggle", json={"is_enabled": True})
    assert en_sub.status_code == 200
    restored_overview = client.get("/api/monitoring/overview").json()["kpis"]
    assert restored_overview["total_resources"] == before_overview["total_resources"]

    # Disable specific Resource Group -> resources in that RG disappear globally
    rgs = client.get("/api/azure/resource-groups").json()["items"]
    target_rg = next(g for g in rgs if g["name"] == "rg-billing-stg-eus")
    dis_rg = client.put(f"/api/azure/resource-groups/{target_rg['id']}/toggle", json={"is_enabled": False})
    assert dis_rg.status_code == 200
    assert dis_rg.json()["is_enabled"] is False

    apps_no_billing = client.get("/api/applications").json()["items"]
    assert all(a["app_code"] != "billing-stg" for a in apps_no_billing)

    client.put(f"/api/azure/resource-groups/{target_rg['id']}/toggle", json={"is_enabled": True})
    apps_restored = client.get("/api/applications").json()["items"]
    assert any(a["app_code"] == "billing-stg" for a in apps_restored)


def test_application_toggle_and_scope_topology(client: TestClient):
    apps = client.get("/api/applications?include_disabled=true").json()["items"]
    billing = next(a for a in apps if a["app_code"] == "billing-stg")

    dis = client.put(f"/api/applications/{billing['id']}/toggle", json={"is_enabled": False})
    assert dis.status_code == 200
    assert dis.json()["is_enabled"] is False

    active_apps = client.get("/api/applications").json()["items"]
    assert all(a["id"] != billing["id"] for a in active_apps)

    all_apps = client.get("/api/applications?include_disabled=true").json()["items"]
    assert any(a["id"] == billing["id"] and a["is_enabled"] is False for a in all_apps)

    en = client.put(f"/api/applications/{billing['id']}/toggle", json={"is_enabled": True})
    assert en.status_code == 200
    assert en.json()["is_enabled"] is True

    topo_scope = client.get("/api/azure/topology?resource_group=rg-checkout-prod-eus").json()
    assert len(topo_scope["nodes"]) >= 5
    assert len(topo_scope["edges"]) >= 2


def test_infra_db_and_sre_scope_filters(client: TestClient):
    infra = client.get("/api/monitoring/infrastructure?resource_group=rg-checkout-prod-eus").json()["items"]
    assert len(infra) >= 5
    assert all(r["resource_group"] == "rg-checkout-prod-eus" for r in infra)

    dbs = client.get("/api/monitoring/databases?resource_group=rg-checkout-data-eus").json()["items"]
    assert len(dbs) >= 2
    assert all("sql" in d["name"] or "pg" in d["name"] or "redis" in d["name"] for d in dbs)

    sre = client.get("/api/sre?resource_group=rg-checkout-prod-eus").json()
    assert len(sre["slos"]) >= 2


def test_logs_and_scoped_overview(client: TestClient):
    all_ov = client.get("/api/monitoring/overview").json()
    subs = client.get("/api/azure/subscriptions").json()["items"]
    prod_sub = next(s for s in subs if "Production" in s["display_name"])

    scoped_ov = client.get(
        f"/api/monitoring/overview?subscription_id={prod_sub['subscription_id']}&resource_group=rg-checkout-prod-eus"
    )
    assert scoped_ov.status_code == 200
    ov_data = scoped_ov.json()
    assert ov_data["kpis"]["total_resources"] >= 5
    assert ov_data["kpis"]["total_resources"] < all_ov["kpis"]["total_resources"]

    logs_res = client.get("/api/monitoring/logs?resource_group=rg-checkout-prod-eus")
    assert logs_res.status_code == 200
    logs_data = logs_res.json()
    assert logs_data["status"] == "ok"
    assert len(logs_data["timeline"]) > 0
    assert len(logs_data["items"]) > 0
    assert logs_data["summary"]["total"] == len(logs_data["items"])

    err_res = client.get("/api/monitoring/logs?resource_group=rg-checkout-prod-eus&severity=ERROR")
    assert err_res.status_code == 200
    err_items = err_res.json()["items"]
    assert len(err_items) > 0
    assert all(item["level"] == "ERROR" for item in err_items)
    assert err_items[0]["outcome_classification"] == "Error"
    assert err_items[0]["what_happened"]
    assert err_items[0]["root_cause_details"]
    assert len(err_items[0]["recommendations"]) >= 2
    assert len(err_items[0]["remediation_steps"]) >= 2
    assert err_items[0]["remediation_command"]

    search_res = client.get("/api/monitoring/logs?resource_group=rg-checkout-prod-eus&search=timeout")
    assert search_res.status_code == 200
    search_items = search_res.json()["items"]
    assert len(search_items) > 0
    assert all(
        "timeout" in (item["message"] + item["operation"] + item["resource_name"]).lower()
        for item in search_items
    )


def test_governance_finops_overall_and_scoped_data(client: TestClient):
    subs = client.get("/api/azure/subscriptions").json()["items"]
    prod_sub = next(s for s in subs if "Production" in s["display_name"])

    sec_all = client.get("/api/security").json()
    assert sec_all["summary"]["overall_status"] in {"Critical Risk", "Action Required", "Healthy Posture"}
    assert len(sec_all["resources"]) >= 5

    sec_rg = client.get(f"/api/security?subscription_id={prod_sub['subscription_id']}&resource_group=rg-checkout-prod-eus").json()
    assert sec_rg["summary"]["assessed_resources"] >= 5
    assert all(r["resource_group"] == "rg-checkout-prod-eus" for r in sec_rg["resources"])

    cost_all = client.get("/api/cost").json()
    assert cost_all["summary"]["overall_status"]
    assert len(cost_all["by_resource"]) > 0

    cost_rg = client.get(f"/api/cost?subscription_id={prod_sub['subscription_id']}&resource_group=rg-checkout-prod-eus").json()
    assert all(row["resource_group"] == "rg-checkout-prod-eus" for row in cost_rg["by_resource"])

    cert_all = client.get("/api/certificates").json()
    assert cert_all["summary"]["overall_status"]
    assert len(cert_all["items"]) >= 1

    cert_rg = client.get(f"/api/certificates?subscription_id={prod_sub['subscription_id']}&resource_group=rg-checkout-prod-eus").json()
    assert cert_rg["summary"]["overall_status"]
    assert all(r["resource_group"] == "rg-checkout-prod-eus" for r in cert_rg["resources"])

    # Verify Location filter across security, cost, certificates, and logs
    sec_loc = client.get("/api/security?location=eastus").json()
    assert sec_loc["summary"]["assessed_resources"] >= 1
    assert all(r["location"] == "eastus" for r in sec_loc["resources"])

    cost_loc = client.get("/api/cost?location=eastus").json()
    assert all(r["location"] == "eastus" for r in cost_loc["resources"])

    cert_loc = client.get("/api/certificates?location=eastus").json()
    assert all(r["location"] == "eastus" for r in cert_loc["resources"])

    logs_loc = client.get("/api/monitoring/logs?location=eastus").json()
    assert logs_loc["status"] == "ok"
    assert all(item["location"] == "eastus" for item in logs_loc["items"])



def test_azure_portal_auth_disables_mock_and_loads_live_data(client: TestClient, monkeypatch):
    from app.azure.client import AzureClientFactory
    import app.azure.live_sync as live_sync_mod

    sub_id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
    arm_vm_id = f"/subscriptions/{sub_id}/resourceGroups/rg-live-app/providers/Microsoft.Compute/virtualMachines/vm-live-01"
    arm_sa_id = f"/subscriptions/{sub_id}/resourceGroups/rg-live-app/providers/Microsoft.Storage/storageAccounts/salive01"

    class FakeCred:
        def get_token(self, *args, **kwargs):
            class Tok:
                token = "fake-arm-token"
            return Tok()

    monkeypatch.setattr(AzureClientFactory, "build_credential", staticmethod(lambda conn: FakeCred()))
    monkeypatch.setattr(
        AzureClientFactory,
        "validate_connection",
        classmethod(
            lambda cls, conn: {
                "status": "connected",
                "tenants": [{"tenant_id": "22222222-2222-4222-8222-222222222222", "display_name": "Contoso Live", "default_domain": "contosolive.onmicrosoft.com"}],
                "subscriptions": [
                    {"subscription_id": sub_id, "display_name": "Azure Production Live", "tenant_id": "22222222-2222-4222-8222-222222222222", "state": "Enabled"},
                    {"subscription_id": sub_id, "display_name": "Azure Production Live", "tenant_id": "22222222-2222-4222-8222-222222222222", "state": "Enabled"},
                ],
                "permissions_scope": ["Reader"],
            }
        ),
    )
    monkeypatch.setattr(
        AzureClientFactory,
        "list_resource_groups",
        classmethod(
            lambda cls, conn, sid: [
                {"name": "rg-live-app", "azure_id": f"/subscriptions/{sub_id}/resourceGroups/rg-live-app", "location": "eastus", "tags": {}, "resource_count": 0}
            ]
        ),
    )
    monkeypatch.setattr(
        AzureClientFactory,
        "query_resource_graph",
        classmethod(
            lambda cls, conn, sids, rgs: [
                {"id": arm_vm_id, "name": "vm-live-01", "type": "Microsoft.Compute/virtualMachines", "subscriptionId": sub_id, "resourceGroup": "rg-live-app", "location": "eastus", "tags": {}, "sku": {"name": "Standard_D2s_v3"}, "properties": {}},
                {"id": arm_sa_id, "name": "salive01", "type": "Microsoft.Storage/storageAccounts", "subscriptionId": sub_id, "resourceGroup": "rg-live-app", "location": "eastus", "tags": {}, "sku": {"name": "Standard_LRS"}, "properties": {"allowBlobPublicAccess": True}},
            ]
        ),
    )
    monkeypatch.setattr(
        AzureClientFactory,
        "fetch_arm_resource_detail",
        classmethod(
            lambda cls, conn, sid, rid: {
                "id": rid,
                "name": rid.split("/")[-1],
                "type": "Microsoft.Storage/storageAccounts" if "storageAccounts" in rid else "Microsoft.Compute/virtualMachines",
                "location": "eastus",
                "sku": {"name": "Standard_LRS"},
                "properties": {"allowBlobPublicAccess": True} if "storageAccounts" in rid else {"vmId": "1"},
                "tags": {},
            }
        ),
    )

    class FakeResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload
            self.text = ""

        def json(self):
            return self._payload

    class FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url, headers=None):
            if "availabilityStatuses" in url:
                return FakeResp(200, {"value": [{"id": f"{arm_vm_id}/providers/Microsoft.ResourceHealth/availabilityStatuses/current", "properties": {"availabilityState": "Available"}}]})
            if "AlertsManagement/alerts" in url:
                return FakeResp(200, {"value": [{"name": "Live CPU Alert", "properties": {"essentials": {"severity": "Sev1", "monitorCondition": "Fired", "targetResource": arm_vm_id}}}]})
            if "eventtypes/management/values" in url:
                return FakeResp(200, {"value": [{"resourceId": arm_vm_id, "operationName": {"localizedValue": "Restart Virtual Machine"}, "status": {"value": "Succeeded"}, "level": "Informational", "caller": "vikranth.devops18@gmail.com"}]})
            if "Microsoft.Security/assessments" in url:
                return FakeResp(200, {"value": [{"properties": {"displayName": "Enable disk encryption", "status": {"code": "Unhealthy"}, "metadata": {"severity": "High", "categories": ["Compute"]}, "resourceDetails": {"Id": arm_vm_id}}}]})
            if "Microsoft.Web/certificates" in url:
                return FakeResp(200, {"value": [{"id": arm_vm_id, "name": "api.live.cert", "properties": {"issuer": "DigiCert", "thumbprint": "ABC123", "expirationDate": "2027-01-01T00:00:00Z", "issueDate": "2026-01-01T00:00:00Z"}}]})
            return FakeResp(200, {"value": []})

        def post(self, url, headers=None, json=None):
            if "Microsoft.CostManagement/query" in url:
                return FakeResp(
                    200,
                    {
                        "properties": {
                            "columns": [{"name": "Cost"}, {"name": "UsageDate"}, {"name": "ResourceGroupName"}, {"name": "ServiceName"}, {"name": "Currency"}],
                            "rows": [[42.5, 20261216, "rg-live-app", "Virtual Machines", "USD"]],
                        }
                    },
                )
            return FakeResp(200, {})

    monkeypatch.setattr(live_sync_mod.httpx, "Client", FakeHttpxClient)

    res = client.post(
        "/api/auth/azure-login",
        json={"auth_method": "portal_token", "access_token": "fake-arm-token", "email": "vikranth.devops18@gmail.com", "auto_sync": True},
    )
    assert res.status_code == 200
    # Re-login / re-sync on same tenant must be idempotent without IntegrityError
    res_again = client.post(
        "/api/auth/azure-login",
        json={"auth_method": "portal_token", "access_token": "fake-arm-token", "email": "vikranth.devops18@gmail.com", "auto_sync": True},
    )
    assert res_again.status_code == 200
    body = res_again.json()
    token = body["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    subs_res = client.get("/api/azure/subscriptions", headers=headers).json()["items"]
    assert len(subs_res) == 1
    assert subs_res[0]["subscription_id"] == sub_id

    # Mock data must be OFF on both live tenant and demo tenant after successful auth
    assert client.get("/api/settings/mock-data", headers=headers).json()["enabled"] is False
    assert client.get("/api/settings/mock-data").json()["enabled"] is False

    ov = client.get("/api/monitoring/overview", headers=headers).json()
    assert ov["is_demo"] is False
    assert ov["mock_data_enabled"] is False
    assert ov["kpis"]["total_resources"] == 2
    assert ov["kpis"]["active_alerts"] == 1
    assert ov["kpis"]["open_security_findings"] == 2  # 1 Defender + 1 ARM allowBlobPublicAccess
    assert ov["kpis"]["monthly_cost_run_rate_usd"] > 0

    logs = client.get("/api/monitoring/logs", headers=headers).json()
    assert logs["is_demo"] is False
    assert logs["summary"]["total"] >= 1

    # Re-enable mock data at end so any subsequent tests aren't affected
    client.post("/api/settings/mock-data", json={"enabled": True})
