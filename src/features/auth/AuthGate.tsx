import React from "react';

type AuthMode = "checking" | "setup" | "login" | "forgot" | "reset" | "unavailable" | "authenticated";

async function api<T>(path: string, body?: Record<string, string>): Promise<T> {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "The request could not be completed.");
  return payload;
}

function getResetToken(): string {
  if (typeof window === "undefined") return "";
  const hash = window.location.hash;
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get("token") ?? "";
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = React.useState<AuthMode>("checking");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [setupSecret, setSetupSecret] = React.useState("");
  const resetToken = React.useMemo(getResetToken, []);

  const checkSession = React.useCallback(async () => {
    setError("");
    try {
      const status = await api<{ configured: boolean }>("/api/auth/status");
      if (resetToken) {
        setMode("reset");
        return;
      }
      if (!status.configured) {
        setMode("setup");
        return;
      }
      try {
        await api("/api/auth/me");
        setMode("authenticated");
      } catch {
        setMode("login");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cloud service unavailable.");
      setMode("unavailable");
    }
  }, [resetToken]);

  React.useEffect(() => { void checkSession(); }, [checkSession]);

  async function submit(event: React.FormEvent<HTMLFormElement>, action: string, body: Record<string, string>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ message?: string }>(action, body);
      if (action.endsWith("/setup")) {
        setNotice(result.message || "Account created. Sign in to continue.");
        setPassword("");
        setSetupSecret("");
        setMode("login");
      } else if (action.endsWith("/login")) {
        setMode("authenticated");
      } else if (action.endsWith("/forgot-password")) {
        setNotice(result.message || "If that email is registered, a reset link will be sent.");
      } else if (action.endsWith("/reset-password")) {
        setNotice(result.message || "Password updated. Please sign in.");
        window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/");
        setPassword("");
        setMode("login");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "authenticated") return <>{children}</>;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 text-slate-900">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#0F2442] text-lg font-bold text-white">S</div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F2442]">STONELEDGER</h1>
          <p className="mt-1 text-sm text-slate-500">Every Trip. Every Invoice. Every Rupee.</p>
          <p className="mt-3 text-xs font-medium uppercase tracking-wider text-slate-400">Secure online workspace · Internet required</p>
        </div>

        {mode === "checking" && <p className="py-8 text-center text-sm text-slate-500">Connecting to StoneLedger Cloud…</p>}
        {mode === "unavailable" && (
          <div className="space-y-4">
            <p className="text-sm text-rose-700">{error || "Cloud service unavailable."}</p>
            <p className="text-sm text-slate-500">The online database is not reachable. Check the connection and Cloudflare configuration, then retry.</p>
            <button className="w-full rounded-lg bg-[#0F2442] px-4 py-3 text-sm font-semibold text-white" onClick={() => void checkSession()}>Retry connection</button>
          </div>
        )}

        {mode === "setup" && (
          <form className="space-y-4" onSubmit={(e) => void submit(e, "/api/auth/setup", { setupSecret, username, email, password })}>
            <div><h2 className="text-lg font-semibold">Create your business account</h2><p className="mt-1 text-sm text-slate-500">One shared account for you and your brother. This one-time setup requires the Cloudflare setup secret.</p></div>
            <Field label="One-time setup secret" value={setupSecret} onChange={setSetupSecret} type="password" autoComplete="off" />
            <Field label="Username" value={username} onChange={setUsername} autoComplete="username" />
            <Field label="Recovery email" value={email} onChange={setEmail} type="email" autoComplete="email" />
            <Field label="Password (12 characters minimum)" value={password} onChange={setPassword} type="password" autoComplete="new-password" />
            <Submit busy={busy}>Create account</Submit>
          </form>
        )}

        {mode === "login" && (
          <form className="space-y-4" onSubmit={(e) => void submit(e, "/api/auth/login", { username, password })}>
            <div><h2 className="text-lg font-semibold">Sign in</h2><p className="mt-1 text-sm text-slate-500">Use the shared StoneLedger username and password.</p></div>
            <Field label="Username" value={username} onChange={setUsername} autoComplete="username" />
            <Field label="Password" value={password} onChange={setPassword} type="password" autoComplete="current-password" />
            <Submit busy={busy}>Sign in</Submit>
            <button type="button" className="w-full text-sm font-medium text-[#245A91] hover:underline" onClick={() => { setError(""); setNotice(""); setMode("forgot"); }}>Forgot password?</button>
          </form>
        )}

        {mode === "forgot" && (
          <form className="space-y-4" onSubmit={(e) => void submit(e, "/api/auth/forgot-password", { email })}>
            <div><h2 className="text-lg font-semibold">Reset password</h2><p className="mt-1 text-sm text-slate-500">We’ll send a one-time reset link to your registered recovery email. The link expires in 30 minutes.</p></div>
            <Field label="Recovery email" value={email} onChange={setEmail} type="email" autoComplete="email" />
            <Submit busy={busy}>Send reset link</Submit>
            <button type="button" className="w-full text-sm font-medium text-[#245A91] hover:underline" onClick={() => { setError(""); setNotice(""); setMode("login"); }}>Back to sign in</button>
          </form>
        )}

        {mode === "reset" && (
          <form className="space-y-4" onSubmit={(e) => void submit(e, "/api/auth/reset-password", { token: resetToken, password })}>
            <div><h2 className="text-lg font-semibold">Choose a new password</h2><p className="mt-1 text-sm text-slate-500">Your reset link is single-use and expires after 30 minutes.</p></div>
            {!resetToken && <p className="text-sm text-rose-700">The reset link is missing its token. Request a new link.</p>}
            <Field label="New password (12 characters minimum)" value={password} onChange={setPassword} type="password" autoComplete="new-password" />
            <Submit busy={busy} disabled={!resetToken}>Update password</Submit>
          </form>
        )}

        {error && mode !== "unavailable" && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        <p className="mt-7 border-t border-slate-100 pt-4 text-center text-xs text-slate-400">Business data is stored in the secure StoneLedger cloud workspace.</p>
      </section>
    </main>
  );
}

function Field({ label, value, onChange, type = "text", autoComplete }: { label: string; value: string; onChange: (value: string) => void; type?: string; autoComplete?: string }) {
  return <label className="block space-y-1.5"><span className="text-sm font-medium text-slate-700">{label}</span><input required value={value} onChange={(e) => onChange(e.target.value)} type={type} autoComplete={autoComplete} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-[#245A91] focus:ring-2 focus:ring-blue-100" /></label>;
}

function Submit({ children, busy, disabled = false }: { children: React.ReactNode; busy: boolean; disabled?: boolean }) {
  return <button disabled={busy || disabled} className="w-full rounded-lg bg-[#0F2442] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#19385f] disabled:cursor-not-allowed disabled:opacity-60">{busy ? "Please wait…" : children}</button>;
}
