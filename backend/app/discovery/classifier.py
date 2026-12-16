from typing import Any

RESOURCE_CATEGORY_MAP: dict[str, str] = {
    # COMPUTE
    "microsoft.compute/virtualmachines": "COMPUTE",
    "microsoft.compute/virtualmachinescalesets": "COMPUTE",
    "microsoft.web/sites": "COMPUTE",
    "microsoft.web/serverfarms": "COMPUTE",
    "microsoft.containerservice/managedclusters": "COMPUTE",
    "microsoft.containerinstance/containergroups": "COMPUTE",
    "microsoft.app/containerapps": "COMPUTE",
    # DATABASE
    "microsoft.sql/servers": "DATABASE",
    "microsoft.sql/servers/databases": "DATABASE",
    "microsoft.dbforpostgresql/flexibleservers": "DATABASE",
    "microsoft.dbforpostgresql/servers": "DATABASE",
    "microsoft.dbformysql/flexibleservers": "DATABASE",
    "microsoft.documentdb/databaseaccounts": "DATABASE",
    "microsoft.cache/redis": "DATABASE",
    # NETWORKING
    "microsoft.network/virtualnetworks": "NETWORKING",
    "microsoft.network/virtualnetworks/subnets": "NETWORKING",
    "microsoft.network/networksecuritygroups": "NETWORKING",
    "microsoft.network/applicationgateways": "NETWORKING",
    "microsoft.network/loadbalancers": "NETWORKING",
    "microsoft.network/privateendpoints": "NETWORKING",
    "microsoft.network/azurefirewalls": "NETWORKING",
    "microsoft.network/publicipaddresses": "NETWORKING",
    # STORAGE
    "microsoft.storage/storageaccounts": "STORAGE",
    "microsoft.compute/disks": "STORAGE",
    # SECURITY
    "microsoft.keyvault/vaults": "SECURITY",
    "microsoft.managedidentity/userassignedidentities": "SECURITY",
    "microsoft.security/assessments": "SECURITY",
    # MONITORING
    "microsoft.insights/components": "MONITORING",
    "microsoft.operationalinsights/workspaces": "MONITORING",
    "microsoft.insights/metricalerts": "MONITORING",
    # INTEGRATION
    "microsoft.apimanagement/service": "INTEGRATION",
    "microsoft.servicebus/namespaces": "INTEGRATION",
    "microsoft.eventgrid/topics": "INTEGRATION",
    # BACKUP
    "microsoft.recoveryservices/vaults": "BACKUP",
}

