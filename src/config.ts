import "dotenv/config";
import { resolve } from "node:path";

const env = (k: string, d?: string) => process.env[k] ?? d;

/**
 * Motor de IA:
 *  - "claude-code" (por defecto): usa tu sesión de Claude Code (Pro/Max/Team) con `claude -p`. Sin clave de API.
 *    En tu computadora basta con haber hecho `claude` → login. En GitHub Actions usa CLAUDE_CODE_OAUTH_TOKEN
 *    (generado con `claude setup-token`).
 *  - "api": usa ANTHROPIC_API_KEY y se cobra por tokens en la Claude Console.
 */
// Siempre tu sesión de Claude Code, salvo que pidas ENGINE=api expresamente.
const engine = (env("ENGINE") === "api" ? "api" : "claude-code") as "claude-code" | "api";

export const config = {
  engine,
  anthropicKey: env("ANTHROPIC_API_KEY"),
  claudeBin: env("CLAUDE_BIN", "claude")!,
  // Con claude-code, si no defines modelos se usa el predeterminado de tu plan.
  models: {
    strategy: env("MODEL_STRATEGY", engine === "api" ? "claude-opus-5-5" : "")!,
    engineer: env("MODEL_ENGINEER", engine === "api" ? "claude-sonnet-5-5" : "")!,
  },
  maxTokensPerProject: Number(env("MAX_TOKENS_PER_PROJECT", "8000000")),
  maxQaRounds: Number(env("MAX_QA_ROUNDS", "8")),
  concurrency: Number(env("CONCURRENCY", "2")),
  workspaceDir: resolve(env("WORKSPACE_DIR", "./projects")!),
  templateDir: resolve(new URL("../template", import.meta.url).pathname),
  github: {
    token: env("GITHUB_TOKEN"),
    owner: env("GITHUB_OWNER"),
    private: env("GITHUB_PRIVATE", "true") === "true",
  },
  vercel: { token: env("VERCEL_TOKEN"), teamId: env("VERCEL_TEAM_ID") || undefined },
  supabase: {
    token: env("SUPABASE_ACCESS_TOKEN"),
    orgId: env("SUPABASE_ORG_ID"),
    region: env("SUPABASE_REGION", "us-east-1")!,
  },
  stripe: { key: env("STRIPE_SECRET_KEY") },
  // Paddle (merchant of record, acepta vendedores de República Dominicana). Si está, se usa en lugar de Stripe.
  paddle: { key: env("PADDLE_API_KEY") },
  // Correos automáticos (opcional): Brevo (300 gratis al día, sin dominio propio) o Resend (requiere dominio).
  email: { brevo: env("BREVO_API_KEY"), resend: env("RESEND_API_KEY"), from: env("EMAIL_FROM") },
  // Incubadora: los SaaS nuevos comparten un proyecto gratis de Supabase (un esquema cada uno) hasta graduarse.
  incubator: {
    enabled: env("FACTORY_INCUBATOR", "true") !== "false",
    name: env("INCUBATOR_NAME", "saas-incubadora")!,
    // Organización (de pago) para los SaaS graduados; si no se indica, la misma SUPABASE_ORG_ID.
    graduateOrgId: env("SUPABASE_PRO_ORG_ID") || undefined,
  },
};

export function require_(keys: [string, string | undefined][]) {
  const missing = keys.filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Faltan variables en .env: ${missing.join(", ")}`);
}
