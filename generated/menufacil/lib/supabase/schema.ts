// Esquema de Postgres del SaaS. En la incubadora (varios SaaS en un proyecto gratis de Supabase) cada uno tiene
// el suyo; al graduarse pasa a `public` de su propio proyecto. La fábrica lo pone en NEXT_PUBLIC_SUPABASE_SCHEMA.
// El tipo se fija a "public" solo para que los tipos de supabase-js no cambien: el valor real puede ser otro.
export const dbSchema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || "public") as "public";
