import { Env, json } from "../_lib/auth";

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const row = await env.DB.prepare("SELECT id FROM app_users WHERE id = 1").first<{id:number}>();
  return json({ configured: !!row });
};
