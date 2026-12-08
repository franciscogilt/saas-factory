// Cobro con Paddle de punta a punta (sin cuenta): Paddle simulado (tools/paddle-mock.mjs) + webhook firmado.
// Se ejecuta DESPUÉS de tests/e2e.test.mjs (usa el restaurante con 25 productos que deja creado), con la app arrancada con:
//   PADDLE_API_KEY=pdl_sdbx_apikey_test PADDLE_API_URL=http://localhost:54400 PADDLE_WEBHOOK_SECRET=whsec_test
//   NEXT_PUBLIC_PADDLE_CLIENT_TOKEN=test_token PRICE_PRO=pri_pro_test SUPABASE_SERVICE_ROLE_KEY=<jwt con role service_role>
//   BREVO_API_KEY=test EMAIL_FROM=hola@menufacil.test EMAIL_API_URL=http://localhost:54500/send CRON_SECRET=cron_test
// y el correo simulado (tools/email-mock.mjs 54500) para comprobar los avisos.
import { chromium } from "playwright-core";
import { createHmac } from "node:crypto";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3200";
const OUT = process.env.SHOTS_DIR ?? "./screenshots";
const SECRET = process.env.PADDLE_WEBHOOK_SECRET ?? "whsec_test";
mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const MAIL = process.env.EMAIL_MOCK_URL ?? "http://localhost:54500";
const mails = async () => (await fetch(MAIL + "/sent")).json();
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? "✓" : "✗"} ${m}`); };

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const UID = "11111111-1111-1111-1111-111111111111";
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, role: "authenticated", aud: "authenticated", exp })}.sig`;
const session = { access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp,
  user: { id: UID, aud: "authenticated", role: "authenticated", email: "dueno@negocio.com", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "es-DO" });
await ctx.addCookies([{ name: "sb-localhost-auth-token", value: "base64-" + b64(session), domain: "localhost", path: "/" }]);
const p = await ctx.newPage();

// 1. Elegir el plan Pro crea la transacción en el servidor y abre la página de pago.
await p.goto(BASE + "/pricing");
await p.getByRole("button", { name: "Elegir Pro" }).click();
await p.waitForURL(/\/checkout\?txn=txn_01test\d+/);
ok(true, "«Elegir Pro» crea la transacción en Paddle y lleva a la página de pago");
ok(await p.locator("[data-transaction^='txn_01test']").or(p.getByText("No se pudo cargar el pago seguro")).first().isVisible(), "la página de pago abre (o avisa si Paddle.js no carga)");
await p.screenshot({ path: `${OUT}/p1-pago.png`, fullPage: true });

// 2. Webhook: firma mala → 400; firma buena → la suscripción queda activa.
const event = (status) => JSON.stringify({ event_id: "evt_1", event_type: "subscription.created", occurred_at: new Date().toISOString(), data: {
  id: "sub_01test", status, customer_id: "ctm_01test", custom_data: { user_id: UID, plan_id: "pro" },
  current_billing_period: { starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 30 * 864e5).toISOString() },
  items: [{ price: { id: "pri_pro_test" } }] } });
const sign = (raw, secret = SECRET, ts = Math.floor(Date.now() / 1000)) => `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex")}`;
const hook = (raw, sig) => fetch(BASE + "/api/paddle/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Paddle-Signature": sig }, body: raw });
const raw = event("active");
ok((await hook(raw, sign(raw, "otro_secreto"))).status === 400, "webhook con firma falsa → rechazado");
ok((await hook(raw, sign(raw, SECRET, Math.floor(Date.now() / 1000) - 600))).status === 400, "webhook viejo (reenviado) → rechazado");
const r1 = await hook(raw, sign(raw));
ok(r1.status === 200, `webhook firmado → aceptado (${r1.status})`);
ok((await hook(raw, sign(raw))).status === 200, "el mismo evento dos veces no falla (upsert)");
let m = await mails();
ok(m.filter((x) => x.subject === "Tu plan Pro está activo").length === 1, `un solo correo «Tu plan Pro está activo» aunque el webhook llegue dos veces (${m.length} enviados)`);
ok(m[0]?.to === "dueno@barberia.com" && m[0]?.from === "hola@menufacil.test", "el correo va al dueño, desde el remitente configurado");

// 3. El plan Pro se nota: facturación y límite de productos.
await p.goto(BASE + "/dashboard/billing");
ok(await p.getByText("Pro · $").first().isVisible(), "facturación muestra el plan Pro");
await p.screenshot({ path: `${OUT}/p2-facturacion-pro.png`, fullPage: true });
await p.goto(BASE + "/dashboard/menu");
const platos = p.locator("section", { has: p.locator(`input[aria-label="Nombre de la categoría"][value="Platos"]`) });
const det = platos.locator("details", { hasText: "Añadir producto a Platos" });
if ((await det.getAttribute("open")) === null) await det.locator("summary").click();
await det.locator("input[name=name]").fill("Plato con plan Pro");
await det.locator("input[name=price]").fill("150");
await det.locator("button[type=submit]").click();
ok(await p.waitForSelector(`text="Plato con plan Pro" añadido.`, { timeout: 10000 }).then(() => true, () => false), "con Pro se puede pasar de 25 productos");

// 4. Gestionar la suscripción abre el portal de cliente de Paddle.
await p.goto(BASE + "/dashboard/billing");
await p.getByRole("button", { name: "Gestionar suscripción" }).click();
await p.waitForURL(/portal=1/);
ok(true, "«Gestionar suscripción» abre el portal del cliente de Paddle");

// 5. Pago fallido → aviso; la tarea diaria lo recuerda (una vez por semana) y solo con su secreto.
const due = event("past_due").replace("subscription.created", "subscription.updated");
ok((await hook(due, sign(due))).status === 200, "webhook de pago fallido aceptado");
ok((await mails()).some((x) => x.subject === "No pudimos cobrar tu suscripción"), "correo «No pudimos cobrar tu suscripción»");
ok((await fetch(BASE + "/api/cron/daily")).status === 401, "la tarea diaria sin secreto → rechazada");
const cron = await (await fetch(BASE + "/api/cron/daily", { headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? "cron_test"}` } })).json();
const cron2 = await (await fetch(BASE + "/api/cron/daily", { headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? "cron_test"}` } })).json();
ok(cron.sent === 1 && cron2.sent === 0, `la tarea diaria recuerda el pago pendiente una vez (${cron.sent}, luego ${cron2.sent})`);

// 6. Cancelada → vuelve al plan gratis.
const cancel = event("canceled").replace("subscription.created", "subscription.canceled");
ok((await hook(cancel, sign(cancel))).status === 200, "webhook de cancelación aceptado");
await p.goto(BASE + "/dashboard/billing");
ok(await p.getByText("Gratis").first().isVisible(), "al cancelar vuelve al plan Gratis");
ok((await mails()).some((x) => x.subject === "Tu suscripción se canceló" && /plan gratis/.test(x.text)), "correo «Tu suscripción se canceló»");

console.log(`\n${pass} correctas, ${fail} fallidas`);
await browser.close();
process.exit(fail ? 1 : 0);
