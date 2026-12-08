import { Octokit } from "@octokit/rest";
import Stripe from "stripe";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { config, require_ } from "./config.js";
import { sh } from "./tools.js";
import { saveState, type ProjectState } from "./state.js";
import { paddleClientToken, paddlePrices, paddleWebhook } from "./paddle.js";
import { applyMigrations, copyData, FACTORY_SQL, schemaFor, type Query } from "./incubator.js";

type Log = (m: string) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function http(base: string, token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

// ─────────────────────────── GitHub ───────────────────────────
async function github(s: ProjectState, root: string, log: (m: string) => void) {
  const gh = new Octokit({ auth: config.github.token });
  const name = s.slug;
  if (!s.deploy.repo) {
    const existing = await gh.repos.get({ owner: config.github.owner!, repo: name }).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    if (existing) {
      // Un intento anterior ya lo creó: se reutiliza, pero nunca se sobrescribe un repositorio ajeno.
      if (!(await isFactoryRepo(gh, config.github.owner!, name)))
        throw new Error(`Ya existe el repositorio ${existing.data.full_name} y no lo creó la fábrica: no lo sobrescribo. Bórralo o cambia el slug.`);
      log(`GitHub: reutilizando ${existing.data.full_name}`);
      s.deploy.repo = existing.data.full_name;
      s.deploy.repoId = existing.data.id;
      await saveState(s);
    }
  }
  if (!s.deploy.repo) {
    log("GitHub: creando repositorio…");
    const me = await gh.users.getAuthenticated();
    const isUser = me.data.login.toLowerCase() === config.github.owner!.toLowerCase();
    const r = isUser
      ? await gh.repos.createForAuthenticatedUser({ name, private: config.github.private, auto_init: false })
      : await gh.repos.createInOrg({ org: config.github.owner!, name, private: config.github.private });
    s.deploy.repo = r.data.full_name;
    s.deploy.repoId = r.data.id;
    await saveState(s);
  }
  log(`GitHub: subiendo código a ${s.deploy.repo}…`);
  const remote = `https://x-access-token:${config.github.token}@github.com/${s.deploy.repo}.git`;
  const cmds = [
    "git init -q -b main 2>/dev/null || true",
    'git config user.email "factory@saas.local"',
    'git config user.name "SaaS Factory"',
    "git add -A",
    'git commit -qm "build: generado por SaaS Factory" || true',
    `git push -q -f ${remote} main`,
  ];
  for (const c of cmds) {
    const r = await sh(c, root);
    if (r.code !== 0) throw new Error(`git falló (${c.split(" ").slice(0, 2).join(" ")}): ${r.out.replaceAll(config.github.token!, "***")}`);
  }
}

async function isFactoryRepo(gh: Octokit, owner: string, repo: string) {
  try {
    const c = await gh.repos.listCommits({ owner, repo, per_page: 1 });
    const last = c.data[0]?.commit;
    return !last || last.author?.name === "SaaS Factory";
  } catch (e: any) {
    if (e.status === 409) return true; // repositorio vacío
    throw e;
  }
}

// ─────────────────────────── Supabase ───────────────────────────
// Por defecto cada SaaS nuevo va a la INCUBADORA: un solo proyecto gratis compartido, un esquema por SaaS, sin cobros.
// `factory graduar <slug>` lo pasa a su propio proyecto (y activa los cobros) cuando decides escalarlo.
const SB = "https://api.supabase.com/v1";
const sbApi = (method: string, path: string, body?: unknown) => http(SB, config.supabase.token!, method, path, body);
const sql = (ref: string): Query => async (query) => {
  const r = await sbApi("POST", `/projects/${ref}/database/query`, { query });
  return Array.isArray(r) ? r : [];
};

type SbProject = { id?: string; ref?: string; name: string; status?: string; organization_id?: string; organization_slug?: string };
async function findProject(name: string, orgId: string): Promise<SbProject | undefined> {
  const list: SbProject[] = await sbApi("GET", "/projects");
  return list.find((p) => p.name === name && [p.organization_id, p.organization_slug].includes(orgId));
}

/** SUPABASE_ORG_ID puede ser el slug (lo que se ve en la URL del panel) o el id antiguo: se resuelve al slug. */
async function orgSlug(orgId: string): Promise<string> {
  const orgs: { id: string; slug?: string }[] = await sbApi("GET", "/organizations");
  const o = orgs.find((x) => x.slug === orgId || x.id === orgId);
  if (!o) throw new Error(`SUPABASE_ORG_ID (${orgId}) no coincide con ninguna de tus organizaciones de Supabase`);
  return o.slug ?? o.id;
}

/** Busca (o crea) el proyecto, lo reactiva si el plan gratis lo pausó y espera a que esté listo. */
async function ensureProject(name: string, orgId: string, log: Log): Promise<string> {
  let ref: string | undefined;
  const found = await findProject(name, orgId);
  if (found) ref = found.id ?? found.ref;
  else {
    log(`Supabase: creando el proyecto ${name} (tarda 1-3 min)…`);
    // La API actual pide organization_slug (organization_id y region están obsoletos).
    const p = await sbApi("POST", "/projects", {
      name, organization_slug: await orgSlug(orgId), db_pass: randomBytes(18).toString("base64url"),
      region_selection: { type: "specific", code: config.supabase.region },
    });
    ref = p.id ?? p.ref;
  }
  await wakeUp(ref!, log);
  return ref!;
}

async function wakeUp(ref: string, log: Log) {
  if ((await sbApi("GET", `/projects/${ref}`)).status === "INACTIVE") {
    log("Supabase: el proyecto estaba en pausa (plan gratis sin uso); reactivándolo, tarda unos minutos…");
    await sbApi("POST", `/projects/${ref}/restore`);
  }
  let healthy = false;
  for (let i = 0; i < 90 && !healthy; i++) {
    healthy = (await sbApi("GET", `/projects/${ref}`)).status === "ACTIVE_HEALTHY";
    if (!healthy) await sleep(10_000);
  }
  if (!healthy) throw new Error("Supabase: el proyecto no quedó activo a tiempo. Vuelve a lanzar la publicación en unos minutos.");
}

/** Claves del proyecto: las clásicas (anon / service_role) o, en proyectos nuevos sin ellas, publishable / secret. */
async function projectKeys(ref: string) {
  const keys: { name: string; type?: string | null; api_key?: string | null }[] = await sbApi("GET", `/projects/${ref}/api-keys?reveal=true`);
  const pick = (legacy: string, type: string) =>
    keys.find((k) => k.name === legacy && k.api_key)?.api_key ?? keys.find((k) => k.type === type && k.api_key)?.api_key ?? undefined;
  const anon = pick("anon", "publishable"), service = pick("service_role", "secret");
  if (!anon || !service) throw new Error(`Supabase: no encuentro las claves del proyecto ${ref} (anon/publishable y service_role/secret)`);
  return { url: `https://${ref}.supabase.co`, anon, service };
}

/** La API de datos (PostgREST) solo ve los esquemas que se le exponen: se añade el del SaaS. */
async function exposeSchema(ref: string, schema: string, log: Log) {
  const cfg = await sbApi("GET", `/projects/${ref}/postgrest`);
  const current = String(cfg.db_schema ?? "public, graphql_public").split(",").map((x) => x.trim()).filter(Boolean);
  if (current.includes(schema)) return;
  await sbApi("PATCH", `/projects/${ref}/postgrest`, { db_schema: [...current, schema].join(", ") });
  log(`Supabase: esquema ${schema} expuesto en la API`);
}

/**
 * ¿Dónde vive este SaaS? Sin depender del estado guardado (en GitHub Actions se pierde entre ejecuciones):
 * si ya tiene su propio proyecto con su nombre (porque se graduó), ese; si no, la incubadora.
 */
async function locate(s: ProjectState, log: Log) {
  if (s.deploy.schema || s.deploy.supabaseRef) return;
  for (const org of new Set([config.incubator.graduateOrgId, config.supabase.orgId].filter(Boolean) as string[])) {
    const own = await findProject(s.slug, org);
    if (own) {
      log(`Supabase: ${s.slug} ya tiene su propio proyecto (graduado)`);
      s.deploy.supabaseRef = own.id ?? own.ref;
      return;
    }
  }
  if (config.incubator.enabled) s.deploy.schema = schemaFor(s.slug);
}

async function supabase(s: ProjectState, root: string, log: Log) {
  await locate(s, log);
  let ref: string;
  if (s.deploy.schema) {
    s.deploy.schema ??= schemaFor(s.slug);
    log(`Supabase: incubadora «${config.incubator.name}» (gratis, compartida) · esquema ${s.deploy.schema}`);
    ref = await ensureProject(config.incubator.name, config.supabase.orgId!, log);
  } else {
    ref = s.deploy.supabaseRef ?? (await ensureProject(s.slug, config.supabase.orgId!, log));
    await wakeUp(ref, log);
  }
  s.deploy.supabaseRef = ref;
  await saveState(s);
  const k = await projectKeys(ref);
  s.deploy.supabaseUrl = k.url;
  s.deploy.anonKey = k.anon;
  s.deploy.serviceKey = k.service;

  log("Supabase: aplicando migraciones pendientes…");
  const schema = s.deploy.schema ?? "public";
  await applyMigrations(sql(ref), join(root, "supabase", "migrations"), schema, log);
  if (schema !== "public") await exposeSchema(ref, schema, log);
  await saveState(s);
}

async function supabaseAuthUrls(s: ProjectState) {
  const path = `/projects/${s.deploy.supabaseRef}/config/auth`;
  if (!s.deploy.schema) return void (await sbApi("PATCH", path, { site_url: s.deploy.url, uri_allow_list: `${s.deploy.url}/**,http://localhost:3000/**` }));
  // Incubadora: varios SaaS comparten el inicio de sesión; se añade este a la lista sin quitar los demás.
  const cur = await sbApi("GET", path);
  const list = new Set(String(cur.uri_allow_list ?? "").split(",").map((x) => x.trim()).filter(Boolean));
  list.add(`${s.deploy.url}/**`);
  list.add("http://localhost:3000/**");
  const site = !cur.site_url || /localhost/.test(cur.site_url) ? s.deploy.url : cur.site_url;
  await sbApi("PATCH", path, { site_url: site, uri_allow_list: [...list].join(",") });
}

/** Pasa un SaaS de la incubadora a su propio proyecto de Supabase, con sus datos y usuarios, y lo republica con cobros. */
export async function graduate(s: ProjectState, root: string, log: Log) {
  require_([["SUPABASE_ACCESS_TOKEN", config.supabase.token], ["SUPABASE_ORG_ID", config.supabase.orgId]]);
  await locate(s, log);
  if (!s.deploy.schema) throw new Error(`${s.slug} no está en la incubadora: ya tiene su propio proyecto.`);
  const schema = s.deploy.schema;
  const inc = await findProject(config.incubator.name, config.supabase.orgId!);
  if (!inc) throw new Error(`No existe la incubadora «${config.incubator.name}»: publica ${s.slug} primero.`);
  const from = (inc.id ?? inc.ref)!;
  if (!(await sql(from)(`select 1 from factory.migrations where schema_name = '${schema}' limit 1`).catch(() => [])).length)
    throw new Error(`${s.slug} no está publicado en la incubadora: publícalo primero.`);
  const org = config.incubator.graduateOrgId ?? config.supabase.orgId!;
  log(`Graduación: ${s.slug} sale de la incubadora a su propio proyecto${config.incubator.graduateOrgId ? " (organización de pago)" : ""}`);
  await wakeUp(from, log);
  const ref = await ensureProject(s.slug, org, log);
  await applyMigrations(sql(ref), join(root, "supabase", "migrations"), "public", log);
  const k = await projectKeys(ref);
  await copyData({
    src: sql(from), dst: sql(ref), schema, log,
    createUsers: async (users) => {
      for (const u of users) {
        const r = await fetch(`${k.url}/auth/v1/admin/users`, {
          method: "POST",
          headers: { apikey: k.service!, Authorization: `Bearer ${k.service}`, "Content-Type": "application/json" },
          body: JSON.stringify({ id: u.id, email: u.email, email_confirm: true }),
        });
        if (!r.ok && r.status !== 422) throw new Error(`Graduación: no se pudo crear el usuario ${u.email} (${r.status}): ${(await r.text()).slice(0, 200)}`);
      }
    },
  });
  s.deploy.supabaseRef = ref;
  s.deploy.schema = undefined;
  s.deploy.prices = undefined;
  await saveState(s);
  log(`Graduación: datos copiados. Los de la incubadora (esquema ${schema}) se conservan por si hay que volver atrás.`);
}

/** Mantiene despierta la incubadora: el plan gratis pausa los proyectos tras una semana sin actividad. */
export async function keepAlive(log: Log) {
  require_([["SUPABASE_ACCESS_TOKEN", config.supabase.token], ["SUPABASE_ORG_ID", config.supabase.orgId]]);
  const p = await findProject(config.incubator.name, config.supabase.orgId!);
  if (!p) return log(`No hay incubadora «${config.incubator.name}» todavía: nada que mantener.`);
  const ref = (p.id ?? p.ref)!;
  await wakeUp(ref, log);
  const q = sql(ref);
  await q(FACTORY_SQL);
  await q(`insert into factory.heartbeat (id, at) values (1, now()) on conflict (id) do update set at = excluded.at`);
  const schemas = (await q(`select distinct schema_name from factory.migrations order by 1`)).map((r) => r.schema_name);
  log(`💓 Incubadora activa (${schemas.length} SaaS: ${schemas.join(", ") || "ninguno"})`);
}

// ─────────────────────────── Stripe ───────────────────────────
async function stripePrices(s: ProjectState, log: (m: string) => void) {
  if (s.deploy.prices) return;
  const stripe = new Stripe(config.stripe.key!);
  const prices: Record<string, string> = {};
  const mine: Stripe.Product[] = [];
  for await (const p of stripe.products.list({ active: true, limit: 100 })) if (p.metadata?.factory_slug === s.slug) mine.push(p);
  for (const plan of s.prd!.plans.filter((p) => p.priceUsd > 0)) {
    const name = `${s.prd!.name} — ${plan.name}`;
    const amount = Math.round(plan.priceUsd * 100);
    const old = mine.find((p) => p.name === name);
    if (old) {
      // Un intento anterior ya lo creó: se reutiliza el precio si coincide.
      const same = (await stripe.prices.list({ product: old.id, active: true, limit: 100 })).data
        .find((p) => p.unit_amount === amount && p.currency === "usd" && p.recurring?.interval === "month");
      if (same) {
        prices[plan.id] = same.id;
        log(`Stripe: plan ${plan.name} ya existía → ${same.id}`);
        continue;
      }
    }
    const product = old ?? (await stripe.products.create({ name, metadata: { factory_slug: s.slug } }));
    const price = await stripe.prices.create({
      product: product.id,
      unit_amount: amount,
      currency: "usd",
      recurring: { interval: "month" },
    });
    prices[plan.id] = price.id;
    log(`Stripe: plan ${plan.name} $${plan.priceUsd}/mes → ${price.id}`);
  }
  s.deploy.prices = prices;
  await saveState(s);
}

async function stripeWebhook(s: ProjectState, log: (m: string) => void) {
  const stripe = new Stripe(config.stripe.key!);
  // El secreto solo se puede leer al crearlo y no se guarda en disco: se sustituye el webhook anterior.
  for await (const old of stripe.webhookEndpoints.list({ limit: 100 }))
    if (old.metadata?.factory_slug === s.slug) await stripe.webhookEndpoints.del(old.id);
  const wh = await stripe.webhookEndpoints.create({
    url: `${s.deploy.url}/api/stripe/webhook`,
    enabled_events: ["checkout.session.completed", "customer.subscription.updated", "customer.subscription.deleted"],
    metadata: { factory_slug: s.slug },
  });
  s.deploy.webhookSecret = wh.secret!;
  log("Stripe: webhook creado");
  return wh.url;
}

// ─────────────────────────── Vercel ───────────────────────────
const VC = "https://api.vercel.com";
const team = () => (config.vercel.teamId ? `?teamId=${config.vercel.teamId}` : "");
const vercel = (method: string, path: string, body?: unknown) =>
  http(VC, config.vercel.token!, method, path + (path.includes("?") ? team().replace("?", "&") : team()), body);

/** Secreto de la tarea diaria (Vercel Cron), derivado del slug y del token de Vercel: estable sin guardarlo. */
const cronSecret = (s: ProjectState) => createHash("sha256").update(`cron:${s.slug}:${config.vercel.token ?? ""}`).digest("hex").slice(0, 40);

function envVars(s: ProjectState) {
  const d = s.deploy;
  const vars: Record<string, string | undefined> = {
    NEXT_PUBLIC_SUPABASE_URL: d.supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: d.anonKey,
    SUPABASE_SERVICE_ROLE_KEY: d.serviceKey,
    ...(d.paymentProvider === "paddle"
      ? { PADDLE_API_KEY: config.paddle.key, PADDLE_WEBHOOK_SECRET: d.webhookSecret, NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: d.paddleClientToken }
      : d.paymentProvider === "stripe" ? { STRIPE_SECRET_KEY: config.stripe.key, STRIPE_WEBHOOK_SECRET: d.webhookSecret } : {}),
    NEXT_PUBLIC_APP_URL: d.url,
    NEXT_PUBLIC_SUPABASE_SCHEMA: d.schema ?? "public",
    BREVO_API_KEY: config.email.brevo,
    RESEND_API_KEY: config.email.resend,
    EMAIL_FROM: config.email.from,
    CRON_SECRET: cronSecret(s),
  };
  for (const [plan, price] of Object.entries(d.prices ?? {})) {
    const k = plan.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    vars[`PRICE_${k}`] = price;
    if (d.paymentProvider === "stripe") vars[`STRIPE_PRICE_${k}`] = price; // compatibilidad con SaaS antiguos
  }
  return Object.entries(vars)
    .filter(([, v]) => v)
    .map(([key, value]) => ({ key, value, type: "encrypted", target: ["production", "preview", "development"] }));
}

async function vercelDeploy(s: ProjectState, log: (m: string) => void) {
  if (!s.deploy.vercelProjectId) {
    const p = await vercel("GET", `/v9/projects/${s.slug}`).catch((e) => (/→ 404/.test(e.message) ? null : Promise.reject(e)));
    if (p) {
      const linked = p.link?.type === "github" ? `${p.link.org}/${p.link.repo}` : "";
      if (linked.toLowerCase() !== s.deploy.repo!.toLowerCase())
        throw new Error(`Ya tienes un proyecto de Vercel llamado ${s.slug} conectado a otro repositorio (${linked || "ninguno"}). Bórralo en Vercel o cambia el slug.`);
      log(`Vercel: reutilizando el proyecto ${s.slug}`);
      s.deploy.vercelProjectId = p.id;
      s.deploy.url ??= `https://${s.slug}.vercel.app`;
      await saveState(s);
    }
  }
  if (!s.deploy.vercelProjectId) {
    log("Vercel: creando proyecto…");
    const p = await vercel("POST", "/v10/projects", {
      name: s.slug,
      framework: "nextjs",
      gitRepository: { type: "github", repo: s.deploy.repo },
    });
    s.deploy.vercelProjectId = p.id;
    s.deploy.url = `https://${s.slug}.vercel.app`;
    await saveState(s);
  }
  await vercel("POST", `/v10/projects/${s.deploy.vercelProjectId}/env?upsert=true`, envVars(s));

  log("Vercel: desplegando…");
  const dep = await vercel("POST", "/v13/deployments", {
    name: s.slug,
    project: s.deploy.vercelProjectId,
    target: "production",
    gitSource: { type: "github", repoId: s.deploy.repoId, ref: "main" },
  });
  for (let i = 0; i < 90; i++) {
    const d = await vercel("GET", `/v13/deployments/${dep.id}`);
    if (d.readyState === "READY") break;
    if (d.readyState === "ERROR" || d.readyState === "CANCELED") throw new Error(`Despliegue Vercel falló: https://${d.url}`);
    await sleep(10_000);
  }
  const proj = await vercel("GET", `/v9/projects/${s.deploy.vercelProjectId}`);
  const alias = proj?.targets?.production?.alias?.[0];
  if (alias) s.deploy.url = `https://${alias}`;
  await saveState(s);
  log(`Vercel: 🚀 en vivo en ${s.deploy.url}`);
}

// ─────────────────────────── Orquestación del despliegue ───────────────────────────
// Se puede repetir sin miedo: cada paso reutiliza lo que un intento anterior ya creó.
// Stripe es opcional: sin STRIPE_SECRET_KEY se publica sin cobros (los planes de pago dicen «Próximamente»).
export async function deployAll(s: ProjectState, root: string, log: (m: string) => void, opts: { seed?: boolean } = {}) {
  require_([
    ["GITHUB_TOKEN", config.github.token], ["GITHUB_OWNER", config.github.owner],
    ["VERCEL_TOKEN", config.vercel.token],
    ["SUPABASE_ACCESS_TOKEN", config.supabase.token], ["SUPABASE_ORG_ID", config.supabase.orgId],
  ]);
  await github(s, root, log);
  await supabase(s, root, log);
  // Pasarela: Paddle (funciona desde República Dominicana) o Stripe. En la incubadora no se cobra
  // (Vercel gratis no admite uso comercial): los cobros llegan al graduarse.
  const provider = s.deploy.schema ? null : config.paddle.key ? "paddle" : config.stripe.key ? "stripe" : null;
  if (!provider) {
    log(s.deploy.schema ? "Cobros: en la incubadora no se cobra; los planes de pago dirán «Próximamente» hasta graduarlo."
      : "Cobros: sin PADDLE_API_KEY ni STRIPE_SECRET_KEY → se publica sin cobros (los planes de pago dirán «Próximamente»).");
    s.deploy.prices = undefined;
    s.deploy.paymentProvider = undefined;
  } else if (s.deploy.paymentProvider !== provider) {
    s.deploy.prices = undefined;
    s.deploy.paymentProvider = provider;
  }
  const webhook = (provider === "paddle" ? paddleWebhook : stripeWebhook) as (s: ProjectState, log: Log) => Promise<string>;
  const hookUrl = () => `${s.deploy.url}/api/${provider}/webhook`;
  let hook: string | undefined;
  if (provider === "paddle") {
    s.deploy.prices ??= await paddlePrices(s, log);
    s.deploy.paddleClientToken = await paddleClientToken(s, log);
    await saveState(s);
  } else if (provider === "stripe") await stripePrices(s, log);
  if (provider && s.deploy.url) hook = await webhook(s, log); // URL conocida de un intento anterior
  await vercelDeploy(s, log);
  await supabaseAuthUrls(s);
  if (provider && hook !== hookUrl()) {
    await webhook(s, log);             // el webhook necesita la URL final
    await vercelDeploy(s, log);        // redeploy con el secreto del webhook
  }
  if (opts.seed) await seedDemo(s, root, log);
}

async function seedDemo(s: ProjectState, root: string, log: (m: string) => void) {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  if (!pkg.scripts?.["seed:demo"]) return log("Demo: este SaaS no tiene datos de demostración (seed:demo).");
  log("Demo: creando los datos de demostración…");
  const env = { NEXT_PUBLIC_SUPABASE_URL: s.deploy.supabaseUrl!, SUPABASE_SERVICE_ROLE_KEY: s.deploy.serviceKey!, NEXT_PUBLIC_SUPABASE_SCHEMA: s.deploy.schema ?? "public" };
  for (const c of [existsSync(join(root, "node_modules")) ? "true" : "npm install --no-audit --no-fund", "npm run -s seed:demo"]) {
    const r = await sh(c, root, 15 * 60_000, env);
    if (r.code !== 0) throw new Error(`Demo: falló «${c}»: ${r.out.replaceAll(env.SUPABASE_SERVICE_ROLE_KEY, "***").slice(-1500)}`);
    if (c.includes("seed")) log(r.out.trim());
  }
}
