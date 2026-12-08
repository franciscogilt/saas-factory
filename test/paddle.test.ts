// Paddle en el despliegue: planes, token del navegador y webhook contra Paddle simulado (tools/paddle-mock.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";

const PORT = 54411;
process.env.PADDLE_API_KEY = "pdl_sdbx_apikey_prueba";
process.env.PADDLE_API_URL = `http://localhost:${PORT}`;
const { paddlePrices, paddleClientToken, paddleWebhook, paddleCheck } = await import("../src/paddle.ts");
const { verifyPaddleSignature, subscriptionRow } = await import("../template/lib/paddle-core.ts");

let mock: ChildProcess;
before(async () => {
  mock = spawn(process.execPath, [join(import.meta.dirname, "../tools/paddle-mock.mjs"), String(PORT)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => mock.stdout!.once("data", r));
});
after(() => mock.kill());

const state: any = {
  slug: "menufacil", deploy: { url: "https://menufacil.vercel.app" },
  prd: { name: "MenúFácil", plans: [{ id: "free", name: "Gratis", priceUsd: 0 }, { id: "pro", name: "Pro", priceUsd: 9 }, { id: "max", name: "Max", priceUsd: 19.5 }] },
};
const silent = () => {};

test("paddle: planes, token y webhook se crean una vez y se reutilizan", async () => {
  assert.match(await paddleCheck(), /sandbox/);
  const p1 = await paddlePrices(state, silent);
  assert.deepEqual(Object.keys(p1), ["pro", "max"], "solo los planes de pago");
  const p2 = await paddlePrices(state, silent);
  assert.deepEqual(p2, p1, "repetir no crea precios nuevos");
  const prices = await (await fetch(`http://localhost:${PORT}/prices`, { headers: { Authorization: "Bearer pdl_sdbx_apikey_x" } })).json();
  assert.deepEqual(prices.data.map((p: any) => p.unit_price.amount).sort(), ["1950", "900"], "céntimos exactos");

  const t1 = await paddleClientToken(state, silent);
  assert.equal(await paddleClientToken(state, silent), t1);

  const url = await paddleWebhook(state, silent);
  assert.equal(url, "https://menufacil.vercel.app/api/paddle/webhook");
  const s1 = state.deploy.webhookSecret;
  await paddleWebhook(state, silent);
  assert.notEqual(state.deploy.webhookSecret, s1, "el secreto nuevo sustituye al viejo");
  const hooks = await (await fetch(`http://localhost:${PORT}/notification-settings`, { headers: { Authorization: "Bearer pdl_sdbx_apikey_x" } })).json();
  assert.equal(hooks.data.length, 1, "no se acumulan webhooks");
  assert.deepEqual(hooks.data[0].subscribed_events, ["subscription.created", "subscription.updated", "subscription.canceled"]);
});

test("paddle: firma del webhook y fila de la suscripción", async () => {
  const { createHmac } = await import("node:crypto");
  const raw = '{"event_type":"subscription.created"}';
  const now = 1_800_000_000_000, ts = now / 1000;
  const h1 = createHmac("sha256", "s3cr3t").update(`${ts}:${raw}`).digest("hex");
  assert.ok(verifyPaddleSignature(raw, `ts=${ts};h1=${h1}`, "s3cr3t", now));
  assert.ok(!verifyPaddleSignature(raw + " ", `ts=${ts};h1=${h1}`, "s3cr3t", now), "cuerpo alterado");
  assert.ok(!verifyPaddleSignature(raw, `ts=${ts};h1=${h1}`, "otro", now), "otro secreto");
  assert.ok(!verifyPaddleSignature(raw, `ts=${ts};h1=${h1}`, "s3cr3t", now + 60_000), "firma vieja");
  assert.ok(!verifyPaddleSignature(raw, "basura", "s3cr3t", now));
  assert.ok(!verifyPaddleSignature(raw, `ts=${ts};h1=${h1}`, undefined, now), "sin secreto configurado");

  const plans = [{ id: "free" }, { id: "pro", priceId: "pri_pro" }];
  const uid = "11111111-1111-1111-1111-111111111111";
  const row = subscriptionRow({ id: "sub_1", status: "active", customer_id: "ctm_1", custom_data: { user_id: uid, plan_id: "free" },
    items: [{ price: { id: "pri_pro" } }], current_billing_period: { ends_at: "2027-01-01T00:00:00Z" } }, plans);
  assert.equal(row?.plan_id, "pro", "el plan sale del precio pagado, no de custom_data");
  assert.equal(row?.provider, "paddle");
  assert.equal(row?.current_period_end, "2027-01-01T00:00:00Z");
  assert.equal(subscriptionRow({ id: "sub_2", status: "active", customer_id: "c", custom_data: { user_id: "no-es-uuid" } }, plans), null);
  assert.equal(subscriptionRow({ id: "sub_3", status: "active", customer_id: "c" }, plans), null, "sin usuario no se guarda nada");
});

test("correos: plantillas, escape y proveedor", async () => {
  const { buildEmail, providerRequest, renderEmail } = await import("../template/lib/email-core.ts");
  const e = buildEmail("plan_active", { to: "a@b.do", product: "MenúFácil", appUrl: "https://x.app", plan: "Pro" });
  assert.equal(e.subject, "Tu plan Pro está activo");
  assert.match(e.html, /https:\/\/x\.app\/dashboard\/billing/);
  assert.match(e.text, /Ver facturación: https:\/\/x\.app\/dashboard\/billing/);
  assert.doesNotMatch(renderEmail({ product: "<b>X</b>", title: "t", paragraphs: ["<script>alert(1)</script>"] }).html, /<script>|<b>X/, "todo el texto va escapado");
  assert.equal(providerRequest(e, {}), null, "sin proveedor no se envía");
  assert.equal(providerRequest(e, { BREVO_API_KEY: "k" }), null, "sin remitente no se envía");
  const b = providerRequest(e, { BREVO_API_KEY: "k", EMAIL_FROM: "hola@x.do" }, "MenúFácil")!;
  assert.equal(b.url, "https://api.brevo.com/v3/smtp/email");
  assert.deepEqual((b.body as any).sender, { name: "MenúFácil", email: "hola@x.do" });
  const r = providerRequest(e, { RESEND_API_KEY: "re_x", EMAIL_FROM: "hola@x.do" }, "MenúFácil")!;
  assert.equal((r.body as any).from, "MenúFácil <hola@x.do>");
});
