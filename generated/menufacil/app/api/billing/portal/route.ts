import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSubscription } from "@/lib/subscription";
import { paddle } from "@/lib/paddle";
import { POST as stripePortal } from "@/app/api/stripe/portal/route";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
  const sub = await getSubscription(user.id);
  if (sub?.provider !== "paddle") return stripePortal(request);
  if (!sub.customer_id) return NextResponse.redirect(new URL("/pricing", request.url), { status: 303 });

  const session = await paddle<{ urls: { general: { overview: string } } }>("POST", `/customers/${encodeURIComponent(sub.customer_id)}/portal-sessions`,
    { subscription_ids: sub.subscription_id ? [sub.subscription_id] : [] });
  return NextResponse.redirect(session.urls.general.overview, { status: 303 });
}
