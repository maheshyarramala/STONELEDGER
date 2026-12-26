export interface Env {
  DB: D1Database;
  SETUP_SECRET: string;
  RESEND_API_KEY: string;
  MAIL_FROM: string;
  APP_BASE_URL: string;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
}

const SESSION_COOKIE = "stoneledger_session";
const SESSION_DAYS = 14;
const encoder = new TextEncoder();
export const PASSWORD_ITERATIONS = 100_000;

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  const out = new Headers(headers);
  out.set("content-type", "application/json; charset=utf-8");
  out.set("cache-control", "no-store");
  out.set("x-content-type-options", "nosniff");
  return new Response(JSON.stringify(data), { status, headers: out });
}

export function fail(message: string, status: number): Response {
  return json({ error: message }, status);
}

export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return !!origin && origin === new URL(request.url).origin;
}

export async function readJson<T>(request: Request): Promise<T | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) return null;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 1_000_000) return null;
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function randomToken(bytes = 32): string {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(value, (part) => part.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (part) => part.toString(16).padStart(2, "0")).join("");
}

export async function passwordHash(password: string, saltHex: string, iterations = PASSWORD_ITERATIONS): Promise<string> {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g) ?? [], (part) => parseInt(part, 16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return Array.from(new Uint8Array(bits), (part) => part.toString(16).padStart(2, "0")).join("");
}

export function sessionCookie(token: string, maxAge = SESSION_DAYS * 86400): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function clearSessionCookie(): string {
  return sessionCookie("", 0);
}

export async function currentUser(request: Request, env: Env): Promise<AuthUser | null> {
  const cookie = request.headers.get("Cookie") ?? "";
  const match = cookie.match(/(?:^|;\s*)stoneledger_session=([a-f0-9]{64})(?:;|$)/);
  if (!match) return null;
  const tokenHash = await sha256Hex(match[1]);
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.email, s.id AS session_id
     FROM auth_sessions s JOIN app_users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).bind(tokenHash, new Date().toISOString()).first<{id:number;username:string;email:string;session_id:string}>();
  if (!row) return null;
  await env.DB.prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), row.session_id).run();
  return { id: row.id, username: row.username, email: row.email };
}

export async function rateLimit(env: Env, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT window_started_at, attempts FROM auth_rate_limits WHERE bucket_key = ?")
    .bind(key).first<{window_started_at:number;attempts:number}>();
  if (!row || now - row.window_started_at >= windowSeconds) {
    await env.DB.prepare(
      "INSERT INTO auth_rate_limits(bucket_key, window_started_at, attempts) VALUES(?, ?, 1) ON CONFLICT(bucket_key) DO UPDATE SET window_started_at=excluded.window_started_at, attempts=1"
    ).bind(key, now).run();
    return true;
  }
  if (row.attempts >= limit) return false;
  await env.DB.prepare("UPDATE auth_rate_limits SET attempts = attempts + 1 WHERE bucket_key = ?").bind(key).run();
  return true;
}

export async function createSession(env: Env, userId: number): Promise<string> {
  const token = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000);
  await env.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,token_hash,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)"
  ).bind(crypto.randomUUID(), userId, await sha256Hex(token), now.toISOString(), expires.toISOString(), now.toISOString()).run();
  return token;
}

export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}
