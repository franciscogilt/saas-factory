-- Correos automáticos ya enviados (evita repetidos). Solo la escribe el servidor (service role).
create table if not exists public.email_log (
  user_id uuid not null references auth.users on delete cascade,
  kind text not null,
  key text not null default '',
  sent_at timestamptz not null default now(),
  primary key (user_id, kind, key)
);
alter table public.email_log enable row level security;
