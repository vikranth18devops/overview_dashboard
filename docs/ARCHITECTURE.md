# AAIOP Architecture Overview

1. **Discovery Engine (`backend/app/discovery/`)**: Queries Azure Resource Graph with pagination and throttling retries, classifies resources into Compute, Database, Networking, Storage, Security, Monitoring, Integration, and Backup, inspects ARM properties, hashes configuration snapshots for drift detection, and extracts confirmed ARM dependencies.
2. **Intelligent Mapping Engine (`backend/app/mapping/`)**: Scores candidate resources against application IDs, tags, naming conventions, resource group locality, and dependency links, emitting confidence scores and evidence strings.
3. **Reusable Grafana-Style Dashboard Engine (`backend/app/dashboards/`)**: Automatically selects an adaptive template based on discovered resource types, generates applicable panels, persists grid coordinates & version history in PostgreSQL, and supports dynamic dashboard variables (`subscription`, `resource_group`, `environment`, `resource`, `resource_type`, `component`, `region`).
4. **Telemetry Engine (`backend/app/monitoring/`)**: Queries Azure Monitor Metrics respecting each resource type's supported namespaces/aggregations, and explicitly reports `Monitoring Not Configured` when telemetry is absent.
5. **Grounded AI Assistant (`backend/app/ai/`)**: Answers operational questions directly from authorized backend tables without fabricating telemetry.
