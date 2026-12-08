import { NextResponse } from "next/server";
import { dailyReminders } from "@/lib/reminders";

export const dynamic = "force-dynamic";

// Tarea diaria (Vercel Cron, ver vercel.json; el plan gratis permite una al día). Vercel manda
// `Authorization: Bearer $CRON_SECRET`; sin ese secreto nadie más puede dispararla.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const sent = await dailyReminders();
  return NextResponse.json({ ok: true, sent });
}
