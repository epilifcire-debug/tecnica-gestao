// Peças do servidor tiradas do modelo efcsys-skills/skills/backend/modelo/http.mjs (subida, IP, cabeçalhos, encerramento).

/** Para o app na subida, dizendo o que falta, em vez de quebrar no meio do uso. */
export function exigirEnv(nomes, env = process.env) {
  const faltam = nomes.filter((n) => !String(env[n] ?? "").trim());
  if (faltam.length) throw new Error(`Faltam variáveis de ambiente: ${faltam.join(", ")}. Veja o .env.example.`);
  if (String(env.APP_SECRET ?? "").trim().length < 32) throw new Error("APP_SECRET precisa de 32 caracteres ou mais (assina os códigos de senha e os links de arquivo).");
  if (!/^https?:\/\/[^/]+$/.test(String(env.APP_URL ?? "").trim().replace(/\/+$/, ""))) throw new Error("APP_URL deve ser só o endereço do app, ex.: https://tecnica.efcsys.com");
}

/** Uma linha JSON por acontecimento. Só ids e códigos: nunca senha, token, telefone ou o corpo inteiro. */
export function log(nivel, evento, campos = {}) {
  console[nivel === "erro" ? "error" : "log"](JSON.stringify({ em: new Date().toISOString(), nivel, evento, ...campos }));
}

/**
 * IP de quem pediu. O começo do X-Forwarded-For é inventado por quem quiser; vale o que os proxies da frente
 * acrescentaram, contando do fim. PROXIES = quantos há na frente do app (conferido no ar, ver README).
 */
export function ipDe(req, proxies = Number(process.env.PROXIES ?? 1)) {
  const lista = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return (proxies > 0 && lista.at(-proxies)) || req.socket.remoteAddress || "?";
}

// pdf.js usa worker de blob: e o QR do bot chega como data:. Nada de fora: fontes, ícones e API são do próprio app.
export const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'",
  "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join("; ");
// App que já existe: a CSP entra primeiro só como aviso (Report-Only). Com CSP_VALER=true no painel ela passa a bloquear.
const nomeCsp = process.env.CSP_VALER === "true" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
export const SEGURANCA = {
  [nomeCsp]: CSP,
  "Strict-Transport-Security": "max-age=31536000", // sem includeSubDomains: o domínio é dividido entre os apps
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()", // fotos entram pelo seletor de arquivo, que não precisa disso
};

/** Atualização sem cortar ninguém: para de aceitar, termina o que está em andamento, fecha o banco e sai. */
export function encerrarComCalma(server, pool, { prazoMs = 10_000, sair = process.exit } = {}) {
  let saindo = false;
  const parar = async (sinal) => {
    if (saindo) return;
    saindo = true;
    log("info", "encerrando", { sinal });
    const forcar = setTimeout(() => { server.closeAllConnections(); sair(1); }, prazoMs);
    await new Promise((ok) => { server.close(ok); server.closeIdleConnections(); });
    await pool?.end().catch((e) => log("erro", "banco_ao_encerrar", { detalhe: e.message }));
    clearTimeout(forcar);
    sair(0);
  };
  for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => parar(s));
  return parar;
}

/** Confere os primeiros bytes do arquivo contra o tipo que a tela disse. Tipos sem assinatura conhecida passam pela lista do bucket. */
const ASSINATURAS = {
  "image/jpeg": [[0xff, 0xd8, 0xff]],
  "image/png": [[0x89, 0x50, 0x4e, 0x47]],
  "image/webp": [[0x52, 0x49, 0x46, 0x46]], // RIFF....WEBP
  "application/pdf": [[0x25, 0x50, 0x44, 0x46]], // %PDF
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [[0x50, 0x4b, 0x03, 0x04]], // zip
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [[0x50, 0x4b, 0x03, 0x04]],
};
export function bytesBatem(mime, dados) {
  if (mime === "image/webp") return dados.subarray(0, 4).toString("latin1") === "RIFF" && dados.subarray(8, 12).toString("latin1") === "WEBP";
  if (mime === "image/heic") return dados.subarray(4, 8).toString("latin1") === "ftyp";
  if (mime === "image/svg+xml") return /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(dados.subarray(0, 300).toString("utf8")) && !/<script|on\w+\s*=/i.test(dados.toString("utf8"));
  const lista = ASSINATURAS[mime];
  if (!lista) return true; // dwg e afins: só a lista do bucket
  return lista.some((a) => a.every((b, i) => dados[i] === b));
}
