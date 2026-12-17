const BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

let activeRole = "Platform Administrator";
let activeTenantId = "11111111-1111-4111-8111-111111111111";
let activeUserEmail = "";
let activeAccessToken = localStorage.getItem("aaiop_access_token") || "";

export function setApiContext(role: string, tenantId: string, userEmail = "") {
  activeRole = role;
  activeTenantId = tenantId;
  activeUserEmail = userEmail;
}

export function setApiAuthToken(token: string | null) {
  activeAccessToken = token || "";
  if (activeAccessToken) {
    localStorage.setItem("aaiop_access_token", activeAccessToken);
  } else {
    localStorage.removeItem("aaiop_access_token");
  }
}

const READ_ONLY_POST_ALLOWLIST = new Set([
  "/auth/session",
  "/auth/azure-login",
  "/auth/azure-device/start",
  "/auth/azure-device/poll",
  "/auth/azure-oauth/start",
  "/auth/azure-oauth/exchange",
  "/metrics/query",
  "/applications/mapping/preview",
  "/automation/preview",
  "/ai/ask",
]);

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const cleanPath = path.split("?")[0];
  if (
    (activeRole === "End User" || activeRole === "Read-only Viewer") &&
    method !== "GET" &&
    !(method === "POST" && READ_ONLY_POST_ALLOWLIST.has(cleanPath))
  ) {
    throw new Error(`Read-only role '${activeRole}' cannot perform edit or write actions.`);
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-AAIOP-Role": activeRole,
    "X-AAIOP-Tenant-Id": activeTenantId,
    ...(activeAccessToken ? { Authorization: `Bearer ${activeAccessToken}` } : {}),
    ...(activeUserEmail ? { "X-AAIOP-User-Email": activeUserEmail } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      message = errBody.detail || errBody.message || message;
    } catch {
      // ignore non-json errors
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path, { method: "GET" }),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: body !== undefined ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
