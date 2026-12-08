// Paddle simulado: lo que usan los SaaS (transacción y portal del cliente) y la fábrica al publicar
// (productos, precios, token del navegador y webhooks). Todo en memoria.
// Uso: node tools/paddle-mock.mjs [puerto=54400]   y en la app PADDLE_API_URL=http://localhost:54400
import { createServer } from "node:http";

const PORT = Number(process.argv[2] ?? 54400);
const PORTAL = process.env.PADDLE_MOCK_PORTAL ?? "http://localhost:3200/dashboard/billing?portal=1";
let n = 0;
const db = { products: [], prices: [], tokens: [], hooks: [] };
createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  if (!/^Bearer pdl_(sdbx|live)_apikey_/.test(req.headers.authorization ?? "")) return send(403, { error: { code: "forbidden", detail: "clave no válida" } });
  if (req.method === "POST" && req.url === "/transactions") {
    const b = JSON.parse(body);
    if (!b.items?.[0]?.price_id?.startsWith("pri_") || !b.custom_data?.user_id) return send(400, { error: { code: "bad_request", detail: "faltan items o custom_data" } });
    return send(201, { data: { id: `txn_01test${++n}`, status: "ready", custom_data: b.custom_data, checkout: { url: `${b.checkout?.url}?_ptxn=txn_01test${n}` } } });
  }
  const url = new URL(req.url, "http://x");
  const json = body ? JSON.parse(body) : {};
  const id = (prefix) => `${prefix}_01${String(++n).padStart(6, "0")}`;
  if (url.pathname === "/event-types") return send(200, { data: [{ name: "subscription.created" }] });
  if (url.pathname === "/products") {
    if (req.method === "POST") { const p = { id: id("pro"), status: "active", ...json }; db.products.push(p); return send(201, { data: p }); }
    return send(200, { data: db.products, meta: { pagination: { has_more: false } } });
  }
  if (url.pathname === "/prices") {
    if (req.method === "POST") { const p = { id: id("pri"), status: "active", ...json }; db.prices.push(p); return send(201, { data: p }); }
    return send(200, { data: db.prices.filter((p) => !url.searchParams.get("product_id") || p.product_id === url.searchParams.get("product_id")) });
  }
  if (url.pathname === "/client-tokens") {
    if (req.method === "POST") { const t = { id: id("ctkn"), status: "active", token: `test_${n}abc`, ...json }; db.tokens.push(t); return send(201, { data: t }); }
    return send(200, { data: db.tokens });
  }
  if (url.pathname === "/notification-settings") {
    if (req.method === "POST") { const x = { id: id("ntfset"), endpoint_secret_key: `pdl_ntfset_secret_${n}`, active: true, ...json }; db.hooks.push(x); return send(201, { data: x }); }
    return send(200, { data: db.hooks });
  }
  const del = url.pathname.match(/^\/notification-settings\/(ntfset_[0-9a-z]+)$/);
  if (req.method === "DELETE" && del) { db.hooks = db.hooks.filter((h) => h.id !== del[1]); res.writeHead(204); return res.end(); }
  const portal = req.url?.match(/^\/customers\/(ctm_[a-z0-9]+)\/portal-sessions$/);
  if (req.method === "POST" && portal) return send(201, { data: { id: "cpls_test", customer_id: portal[1], urls: { general: { overview: PORTAL } } } });
  send(404, { error: { code: "not_found" } });
}).listen(PORT, () => console.log(`mock paddle on ${PORT}`));
