import { Env, clientIp, fail, json, randomToken, rateLimit, readJson, sameOrigin, sha256Hex } from "../_lib/auth";

interface ForgotBody { email: string }

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return fail("Request origin could not be verified.", 403);
  const body = await readJson<ForgotBody>(request);
  if (!body || typeof body.email !== "string") return fail("Enter your recovery email address.", 400);
  const email = body.email.trim().toLowerCase();
  if (!(await rateLimit(env, `forgot:ip:${clientIp(request)}`, 5, 3600)) ||
      !(await rateLimit(env, `forgot:email:${email}`, 3, 3600))) {
    return fail("Too many reset requests. Please try again later.", 429);
  }
  const generic = { success: true, message: "If that email is registered, a password reset link will be sent shortly." };
  const user = await env.DB.prepare("SELECT id,email FROM app_users WHERE email = ? COLLATE NOCASE").bind(email).first<{id:number;email:string}>();
  if (!user) return json(generic);
  if (!env.RESEND_API_KEY || !env.MAIL_FROM || !env.APP_BASE_URL) return fail("Password recovery email is not configured yet. Contact the StoneLedger administrator.", 503);
  const token = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 60_000);
  await env.DB.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL")
    .bind(now.toISOString(), user.id).run();
  await env.DB.prepare("INSERT INTO password_reset_tokens(id,user_id,token_hash,created_at,expires_at) VALUES(?,?,?,?,?)")
    .bind(crypto.randomUUID(), user.id, await sha256Hex(token), now.toISOString(), expires.toISOString()).run();
  const resetUrl = `${env.APP_BASE_URL.replace(/\/$/, "")}/#/reset-password?token=${encodeURIComponent(token)}`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [user.email],
      subject: "Reset your StoneLedger password",
      html: `<p>A password reset was requested for your StoneLedger account.</p><p><a href="${resetUrl}">Reset password</a></p><p>This one-time link expires in 30 minutes. If you did not request it, ignore this email.</p>`,
    }),
  });
  if (!response.ok) return fail("Password reset email could not be sent. Please try again later.", 502);
  return json(generic);
};
