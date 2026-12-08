-- Cobros con Paddle (o Stripe): proveedor e ids genéricos del cliente y la suscripción.
alter table public.subscriptions add column if not exists provider text not null default 'stripe';
alter table public.subscriptions add column if not exists customer_id text unique;
alter table public.subscriptions add column if not exists subscription_id text unique;
