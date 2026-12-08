import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendOnce, userEmail } from "@/lib/email";

/**
 * Recordatorios diarios. Cada SaaS añade aquí los suyos (p. ej. citas de mañana), siempre con sendOnce()
 * y una clave por día o por evento para no repetir. Devuelve cuántos correos se enviaron.
 */
export async function dailyReminders(): Promise<number> {
  const db = createAdminClient();
  let sent = 0;
  // Pagos fallidos: un aviso por suscripción y semana mientras siga sin pagarse.
  const week = new Date().toISOString().slice(0, 10).replace(/-\d\d$/, "") + "-s" + Math.ceil(new Date().getUTCDate() / 7);
  const { data } = await db.from("subscriptions").select("user_id, subscription_id").eq("status", "past_due").limit(200);
  for (const s of data ?? [])
    if (await sendOnce("payment_failed", s.user_id, `${s.subscription_id ?? ""}:${week}`, { to: await userEmail(s.user_id) })) sent++;
  return sent;
}
