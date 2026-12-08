import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PaddleCheckout } from "@/components/paddle-checkout";
import { appUrl } from "@/lib/stripe";

// Página de pago de Paddle: la API la usa como enlace de pago de cada transacción.
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ txn?: string; _ptxn?: string }> }) {
  const sp = await searchParams;
  const txn = sp.txn ?? sp._ptxn ?? "";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!/^txn_[a-z0-9]+$/.test(txn) || !process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN) redirect("/pricing");
  return (
    <main className="mx-auto max-w-md px-6 py-20 text-center">
      <h1 className="text-2xl font-bold">Pago seguro</h1>
      <div className="mt-6">
        <PaddleCheckout transactionId={txn} email={user.email ?? undefined} token={process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN} successUrl={`${appUrl()}/dashboard/billing?success=1`} />
      </div>
    </main>
  );
}
