# RBAC & Security Model

AAIOP implements tenant-isolated, role-based access control across six enterprise roles:

| Role | Scope |
| --- | --- |
| **Platform Administrator** | Full administrative access including Azure connections, notification channels, applications, dashboards, and audit logs. |
| **Azure Administrator** | Manage Azure connections, run discovery jobs, onboard applications, approve mappings, and configure dashboards. |
| **Application Owner** | Onboard applications, review/approve resource mappings, manage dashboards, and configure SLO targets. |
| **SRE Engineer** | Manage dashboards, panels, SLOs, alerts, and incident workflows. |
| **Security Engineer** | View security recommendations, certificates, and mitigate/dismiss security findings. |
| **Read-only Viewer** | Read-only access to portfolio, dashboards, topology, and telemetry; all write endpoints return `403 Forbidden`. |
