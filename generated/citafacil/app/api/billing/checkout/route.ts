import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { plans } from "@/lib/product";
import { paymentProvider } from "@/lib/billing";
import { paddle } from "@/lib/paddle";
import { appUrl } from "@/lib/stripe";
import { POST as stripeCheckout } from "@/app/api/stripe/checkout/route";

export async function POST(request: Request) {
  const provider = paymentProvider();
  if (provider === "stripe") return stripeCheckout(request);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
  const form = await request.formData();
  const plan = plans.find((p) => p.id === form.get("plan"));
  if (!provider || !plan?.priceId) return NextResponse.redirect(new URL("/pricing", request.url), { status: 303 });

  // La transacción se crea en el servidor: el usuario y el plan no se pueden falsear desde el navegador.
  const txn = await paddle<{ id: string }>("POST", "/transactions", {
    items: [{ price_id: plan.priceId, quantity: 1 }],
    custom_data: { user_id: user.id, plan_id: plan.id },
    checkout: { url: `${appUrl()}/checkout` },
  });
  return NextResponse.redirect(new URL(`/checkout?txn=${encodeURIComponent(txn.id)}`, request.url), { status: 303 });
}