# Supported Azure Monitor metric catalog per resource type (Section 9)
RESOURCE_METRIC_CATALOG: dict[str, list[dict[str, Any]]] = {
    "microsoft.compute/virtualmachines": [
        {"namespace": "Microsoft.Compute/virtualMachines", "name": "Percentage CPU", "unit": "Percent", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.Compute/virtualMachines", "name": "Network In Total", "unit": "Bytes", "aggregations": ["Total", "Average"]},
        {"namespace": "Microsoft.Compute/virtualMachines", "name": "Network Out Total", "unit": "Bytes", "aggregations": ["Total", "Average"]},
        {"namespace": "Microsoft.Compute/virtualMachines", "name": "OS Disk Read Bytes/sec", "unit": "BytesPerSecond", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Compute/virtualMachines", "name": "OS Disk Write Bytes/sec", "unit": "BytesPerSecond", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Compute/virtualMachines", "name": "Available Memory Bytes", "unit": "Bytes", "aggregations": ["Average"]},
    ],
    "microsoft.web/sites": [
        {"namespace": "Microsoft.Web/sites", "name": "Requests", "unit": "Count", "aggregations": ["Total", "Average"]},
        {"namespace": "Microsoft.Web/sites", "name": "HttpResponseTime", "unit": "Seconds", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.Web/sites", "name": "Http2xx", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Web/sites", "name": "Http4xx", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Web/sites", "name": "Http5xx", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Web/sites", "name": "CpuTime", "unit": "Seconds", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Web/sites", "name": "MemoryWorkingSet", "unit": "Bytes", "aggregations": ["Average"]},
    ],
    "microsoft.containerservice/managedclusters": [
        {"namespace": "Microsoft.ContainerService/managedClusters", "name": "node_cpu_usage_percentage", "unit": "Percent", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.ContainerService/managedClusters", "name": "node_memory_working_set_percentage", "unit": "Percent", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.ContainerService/managedClusters", "name": "kube_pod_status_ready", "unit": "Count", "aggregations": ["Average"]},
        {"namespace": "Microsoft.ContainerService/managedClusters", "name": "pod_restart_count", "unit": "Count", "aggregations": ["Total"]},
    ],
    "microsoft.sql/servers/databases": [
        {"namespace": "Microsoft.Sql/servers/databases", "name": "cpu_percent", "unit": "Percent", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.Sql/servers/databases", "name": "storage_percent", "unit": "Percent", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Sql/servers/databases", "name": "connection_successful", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Sql/servers/databases", "name": "connection_failed", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Sql/servers/databases", "name": "deadlock", "unit": "Count", "aggregations": ["Total"]},
    ],
    "microsoft.dbforpostgresql/flexibleservers": [
        {"namespace": "Microsoft.DBforPostgreSQL/flexibleServers", "name": "cpu_percent", "unit": "Percent", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.DBforPostgreSQL/flexibleServers", "name": "memory_percent", "unit": "Percent", "aggregations": ["Average"]},
        {"namespace": "Microsoft.DBforPostgreSQL/flexibleServers", "name": "storage_percent", "unit": "Percent", "aggregations": ["Average"]},
        {"namespace": "Microsoft.DBforPostgreSQL/flexibleServers", "name": "active_connections", "unit": "Count", "aggregations": ["Average", "Maximum"]},
    ],
    "microsoft.cache/redis": [
        {"namespace": "Microsoft.Cache/Redis", "name": "percentProcessorTime", "unit": "Percent", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Cache/Redis", "name": "usedmemorypercentage", "unit": "Percent", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Cache/Redis", "name": "cachehits", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Cache/Redis", "name": "cachemisses", "unit": "Count", "aggregations": ["Total"]},
    ],
    "microsoft.storage/storageaccounts": [
        {"namespace": "Microsoft.Storage/storageAccounts", "name": "Transactions", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Storage/storageAccounts", "name": "Availability", "unit": "Percent", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Storage/storageAccounts", "name": "Ingress", "unit": "Bytes", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Storage/storageAccounts", "name": "Egress", "unit": "Bytes", "aggregations": ["Total"]},
    ],
    "microsoft.network/applicationgateways": [
        {"namespace": "Microsoft.Network/applicationGateways", "name": "TotalRequests", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Network/applicationGateways", "name": "FailedRequests", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Network/applicationGateways", "name": "HealthyHostCount", "unit": "Count", "aggregations": ["Average"]},
        {"namespace": "Microsoft.Network/applicationGateways", "name": "BackendConnectTime", "unit": "Milliseconds", "aggregations": ["Average"]},
    ],
    "microsoft.insights/components": [
        {"namespace": "Microsoft.Insights/components", "name": "requests/count", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Insights/components", "name": "requests/duration", "unit": "Milliseconds", "aggregations": ["Average", "Maximum"]},
        {"namespace": "Microsoft.Insights/components", "name": "requests/failed", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Insights/components", "name": "exceptions/count", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.Insights/components", "name": "availabilityResults/availabilityPercentage", "unit": "Percent", "aggregations": ["Average"]},
    ],
    "microsoft.apimanagement/service": [
        {"namespace": "Microsoft.ApiManagement/service", "name": "Requests", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.ApiManagement/service", "name": "Duration", "unit": "Milliseconds", "aggregations": ["Average"]},
    ],
    "microsoft.servicebus/namespaces": [
        {"namespace": "Microsoft.ServiceBus/namespaces", "name": "IncomingMessages", "unit": "Count", "aggregations": ["Total"]},
        {"namespace": "Microsoft.ServiceBus/namespaces", "name": "ActiveMessages", "unit": "Count", "aggregations": ["Average"]},
    ],
}


def classify_resource_type(resource_type: str) -> str:
    normalized = (resource_type or "").strip().lower()
    if normalized in RESOURCE_CATEGORY_MAP:
        return RESOURCE_CATEGORY_MAP[normalized]
    if "compute" in normalized or "web/sites" in normalized or "container" in normalized:
        return "COMPUTE"
    if "sql" in normalized or "dbfor" in normalized or "documentdb" in normalized or "cache" in normalized:
        return "DATABASE"
    if "network" in normalized:
        return "NETWORKING"
    if "storage" in normalized or "disk" in normalized:
        return "STORAGE"
    if "keyvault" in normalized or "security" in normalized or "identity" in normalized:
        return "SECURITY"
    if "insights" in normalized or "operationalinsights" in normalized:
        return "MONITORING"
    if "apimanagement" in normalized or "servicebus" in normalized or "eventgrid" in normalized:
        return "INTEGRATION"
    if "recoveryservices" in normalized:
        return "BACKUP"
    return "OTHER"


def get_supported_metrics_for_type(resource_type: str) -> list[dict[str, Any]]:
    normalized = (resource_type or "").strip().lower()
    return RESOURCE_METRIC_CATALOG.get(normalized, [])
