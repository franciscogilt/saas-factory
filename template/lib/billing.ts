import "server-only";

/** Pasarela de cobro configurada: Paddle (funciona desde República Dominicana), Stripe, o ninguna. */
export function paymentProvider(): "paddle" | "stripe" | null {
  if (process.env.PADDLE_API_KEY) return "paddle";
  if (process.env.STRIPE_SECRET_KEY) return "stripe";
  return null;
}
