"use client";
import Script from "next/script";
import { useState } from "react";

type PaddleJs = {
  Environment: { set(env: "sandbox"): void };
  Initialize(o: { token: string }): void;
  Checkout: { open(o: { transactionId: string; customer?: { email: string }; settings?: Record<string, unknown> }): void };
};

/** Abre el pago seguro de Paddle (ventana superpuesta) para una transacción creada en el servidor. */
export function PaddleCheckout({ transactionId, email, token, successUrl }: { transactionId: string; email?: string; token: string; successUrl: string }) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    const P = (window as unknown as { Paddle?: PaddleJs }).Paddle;
    if (!P) return setFailed(true);
    if (token.startsWith("test_")) P.Environment.set("sandbox");
    P.Initialize({ token });
    P.Checkout.open({ transactionId, customer: email ? { email } : undefined, settings: { displayMode: "overlay", locale: "es", successUrl } });
  };
  return (
    <>
      <Script src="https://cdn.paddle.com/paddle/v2/paddle.js" onLoad={open} onError={() => setFailed(true)} />
      {failed ? (
        <p className="text-red-600">No se pudo cargar el pago seguro. Revisa tu conexión e inténtalo de nuevo.</p>
      ) : (
        <p className="text-zinc-600" data-transaction={transactionId}>Abriendo el pago seguro…</p>
      )}
      <button type="button" onClick={open} className="mt-4 text-sm font-semibold underline">Abrir de nuevo</button>
    </>
  );
}
