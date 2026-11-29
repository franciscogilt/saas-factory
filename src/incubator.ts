// Incubadora: varios SaaS en un solo proyecto gratis de Supabase, cada uno en su esquema de Postgres.
// Aquí vive lo que no depende de la red: aplicar migraciones con registro y copiar los datos de un SaaS
// de su esquema en la incubadora a `public` de su propio proyecto al graduarse.
// Las consultas llegan como función (`Query`) para poder probarlo con Postgres local.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { schemaSetupSQL, toSchema } from "../tools/schema-sql.mjs";

export { schemaFor } from "../tools/schema-sql.mjs";
export type Query = (sql: string) => Promise<any[]>;
type Log = (m: string) => void;

const IDENT = /^[a-z_][a-z0-9_]*$/;
const id = (s: string) => {
  if (!IDENT.test(s)) throw new Error(`Identificador no válido: ${s}`);
  return `"${s}"`;
};
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

/** Esquema privado de la fábrica (no expuesto por la API): registro de migraciones y latido. */
export const FACTORY_SQL = `
create schema if not exists factory;
revoke all on schema factory from public;
create table if not exists factory.migrations (schema_name text not null, name text not null, applied_at timestamptz not null default now(), primary key (schema_name, name));
create table if not exists factory.heartbeat (id int primary key, at timestamptz not null);
`;

/**
 * Aplica solo las migraciones que faltan, cada una en su transacción, y las anota en factory.migrations.
 * Así un despliegue se puede repetir sin que `create policy` falle por existir ya.
 */
export async function applyMigrations(q: Query, migrationsDir: string, schema: string, log: Log) {
  await q(FACTORY_SQL);
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) if (!/^[\w.-]+\.sql$/.test(f)) throw new Error(`Nombre de migración no válido: ${f}`);
  const done = new Set((await q(`select name from factory.migrations where schema_name = ${lit(schema)}`)).map((r) => r.name));

  // Proyectos publicados antes de existir el registro: si el esquema ya tiene las tablas base, se dan por aplicadas.
  if (done.size === 0 && (await q(`select to_regclass(${lit(`${schema}.profiles`)}) is not null as ok`))[0]?.ok) {
    log(`Supabase: ${schema} ya tenía tablas; registro sus migraciones como aplicadas`);
    for (const f of files) await q(`insert into factory.migrations (schema_name, name) values (${lit(schema)}, ${lit(f)}) on conflict do nothing`);
    return;
  }
  for (const f of files.filter((f) => !done.has(f))) {
    const raw = await readFile(join(migrationsDir, f), "utf8");
    const body = schema === "public" ? raw : (done.size === 0 && f === files[0] ? schemaSetupSQL(schema) : "") + toSchema(raw, schema);
    await q(`begin;\n${body}\n;\ninsert into factory.migrations (schema_name, name) values (${lit(schema)}, ${lit(f)});\ncommit;`);
    log(`  ✓ ${f}${schema === "public" ? "" : ` (esquema ${schema})`}`);
  }
}

/** Tablas del esquema ordenadas para que cada una vaya después de las que referencia. */
async function tablesInOrder(q: Query, schema: string): Promise<string[]> {
  const tables: string[] = (await q(`select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${lit(schema)} and c.relkind = 'r' order by 1`)).map((r) => r.t);
  const deps = await q(`select ch.relname as child, pa.relname as parent from pg_constraint con
      join pg_class ch on ch.oid = con.conrelid join pg_namespace n on n.oid = ch.relnamespace
      join pg_class pa on pa.oid = con.confrelid join pg_namespace pn on pn.oid = pa.relnamespace
      where con.contype = 'f' and n.nspname = ${lit(schema)} and pn.nspname = ${lit(schema)} and ch.oid <> pa.oid`);
  const out: string[] = [];
  const visit = (t: string, path: Set<string>) => {
    if (out.includes(t)) return;
    if (path.has(t)) throw new Error(`Referencias circulares entre tablas (${[...path, t].join(" → ")}): cópialas a mano`);
    path.add(t);
    for (const d of deps.filter((d) => d.child === t)) visit(d.parent, path);
    path.delete(t);
    out.push(t);
  };
  for (const t of tables) visit(t, new Set());
  return out;
}

