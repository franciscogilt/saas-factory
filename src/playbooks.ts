// Guías de nicho (playbooks/*.md): conocimiento del mercado que se añade a los agentes cuando la idea encaja.
// Cabecera: `palabras:` con las palabras clave separadas por comas.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const DIR = resolve(new URL("../playbooks", import.meta.url).pathname);
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function listPlaybooks(dir = DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f) => {
    const raw = readFileSync(join(dir, f), "utf8");
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    const head = m?.[1] ?? "";
    const words = (head.match(/^palabras:\s*(.+)$/m)?.[1] ?? "").split(",").map((w) => norm(w.trim())).filter(Boolean);
    return { id: f.replace(/\.md$/, ""), name: head.match(/^nombre:\s*(.+)$/m)?.[1] ?? f, words, body: (m?.[2] ?? raw).trim() };
  });
}

/** Guías cuyas palabras clave aparecen (como palabra completa, o en plural) en el texto de la idea, el nicho o el PRD. */
export function playbooksFor(text: string, dir = DIR) {
  const t = ` ${norm(text).replace(/[^a-z0-9ñ]+/g, " ")} `;
  return listPlaybooks(dir).filter((p) => p.words.some((w) => [w, `${w}s`, `${w}es`].some((x) => t.includes(` ${x} `)))); // también en plural
}

/** Bloque de texto para añadir al prompt de sistema de un agente ("" si ninguna guía aplica). */
export function playbookContext(text: string, dir = DIR) {
  const found = playbooksFor(text, dir);
  return found.length ? `\n\nCONOCIMIENTO DEL NICHO (síguelo; ante la duda, la ley y las fuentes oficiales mandan):\n\n${found.map((p) => p.body).join("\n\n")}` : "";
}
