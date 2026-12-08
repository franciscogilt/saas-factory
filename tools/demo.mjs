// Modo demo sin cuentas: levanta los SaaS de generated/ con Supabase simulado y datos de ejemplo,
// cada uno con un botón «Entrar a la demo». En GitHub Codespaces deja sus enlaces públicos para enseñárselos a clientes.
//
//   npm run demo                      todos los SaaS de generated/ (puertos 3200, 3201, …)
//   npm run demo -- menufacil         solo uno
//   npm run demo -- --build-only      solo compila (lo usa el Codespace al crearse)
//   npm run demo -- --check           arranca, comprueba que todo responde y termina (lo usa el CI)
//
// Los datos viven en memoria: al parar la demo se borran. Nada de esto toca cuentas reales.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { schemaFor } from "./schema-sql.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const MOCK_PORT = 54321;
const DEMO_USER = "11111111-1111-1111-1111-111111111111"; // el usuario que el Supabase simulado trae creado
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SERVICE_JWT = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role: "service_role" })}.demo`;

const all = readdirSync(join(ROOT, "generated"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(ROOT, "generated", d.name, "package.json")))
  .map((d) => d.name).sort();
const wanted = args.filter((a) => !a.startsWith("--"));
for (const w of wanted) if (!all.includes(w)) { console.error(`No existe generated/${w}. Disponibles: ${all.join(", ")}`); process.exit(1); }
const apps = (wanted.length ? wanted : all).map((slug, i) => ({ slug, dir: join(ROOT, "generated", slug), schema: schemaFor(slug), port: 3200 + i }));

const publicUrl = (port) => process.env.CODESPACE_NAME
  ? `https://${process.env.CODESPACE_NAME}-${port}.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ?? "app.github.dev"}`
  : `http://localhost:${port}`;
const baseEnv = (app) => ({
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${MOCK_PORT}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  NEXT_PUBLIC_SUPABASE_SCHEMA: app.schema,
  NEXT_PUBLIC_DEMO_MODE: "1",
  NEXT_PUBLIC_APP_URL: publicUrl(app.port),
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_JWT,
  DEMO_USER_ID: DEMO_USER,
  NEXT_TELEMETRY_DISABLED: "1",
});
const run = (cmd, cwd, env = process.env) => {
  const r = spawnSync(cmd, { cwd, env, shell: true, stdio: "inherit" });
  if (r.status !== 0) { console.error(`✗ Falló «${cmd}» en ${cwd}`); process.exit(1); }
};

// 1. Instalar y compilar (solo si hace falta: la compilación queda marcada para el modo demo)
for (const app of apps) {
  if (!existsSync(join(app.dir, "node_modules"))) { console.log(`📦 ${app.slug}: instalando…`); run("npm ci --no-audit --no-fund", app.dir); }
  const stamp = join(app.dir, ".next", ".demo-build");
  const want = `demo:${app.schema}:${publicUrl(app.port)}:${readFileSync(join(app.dir, "package.json"), "utf8").length}`;
  if (flags.has("--rebuild") || !existsSync(stamp) || readFileSync(stamp, "utf8") !== want) {
    console.log(`🔨 ${app.slug}: compilando la demo (1-2 min)…`);
    run("npx next build", app.dir, baseEnv(app));
    writeFileSync(stamp, want);
  }
}
if (flags.has("--build-only")) { console.log("✅ Demo compilada."); process.exit(0); }

// 2. Supabase simulado con todos los SaaS, cada uno en su esquema (como la incubadora)
const children = [];
const stop = () => { for (const c of children) c.kill("SIGTERM"); };
process.on("SIGINT", () => { stop(); process.exit(0); });
process.on("SIGTERM", () => { stop(); process.exit(0); });
const mock = spawn(process.execPath, [join(ROOT, "tools/supabase-mock.mjs"), ...apps.map((a) => `${join(a.dir, "supabase/migrations")}=${a.schema}`), String(MOCK_PORT)], { stdio: ["ignore", "pipe", "inherit"] });
children.push(mock);
await new Promise((ok, ko) => { mock.stdout.once("data", ok); mock.once("exit", () => ko(new Error("El Supabase simulado no arrancó"))); });

// 3. Datos de ejemplo y apps
for (const app of apps) {
  const pkg = JSON.parse(readFileSync(join(app.dir, "package.json"), "utf8"));
  if (pkg.scripts?.["seed:demo"]) run("npm run -s seed:demo", app.dir, baseEnv(app));
  // Next directamente (no con npx): así, al parar la demo, el servidor se para también.
  const next = spawn(process.execPath, [join(app.dir, "node_modules/next/dist/bin/next"), "start", "-p", String(app.port)], { cwd: app.dir, env: baseEnv(app), stdio: ["ignore", "ignore", "inherit"] });
  children.push(next);
}
const ready = async (port) => {
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(`http://localhost:${port}/`)).ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
};
for (const app of apps) if (!(await ready(app.port))) { console.error(`✗ ${app.slug} no arrancó`); stop(); process.exit(1); }

// 4. En Codespaces, enlaces públicos para compartirlos con clientes
if (process.env.CODESPACE_NAME) {
  const r = spawnSync("gh", ["codespace", "ports", "visibility", ...apps.map((a) => `${a.port}:public`), "-c", process.env.CODESPACE_NAME], { stdio: "inherit" });
  if (r.status !== 0) console.log("ℹ️  No pude hacer públicos los enlaces: en la pestaña «Puertos» pulsa el puerto → Visibilidad → Público.");
}

if (flags.has("--check")) {
  let fail = 0;
  for (const app of apps) {
    const r = await fetch(`http://localhost:${app.port}/demo`, { redirect: "manual" });
    const cookie = r.headers.get("set-cookie") ?? "";
    const okDemo = r.status === 303 && r.headers.get("location") === "/dashboard" && cookie.includes("auth-token");
    const dash = okDemo ? await fetch(`http://localhost:${app.port}/dashboard`, { redirect: "manual", headers: { cookie: cookie.split(";")[0] } }) : null;
    const okDash = dash?.status === 200 || (dash?.status === 307 && !dash.headers.get("location")?.includes("/login"));
    console.log(`${okDemo && okDash ? "✓" : "✗"} ${app.slug}: «Entrar a la demo» inicia sesión y abre el panel (${r.status} → ${dash?.status})`);
    if (!(okDemo && okDash)) fail++;
  }
  stop();
  process.exit(fail ? 1 : 0);
}

console.log("\n🎬 Demo en marcha (los datos se borran al pararla):");
for (const app of apps) console.log(`   ${app.slug.padEnd(12)} ${publicUrl(app.port)}   → «Entrar a la demo» en /login`);
if (apps.some((a) => a.slug === "menufacil")) console.log(`   Menú de ejemplo: ${publicUrl(apps.find((a) => a.slug === "menufacil").port)}/m/demo-pica-pollo`);
