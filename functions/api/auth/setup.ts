import { Env, PASSWORD_ITERATIONS, clientIp, fail, json, passwordHash, randomToken, rateLimit, readJson, sameOrigin } from "../_lib/auth";

interface SetupBody { setupSecret: string; username: string; email: string; password: string }

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return fail("Request origin could not be verified.", 403);
  if (!(await rateLimit(env, `setup:ip:${clientIp(request)}`, 5, 3600))) return fail("Too many setup attempts. Try again later.", 429);
  const body = await readJson<SetupBody>(request);
  if (!body || typeof body.setupSecret !== "string" || typeof body.username !== "string" ||
      typeof body.email !== "string" || typeof body.password !== "string") return fail("Invalid setup details.", 400);
  if (!env.SETUP_SECRET || body.setupSecret !== env.SETUP_SECRET) return fail("Initial setup is not authorized.", 403);
  const username = body.username.trim();
  const email = body.email.trim().toLowerCase();
  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) return fail("Username must be 3–32 characters using letters, numbers, dot, underscore or hyphen.", 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Enter a valid recovery email address.", 400);
  if (body.password.length < 12 || body.password.length > 128) return fail("Password must be 12–128 characters.", 400);
  const salt = randomToken(16);
  const hash = await passwordHash(body.password, salt);
  const now = new Date().toISOString();
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO app_users(id,username,email,password_hash,password_salt,password_iterations,created_at,updated_at) VALUES(1,?,?,?,?,?,?,?)"
  ).bind(username, email, hash, salt, PASSWORD_ITERATIONS, now, now).run();
  if (!result.meta.changes) return fail("StoneLedger account setup has already been completed.", 409);
  await env.DB.prepare("INSERT INTO cloud_audit_log(id,actor_user_id,action,details_json,created_at) VALUES(?,1,'account_initialized',?,?)")
    .bind(crypto.randomUUID(), JSON.stringify({ username }), now).run();
  return json({ success: true, message: "StoneLedger account created. You can now sign in." }, 201);
};
