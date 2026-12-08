// Paddle (merchant of record: acepta vendedores de República Dominicana). Lógica pura, sin red: se prueba sola.
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifica la cabecera `Paddle-Signature: ts=…;h1=…` (HMAC-SHA256 de `${ts}:${cuerpo}` con el secreto del webhook).
 * Rechaza firmas de hace más de `toleranceS` segundos (como el SDK oficial) para evitar reenvíos.
 */
export function verifyPaddleSignature(raw: string, header: string | null, secret: string | undefined, nowMs = Date.now(), toleranceS = 5): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(";").map((p) => p.split("=") as [string, string]));
  const ts = Number(parts.ts), h1 = parts.h1;
  if (!Number.isFinite(ts) || !h1 || !/^[0-9a-f]{64}$/.test(h1)) return false;
  if (Math.abs(nowMs - ts * 1000) > toleranceS * 1000) return false;
  const expected = createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(h1));
}

type PlanLike = { id: string; priceId?: string };
export type PaddleSubscription = {
  id: string;
  status: string; // active | trialing | past_due | paused | canceled
  customer_id: string;
  custom_data?: { user_id?: string; plan_id?: string } | null;
  current_billing_period?: { ends_at: string } | null;
  items?: { price?: { id: string } | null }[];
};

/** Fila de `subscriptions` a partir de una suscripción de Paddle (eventos subscription.*). null si no sabemos de quién es. */
export function subscriptionRow(sub: PaddleSubscription, plans: PlanLike[]) {
  const userId = sub.custom_data?.user_id;
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const priceId = sub.items?.[0]?.price?.id;
  const plan = plans.find((p) => p.priceId && p.priceId === priceId)?.id ?? sub.custom_data?.plan_id ?? "free";
  return {
    user_id: userId,
    status: sub.status,
    plan_id: plan,
    provider: "paddle",
    customer_id: sub.customer_id,
    subscription_id: sub.id,
    current_period_end: sub.current_billing_period?.ends_at ?? null,
    updated_at: new Date().toISOString(),
  };
}

/** API de Paddle: sandbox si la clave es de prueba (pdl_sdbx_…). PADDLE_API_URL solo para pruebas locales. */
export function paddleBaseUrl(key = process.env.PADDLE_API_KEY ?? "") {
  return process.env.PADDLE_API_URL ?? (key.includes("_sdbx_") ? "https://sandbox-api.paddle.com" : "https://api.paddle.com");
}
