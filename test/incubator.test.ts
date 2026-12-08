// Incubadora: migraciones por esquema con registro, aislamiento entre SaaS y graduación con sus datos.
// Usa Postgres local (PGlite) con un `auth` mínimo como el de Supabase.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { join } from "node:path";
import { applyMigrations, copyData, type Query } from "../src/incubator.ts";
import { schemaFor, toSchema } from "../tools/schema-sql.mjs";

const ROOT = join(import.meta.dirname, "..");
const MENU = join(ROOT, "generated/menufacil/supabase/migrations");
const CITA = join(ROOT, "generated/citafacil/supabase/migrations");
const A = "11111111-1111-1111-1111-111111111111"; // dueña de un restaurante (MenúFácil)
const B = "22222222-2222-2222-2222-222222222222"; // barbero (CitaFácil): también tiene perfil en MenúFácil por la cuenta compartida
const silent = () => {};

async function supabaseLike() {
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    -- Como Supabase en public: lo nuevo es accesible para los roles de la API y RLS decide qué filas.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on routines to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  const q: Query = async (sql) => ((await db.exec(sql)).at(-1)?.rows as any[]) ?? [];
  return { db, q };
}

async function as(db: PGlite, user: string | null, sql: string, args: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${user ? "authenticated" : "anon"}`);
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? ""]);
    return tx.query(sql, args);
  });
}

test("incubadora: nombres de esquema y migraciones reescritas", () => {
  assert.equal(schemaFor("menufacil"), "menufacil");
  assert.equal(schemaFor("cita-facil"), "cita_facil");
  assert.equal(schemaFor("3d-print"), "app_3d_print");
  assert.throws(() => schemaFor("auth"));
  assert.throws(() => schemaFor("public"));
  const out = toSchema(`create table public.x (id int);
revoke all on function public.f() from public;
create function public.g() returns trigger language plpgsql security definer set search_path = public as $$ begin return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.g();
create trigger t_local before insert on public.x for each row execute function public.g();`, "menufacil");
  assert.match(out, /create table menufacil\.x/);
  assert.match(out, /from public;/, "`from public` es el rol PUBLIC: no se toca");
  assert.match(out, /search_path = menufacil as/);
  assert.match(out, /drop trigger if exists on_auth_user_created_menufacil on auth\.users/);
  assert.match(out, /create trigger on_auth_user_created_menufacil after insert/);
  assert.match(out, /create trigger t_local before insert on menufacil\.x/, "los triggers propios no cambian de nombre");
  assert.doesNotMatch(out, /\bpublic\./);
});

test("incubadora: dos SaaS en un proyecto, aislados, y migraciones repetibles", async () => {
  const { db, q } = await supabaseLike();
  await applyMigrations(q, MENU, "menufacil", silent);
  await applyMigrations(q, CITA, "citafacil", silent);
  await applyMigrations(q, MENU, "menufacil", silent); // repetir no falla ni duplica
  const ledger = await q(`select schema_name, count(*)::int n from factory.migrations group by 1 order by 1`);
  assert.deepEqual(ledger.map((r) => [r.schema_name, r.n]), [["citafacil", 3], ["menufacil", 3]]);

  // La cuenta es compartida: cada alta crea perfil en los dos SaaS…
  await db.exec(`insert into auth.users values ('${A}', 'ana@pica.do'), ('${B}', 'beto@barber.do')`);
  assert.equal((await q(`select count(*)::int n from menufacil.profiles`))[0].n, 2);
  assert.equal((await q(`select count(*)::int n from citafacil.profiles`))[0].n, 2);

  // …pero los datos de cada SaaS viven en su esquema, con su RLS.
  await as(db, A, `insert into menufacil.restaurants (user_id, name, slug, whatsapp) values ($1, 'Pica Pollo Ana', 'pica-ana', '8095550000')`, [A]);
  assert.equal((await as(db, B, `update menufacil.restaurants set name = 'hackeado' returning id`)).rows.length, 0, "otro usuario no puede tocar el restaurante");
  assert.equal((await q(`select to_regclass('public.restaurants') as t`))[0].t, null, "nada se crea en public");
  assert.equal((await q(`select count(*)::int n from pg_namespace where nspname = 'factory'`))[0].n, 1);
  const anonFactory = await as(db, null, `select has_schema_privilege('factory', 'usage') as ok`);
  assert.equal(anonFactory.rows[0] && (anonFactory.rows[0] as any).ok, false, "el esquema factory no es accesible desde la API");
});

test("incubadora: graduar copia solo los datos y usuarios del SaaS", async () => {
  const src = await supabaseLike();
  await applyMigrations(src.q, MENU, "menufacil", silent);
  await applyMigrations(src.q, CITA, "citafacil", silent);
  await src.db.exec(`insert into auth.users values ('${A}', 'ana@pica.do'), ('${B}', 'beto@barber.do')`);
  const r = (await as(src.db, A, `insert into menufacil.restaurants (user_id, name, slug, whatsapp) values ($1, 'Pica Pollo Ana', 'pica-ana', '8095550000') returning id`, [A])).rows[0] as any;
  const c = (await as(src.db, A, `insert into menufacil.categories (user_id, restaurant_id, name, position) values ($1, $2, 'Platos', 0) returning id`, [A, r.id])).rows[0] as any;
  for (let i = 0; i < 25; i++)
    await as(src.db, A, `insert into menufacil.products (user_id, restaurant_id, category_id, name, price, position) values ($1, $2, $3, $4, 100, $5)`, [A, r.id, c.id, `Plato ${i}`, i]);
  await src.db.exec(`update menufacil.profiles set email = 'ana-actualizado@pica.do' where id = '${A}'`);

  const dst = await supabaseLike();
  await applyMigrations(dst.q, MENU, "public", silent);
  const created: string[] = [];
  const createUsers = async (users: { id: string; email: string | null }[]) => {
    for (const u of users) { created.push(u.email!); await dst.db.query(`insert into auth.users values ($1, $2) on conflict do nothing`, [u.id, u.email]); }
  };
  const res = await copyData({ src: src.q, dst: dst.q, schema: "menufacil", log: silent, createUsers });
  assert.deepEqual(created, ["ana@pica.do"], "solo pasa la usuaria con datos en MenúFácil, no el barbero");
  assert.equal(res.counts.products, 25);
  assert.equal(res.counts.profiles, 1);
  assert.equal((await dst.q(`select email from public.profiles`))[0].email, "ana-actualizado@pica.do", "el perfil copiado gana al creado por el trigger");
  assert.equal((await dst.q(`select count(*)::int n from public.products`))[0].n, 25);

  // Repetir la copia no duplica, y las reglas del plan siguen activas después (el trigger se reactiva).
  await copyData({ src: src.q, dst: dst.q, schema: "menufacil", log: silent, createUsers });
  assert.equal((await dst.q(`select count(*)::int n from public.products`))[0].n, 25);
  await assert.rejects(
    as(dst.db, A, `insert into public.products (user_id, restaurant_id, category_id, name, price, position) values ($1, $2, $3, 'Plato 26', 100, 26)`, [A, r.id, c.id]),
    /25/, "el límite del plan gratis vuelve a aplicarse tras copiar");
  assert.equal(((await as(dst.db, A, `select count(*)::int n from public.restaurants`)).rows[0] as any).n, 1, "RLS: la dueña ve su restaurante");
});
