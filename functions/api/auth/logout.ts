import { Env, clearSessionCookie, fail, json, sha256Hex, sameOrigin } from "../_lib/auth";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return fail("Request origin could not be verified.", 403);
  const cookie = request.headers.get("Cookie") ?? "";
  const match = cookie.match(/(?:^|;\\s*)stoneledger_session=([a-f0-9]{64})(?:;|$)/);
  if (match) await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(await sha256Hex(match[1])).run();
  return json({ success: true }, 200, { "Set-Cookie": clearSessionCookie() });
};
