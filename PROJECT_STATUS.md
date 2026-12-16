# PROJECT_STATUS.md

Last updated: 2026-12-15

## Completed Modules
- **Phase 1 — Foundation**: Modular project structure (`frontend/`, `backend/`, `docker/`, `docs/`), FastAPI backend, SQLAlchemy 2.0 + Alembic 33-table schema, Fernet secret encryption, RBAC (6 roles), enterprise sidebar with all 22 navigation modules, Crisp Cloud Light + Grafana Dark theme switcher.
- **Phase 2 — Azure Connection**: Entra ID / Service Principal / Managed Identity / Demo connection management, secret protection, connectivity validation, tenant & subscription discovery, dynamic resource group listing.
- **Phase 3 — Resource Discovery**: Azure Resource Graph client with pagination & retry/backoff, automatic resource classification across 8+ categories, ARM configuration snapshots, dependency extraction, continuous discovery background worker, and job history.
- **Phase 4 — Application Onboarding**: Full 8-step Onboarding Wizard, intelligent mapping preview with confidence scores & evidence, approve/reject/exclude/mark-shared actions, and onboarding completion flow.
- **Phase 5 & 6 — Grafana-Style Dashboard Engine**: Reusable adaptive dashboard generator, Apache ECharts visualizations (timeseries, line, area, bar, stacked, gauge, stat, pie, heatmap, table, alert panel), React Grid Layout drag & resize persisted to DB, time range selector, auto-refresh, dashboard variables, Add Panel wizard with live preview, clone/duplicate/export/delete, version history.
- **Phase 7 & 8 — Azure Observability & Intelligence**: Infrastructure monitoring, Database intelligence, React Flow Architecture & Dependency Map, SRE SLO/SLI & Error Budgets, Security & Defender recommendations, Cost Intelligence (direct vs estimated shared allocation), Certificate expiry tracking, Alerts & Incidents, Configuration Drift & Change Intelligence, Reports, Audit Logs, Platform Settings.
- **Phase 9 — AI Application Assistant**: Grounded operational assistant querying live backend application, resource, certificate, cost, security, drift, and SRE records.
- **Phase 10 — Production Readiness**: Dockerfiles, Docker Compose, Nginx proxy, `.env.example`, README, Azure Setup Guide, RBAC docs, Architecture docs, and automated pytest + TypeScript/Vite build verification.

## Implemented APIs
- `GET /api/auth/me`, `POST /api/auth/session`
- `GET /api/azure/tenants`, `GET/POST/DELETE /api/azure/connections`, `POST /api/azure/connections/{id}/test`, `GET /api/azure/subscriptions`, `GET /api/azure/resource-groups`, `GET /api/azure/resources`, `GET /api/azure/resources/{id}/configuration`
- `POST /api/discovery/start`, `GET /api/discovery/jobs`, `GET /api/discovery/{job_id}`, `GET /api/discovery/{job_id}/resources`
- `GET/POST /api/applications`, `GET/PUT/DELETE /api/applications/{id}`, `GET/POST /api/applications/{id}/mappings`, `POST /api/mapping/preview`, `PUT /api/mappings/{id}`, `GET /api/applications/{id}/topology`, `POST /api/applications/{id}/dependencies`
- `GET /api/dashboards`, `GET/POST /api/applications/{id}/dashboards`, `GET/PUT/DELETE /api/dashboards/{id}`, `POST /api/dashboards/{id}/duplicate`, `POST /api/dashboards/{id}/panels`, `POST /api/panels/{id}/clone`, `DELETE /api/panels/{id}`, `GET /api/applications/{id}/metrics`, `POST /api/metrics/query`, `GET /api/metrics/catalog`
- `GET /api/monitoring/overview`, `GET /api/monitoring/infrastructure`, `GET /api/monitoring/databases`, `GET /api/sre`, `POST /api/sre/slos`, `GET /api/security`, `PUT /api/security/findings/{id}`, `GET /api/cost`, `GET /api/certificates`, `GET /api/alerts`, `POST /api/alerts/{id}/acknowledge`, `POST /api/alerts/{id}/resolve`, `GET/POST /api/incidents`, `PUT /api/incidents/{id}/resolve`, `GET /api/drift`, `POST /api/ai/ask`, `GET /api/audit`, `GET/POST /api/settings/notifications`

## Database Migrations
- `backend/alembic/versions/b9458509e415_initial_schema.py` — 33 normalized tables with UUID PKs, FKs, indexes, and cross-dialect JSONB/JSON support.

## Tests & Verification
- Backend `pytest`: 6/6 integration tests passing (`backend/tests/test_platform_api.py`).
- Frontend `tsc -b && vite build`: 0 TypeScript errors, production bundle compiled cleanly.

## Known Limitations
- Live Azure Monitor, Cost Management, Key Vault, and Defender APIs execute against real Azure credentials when configured; without credentials in local development, AAIOP operates in clearly labeled Demo Mode.
- Local PostgreSQL service is not pre-started in this macOS environment, so local dev defaults to SQLite while `docker-compose.yml` provisions PostgreSQL 15.

## Next Implementation Steps
- Optional: Run `docker compose up --build` with a live Entra ID Service Principal to validate against customer Azure subscriptions.
