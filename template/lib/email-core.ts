// Correos automáticos: plantillas y envío por Brevo (300 gratis al día, sin dominio propio) o Resend.
// Sin BREVO_API_KEY ni RESEND_API_KEY no se envía nada (y no pasa nada). Lógica pura: se prueba sola.

export type Email = { to: string; subject: string; html: string; text: string };
export type EmailKind = "welcome" | "plan_active" | "plan_canceled" | "payment_failed";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Correo sencillo y legible en el móvil: título, párrafos y un botón. */
export function renderEmail(o: { product: string; title: string; paragraphs: string[]; cta?: { label: string; url: string }; footer?: string }) {
  const p = o.paragraphs.map((x) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#3f3f46">${esc(x)}</p>`).join("");
  const button = o.cta ? `<p style="margin:24px 0"><a href="${esc(o.cta.url)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${esc(o.cta.label)}</a></p>` : "";
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">` +
    `<div style="max-width:520px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:12px;padding:28px">` +
    `<p style="margin:0 0 20px;font-weight:700;font-size:18px;color:#18181b">${esc(o.product)}</p>` +
    `<h1 style="margin:0 0 16px;font-size:22px;color:#18181b">${esc(o.title)}</h1>${p}${button}</div>` +
    `<p style="font-size:12px;color:#71717a;text-align:center;margin-top:16px">${esc(o.footer ?? `Recibes este correo porque tienes una cuenta en ${o.product}.`)}</p></div></body></html>`;
  const text = [o.title, "", ...o.paragraphs, ...(o.cta ? ["", `${o.cta.label}: ${o.cta.url}`] : [])].join("\n");
  return { html, text };
}

/** Los correos que manda cualquier SaaS de la fábrica. */
export function buildEmail(kind: EmailKind, o: { to: string; product: string; appUrl: string; plan?: string }): Email {
  const m = {
    welcome: { subject: `Bienvenido a ${o.product}`, title: "¡Tu cuenta está lista!", paragraphs: [`Gracias por probar ${o.product}. Empieza desde tu panel: en unos minutos lo tienes funcionando.`, "Si tienes cualquier duda, responde a este correo."], cta: { label: "Ir a mi panel", url: `${o.appUrl}/dashboard` } },
    plan_active: { subject: `Tu plan ${o.plan ?? "de pago"} está activo`, title: `¡Ya tienes el plan ${o.plan ?? "de pago"}!`, paragraphs: ["Recibimos tu pago y tu plan ya está activo. Gracias por confiar en nosotros.", "Puedes ver tu factura o cambiar tu suscripción cuando quieras desde Facturación."], cta: { label: "Ver facturación", url: `${o.appUrl}/dashboard/billing` } },
    plan_canceled: { subject: "Tu suscripción se canceló", title: "Tu suscripción se canceló", paragraphs: ["Tu cuenta sigue funcionando con el plan gratis. No perdiste tus datos.", "Si fue un error o quieres volver, puedes reactivarla en un minuto."], cta: { label: "Ver planes", url: `${o.appUrl}/pricing` } },
    payment_failed: { subject: "No pudimos cobrar tu suscripción", title: "Revisa tu método de pago", paragraphs: ["El último cobro de tu suscripción no se pudo completar. Actualiza tu tarjeta para no perder las funciones de tu plan."], cta: { label: "Actualizar método de pago", url: `${o.appUrl}/dashboard/billing` } },
  }[kind];
  return { to: o.to, subject: m.subject, ...renderEmail({ product: o.product, title: m.title, paragraphs: m.paragraphs, cta: m.cta }) };
}

/** Petición HTTP del proveedor configurado (null si no hay ninguno). EMAIL_API_URL solo para pruebas locales. */
export function providerRequest(e: Email, env: Record<string, string | undefined> = process.env, fromName = "Notificaciones"): { url: string; headers: Record<string, string>; body: unknown } | null {
  const from = env.EMAIL_FROM;
  if (!from) return null;
  if (env.BREVO_API_KEY)
    return { url: env.EMAIL_API_URL ?? "https://api.brevo.com/v3/smtp/email", headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", accept: "application/json" },
      body: { sender: { name: fromName, email: from }, to: [{ email: e.to }], subject: e.subject, htmlContent: e.html, textContent: e.text } };
  if (env.RESEND_API_KEY)
    return { url: env.EMAIL_API_URL ?? "https://api.resend.com/emails", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: { from: `${fromName} <${from}>`, to: [e.to], subject: e.subject, html: e.html, text: e.text } };
  return null;
}
