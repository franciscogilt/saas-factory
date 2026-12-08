import "server-only";
import { paddleBaseUrl } from "./paddle-core";

export async function paddle<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(paddleBaseUrl() + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.PADDLE_API_KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Paddle ${method} ${path} → ${res.status}: ${JSON.stringify(json.error ?? json).slice(0, 300)}`);
  return json.data as T;
}
