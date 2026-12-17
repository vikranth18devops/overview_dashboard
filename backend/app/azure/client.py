import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional, TypeVar

import httpx
from azure.core.credentials import AccessToken, TokenCredential
from azure.core.exceptions import HttpResponseError
from azure.identity import ClientSecretCredential, ManagedIdentityCredential
from azure.mgmt.resource.resources import ResourceManagementClient
from azure.mgmt.resourcegraph import ResourceGraphClient
from azure.mgmt.resourcegraph.models import QueryRequest, QueryRequestOptions

from app.core.security import decrypt_secret
from app.models.entities import AzureConnection

logger = logging.getLogger("aaiop.azure")

T = TypeVar("T")


def with_azure_retry(fn: Callable[[], T], max_attempts: int = 3, base_delay: float = 0.8) -> T:
    """Execute an Azure SDK call with exponential backoff on throttling (429/503)."""
    last_exc: Optional[Exception] = None
    for attempt in range(max_attempts):
        try:
            return fn()
        except HttpResponseError as exc:
            last_exc = exc
            if exc.status_code in (429, 503, 504) and attempt < max_attempts - 1:
                time.sleep(base_delay * (2**attempt))
                continue
            raise
        except Exception as exc:
            last_exc = exc
            raise
    if last_exc:
        raise last_exc
    raise RuntimeError("Azure call failed unexpectedly")


class StaticBearerCredential(TokenCredential):
    """Lightweight TokenCredential wrapper for pasted Azure Portal / CLI ARM bearer tokens."""

    def __init__(self, access_token: str):
        cleaned = access_token.strip()
        if cleaned.lower().startswith("bearer "):
            cleaned = cleaned.split(" ", 1)[1].strip()
        if not cleaned:
            raise ValueError("Azure access token cannot be empty")
        self._token = cleaned

    def get_token(self, *scopes: str, **kwargs: Any) -> AccessToken:
        return AccessToken(self._token, int(time.time()) + 3600)


