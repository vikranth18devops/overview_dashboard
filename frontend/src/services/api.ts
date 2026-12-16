const BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

let activeRole = "Platform Administrator";
let activeTenantId = "11111111-1111-4111-8111-111111111111";

export function setApiContext(role: string, tenantId: string) {
  activeRole = role;
  activeTenantId = tenantId;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-AAIOP-Role": activeRole,
    "X-AAIOP-Tenant-Id": activeTenantId,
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
