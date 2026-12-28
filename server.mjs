// Servidor de produção (Shard Cloud): entrega o build do Vite (dist/, que vai pronto no repositório) e a API do banco (server/api.mjs).
// A Shard só liga este arquivo (`node server.mjs`): nada de npm ci nem build na subida, por isso cabe em 512 MB.
// - /api/* fala com o Postgres da Shard (DATABASE_URL), com as policies do banco valendo por usuário
// - /health para monitoramento (confere o banco)
// - SPA: rotas desconhecidas caem no index.html
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "dist");
// Shard Cloud exige porta 80 em 0.0.0.0 (APP_PORT só para testes locais)
const PORT = Number(process.env.APP_PORT) || 80;
const HOST = "0.0.0.0";
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8",
};
import { SEGURANCA as SEC, encerrarComCalma, exigirEnv } from "./server/http.mjs";
exigirEnv(["DATABASE_URL", "APP_URL", "APP_SECRET"]);
if (!existsSync(join(ROOT, "index.html"))) throw new Error("Falta o dist/: rode `npm run build` e commite a pasta dist junto com o código.");

const { api, bancoOk } = await import("./server/api.mjs");
const { migrar, pool } = await import("./server/db.mjs");

await migrar(); // aplica db/*.sql que ainda não rodaram (com trava)
import { garantirMaster } from "./server/master.mjs";
console.log(`[tecnica] Admin Master: ${await garantirMaster({ email: process.env.MASTER_EMAIL, senha: process.env.MASTER_SENHA })}`);
const VERSAO_APP = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8")).version;
const VERSAO_DIST = (await readFile(join(ROOT, "versao.txt"), "utf8").catch(() => "?")).trim();
if (VERSAO_DIST !== VERSAO_APP) console.error(`[tecnica] AVISO: o dist/ é da v${VERSAO_DIST} e o package.json é da v${VERSAO_APP}. Rode npm run build e commite o dist.`);
const VERSAO = JSON.stringify({ version: VERSAO_APP });
// não entrega mais nada do Supabase: um PWA antigo no celular cai na tela de configuração e não grava mais lá
const CONFIG = `window.__ENV__ = ${JSON.stringify({ BACKEND: "shard" })};\n`;

const cacheFor = (p) =>
  p.startsWith("/assets/") ? "public, max-age=31536000, immutable"
    : /^\/(index\.html|sw\.js|manifest\.webmanifest)$/.test(p) ? "no-cache" : "public, max-age=3600";

async function send(res, file, path) {
  const body = await readFile(file);
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": cacheFor(path), ...SEC });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    let path;
    try { path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname); }
    catch { res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Endereço inválido"); return; }
    if (await api(req, res, path)) return;
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    if (path === "/version.json") { res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store, max-age=0", "CDN-Cache-Control": "no-store", ...SEC }).end(VERSAO); return; }
    if (path === "/health") { const ok = await bancoOk(); res.writeHead(ok ? 200 : 503, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end(ok ? "ok\n" : "banco fora do ar\n"); return; }
    if (path === "/config.js") { res.writeHead(200, { "Content-Type": TYPES[".js"], "Cache-Control": "no-store, max-age=0", "CDN-Cache-Control": "no-store", "Cloudflare-CDN-Cache-Control": "no-store", ...SEC }).end(CONFIG); return; }
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    const s = await stat(file).catch(() => null);
    if (s?.isFile()) return await send(res, file, path);
    if (extname(path)) { res.writeHead(404, SEC).end("Não encontrado"); return; } // arquivo inexistente
    await send(res, join(ROOT, "index.html"), "/index.html");                     // rota do app
  } catch (e) {
    console.error("[tecnica] erro:", e);
    if (!res.headersSent) res.writeHead(500).end("Erro interno");
  }
}).listen(PORT, HOST, () => console.log(`[tecnica] app v${VERSAO_APP} no ar em http://${HOST}:${PORT}`));
encerrarComCalma(server, pool);
