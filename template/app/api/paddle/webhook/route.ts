import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { plans } from "@/lib/product";
import { subscriptionRow, verifyPaddleSignature, type PaddleSubscription } from "@/lib/paddle-core";

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyPaddleSignature(raw, request.headers.get("paddle-signature"), process.env.PADDLE_WEBHOOK_SECRET))
    return NextResponse.json({ error: "Firma inválida" }, { status: 400 });

  const event = JSON.parse(raw) as { event_type: string; data: PaddleSubscription };
  if (event.event_type.startsWith("subscription.")) {
    const row = subscriptionRow(event.data, plans);
    if (row) {
      const { error } = await createAdminClient().from("subscriptions").upsert(row);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 }); // Paddle lo reintentará
    }
  }
  return NextResponse.json({ received: true });
}
