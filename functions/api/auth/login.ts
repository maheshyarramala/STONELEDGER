import { Env, PASSWORD_ITERATIONS, clientIp, createSession, fail, json, passwordHash, readJson, rateLimit, sameOrigin, sessionCookie } from "../_lib/auth";

interface LoginBody { username: string; password: string }

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return fail("Request origin could not be verified.", 403);
  const body = await readJson<LoginBody>(request);
  if (!body || typeof body.username !== "string" || typeof body.password !== "string") return fail("Enter your username and password.", 400);
  const ip = clientIp(request);
  if (!(await rateLimit(env, `login:ip:${ip}`, 12, 900)) ||
      !(await rateLimit(env, `login:user:${body.username.trim().toLowerCase()}`, 8, 900))) {
    return fail("Too many sign-in attempts. Please try again later.", 429);
  }
  const user = await env.DB.prepare("SELECT id,username,email,password_hash,password_salt,password_iterations FROM app_users WHERE username = ? COLLATE NOCASE")
    .bind(body.username.trim()).first<{id:number;username:string;email:string;password_hash:string;password_salt:string;password_iterations:number}>();
  const salt = user?.password_salt ?? "00000000000000000000000000000000";
  const candidate = await passwordHash(body.password, salt, user?.password_iterations ?? PASSWORD_ITERATIONS);
  if (!user || candidate !== user.password_hash) return fail("Username or password is incorrect.", 401);
  const token = await createSession(env, user.id);
  await env.DB.prepare("INSERT INTO cloud_audit_log(id,actor_user_id,action,created_at) VALUES(?,?,'login',?)")
    .bind(crypto.randomUUID(), user.id, new Date().toISOString()).run();
  return json({ success: true, user: { username: user.username, email: user.email } }, 200, { "Set-Cookie": sessionCookie(token) });
};
