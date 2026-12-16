# Azure Application Intelligence & Observability Platform (AAIOP)

AAIOP is a full-stack enterprise Azure application onboarding, automated resource discovery, intelligent component mapping, architecture topology, FinOps, security, certificate tracking, SRE management, and Grafana-style observability platform.

## Architecture

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS v4, TanStack Query, React Router, Apache ECharts, React Grid Layout, React Flow, Lucide React
- **Backend**: Python, FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic, Azure SDK (`azure-identity`, `azure-mgmt-resourcegraph`, `azure-mgmt-resource`, `azure-mgmt-monitor`, `azure-mgmt-costmanagement`, `azure-mgmt-security`, `azure-keyvault-certificates`)
- **Database**: PostgreSQL 15+ (with SQLite compatibility for zero-config local dev & pytest)
- **Theme**: Lightweight Crisp Cloud Light default with instant Grafana-inspired Dark Observability toggle

## Quick Start (Local Development)

### 1. Backend
```bash
cd backend
.venv/bin/alembic upgrade head
.venv/bin/uvicorn app.main:app --reload --port 8000
```
API docs are available at `http://localhost:8000/docs`.

### 2. Frontend
```bash
cd frontend
npm run dev
```
Open `http://localhost:5173`.

### 3. Docker Compose (PostgreSQL + Backend + Frontend)
```bash
docker compose up --build
```
Open `http://localhost:3000`.

## Running Tests
```bash
cd backend && .venv/bin/pytest -v
cd frontend && npm run build
```

## Demo Mode vs Live Azure Mode
When no live Azure Service Principal or Managed Identity credentials are configured, AAIOP boots a strictly isolated Demo Mode (`is_demo=true`) with realistic multi-subscription Azure resources, telemetry, alerts, certificates, cost records, and security findings. Demo data is always clearly labeled and never mixed with real Azure telemetry.
