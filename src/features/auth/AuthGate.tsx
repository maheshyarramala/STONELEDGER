import React from "react";
import App from "../../App";
import { fetchCloudStatus, subscribeCloudAuthExpired } from "../../lib/cloudData";
import { CloudMigrationWizard } from "./CloudMigrationWizard";

export interface AuthenticatedCloudUser {
  username: string;
  email: string;
}

type Mode =
  | "checking"
  | "setup"
  | "login"
  | "forgot"
  | "reset"
  | "unavailable"
  | "migration"
  | "authenticated";

async function api<T>(path: string, body?: Record<string, string>): Promise<T> {
  const r = await fetch(path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || "Request failed.");
  return d;
}

function resetToken(): string {
  const h = window.location.hash;
  return new URLSearchParams(h.includes("?") ? h.slice(h.indexOf("?") + 1) : "").get("token") ?? "";
}

export function AuthGate() {
  const [mode, setMode] = React.useState<Mode>("checking");
  const [user, setUser] = React.useState<AuthenticatedCloudUser | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [setupSecret, setSetupSecret] = React.useState("");
  const token = React.useMemo(resetToken, []);

  const enterWorkspace = React.useCallback(async () => {
    const me = await api<{ authenticated: boolean; user?: AuthenticatedCloudUser }>("/api/auth/me");
    if (!me.authenticated || !me.user) {
      setUser(null);
      setMode("login");
      return;
    }
    setUser(me.user);
    const status = await fetchCloudStatus();
    if (status.total > 0 || status.migrationCompleted) {
      setMode("authenticated");
    } else {
      setMode("migration");
    }
  }, []);

  const check = React.useCallback(async () => {
    setError("");
    setMode("checking");
    try {
      const s = await api<{ configured: boolean }>("/api/auth/status");
      if (token) {
        setMode("reset");
        return;
      }
      if (!s.configured) {
        setMode("setup");
        return;
      }
      try {
        await enterWorkspace();
      } catch (e) {
        if (e instanceof Error && /session|sign in/i.test(e.message)) {
          setUser(null);
          setMode("login");
        } else {
          // If /api/auth/me returns 401 before status, check cleanly
          try {
            await api("/api/auth/me");
            setError(e instanceof Error ? e.message : "Cloud database unavailable.");
            setMode("unavailable");
          } catch {
            setUser(null);
            setMode("login");
          }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cloud API unavailable.");
      setMode("unavailable");
    }
  }, [token, enterWorkspace]);

  React.useEffect(() => {
    void check();
  }, [check]);

  React.useEffect(() => {
    return subscribeCloudAuthExpired(() => {
      setUser(null);
      setNotice("");
      setError("Your session expired. Sign in again to continue.");
      setMode("login");
    });
  }, []);

  const handleSignOut = React.useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      // Clear client session state even if network dropped
    }
    setUser(null);
    setPassword("");
    setError("");
    setNotice("Signed out of StoneLedger Cloud.");
    setMode("login");
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>, path: string, body: Record<string, string>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await api<{ message?: string }>(path, body);
      if (path.endsWith("/setup")) {
        setNotice(r.message || "Account created. Sign in.");
        setMode("login");
        setPassword("");
        setSetupSecret("");
      } else if (path.endsWith("/login")) {
        setPassword("");
        await enterWorkspace();
      } else if (path.endsWith("/forgot-password")) {
        setNotice(r.message || "If registered, a reset link will be sent.");
      } else {
        setNotice(r.message || "Password updated. Sign in again.");
        window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/");
        setMode("login");
        setPassword("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "authenticated" && user) {
    return <App user={user} onSignOut={() => void handleSignOut()} />;
  }

  if (mode === "migration") {
    return (
      <CloudMigrationWizard
        onComplete={() => setMode("authenticated")}
        onSkip={() => setMode("authenticated")}
      />
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 text-slate-900">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
        <header className="mb-7 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#0F2442] text-lg font-bold text-white">
            S
          </div>
          <h1 className="text-2xl font-bold text-[#0F2442]">STONELEDGER</h1>
          <p className="mt-1 text-sm text-slate-500">Every Trip. Every Invoice. Every Rupee.</p>
          <p className="mt-3 text-xs font-medium uppercase tracking-wider text-slate-400">
            Shared Cloud Workspace · Cloudflare D1
          </p>
        </header>

        {mode === "checking" && (
          <p className="py-8 text-center text-sm text-slate-500">Connecting to StoneLedger Cloud…</p>
        )}

        {mode === "unavailable" && (
          <div className="space-y-4">
            <p className="text-sm text-rose-700">{error}</p>
            <p className="text-sm text-slate-500">
              Check your internet connection and Cloudflare D1 configuration.
            </p>
            <button
              className="w-full rounded-lg bg-[#0F2442] p-3 text-sm font-semibold text-white"
              onClick={() => void check()}
            >
              Retry connection
            </button>
          </div>
        )}

        {mode === "setup" && (
          <form
            className="space-y-4"
            onSubmit={(e) => void submit(e, "/api/auth/setup", { setupSecret, username, email, password })}
          >
            <div>
              <h2 className="text-lg font-semibold">Create your shared account</h2>
              <p className="mt-1 text-sm text-slate-500">One-time setup for your shared cloud workspace.</p>
            </div>
            <Field label="One-time setup secret" value={setupSecret} onChange={setSetupSecret} type="password" />
            <Field label="Username" value={username} onChange={setUsername} />
            <Field label="Recovery email" value={email} onChange={setEmail} type="email" />
            <Field label="Password (12 characters minimum)" value={password} onChange={setPassword} type="password" />
            <Submit busy={busy}>Create account</Submit>
          </form>
        )}

        {mode === "login" && (
          <form
            className="space-y-4"
            onSubmit={(e) => void submit(e, "/api/auth/login", { username, password })}
          >
            <h2 className="text-lg font-semibold">Sign in</h2>
            <Field label="Username" value={username} onChange={setUsername} />
            <Field label="Password" value={password} onChange={setPassword} type="password" />
            <Submit busy={busy}>Sign in</Submit>
            <button
              type="button"
              className="w-full text-sm font-medium text-blue-800"
              onClick={() => {
                setMode("forgot");
                setError("");
                setNotice("");
              }}
            >
              Forgot password?
            </button>
          </form>
        )}

        {mode === "forgot" && (
          <form
            className="space-y-4"
            onSubmit={(e) => void submit(e, "/api/auth/forgot-password", { email })}
          >
            <h2 className="text-lg font-semibold">Password recovery</h2>
            <p className="text-sm text-slate-500">
              A one-time link will be sent to your registered email. It expires in 30 minutes.
            </p>
            <Field label="Recovery email" value={email} onChange={setEmail} type="email" />
            <Submit busy={busy}>Send reset link</Submit>
            <button type="button" className="w-full text-sm text-blue-800" onClick={() => setMode("login")}>
              Back to sign in
            </button>
          </form>
        )}

        {mode === "reset" && (
          <form
            className="space-y-4"
            onSubmit={(e) => void submit(e, "/api/auth/reset-password", { token, password })}
          >
            <h2 className="text-lg font-semibold">Choose a new password</h2>
            <Field label="New password (12 characters minimum)" value={password} onChange={setPassword} type="password" />
            <Submit busy={busy} disabled={!token}>Update password</Submit>
          </form>
        )}

        {error && mode !== "unavailable" && (
          <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
            {notice}
          </p>
        )}

        <p className="mt-7 border-t border-slate-100 pt-4 text-center text-xs text-slate-400">
          Secure sign-in · Email-only recovery
        </p>
      </section>
    </main>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <input
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

function Submit({
  children,
  busy,
  disabled = false,
}: {
  children: React.ReactNode;
  busy: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      disabled={busy || disabled}
      className="w-full rounded-lg bg-[#0F2442] px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
    >
      {busy ? "Please wait…" : children}
    </button>
  );
}
