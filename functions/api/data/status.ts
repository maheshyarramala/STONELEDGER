import { Env, currentUser, fail, json } from "../_lib/auth";
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const [rows, mig] = await Promise.all([
    env.DB.prepare("SELECT table_name, COUNT(*) AS count FROM business_records GROUP BY table_name").all<{ table_name: string; count: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS completed FROM cloud_migrations WHERE status = 'completed'").first<{ completed: number }>(),
  ]);
  const tables: Record<string, number> = {};
  let total = 0;
  for (const row of rows.results ?? []) {
    tables[row.table_name] = row.count;
    total += row.count;
  }
  return json({
    total,
    tables,
    migrationCompleted: Number(mig?.completed ?? 0) > 0,
    completedMigrations: Number(mig?.completed ?? 0),
  });
};
