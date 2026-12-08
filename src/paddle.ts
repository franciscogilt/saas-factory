// Paddle Billing en el despliegue: planes (productos + precios mensuales), token del navegador y webhook.
// Paddle es merchant of record y acepta vendedores de República Dominicana (Stripe no).
// Todo se puede repetir: reutiliza lo que ya existe (marcado con custom_data.factory_slug / el nombre del token).
import { config } from "./config.js";
import type { ProjectState } from "./state.js";

type Log = (m: string) => void;

export const paddleBase = () =>
  process.env.PADDLE_API_URL ?? (config.paddle.key?.includes("_sdbx_") ? "https://sandbox-api.paddle.com" : "https://api.paddle.com");
export const paddleSandbox = () => !!config.paddle.key?.includes("_sdbx_");

async function api<T = any>(method: string, path: string, body?: unknown): Promise<{ data: T; meta?: any }> {
  const res = await fetch(path.startsWith("http") ? path : paddleBase() + path, {
    method,
    headers: { Authorization: `Bearer ${config.paddle.key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`Paddle ${method} ${path.replace(/^https?:\/\/[^/]+/, "")} → ${res.status}: ${JSON.stringify(json.error ?? json).slice(0, 300)}`);
  return json;
}

/** Recorre todas las páginas de un listado de Paddle. */
async function list<T = any>(path: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  for (let i = 0; next && i < 50; i++) {
    const r: { data: T[]; meta?: any } = await api<T[]>("GET", next);
    out.push(...r.data);
    next = r.meta?.pagination?.has_more ? r.meta.pagination.next : undefined;
  }
  return out;
}

/** Un producto por plan de pago y su precio mensual en USD. Devuelve { planId: priceId }. */
export async function paddlePrices(s: ProjectState, log: Log): Promise<Record<string, string>> {
  const products = (await list<any>("/products?status=active&per_page=200")).filter((p) => p.custom_data?.factory_slug === s.slug);
  const prices: Record<string, string> = {};
  for (const plan of s.prd!.plans.filter((p) => p.priceUsd > 0)) {
    const name = `${s.prd!.name} — ${plan.name}`;
    const amount = String(Math.round(plan.priceUsd * 100));
    let product = products.find((p) => p.custom_data?.plan_id === plan.id);
    if (!product) {
      product = (await api("POST", "/products", { name, tax_category: "standard", custom_data: { factory_slug: s.slug, plan_id: plan.id } })).data;
      log(`Paddle: producto ${name} creado`);
    }
    const existing = (await list<any>(`/prices?product_id=${encodeURIComponent(product.id)}&status=active&per_page=200`)).find(
      (p) => p.unit_price?.amount === amount && p.unit_price?.currency_code === "USD" && p.billing_cycle?.interval === "month" && p.billing_cycle?.frequency === 1);
    const price = existing ?? (await api("POST", "/prices", {
      product_id: product.id,
      name: plan.name,
      description: `${plan.name} — mensual`,
      unit_price: { amount, currency_code: "USD" },
      billing_cycle: { interval: "month", frequency: 1 },
    })).data;
    prices[plan.id] = price.id;
    log(`Paddle: plan ${plan.name} US$${plan.priceUsd}/mes → ${price.id}${existing ? " (ya existía)" : ""}`);
  }
  return prices;
}

/** Token del navegador (público) con el que Paddle.js abre el pago. Uno por SaaS. */
export async function paddleClientToken(s: ProjectState, log: Log): Promise<string> {
  const name = `factory-${s.slug}`;
  const found = (await list<any>("/client-tokens?status=active&per_page=200")).find((t) => t.name === name);
  if (found) return found.token;
  log("Paddle: token del navegador creado");
  return (await api("POST", "/client-tokens", { name, description: `SaaS Factory: ${s.slug}` })).data.token;
}

/** Webhook de suscripciones. Su secreto solo se ve al crearlo: se sustituye el anterior. Devuelve la URL. */
export async function paddleWebhook(s: ProjectState, log: Log): Promise<string> {
  const description = `factory:${s.slug}`;
  for (const n of await list<any>("/notification-settings"))
    if (n.description === description) await api("DELETE", `/notification-settings/${encodeURIComponent(n.id)}`);
  const destination = `${s.deploy.url}/api/paddle/webhook`;
  const n = (await api("POST", "/notification-settings", {
    description, destination, type: "url", api_version: 1,
    subscribed_events: ["subscription.created", "subscription.updated", "subscription.canceled"],
  })).data;
  s.deploy.webhookSecret = n.endpoint_secret_key;
  log("Paddle: webhook creado");
  return destination;
}

/** Comprueba la clave (para `doctor`). */
export async function paddleCheck(): Promise<string> {
  await api("GET", "/event-types");
  return paddleSandbox() ? "modo prueba (sandbox)" : "⚠️ MODO LIVE: cobrará dinero real";
}
