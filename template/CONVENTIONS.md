# Convenciones de la plantilla

## Estructura
- `app/` — rutas (App Router). Server Components por defecto; usa `"use client"` solo si hay interactividad.
- `app/dashboard/` — área privada. El layout ya exige sesión: cualquier página nueva dentro está protegida.
- Cobros: `/api/billing/checkout` y `/api/billing/portal` eligen la pasarela (`lib/billing.ts`): **Paddle** si hay `PADDLE_API_KEY` (merchant of record, acepta vendedores de República Dominicana; webhook en `/api/paddle/webhook`, pago en `/checkout` con Paddle.js) o Stripe (`app/api/stripe/*`). Ya funcionan: no los reescribas. Los botones de compra envían el formulario a `/api/billing/checkout` con `plan`. El precio de cada plan llega en `PRICE_<PLAN>` (`STRIPE_PRICE_<PLAN>` por compatibilidad). `subscriptions` guarda `provider`, `customer_id` y `subscription_id`.
- **Correos** (`lib/email.ts`): `sendOnce(tipo, userId, clave, { to })` envía una vez (tabla `email_log`) por Brevo o Resend si están configurados; si no, no hace nada. Ya se envían bienvenida (auth/callback), plan activo, pago fallido y cancelación (webhook de Paddle). Los recordatorios propios del SaaS van en `lib/reminders.ts` (`/api/cron/daily`, una vez al día con `CRON_SECRET`). Nunca datos sensibles en el correo.
- **Modo demo** (`npm run demo` en la raíz, o un Codespace): `/demo` inicia sesión sin correo como el usuario de la demo. Solo existe con `NEXT_PUBLIC_DEMO_MODE=1` y Supabase en localhost. Si el SaaS tiene `scripts/seed-demo.mjs` (`npm run seed:demo`), debe usar `DEMO_USER_ID` cuando exista para que los datos de ejemplo sean de ese usuario.
- **Incubadora:** al publicar, cada SaaS nuevo vive en su propio esquema de Postgres dentro de un proyecto gratis de Supabase compartido (`NEXT_PUBLIC_SUPABASE_SCHEMA`). Escribe las migraciones con `public.` como siempre: la fábrica las reescribe al esquema. En el código usa siempre los clientes de `lib/supabase/*` (ya llevan el esquema) y nunca escribas `public.` en consultas de la app. Las cuentas de usuario se comparten entre los SaaS de la incubadora; los datos, no.
- Stripe es opcional al publicar: si un plan de pago no tiene `priceId` (no hay `STRIPE_SECRET_KEY`), `/pricing` lo enseña con un botón «Próximamente» desactivado. Cualquier botón nuevo de compra debe respetar esa misma condición.
- `lib/product.ts` — nombre, copy de la landing, funcionalidades y planes. Fuente única de verdad del producto.
- `lib/supabase/server.ts` → `createClient()` para Server Components, Server Actions y Route Handlers.
- `lib/supabase/client.ts` → `createClient()` para Client Components.
- `lib/supabase/admin.ts` → cliente con service role (solo en servidor, solo para webhooks/tareas de sistema).
- `lib/subscription.ts` → `getSubscription(userId)` y `getUserPlan()` para limitar funciones por plan.
- `components/ui.tsx` — `Button`, `LinkButton`, `Card`, `Input`, `Navbar`.
- `components/flash.tsx` — `Flash` (mensajes `?ok=` / `?error=` tras una Server Action que redirige), `SubmitButton` y `selectCls`. Patrón: la acción valida, hace `redirect('/ruta?error=...')` y la página muestra `<Flash ok={ok} error={error} />`.
- `components/copy-link.tsx` — `CopyLink` para copiar un enlace público.
- `components/legal.tsx` — `Footer` (enlaces a precios/términos/privacidad) y `LegalPage`. Toda página pública debe terminar con `<Footer />`.
- Blog: `/blog` y `/blog/[slug]` leen `lib/posts.ts` (lo escribe el agente de crecimiento). No lo edites a mano.
- Ya existen y no hay que recrearlas: `/blog`, `/terms`, `/privacy`, `/sitemap.xml`, `/robots.txt`, imagen OpenGraph y página 404. Si añades páginas públicas, agrégalas a `app/sitemap.ts`.
- Las pruebas post-despliegue exigen que `/`, `/pricing`, `/login`, `/terms`, `/privacy` respondan 200 y que `/dashboard` redirija sin sesión.
- `supabase/migrations/NNNN_nombre.sql` — numeradas, se aplican en orden. NUNCA edites una existente; crea una nueva.

## Datos
- Toda tabla: `id uuid primary key default gen_random_uuid()`, `user_id uuid not null references auth.users on delete cascade`, `created_at timestamptz default now()`.
- Siempre `alter table ... enable row level security;` y políticas `using (auth.uid() = user_id)` para select/insert/update/delete.
- Tablas existentes: `profiles` (id = auth.users.id, email), `subscriptions` (user_id, status, plan_id, stripe_customer_id, stripe_subscription_id, current_period_end).

## Mutaciones
- Preferir Server Actions (`"use server"`) en un archivo `actions.ts` junto a la página; tras mutar, `revalidatePath`.
- Validar siempre el usuario con `supabase.auth.getUser()` en el servidor.

## Estilo
- Tailwind v4 (sin config). Diseño limpio: fondo blanco, `zinc` para grises, un color de acento `indigo-600`.
- Componentes de `components/ui.tsx` para mantener consistencia.

## Planes
- Los límites por plan se leen de `lib/product.ts` y `getUserPlan()`. El plan gratis tiene id `free`.
