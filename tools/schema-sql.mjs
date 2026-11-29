// Modo incubadora: varios SaaS comparten un proyecto gratis de Supabase, cada uno en su propio esquema de Postgres.
// Lo usan la fábrica (src/deploy.ts, src/incubator.ts) y el Supabase simulado (tools/supabase-mock.mjs).

/** Nombre de esquema seguro a partir del slug: "cita-facil" → "cita_facil". */
export function schemaFor(slug) {
  const s = String(slug).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  const name = /^[a-z]/.test(s) ? s : `app_${s}`;
  if (["public", "auth", "storage", "extensions", "graphql", "graphql_public", "realtime", "factory", "vault", "net", "cron"].includes(name) || name.startsWith("pg_") || name.startsWith("supabase"))
    throw new Error(`El slug "${slug}" choca con un esquema reservado de Supabase`);
  return name.slice(0, 63);
}

/**
 * Pasa una migración escrita para `public` a otro esquema:
 *  - `public.x` → `<esquema>.x` (la palabra suelta `public`, como en `revoke … from public`, es el rol PUBLIC y no se toca)
 *  - `set search_path = public` → `set search_path = <esquema>`
 *  - los triggers sobre tablas de `auth` (compartidas por todos los SaaS) llevan el esquema en el nombre para no pisarse
 */
export function toSchema(sql, schema) {
  if (!/^[a-z][a-z0-9_]*$/.test(schema)) throw new Error(`Esquema no válido: ${schema}`);
  let out = sql.replace(/\bpublic\./g, `${schema}.`).replace(/search_path\s*(=|to)\s*public\b/gi, `search_path = ${schema}`);
  const authTriggers = new Set();
  for (const m of out.matchAll(/create\s+(?:or\s+replace\s+)?trigger\s+(\w+)[^;]*?\son\s+auth\.\w+/gi)) authTriggers.add(m[1]);
  for (const name of authTriggers) out = out.replace(new RegExp(`\\b${name}\\b`, "g"), `${name}_${schema}`);
  return out;
}

/** SQL que prepara el esquema antes de sus migraciones, con los mismos permisos que Supabase da a `public`. */
export function schemaSetupSQL(schema) {
  if (!/^[a-z][a-z0-9_]*$/.test(schema)) throw new Error(`Esquema no válido: ${schema}`);
  return `
create schema if not exists ${schema};
grant usage on schema ${schema} to anon, authenticated, service_role;
alter default privileges in schema ${schema} grant all on tables to anon, authenticated, service_role;
alter default privileges in schema ${schema} grant all on routines to anon, authenticated, service_role;
alter default privileges in schema ${schema} grant all on sequences to anon, authenticated, service_role;
`;
}
