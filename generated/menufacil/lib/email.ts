import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { product } from "@/lib/product";
import { appUrl } from "@/lib/stripe";
import { buildEmail, providerRequest, type Email, type EmailKind } from "./email-core";

/** Envía un correo. Nunca rompe la petición que lo dispara: si falla, lo registra en el log del servidor. */
export async function sendEmail(e: Email): Promise<boolean> {
  const req = providerRequest(e, process.env, product.name);
  if (!req) return false; // sin proveedor configurado
  try {
    const r = await fetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), cache: "no-store" });
    if (!r.ok) console.error(`Correo «${e.subject}» rechazado (${r.status}): ${(await r.text()).slice(0, 200)}`);
    return r.ok;
  } catch (err) {
    console.error(`Correo «${e.subject}» no enviado:`, err);
    return false;
  }
}

/**
 * Envía un correo de los de la fábrica una sola vez por (usuario, tipo, clave): `email_log` evita repetidos
 * aunque un webhook llegue dos veces. La clave distingue envíos legítimos repetidos (p. ej. el id de la suscripción).
 */
export async function sendOnce(kind: EmailKind, userId: string, key: string, o: { to?: string | null; plan?: string }) {
  if (!o.to || !providerRequest({ to: o.to, subject: "", html: "", text: "" })) return false;
  const db = createAdminClient();
  const { error } = await db.from("email_log").insert({ user_id: userId, kind, key });
  if (error) return false; // ya enviado (clave única) o sin tabla
  const ok = await sendEmail(buildEmail(kind, { to: o.to, product: product.name, appUrl: appUrl(), plan: o.plan }));
  if (!ok) await db.from("email_log").delete().match({ user_id: userId, kind, key }); // se reintentará
  return ok;
}

/** Correo del usuario (de su perfil), para los avisos que salen de webhooks. */
export async function userEmail(userId: string) {
  const { data } = await createAdminClient().from("profiles").select("email").eq("id", userId).maybeSingle();
  return (data?.email as string | undefined) ?? null;
}
