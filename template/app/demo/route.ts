import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Modo demo (Supabase simulado, `npm run demo` de la fábrica): entra como el usuario de la demo sin correo.
// Solo existe con NEXT_PUBLIC_DEMO_MODE=1 y Supabase en localhost: nunca en un despliegue real.
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== "1" || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url))
    return new NextResponse("No encontrado", { status: 404 });
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 8 * 3600;
  const sub = process.env.DEMO_USER_ID ?? "11111111-1111-1111-1111-111111111111";
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, role: "authenticated", aud: "authenticated", exp })}.demo`;
  const { error } = await (await createClient()).auth.setSession({ access_token: jwt, refresh_token: "demo" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // Redirección relativa: detrás del proxy de Codespaces el host interno no es el público.
  return new NextResponse(null, { status: 303, headers: { Location: "/dashboard" } });
}