class AzureClientFactory:
    """Creates least-privilege read-only Azure SDK clients from stored AzureConnection records."""

    @staticmethod
    def build_credential(connection: AzureConnection):
        if connection.auth_method == "managed_identity":
            return ManagedIdentityCredential(client_id=connection.client_id or None)
        if connection.auth_method == "portal_token":
            token = decrypt_secret(connection.encrypted_client_secret)
            if not token:
                raise ValueError("Missing Azure Portal bearer token")
            return StaticBearerCredential(token)
        if connection.auth_method in ("service_principal", "entra_id"):
            secret = decrypt_secret(connection.encrypted_client_secret)
            if not connection.client_id or not secret:
                raise ValueError("Missing service principal client_id or client_secret")
            return ClientSecretCredential(
                tenant_id=connection.azure_tenant_id,
                client_id=connection.client_id,
                client_secret=secret,
            )
        raise ValueError(f"Connection '{connection.name}' uses auth_method '{connection.auth_method}', not live Azure credentials")

    @classmethod
    def validate_connection(cls, connection: AzureConnection) -> dict[str, Any]:
        credential = cls.build_credential(connection)
        token = credential.get_token("https://management.azure.com/.default").token
        headers = {"Authorization": f"Bearer {token}"}

        def _fetch_arm_list(url: str) -> list[dict[str, Any]]:
            with httpx.Client(timeout=20.0) as client:
                resp = client.get(url, headers=headers)
                if resp.status_code >= 400:
                    detail = resp.text[:300]
                    try:
                        err_json = resp.json()
                        detail = (err_json.get("error") or {}).get("message") or detail
                    except Exception:
                        pass
                    raise ValueError(f"Azure ARM HTTP {resp.status_code}: {detail}")
                return resp.json().get("value", [])

        raw_tenants = with_azure_retry(lambda: _fetch_arm_list("https://management.azure.com/tenants?api-version=2022-12-01"))
        raw_subs = with_azure_retry(lambda: _fetch_arm_list("https://management.azure.com/subscriptions?api-version=2022-12-01"))

        tenants = [
            {
                "tenant_id": t.get("tenantId"),
                "display_name": t.get("displayName") or t.get("tenantId"),
                "default_domain": t.get("defaultDomain"),
            }
            for t in raw_tenants
        ]
        subscriptions = [
            {
                "subscription_id": s.get("subscriptionId"),
                "display_name": s.get("displayName") or s.get("subscriptionId"),
                "tenant_id": s.get("tenantId") or connection.azure_tenant_id,
                "state": s.get("state", "Enabled"),
                "spending_limit": (s.get("subscriptionPolicies") or {}).get("spendingLimit"),
                "tags": s.get("tags") or {},
            }
            for s in raw_subs
        ]
        return {
            "status": "connected",
            "tenants": tenants,
            "subscriptions": subscriptions,
            "permissions_scope": ["Reader (least-privilege read-only)", "Monitoring Reader"],
        }

    @classmethod
    def list_resource_groups(cls, connection: AzureConnection, subscription_id: str) -> list[dict[str, Any]]:
        credential = cls.build_credential(connection)
        rm_client = ResourceManagementClient(credential, subscription_id)
        groups = with_azure_retry(lambda: list(rm_client.resource_groups.list()))
        results = []
        for rg in groups:
            results.append(
                {
                    "name": rg.name,
                    "azure_id": rg.id,
                    "location": rg.location,
                    "tags": rg.tags or {},
                    "resource_count": 0,
                }
            )
        return results

    @classmethod
    def query_resource_graph(
        cls,
        connection: AzureConnection,
        subscription_ids: list[str],
        resource_groups: list[str],
    ) -> list[dict[str, Any]]:
        credential = cls.build_credential(connection)
        rg_client = ResourceGraphClient(credential)
        rg_filter = ""
        if resource_groups:
            quoted = ", ".join(f"'{rg.lower()}'" for rg in resource_groups)
            rg_filter = f" | where tolower(resourceGroup) in ({quoted})"

        query = (
            "Resources"
            f"{rg_filter}"
            " | project id, name, type, subscriptionId, resourceGroup, location, tags, sku, properties"
        )
        all_rows: list[dict[str, Any]] = []
        try:
            skip_token: Optional[str] = None
            while True:
                options = QueryRequestOptions(top=500, skip_token=skip_token, result_format="objectArray")
                req = QueryRequest(subscriptions=subscription_ids, query=query, options=options)
                resp = with_azure_retry(lambda r=req: rg_client.resources(r))
                data = getattr(resp, "data", []) or []
                all_rows.extend(data)
                skip_token = getattr(resp, "skip_token", None)
                if not skip_token:
                    break
            return all_rows
        except Exception as rg_exc:
            logger.warning("Azure Resource Graph query failed (%s); falling back to ARM resources.list()", rg_exc)
            rg_lower = {rg.lower() for rg in resource_groups}
            fallback_rows: list[dict[str, Any]] = []
            for sub_id in subscription_ids:
                rm_client = ResourceManagementClient(credential, sub_id)
                for res in with_azure_retry(lambda c=rm_client: list(c.resources.list())):
                    rid = res.id or ""
                    parts = rid.split("/")
                    res_rg = ""
                    if "resourcegroups" in [p.lower() for p in parts]:
                        idx = [p.lower() for p in parts].index("resourcegroups")
                        if idx + 1 < len(parts):
                            res_rg = parts[idx + 1]
                    if rg_lower and res_rg.lower() not in rg_lower:
                        continue
                    fallback_rows.append(
                        {
                            "id": rid,
                            "name": res.name,
                            "type": res.type,
                            "subscriptionId": sub_id,
                            "resourceGroup": res_rg,
                            "location": res.location or "global",
                            "tags": res.tags or {},
                            "sku": res.sku.as_dict() if getattr(res, "sku", None) else {},
                            "properties": res.properties or {},
                        }
                    )
            return fallback_rows

    @classmethod
    def fetch_arm_resource_detail(
        cls,
        connection: AzureConnection,
        subscription_id: str,
        resource_id: str,
    ) -> dict[str, Any]:
        credential = cls.build_credential(connection)
        rm_client = ResourceManagementClient(credential, subscription_id)
        res = with_azure_retry(lambda: rm_client.resources.get_by_id(resource_id, api_version="2023-07-01"))
        return {
            "id": res.id,
            "name": res.name,
            "type": res.type,
            "location": res.location,
            "sku": res.sku.as_dict() if getattr(res, "sku", None) else {},
            "properties": res.properties or {},
            "tags": res.tags or {},
        }

    @classmethod
    def query_azure_monitor_metrics(
        cls,
        connection: AzureConnection,
        subscription_id: str,
        resource_id: str,
        metric_names: list[str],
        timespan_minutes: int = 60,
        interval: str = "PT5M",
        aggregation: str = "Average",
    ) -> list[dict[str, Any]]:
        from azure.mgmt.monitor import MonitorManagementClient

        credential = cls.build_credential(connection)
        mon_client = MonitorManagementClient(credential, subscription_id)
        end = datetime.now(timezone.utc)
        start = end - timedelta(minutes=timespan_minutes)
        timespan = f"{start.strftime('%Y-%m-%dT%H:%M:%SZ')}/{end.strftime('%Y-%m-%dT%H:%M:%SZ')}"

        response = with_azure_retry(
            lambda: mon_client.metrics.list(
                resource_uri=resource_id,
                timespan=timespan,
                interval=interval,
                metricnames=",".join(metric_names),
                aggregation=aggregation,
            )
        )
        points: list[dict[str, Any]] = []
        for metric in response.value:
            unit = str(getattr(metric, "unit", "Count"))
            for ts in metric.timeseries or []:
                for data in ts.data or []:
                    val = getattr(data, aggregation.lower(), None)
                    if val is None:
                        val = data.average if data.average is not None else data.total
                    if val is not None:
                        points.append(
                            {
                                "metric_name": metric.name.value,
                                "unit": unit,
                                "timestamp": data.time_stamp.isoformat(),
                                "value": float(val),
                            }
                        )
        return points
