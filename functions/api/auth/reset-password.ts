import { Env, PASSWORD_ITERATIONS, fail, json, passwordHash, randomToken, readJson, sameOrigin, sha256Hex } from "../_lib/auth";

interface ResetBody { token: string; password: string }

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return fail("Request origin could not be verified.", 403);
  const body = await readJson<ResetBody>(request);
  if (!body || typeof body.token !== "string" || typeof body.password !== "string") return fail("Invalid password reset request.", 400);
  if (!/^[a-f0-9]{64}$/.test(body.token)) return fail("This reset link is invalid or has expired.", 400);
  if (body.password.length < 12 || body.password.length > 128) return fail("Password must be 12–128 characters.", 400);
  const tokenHash = await sha256Hex(body.token);
  const token = await env.DB.prepare("SELECT id,user_id FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(tokenHash, new Date().toISOString()).first<{id:string;user_id:number}>();
  if (!token) return fail("This reset link is invalid or has expired.", 400);
  const salt = randomToken(16);
  const hash = await passwordHash(body.password, salt);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE app_users SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM password_reset_tokens WHERE id = ? AND used_at IS NULL AND expires_at > ?)")
      .bind(hash, salt, PASSWORD_ITERATIONS, now, token.user_id, token.id, now),
    env.DB.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, token.id),
    env.DB.prepare("DELETE FROM auth_sessions WHERE user_id = ?").bind(token.user_id),
    env.DB.prepare("INSERT INTO cloud_audit_log(id,actor_user_id,action,details_json,created_at) VALUES(?,?,'password_reset',?,?)")
      .bind(crypto.randomUUID(), token.user_id, JSON.stringify({ sessionsRevoked: true }), now),
  ]);
  return json({ success: true, message: "Password updated. Please sign in again." });
};
