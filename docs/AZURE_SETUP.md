# Azure Setup Guide (Least-Privilege Read-Only)

AAIOP operates strictly in **read-only mode** against customer Azure subscriptions and never modifies or deploys customer infrastructure.

## 1. Create a Service Principal (or Use Managed Identity)
Assign only least-privilege read-only roles at the Tenant Root or target Subscription scope:
- `Reader`
- `Monitoring Reader`
- `Cost Management Reader` (optional for FinOps)
- `Security Reader` (optional for Defender for Cloud)
- `Key Vault Reader` + certificate metadata read permission (`Certificates/Get`, never private keys)

## 2. Connect in AAIOP
1. Navigate to **Azure Connections** in the sidebar.
2. Click **Add Azure Connection**.
3. Choose **Service Principal** or **Managed Identity** and supply your Directory (Tenant) ID, Application (Client) ID, and Client Secret.
4. Client secrets are encrypted at rest with Fernet (`AAIOP_SECRET_KEY`) and are never exposed to the frontend or logs.
5. Click **Test / Reconnect** to validate and pull accessible subscriptions.
