import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Cloud,
  ExternalLink,
  Loader2,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { useApp } from "../contexts/AppContext";
import { api } from "../services/api";

interface OAuthStartResponse {
  authorize_url: string;
  state: string;
  redirect_uri: string;
}

export function LoginPage() {
  const { theme, toggleTheme, user } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const [loginEmail, setLoginEmail] = useState("");
  const [azTenantId, setAzTenantId] = useState("");
  const [redirecting, setRedirecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(() => searchParams.get("az_error"));

  useEffect(() => {
    const azErr = searchParams.get("az_error");
    if (azErr) {
      setErrorMsg(azErr);
      const next = new URLSearchParams(searchParams);
      next.delete("az_error");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleSameTabAzureSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setRedirecting(true);
    setErrorMsg(null);
    try {
      const res = await api.post<OAuthStartResponse>("/auth/azure-oauth/start", {
        tenant_id: azTenantId.trim() || undefined,
        login_hint: loginEmail.trim() || undefined,
        frontend_origin: window.location.origin,
      });
      // Navigate in the exact same browser tab to Microsoft's Azure sign-in page
      window.location.assign(res.authorize_url);
    } catch (err) {
      setRedirecting(false);
      setErrorMsg(err instanceof Error ? err.message : "Failed to start Azure Portal sign-in");
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-8 text-[var(--text-primary)]">
      <div className="animate-page-enter w-full max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm"
              style={{ background: "var(--accent-solid)" }}
            >
              AZ
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Azure Application Intelligence Platform</h1>
              <p className="text-xs text-[var(--text-muted)]">
                Same-window Azure Portal sign-in — enter your credentials and your dashboard loads automatically
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <a
              href="https://portal.azure.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              portal.azure.com
            </a>
            {user && (
              <span className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-secondary)]">
                Session: <strong>{user.display_name}</strong>
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium"
            >
              {theme === "dark" ? "Light Mode" : "Dark Mode"}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          <form onSubmit={handleSameTabAzureSignIn} className="aaiop-card space-y-4 p-6 text-xs lg:col-span-3">
            <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] pb-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <Cloud className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Azure Portal Login</h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Sign in right inside this window with your Microsoft Entra / Azure Portal email & password. No extra tabs opened.
                </p>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-secondary)]">
                Azure Portal Email <span className="font-normal text-[var(--text-muted)]">(optional — pre-fills Microsoft sign-in)</span>
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[var(--text-muted)]" />
                <input
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="name@company.com or outlook/gmail Microsoft account"
                  disabled={redirecting}
                  className="aaiop-input h-10 w-full pl-9 pr-3 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-secondary)]">
                Directory / Tenant ID <span className="font-normal text-[var(--text-muted)]">(optional — auto-detects if left blank)</span>
              </label>
              <input
                value={azTenantId}
                onChange={(e) => setAzTenantId(e.target.value)}
                placeholder="Auto-detect from your Azure Portal account"
                disabled={redirecting}
                className="aaiop-input h-10 w-full px-3 font-mono text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={redirecting}
              className="aaiop-btn-primary flex h-11 w-full items-center justify-center gap-2 text-xs font-semibold"
            >
              {redirecting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Opening Microsoft Azure Sign-In in this window...
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  Sign In with Azure Portal
                </>
              )}
            </button>
          </form>

          <div className="aaiop-card flex flex-col justify-between space-y-4 p-6 text-xs lg:col-span-2">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Same-Tab Sign-In Flow</h3>
              <div className="space-y-2.5 text-[11px] text-[var(--text-secondary)]">
                <div className="rounded-lg bg-[var(--bg-subtle)]/70 p-3">
                  <div className="font-semibold text-[var(--text-primary)]">1. Enter Email & Password</div>
                  <p className="mt-0.5 text-[var(--text-muted)]">
                    Redirects this same tab directly to Microsoft Entra ID&apos;s official login page so your password & MFA stay inside Microsoft.
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--bg-subtle)]/70 p-3">
                  <div className="font-semibold text-[var(--text-primary)]">2. Live Azure Sync</div>
                  <p className="mt-0.5 text-[var(--text-muted)]">
                    Automatically exchanges the PKCE token server-side and imports your Subscriptions, Resource Groups & Resources.
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--bg-subtle)]/70 p-3">
                  <div className="font-semibold text-[var(--text-primary)]">3. Auto-Load Dashboard</div>
                  <p className="mt-0.5 text-[var(--text-muted)]">
                    Returns directly to Global Dashboard in this same tab with all live telemetry ready.
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
              Protected with OAuth 2.0 Authorization Code + PKCE. No passwords or ARM tokens are stored in browser scripts.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
