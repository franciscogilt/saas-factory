// Proveedor de correo simulado (Brevo/Resend): guarda lo que se "envía". GET /sent devuelve la lista.
// Uso: node tools/email-mock.mjs [puerto=54500]  y en la app EMAIL_API_URL=http://localhost:54500/send
import { createServer } from "node:http";

const PORT = Number(process.argv[2] ?? 54500);
const sent = [];
createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const send = (s, d) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(d)); };
  if (req.method === "GET" && req.url === "/sent") return send(200, sent);
  if (req.method === "DELETE" && req.url === "/sent") { sent.length = 0; return send(200, {}); }
  if (req.method === "POST") {
    if (!req.headers["api-key"] && !req.headers.authorization) return send(401, { message: "sin clave" });
    const b = JSON.parse(body);
    sent.push({ to: b.to?.[0]?.email ?? b.to?.[0], subject: b.subject, from: b.sender?.email ?? b.from, text: b.textContent ?? b.text });
    return send(201, { messageId: `<${sent.length}@mock>` });
  }
  send(404, {});
}).listen(PORT, () => console.log(`mock email on ${PORT}`));