/**
 * Copia los datos de un SaaS: de `<schema>` en la incubadora a `public` de su proyecto propio.
 * Las cuentas de la incubadora son compartidas: solo pasan los usuarios que tienen datos en este SaaS.
 * Las tablas de destino deben existir ya (migraciones aplicadas). Se puede repetir: hace upsert por clave primaria.
 */
export async function copyData(o: {
  src: Query; dst: Query; schema: string; log: Log;
  createUsers: (users: { id: string; email: string | null }[]) => Promise<void>;
}) {
  const { src, dst, schema, log } = o;
  id(schema);
  const order = await tablesInOrder(src, schema);
  const userCols = await src(`select cl.relname as t, a.attname as c from pg_constraint con
      join pg_class cl on cl.oid = con.conrelid join pg_namespace n on n.oid = cl.relnamespace
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any(con.conkey)
      where con.contype = 'f' and n.nspname = ${lit(schema)} and con.confrelid = 'auth.users'::regclass`);
  const colsOf = (t: string) => userCols.filter((u) => u.t === t).map((u) => u.c as string);

  // Usuarios de este SaaS: los que aparecen en alguna tabla suya, salvo `profiles` (allí están todos los de la incubadora).
  const owners = userCols.filter((u) => u.t !== "profiles");
  const ids: string[] = owners.length
    ? json((await src(`select coalesce(json_agg(distinct x), '[]') as ids from (${owners
        .map((u) => `select ${id(u.c)}::text as x from ${id(schema)}.${id(u.t)} where ${id(u.c)} is not null`).join(" union ")}) s`))[0].ids)
    : [];
  const users = ids.length ? json((await src(`select coalesce(json_agg(json_build_object('id', id, 'email', email)), '[]') as u
      from auth.users where id::text = any(array[${ids.map(lit).join(",")}]::text[])`))[0].u) : [];
  await o.createUsers(users);
  log(`Graduación: ${users.length} usuario(s) con datos en este SaaS`);

  const counts: Record<string, number> = {};
  for (const t of order) await dst(`alter table public.${id(t)} disable trigger user`); // reglas de negocio (p. ej. límites del plan) no aplican a una copia
  try {
    for (const t of order) {
      const cols: string[] = (await src(`select attname as c from pg_attribute where attrelid = ${lit(`${schema}.${t}`)}::regclass
          and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`)).map((r) => r.c);
      const pk: string[] = (await src(`select a.attname as c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
          where i.indrelid = ${lit(`${schema}.${t}`)}::regclass and i.indisprimary`)).map((r) => r.c);
      const uc = colsOf(t);
      const filter = uc.length ? ` where ${uc.map((c) => `(${id(c)} is null or ${id(c)}::text = any(array[${ids.map(lit).join(",") || "null"}]::text[]))`).join(" and ")}` : "";
      const rows: any[] = json((await src(`select coalesce(json_agg(r), '[]') as rows from (select ${cols.map(id).join(", ")} from ${id(schema)}.${id(t)}${filter}) r`))[0].rows);
      const upd = cols.filter((c) => !pk.includes(c));
      const conflict = pk.length ? ` on conflict (${pk.map(id).join(", ")}) do ${upd.length ? `update set ${upd.map((c) => `${id(c)} = excluded.${id(c)}`).join(", ")}` : "nothing"}` : " on conflict do nothing";
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = JSON.stringify(rows.slice(i, i + 200));
        await dst(`insert into public.${id(t)} (${cols.map(id).join(", ")}) overriding system value
            select ${cols.map(id).join(", ")} from json_populate_recordset(null::public.${id(t)}, ${lit(chunk)}::json)${conflict}`);
      }
      // Secuencias (serial / identity) al día para que los siguientes ids no choquen.
      for (const c of cols) {
        const seq = (await dst(`select pg_get_serial_sequence(${lit(`public.${t}`)}, ${lit(c)}) as s`))[0]?.s;
        if (seq) await dst(`select setval(${lit(seq)}, (select coalesce(max(${id(c)}), 0) + 1 from public.${id(t)}), false)`);
      }
      counts[t] = rows.length;
    }
  } finally {
    for (const t of order) await dst(`alter table public.${id(t)} enable trigger user`);
  }
  log(`Graduación: copiadas ${Object.entries(counts).map(([t, n]) => `${t}=${n}`).join(", ")}`);
  return { users: users.length, counts };
}
