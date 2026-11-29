import "server-only";
import { createClient } from "@supabase/supabase-js";
import { dbSchema } from "./schema";

/** Cliente con service role: ignora RLS. Úsalo solo en webhooks y procesos del sistema. */
export function createAdminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    db: { schema: dbSchema },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
