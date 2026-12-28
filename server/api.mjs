// API do Técnica Gestão no Postgres da Shard (substitui o Supabase). Ver docs/projetos/banco-shard.md.
// Regra central: só o servidor fala com o banco. Cada pedido de usuário roda numa transação com
// SET LOCAL ROLE tecnica_autenticado + id da sessão, e as policies (RLS) que já existiam decidem o resto.
import pg from "pg";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { pool, tx } from "./db.mjs";
import { SEGURANCA, bytesBatem, ipDe, log } from "./http.mjs";
import { base32, cifrar, conferirTotp, decifrar, enderecoOtp, limparReserva, novaReserva, novoSegredo } from "./duasEtapas.mjs";

// mesmos tipos que o PostgREST entregava: numeric e bigint como número, date como texto
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);

const env = (k, d = "") => String(process.env[k] ?? d).trim();
const APP_URL = env("APP_URL").replace(/\/+$/, "");
const SEGREDO = env("APP_SECRET"); // server.mjs não sobe sem ele (exigirEnv)
const COOKIE = "tecnica_sessao";
const DIAS_SESSAO = 30;
// opcional: pede o código só de admin que já cadastrou · obrigatoria: de todo admin · desligada: de ninguém (emergência)
const DUAS_ETAPAS = env("DUAS_ETAPAS", "opcional") || "opcional";
if (!["opcional", "obrigatoria", "desligada"].includes(DUAS_ETAPAS)) throw new Error("DUAS_ETAPAS aceita só: opcional, obrigatoria ou desligada.");
const COOKIE_ETAPA = "tecnica_etapa";
const LIMITE_LISTA = 1000; // mesmo corte do Supabase
const TECH_DOMAIN = "usuarios.tecnica.local";
const RPCS = new Set(["aprovar_orcamento", "duplicar_orcamento", "gerar_parcelas", "busca_global", "dashboard_resumo", "receitas_gastos_mensal", "saldo_diario", "assinar_oc", "revogar_assinaturas_oc"]);
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
const BOT_SCHEMA = /^[a-z_][a-z0-9_]*$/.test(env("BOT_SCHEMA", "tecnica_bot")) ? env("BOT_SCHEMA", "tecnica_bot") : "tecnica_bot";

// ---------------------------------------------------------------- catálogo (lista fixa de tabelas/colunas)
let CAT = null; // { tabelas: {t: {col: tipo}}, funcs: {f: {args:Set, linhas:boolean}} }
async function catalogo() {
  if (CAT) return CAT;
  const cols = await pool.query(`select c.table_name t, c.column_name col, c.data_type tipo from information_schema.columns c
    join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
    where c.table_schema = 'tecnica' and x.table_type = 'BASE TABLE' and c.table_name <> 'migracoes'`);
  const tabelas = {};
  for (const r of cols.rows) (tabelas[r.t] ??= {})[r.col] = r.tipo;
  const fs = await pool.query(`select p.proname f, coalesce(p.proargnames, '{}') args, p.proretset retset, t.typtype
    from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'tecnica'::regnamespace and p.proname = any($1)`, [[...RPCS]]);
  const funcs = {};
  for (const r of fs.rows) funcs[r.f] = { args: new Set(r.args), linhas: r.retset || r.typtype === "c" || r.typtype === "p" };
  return (CAT = { tabelas, funcs });
}

// ---------------------------------------------------------------- utilidades HTTP
class Erro extends Error { constructor(status, message, code = "P0001") { super(message); this.status = status; this.code = code; } }
const json = (res, status, body, extra = {}) => {
  res.writeHead(status, { ...SEGURANCA, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra });
  res.end(JSON.stringify(body));
};
async function corpo(req, max = 1_000_000) {
  const partes = []; let n = 0;
  for await (const p of req) { n += p.length; if (n > max) throw new Erro(413, "Arquivo ou dados grandes demais."); partes.push(p); }
  return Buffer.concat(partes);
}
async function corpoJson(req, max) {
  if (!/^application\/json/i.test(req.headers["content-type"] ?? "")) throw new Erro(415, "Requisição inválida.");
  try { return JSON.parse((await corpo(req, max)).toString("utf8") || "{}"); } catch { throw new Erro(400, "Requisição inválida."); }
}
const sha = (s) => createHash("sha256").update(s).digest("hex");
const hmac = (s) => createHmac("sha256", SEGREDO).update(s).digest("base64url");
const cookies = (req) => Object.fromEntries(String(req.headers.cookie ?? "").split(";").map((c) => c.trim().split("=")).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]));
const seguro = () => APP_URL.startsWith("https://");
const setCookie = (token, maxAge, nome = COOKIE) => `${nome}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${seguro() ? "; Secure" : ""}`;

/** Gravação só vinda do próprio app (outro subdomínio de efcsys.com conta como "mesmo site" para o SameSite). */
function conferirOrigem(req) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const o = req.headers.origin;
  if (!o) { if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") throw new Erro(403, "Origem não permitida."); return; }
  if (o !== APP_URL) throw new Erro(403, "Origem não permitida.");
}

// ---------------------------------------------------------------- sessão
async function sessao(req) {
  const t = cookies(req)[COOKIE];
  if (!t || t.length > 100) return null;
  const { rows } = await pool.query(`select u.id, u.email, u.trocar_senha, s.duas_etapas, ${SITUACAO} from tecnica_auth.sessoes s
    join tecnica_auth.users u on u.id = s.user_id
    where s.token_hash = $1 and s.expira_em > now() and s.versao = u.sessao_versao and not u.banido`, [sha(t), ADMIN]);
  const s = rows[0];
  return !s || (cobrado(s) && !s.duas_etapas) ? null : s; // toda rota passa por aqui: admin sem a segunda etapa não tem sessão
}
/** Colunas { admin, cadastrado } de uma consulta com tecnica_auth.users u e ADMIN em $2. */
const SITUACAO = `exists (select 1 from tecnica.user_roles r where r.user_id = u.id and r.role::text = any($2)) as admin,
  exists (select 1 from tecnica_auth.duas_etapas d where d.user_id = u.id and d.ativo_em is not null) as cadastrado`;
const cobrado = (u) => u.admin && DUAS_ETAPAS !== "desligada" && (u.cadastrado || DUAS_ETAPAS === "obrigatoria");
const situacao = async (c, id) => (await c.query(`select ${SITUACAO} from tecnica_auth.users u where u.id = $1`, [id, ADMIN])).rows[0];

async function novaSessao(c, userId, duasEtapas = false) {
  const token = randomBytes(32).toString("base64url");
  await c.query(`insert into tecnica_auth.sessoes (token_hash, user_id, versao, expira_em, duas_etapas)
    select $1, id, sessao_versao, now() + make_interval(days => $3), $4 from tecnica_auth.users where id = $2`, [sha(token), userId, DIAS_SESSAO, duasEtapas]);
  await c.query("delete from tecnica_auth.sessoes where user_id = $1 and expira_em < now()", [userId]);
  return setCookie(token, DIAS_SESSAO * 86400);
}
async function exigirSessao(req, { mesmoComTroca = false } = {}) {
  const s = await sessao(req);
  if (!s) throw new Erro(401, "Sua sessão expirou. Faça login novamente.", "PGRST301");
  if (s.trocar_senha && !mesmoComTroca) throw new Erro(403, "Troque a senha provisória para continuar.");
  return s;
}

/** Tudo que um usuário faz no banco passa por aqui: papel sem privilégio + id da sessão, numa transação. */
export function comUsuario(userId, fn) {
  return tx(async (c) => {
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await c.query("set local role tecnica_autenticado");
    return fn(c);
  });
}

// ---------------------------------------------------------------- dados (no formato do supabaseApi)
const q = (x) => `"${x}"`;
function col(cat, tabela, c) {
  if (typeof c !== "string" || !IDENT.test(c) || !cat.tabelas[tabela]?.[c]) throw new Erro(400, `Campo inválido: ${String(c).slice(0, 40)}`);
  return q(c);
}
function valor(cat, tabela, c, v) {
  const tipo = cat.tabelas[tabela][c];
  return (tipo === "json" || tipo === "jsonb") && v !== null && v !== undefined ? JSON.stringify(v) : v;
}
function montarSelect(cat, tabela, embed = []) {
  const partes = ["t.*"];
  for (const e of embed) {
    if (!e || !IDENT.test(e.alias ?? "") || !cat.tabelas[e.table]) throw new Erro(400, "Relação inválida.");
    const fk = col(cat, tabela, e.fk);
    const cs = String(e.cols ?? "").split(",").map((c) => col(cat, e.table, c.trim())).join(", ");
    partes.push(`(select to_jsonb(e) from (select ${cs} from tecnica.${q(e.table)} r where r.id = t.${fk}) e) as ${q(e.alias)}`);
  }
  return partes.join(", ");
}
function montarWhere(cat, tabela, o, params) {
  const w = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  for (const [k, v] of Object.entries(o.eq ?? {})) w.push(`t.${col(cat, tabela, k)} = ${p(v)}`);
  for (const [k, v] of Object.entries(o.neq ?? {})) w.push(`t.${col(cat, tabela, k)} is distinct from ${p(v)}`);
  for (const [k, v] of Object.entries(o.in ?? {})) { if (!Array.isArray(v)) throw new Erro(400, "Filtro inválido."); w.push(`t.${col(cat, tabela, k)} = any(${p(v)})`); }
  for (const [k, v] of Object.entries(o.gte ?? {})) w.push(`t.${col(cat, tabela, k)} >= ${p(v)}`);
  for (const [k, v] of Object.entries(o.lte ?? {})) w.push(`t.${col(cat, tabela, k)} <= ${p(v)}`);
  for (const [k, v] of Object.entries(o.lt ?? {})) w.push(`t.${col(cat, tabela, k)} < ${p(v)}`);
  for (const k of o.isNull ?? []) w.push(`t.${col(cat, tabela, k)} is null`);
  const termo = String(o.search?.term ?? "").trim().replace(/[%_\\]/g, " ");
  if (termo && Array.isArray(o.search?.cols) && o.search.cols.length) {
    const ph = p(`%${termo}%`);
    w.push(`(${o.search.cols.map((c) => `t.${col(cat, tabela, c)}::text ilike ${ph}`).join(" or ")})`);
  }
  return w.length ? ` where ${w.join(" and ")}` : "";
}
const semLinha = () => new Erro(403, "Você não possui permissão para esta ação.", "42501");

async function dados(userId, b) {
  const cat = await catalogo();
  const tabela = b.table;
  if (typeof tabela !== "string" || !cat.tabelas[tabela]) throw new Erro(400, "Tabela inválida.");
  const T = `tecnica.${q(tabela)}`;
  const chave = () => col(cat, tabela, b.key ?? "id"); // só get/update/remove usam (obra_usuarios não tem id)
  return comUsuario(userId, async (c) => {
    switch (b.op) {
      case "list": {
        const o = b.opts ?? {}; const params = [];
        let sql = `select ${montarSelect(cat, tabela, b.embed)} from ${T} t${montarWhere(cat, tabela, o, params)}`;
        const ord = (o.order ?? []).map((x) => `t.${col(cat, tabela, x.col)} ${x.asc === false ? "desc" : "asc"} nulls last`);
        if (ord.length) sql += ` order by ${ord.join(", ")}`;
        sql += ` limit ${Math.min(Math.max(Number(o.limit) || LIMITE_LISTA, 1), LIMITE_LISTA)}`;
        return (await c.query(sql, params)).rows;
      }
      case "get":
        return (await c.query(`select ${montarSelect(cat, tabela, b.embed)} from ${T} t where t.${chave()} = $1 limit 1`, [b.id])).rows[0] ?? null;
      case "insert": {
        const ks = Object.keys(b.row ?? {});
        if (!ks.length) throw new Erro(400, "Nada para gravar.");
        const cs = ks.map((k) => col(cat, tabela, k));
        const r = await c.query(`insert into ${T} (${cs.join(", ")}) values (${ks.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, ks.map((k) => valor(cat, tabela, k, b.row[k])));
        return r.rows[0];
      }
      case "update": {
        const ks = Object.keys(b.patch ?? {});
        if (!ks.length) throw new Erro(400, "Nada para gravar.");
        const sets = ks.map((k, i) => `${col(cat, tabela, k)} = $${i + 1}`);
        const r = await c.query(`update ${T} t set ${sets.join(", ")} where t.${chave()} = $${ks.length + 1} returning *`, [...ks.map((k) => valor(cat, tabela, k, b.patch[k])), b.id]);
        if (!r.rowCount) throw Object.assign(semLinha(), { code: "PGRST116" });
        return r.rows[0];
      }
      case "remove": {
        const r = await c.query(`delete from ${T} t where t.${chave()} = $1`, [b.id]);
        if (!r.rowCount) throw semLinha(); // policy negou: não pode parecer sucesso
        return null;
      }
      case "removeWhere": {
        const params = [];
        const where = montarWhere(cat, tabela, { eq: b.eq ?? {} }, params);
        if (!where) throw new Erro(400, "Filtro obrigatório.");
        await c.query(`delete from ${T} t${where}`, params);
        return null;
      }
      default: throw new Erro(400, "Operação inválida.");
    }
  });
}

async function rpc(userId, fn, args = {}) {
  const cat = await catalogo();
  const f = cat.funcs[fn];
  if (!RPCS.has(fn) || !f) throw new Erro(404, "Função indisponível.");
  const ks = Object.keys(args);
  for (const k of ks) if (!IDENT.test(k) || !f.args.has(k)) throw new Erro(400, "Parâmetro inválido.");
  const chamada = `tecnica.${q(fn)}(${ks.map((k, i) => `${q(k)} => $${i + 1}`).join(", ")})`;
  const vals = ks.map((k) => (args[k] !== null && typeof args[k] === "object" && !Array.isArray(args[k]) ? JSON.stringify(args[k]) : args[k]));
  return comUsuario(userId, async (c) => {
    if (f.linhas) return (await c.query(`select * from ${chamada}`, vals)).rows;
    return (await c.query(`select ${chamada} as v`, vals)).rows[0]?.v ?? null;
  });
}

// ---------------------------------------------------------------- arquivos (bytea, policies do antigo Storage)
const caminhoOk = (p) => typeof p === "string" && p.length > 0 && p.length <= 500 && !p.startsWith("/") && !p.split("/").some((s) => s === "" || s === "." || s === "..");
const assinatura = (bucket, path, exp) => hmac(`arq:${bucket}:${path}:${exp}`);
async function bucketInfo(id) {
  const { rows } = await pool.query("select id, public, file_size_limit, allowed_mime_types from tecnica_storage.buckets where id = $1", [id]);
  if (!rows[0]) throw new Erro(404, "Pasta de arquivos inválida.");
  return rows[0];
}
async function enviarArquivo(req, userId, bucket, path) {
  if (!caminhoOk(path)) throw new Erro(400, "Caminho de arquivo inválido.");
  const b = await bucketInfo(bucket);
  const mime = String(req.headers["content-type"] ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
  if (b.allowed_mime_types?.length && !b.allowed_mime_types.some((m) => m === mime || (m.endsWith("/*") && mime.startsWith(m.slice(0, -1)))))
    throw new Erro(415, "Tipo de arquivo não permitido.");
  const dados = await corpo(req, Number(b.file_size_limit) || 20_000_000);
  if (!bytesBatem(mime, dados)) throw new Erro(415, "O arquivo não é do tipo informado.");
  await comUsuario(userId, (c) => c.query(`insert into tecnica_storage.objects (bucket_id, name, owner_id, mime_type, tamanho, dados)
    values ($1, $2, $3, $4, $5, $6)`, [bucket, path, userId, mime, dados.length, dados]));
}
async function lerArquivo(res, bucket, path, cache) {
  const { rows } = await pool.query("select mime_type, dados from tecnica_storage.objects where bucket_id = $1 and name = $2", [bucket, path]);
  if (!rows[0]) throw new Erro(404, "Arquivo não encontrado.");
  res.writeHead(200, { "Content-Type": rows[0].mime_type || "application/octet-stream", "Cache-Control": cache, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" });
  res.end(rows[0].dados);
}
async function assinarArquivo(userId, bucket, path) {
  if (!caminhoOk(path)) throw new Erro(400, "Caminho de arquivo inválido.");
  const existe = await comUsuario(userId, async (c) => (await c.query("select 1 from tecnica_storage.objects where bucket_id = $1 and name = $2", [bucket, path])).rowCount > 0);
  if (!existe) throw new Erro(404, "Arquivo não encontrado.", "42501");
  const exp = Math.floor(Date.now() / 1000) + 30 * 60; // link vale 30 min, como a URL assinada do Supabase
  return `/api/arquivos/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}?exp=${exp}&t=${assinatura(bucket, path, exp)}`;
}
function assinaturaValida(bucket, path, exp, t) {
  if (!/^\d+$/.test(exp ?? "") || Number(exp) < Date.now() / 1000 || typeof t !== "string") return false;
  const a = Buffer.from(assinatura(bucket, path, exp)), b = Buffer.from(t);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- login
async function entrar(req, res) {
  const b = await corpoJson(req);
  const r = await pool.query("select * from tecnica_auth.entrar($1, $2, $3)", [String(b.login ?? ""), String(b.senha ?? ""), ipDe(req)]);
  const u = r.rows[0];
  if (!u) throw new Erro(400, "Invalid login credentials", "invalid_credentials");
  const st = await situacao(pool, u.user_id);
  if (cobrado(st)) {
    if (b.etapas !== true) throw new Erro(400, "Feche e abra o app para atualizar antes de entrar."); // PWA antigo não tem a tela do código
    const etapa = st.cadastrado ? "codigo" : "cadastrar";
    return json(res, 200, { etapa }, { "Set-Cookie": await novaEtapa(u.user_id, etapa) });
  }
  const cookie = await tx((c) => novaSessao(c, u.user_id));
  json(res, 200, { user: { id: u.user_id, email: u.email }, trocar_senha: u.trocar_senha }, { "Set-Cookie": cookie });
}
/** Senha nova derruba todas as sessões e etapas abertas. */
async function gravarSenha(c, userId, senha) {
  await c.query(`update tecnica_auth.users set encrypted_password = tecnica_auth.hash_senha($2), trocar_senha = false, provisoria_ate = null,
    provisoria_erros = 0, sessao_versao = sessao_versao + 1, updated_at = now() where id = $1`, [userId, senha]);
  await c.query("delete from tecnica_auth.sessoes where user_id = $1", [userId]);
}
async function trocarSenha(req, res) {
  const s = await exigirSessao(req, { mesmoComTroca: true });
  const { senha } = await corpoJson(req);
  if (typeof senha !== "string" || senha.length < 8 || senha.length > 200) throw new Erro(400, "A senha precisa ter ao menos 8 caracteres.");
  const cookie = await tx(async (c) => {
    await gravarSenha(c, s.id, senha);
    return novaSessao(c, s.id, s.duas_etapas);
  });
  json(res, 200, { ok: true }, { "Set-Cookie": cookie });
}

// recuperar senha por código de 6 números (skill recuperar-senha). Envio pelo bot da Técnica quando BOT_URL existir.
const hashCodigo = (id, codigo) => hmac(`codigo:${id}:${codigo}`);
async function usuarioPorLogin(login) {
  const l = String(login ?? "").trim().toLowerCase();
  if (!l || l.length > 254) return null;
  const { rows } = await pool.query(`select u.id, p.telefone, p.ativo, u.banido, ${SITUACAO} from tecnica_auth.users u join tecnica.profiles p on p.id = u.id
    where case when position('@' in $1) > 0 then lower(u.email) = $1 else p.username = $1 end limit 1`, [l, ADMIN]);
  return rows[0] ?? null;
}
const textoCodigo = (codigo) => `Técnica Engenharia\nSeu código é *${codigo}*\nVale 10 minutos. Não passe para ninguém.\nSe não foi você que pediu, ignore esta mensagem.`;
// conta criada ou senha redefinida pelo administrador: o código vai sozinho e a senha provisória fica secreta (skill recuperar-senha)
const textoConta = (codigo, usuario, nova) => `Técnica Engenharia\n${nova ? "Sua conta no app da Técnica foi criada." : "O administrador pediu uma senha nova para a sua conta no app da Técnica."}\nUsuário: *${usuario}*\n\nPara criar a sua senha, abra ${APP_URL}/esqueci-senha?u=${encodeURIComponent(usuario)}, toque em *Já tenho um código* e digite *${codigo}*.\nO código vale 10 minutos. Se vencer, peça outro na mesma tela.\nNão passe o código para ninguém.`;
const MOTIVOS = { whatsapp_desconectado: "o WhatsApp do bot da Técnica está desconectado", numero_sem_whatsapp: "esse número não tem WhatsApp", sem_confirmacao: "o bot da Técnica não confirmou o envio a tempo", fila: "o bot da Técnica não está disponível" };
const dorme = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Manda o texto pelo bot da Técnica. esperar: aguarda até ~15 s o bot confirmar (fila no banco). Devolve { ok, motivo }. Nunca registra o código no log. */
async function enviarCodigo(u, texto, { esperar = false } = {}) {
  const url = env("BOT_URL").replace(/\/+$/, ""), token = env("BOT_INTEGRACAO_TOKEN");
  if (!u.telefone) return { ok: false, motivo: "sem_whatsapp" };
  const chave = `codigo-senha:${u.id}:${Date.now()}`;
  if (!url) {
    // Bot do Técnica (repo tecnica-bot) sem página web: o código entra direto na fila dele, no mesmo banco.
    try {
      await pool.query(`insert into ${BOT_SCHEMA}.saida (telefone, texto, chave, origem) values ($1, $2, $3, 'tecnica')`, [u.telefone, texto, chave]);
    } catch (e) { log("erro", "codigo_senha", { motivo: "fila", codigo_pg: e.code }); return { ok: false, motivo: "fila" }; }
    if (!esperar) return { ok: true };
    for (let i = 0; i < 15; i++) {
      await dorme(1000);
      const r = await pool.query(`select status, erro from ${BOT_SCHEMA}.saida where chave = $1`, [chave]).catch(() => null);
      const k = r?.rows[0];
      if (!k) return { ok: false, motivo: "sem_confirmacao" }; // bot antigo: sem permissão de leitura
      if (k.status === "enviado") return { ok: true };
      if (k.status === "falhou" || k.erro === "whatsapp_desconectado") return { ok: false, motivo: MOTIVOS[k.erro] ? k.erro : "sem_confirmacao" };
    }
    return { ok: false, motivo: "sem_confirmacao" };
  }
  if (!token) { log("erro", "codigo_senha", { motivo: "falta BOT_INTEGRACAO_TOKEN" }); return { ok: false, motivo: "fila" }; }
  try {
    const r = await fetch(`${url}/api/enviar`, {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ telefone: u.telefone, chave, texto }),
    });
    if (!r.ok) { log("erro", "codigo_senha", { motivo: `HTTP ${r.status}` }); return { ok: false, motivo: "fila" }; }
    return esperar ? { ok: false, motivo: "sem_confirmacao" } : { ok: true }; // HTTP só diz "entrou na fila": sem confirmação, a provisória continua aparecendo
  } catch (e) { log("erro", "codigo_senha", { motivo: e.message }); return { ok: false, motivo: "fila" }; }
}

/** Gera um código novo (só o último vale), guarda só o hash e devolve o código para o envio. */
async function novoCodigo(userId) {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await tx(async (c) => {
    await c.query("update tecnica_auth.codigos_senha set usado = true where user_id = $1 and not usado", [userId]);
    const r = await c.query("insert into tecnica_auth.codigos_senha (user_id, codigo_hash, expira_em) values ($1, '', now() + interval '10 minutes') returning id", [userId]);
    await c.query("update tecnica_auth.codigos_senha set codigo_hash = $2 where id = $1", [r.rows[0].id, hashCodigo(r.rows[0].id, codigo)]);
  });
  return codigo;
}

/** Depois de criar a conta ou redefinir a senha: com WhatsApp, manda o código e esconde a provisória; se não chegar, a provisória aparece com o motivo. */
async function codigoParaConta(r) {
  const envio = r.__envio;
  delete r.__envio;
  if (!envio?.telefone || !r.senha_provisoria) return r;
  try {
    const codigo = await novoCodigo(envio.id);
    const e = await enviarCodigo(envio, textoConta(codigo, envio.username, envio.nova), { esperar: true });
    if (e.ok) { const { senha_provisoria, ...resto } = r; return { ...resto, codigo_whatsapp: true }; }
    return { ...r, motivo_whatsapp: MOTIVOS[e.motivo] ?? MOTIVOS.sem_confirmacao };
  } catch (x) {
    // a conta já foi gravada: a provisória não pode se perder
    log("erro", "codigo_senha", { motivo: x.code || x.message });
    return { ...r, motivo_whatsapp: MOTIVOS.fila };
  }
}
async function limitarPorIp(req) {
  const ip = ipDe(req);
  const lim = await pool.query(`select (select count(*) from tecnica_auth.tentativas_ip where ip = $1 and criado_em > now() - interval '1 hour') n`, [`codigo:${ip}`]);
  if (lim.rows[0].n >= 10) throw new Erro(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
  await pool.query("insert into tecnica_auth.tentativas_ip (ip) values ($1)", [`codigo:${ip}`]);
}
async function pedirCodigo(req, res) {
  const b = await corpoJson(req);
  await limitarPorIp(req);
  const u = await usuarioPorLogin(b.login);
  if (u && u.ativo && !u.banido && !cobrado(u)) { // admin com duas etapas não usa WhatsApp: recuperarComAutenticador
    const n = await pool.query("select count(*)::int n from tecnica_auth.codigos_senha where user_id = $1 and created_at > now() - interval '1 hour'", [u.id]);
    if (n.rows[0].n < 3) await enviarCodigo(u, textoCodigo(await novoCodigo(u.id))); // fora da transação
  }
  json(res, 200, { ok: true }); // resposta igual, exista ou não a conta
}
async function conferirCodigo(c, login, codigo) {
  const u = await usuarioPorLogin(login);
  const r = u && !cobrado(u) && await c.query("select id, codigo_hash, tentativas from tecnica_auth.codigos_senha where user_id = $1 and not usado and expira_em > now() order by id desc limit 1 for update", [u.id]);
  const k = r ? r.rows[0] : null;
  if (!k || k.tentativas >= 5) throw new Erro(400, "Código vencido ou inválido. Peça um novo.");
  const a = Buffer.from(hashCodigo(k.id, String(codigo ?? ""))), b = Buffer.from(k.codigo_hash);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await c.query("update tecnica_auth.codigos_senha set tentativas = tentativas + 1 where id = $1", [k.id]);
    return null;
  }
  return { user: u, codigoId: k.id };
}
async function verificarCodigo(req, res) {
  const b = await corpoJson(req);
  const ok = await tx((c) => conferirCodigo(c, b.login, b.codigo));
  if (!ok) throw new Erro(400, "Código incorreto.");
  json(res, 200, { ok: true });
}
async function confirmarCodigo(req, res) {
  const b = await corpoJson(req);
  if (typeof b.senha !== "string" || b.senha.length < 8 || b.senha.length > 200) throw new Erro(400, "A senha precisa ter ao menos 8 caracteres.");
  const r = await tx(async (c) => {
    const ok = await conferirCodigo(c, b.login, b.codigo);
    if (!ok) return null;
    await c.query("update tecnica_auth.codigos_senha set usado = true where id = $1", [ok.codigoId]);
    await gravarSenha(c, ok.user.id, b.senha);
    const u = (await c.query("select id, email from tecnica_auth.users where id = $1", [ok.user.id])).rows[0];
    return { u, cookie: await novaSessao(c, ok.user.id) };
  });
  if (!r) throw new Erro(400, "Código incorreto.");
  json(res, 200, { user: r.u }, { "Set-Cookie": r.cookie });
}

// ---------------------------------------------------------------- duas etapas (Google Authenticator) para Admin e Master
const ENTRE_DE_NOVO = () => new Erro(400, "O tempo acabou. Entre de novo com a sua senha.");
const ERRADO = () => new Erro(400, "Código incorreto ou já usado. Espere o próximo código.", "P0001");
const hashReserva = (userId, codigo) => hmac(`reserva:${userId}:${codigo}`);

async function novaEtapa(userId, tipo) {
  const token = randomBytes(32).toString("base64url");
  await pool.query("delete from tecnica_auth.etapas_pendentes where expira_em < now()");
  await pool.query(`insert into tecnica_auth.etapas_pendentes (token_hash, user_id, versao, tipo, expira_em)
    select $1, id, sessao_versao, $3, now() + interval '10 minutes' from tecnica_auth.users where id = $2`, [sha(token), userId, tipo]);
  return setCookie(token, 600, COOKIE_ETAPA);
}
/** Etapa aberta por este navegador depois da senha certa, travada até o fim da transação. */
async function lerEtapa(c, req, tipo) {
  const t = cookies(req)[COOKIE_ETAPA];
  if (!t || t.length > 100) return null;
  return (await c.query(`select e.token_hash, u.id, u.email, u.trocar_senha from tecnica_auth.etapas_pendentes e join tecnica_auth.users u on u.id = e.user_id
    where e.token_hash = $1 and e.tipo = $2 and e.expira_em > now() and e.tentativas < 5 and e.versao = u.sessao_versao and not u.banido for update of e`, [sha(t), tipo])).rows[0] ?? null;
}
const errouEtapa = (c, e) => c.query("update tecnica_auth.etapas_pendentes set tentativas = tentativas + 1 where token_hash = $1", [e.token_hash]);

/** Trava a pessoa (pedidos ao mesmo tempo não passam do limite) e devolve o cadastro dela. */
async function travarCadastro(c, userId) {
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [`2fa:${userId}`]);
  return (await c.query("select segredo, segredo_novo, novo_de, ativo_em, ultimo_passo from tecnica_auth.duas_etapas where user_id = $1", [userId])).rows[0] ?? null;
}
/** Confere o código do autenticador e conta o erro. Quem chama devolve sem lançar erro, para a contagem ficar gravada. */
async function conferirAutenticador(c, userId, cifrado, codigo, ultimo) {
  const n = (await c.query(`select count(*) filter (where criado_em > now() - interval '15 minutes')::int curto, count(*)::int longo
    from tecnica_auth.tentativas_ip where ip = $1 and criado_em > now() - interval '24 hours'`, [`2fa:${userId}`])).rows[0];
  if (n.curto >= 10 || n.longo >= 30) throw new Erro(429, "Muitos códigos errados. Use um código de reserva ou tente mais tarde.");
  const passo = conferirTotp(decifrar(cifrado, userId, SEGREDO), codigo, ultimo);
  if (passo === null) await c.query("insert into tecnica_auth.tentativas_ip (ip) values ($1)", [`2fa:${userId}`]);
  return passo;
}
const usarReserva = async (c, userId, codigo) => (await c.query("update tecnica_auth.codigos_reserva set usado_em = now() where user_id = $1 and codigo_hash = $2 and usado_em is null",
  [userId, hashReserva(userId, limparReserva(codigo))])).rowCount === 1;
async function usarAutenticador(c, userId, codigo) {
  const d = await travarCadastro(c, userId);
  if (!d?.ativo_em) return false;
  const passo = await conferirAutenticador(c, userId, d.segredo, codigo, d.ultimo_passo);
  if (passo === null) return false;
  await c.query("update tecnica_auth.duas_etapas set ultimo_passo = $2 where user_id = $1", [userId, passo]);
  return true;
}
/** 6 números: autenticador. Qualquer outra coisa: código de reserva. */
function segundaEtapa(c, userId, codigo) {
  const v = limparReserva(codigo);
  return /^\d{6}$/.test(v) ? usarAutenticador(c, userId, v) : usarReserva(c, userId, v);
}
async function gerarReserva(c, userId) {
  const lista = Array.from({ length: 8 }, novaReserva);
  await c.query("delete from tecnica_auth.codigos_reserva where user_id = $1", [userId]);
  await c.query("insert into tecnica_auth.codigos_reserva (user_id, codigo_hash) select $1, unnest($2::text[])", [userId, lista.map((x) => hashReserva(userId, x))]);
  return lista.map((x) => `${x.slice(0, 5)}-${x.slice(5)}`);
}
const entrou = (u) => ({ user: { id: u.id, email: u.email }, trocar_senha: u.trocar_senha });

async function confirmarEtapa(req, res) {
  const { codigo } = await corpoJson(req);
  const r = await tx(async (c) => {
    const e = await lerEtapa(c, req, "codigo");
    if (!e) throw ENTRE_DE_NOVO();
    if (!(await segundaEtapa(c, e.id, codigo))) { await errouEtapa(c, e); return null; }
    await c.query("delete from tecnica_auth.etapas_pendentes where token_hash = $1", [e.token_hash]);
    return { e, cookie: await novaSessao(c, e.id, true) };
  });
  if (!r) throw ERRADO();
  json(res, 200, entrou(r.e), { "Set-Cookie": [r.cookie, setCookie("", 0, COOKIE_ETAPA)] });
}
async function sessaoAdmin(req) {
  const s = await exigirSessao(req);
  if (!s.admin) throw new Erro(403, "Só administradores usam as duas etapas.");
  return s;
}
/** Começa o cadastro: logo depois da senha (etapa "cadastrar") ou pelo Perfil, com a senha e, se já houver, o código atual. */
async function iniciarCadastro(req, res) {
  const b = await corpoJson(req);
  const pendente = await tx((c) => lerEtapa(c, req, "cadastrar"));
  const quem = pendente ?? await sessaoAdmin(req);
  if (!pendente && !(await pool.query("select 1 from tecnica_auth.entrar($1, $2, $3)", [quem.email, String(b.senha ?? ""), ipDe(req)])).rowCount) throw new Erro(400, "Senha incorreta.");
  const de = pendente?.token_hash ?? null;
  const segredo = await tx(async (c) => {
    const d = await travarCadastro(c, quem.id);
    if (d?.ativo_em) {
      if (pendente) throw ENTRE_DE_NOVO(); // cadastrou por outro aparelho enquanto isto estava aberto
      // desligada: saída de quem perdeu o celular e a reserva; a senha basta para cadastrar outro
      if (DUAS_ETAPAS !== "desligada" && !(await segundaEtapa(c, quem.id, b.codigo))) return null;
    }
    // a página recarregou no meio (ida ao autenticador): mesma etapa, mesmo QR
    if (de && d?.segredo_novo && d.novo_de === de) return decifrar(d.segredo_novo, quem.id, SEGREDO);
    const novo = novoSegredo();
    await c.query(`insert into tecnica_auth.duas_etapas (user_id, segredo_novo, novo_de) values ($1, $2, $3)
      on conflict (user_id) do update set segredo_novo = excluded.segredo_novo, novo_de = excluded.novo_de`, [quem.id, cifrar(novo, quem.id, SEGREDO), de]);
    return novo;
  });
  if (!segredo) throw ERRADO();
  const conta = (await pool.query("select username from tecnica.profiles where id = $1", [quem.id])).rows[0]?.username ?? "admin";
  json(res, 200, { endereco: enderecoOtp(segredo, conta), chave: base32(segredo) });
}
async function ativarCadastro(req, res) {
  const { codigo } = await corpoJson(req);
  const r = await tx(async (c) => {
    const pendente = await lerEtapa(c, req, "cadastrar");
    const quem = pendente ?? await sessaoAdmin(req);
    const d = await travarCadastro(c, quem.id);
    if (!d?.segredo_novo || d.novo_de !== (pendente?.token_hash ?? null) || (pendente && d.ativo_em)) throw ENTRE_DE_NOVO();
    const passo = await conferirAutenticador(c, quem.id, d.segredo_novo, limparReserva(codigo), 0);
    if (passo === null) { if (pendente) await errouEtapa(c, pendente); return null; }
    await c.query("update tecnica_auth.duas_etapas set segredo = segredo_novo, segredo_novo = null, novo_de = null, ativo_em = now(), ultimo_passo = $2 where user_id = $1", [quem.id, passo]);
    await c.query("update tecnica_auth.users set sessao_versao = sessao_versao + 1 where id = $1", [quem.id]); // derruba as outras sessões e etapas
    await c.query("delete from tecnica_auth.sessoes where user_id = $1", [quem.id]);
    return { quem, reserva: await gerarReserva(c, quem.id), cookie: await novaSessao(c, quem.id, true) };
  });
  if (!r) throw ERRADO();
  log("info", "duas_etapas_ativadas", { de: r.quem.id });
  json(res, 200, { ...entrou(r.quem), reserva: r.reserva }, { "Set-Cookie": [r.cookie, setCookie("", 0, COOKIE_ETAPA)] });
}
/** Admin que esqueceu a senha: autenticador + código de reserva, sem WhatsApp. */
async function recuperarComAutenticador(req, res) {
  const b = await corpoJson(req);
  if (typeof b.senha !== "string" || b.senha.length < 8 || b.senha.length > 200) throw new Erro(400, "A senha precisa ter ao menos 8 caracteres.");
  await limitarPorIp(req);
  const u = await usuarioPorLogin(b.login);
  const r = u?.ativo && !u.banido && cobrado(u) && await tx(async (c) => {
    if (!(await usarAutenticador(c, u.id, limparReserva(b.codigo))) || !(await usarReserva(c, u.id, b.reserva))) return null;
    await gravarSenha(c, u.id, b.senha);
    const e = (await c.query("select id, email, trocar_senha from tecnica_auth.users where id = $1", [u.id])).rows[0];
    return { e, cookie: await novaSessao(c, u.id, true) };
  });
  if (!r) throw new Erro(400, "Os dados não conferem. Confira o usuário, espere o próximo código do autenticador e tente de novo.");
  json(res, 200, entrou(r.e), { "Set-Cookie": r.cookie });
}
async function verDuasEtapas(req, res) {
  const s = await sessaoAdmin(req);
  const n = (await pool.query("select count(*)::int n from tecnica_auth.codigos_reserva where user_id = $1 and usado_em is null", [s.id])).rows[0].n;
  // o Master vê quem já cadastrou, para saber quando dá para ligar a exigência
  const master = (await pool.query("select 1 from tecnica.user_roles where user_id = $1 and role = 'admin_master'", [s.id])).rowCount > 0;
  const cadastrados = master ? (await pool.query("select user_id from tecnica_auth.duas_etapas where ativo_em is not null")).rows.map((x) => x.user_id) : [];
  json(res, 200, { ativo: s.cadastrado, reserva: n, modo: DUAS_ETAPAS, cadastrados });
}

// ---------------------------------------------------------------- usuários (antiga Edge Function admin-users)
const ROLES = ["admin_master", "administrador", "colaborador", "cliente"];
const ADMIN = ["admin_master", "administrador"];
const USER_RE = /^[a-z0-9._-]{3,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const str = (v, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const digitos = (v) => (typeof v === "string" ? v.replace(/\D/g, "") : "");
const provisoria = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const SEIS = /^\d{6}$/; // senha provisória: sempre 6 números (padrão EFCsys)
const papel = (v) => { if (!ROLES.includes(v)) throw new Erro(400, "Perfil de acesso inválido."); return v; };

async function usuarios(caller, b) {
  return tx(async (c) => {
    // dono das tabelas (como o service role do Supabase), mas com o id de quem chama: os gatilhos de proteção valem inteiros
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [caller.id]);
    const eu = (await c.query("select r.role, p.ativo from tecnica.user_roles r join tecnica.profiles p on p.id = r.user_id where r.user_id = $1", [caller.id])).rows[0];
    if (!eu?.ativo || !ADMIN.includes(eu.role)) throw new Erro(403, "Você não possui permissão para gerenciar usuários.");
    const master = eu.role === "admin_master";
    const podeGerir = (r) => master || (!!r && !ADMIN.includes(r));
    const papelDe = async (id) => (await c.query("select role from tecnica.user_roles where user_id = $1", [id])).rows[0]?.role ?? null;

    if (b.action === "create") {
      const nome = str(b.nome), username = str(b.username, 30).toLowerCase(), email = str(b.email, 254).toLowerCase();
      const telefone = digitos(b.telefone), cargo = str(b.cargo, 80) || null, role = papel(b.role ?? "colaborador");
      const clienteId = role === "cliente" ? str(b.cliente_id, 36) || null : null;
      let senha = typeof b.senha_provisoria === "string" ? b.senha_provisoria : "";
      if (nome.length < 3) throw new Erro(400, "Informe o nome completo.");
      if (!USER_RE.test(username)) throw new Erro(400, "Usuário inválido: use 3 a 30 letras minúsculas, números, ponto, hífen ou _.");
      if (email && (!EMAIL_RE.test(email) || email.endsWith("@" + TECH_DOMAIN))) throw new Erro(400, "Informe um e-mail válido ou deixe em branco.");
      if (telefone && (telefone.length < 10 || telefone.length > 11)) throw new Erro(400, "Telefone inválido. Use (99) 99999-9999.");
      if (!podeGerir(role)) throw new Erro(403, "Somente o Administrador Master pode criar perfis administrativos.");
      if (role === "cliente" && !clienteId) throw new Erro(400, "Selecione o cliente vinculado a este acesso.");
      if (senha && !SEIS.test(senha)) throw new Erro(400, "A senha provisória tem 6 números.");
      if ((await c.query("select 1 from tecnica.profiles where username = $1", [username])).rowCount) throw new Erro(409, "Este nome de usuário já está em uso.");
      if (email && (await c.query("select 1 from tecnica_auth.users where lower(email) = $1", [email])).rowCount) throw new Erro(409, "Já existe um usuário com este e-mail.");
      const gerada = !senha;
      if (gerada) senha = provisoria();
      const meta = { nome, telefone, cargo, username };
      const id = (await c.query(`insert into tecnica_auth.users (email, encrypted_password, raw_user_meta_data, raw_app_meta_data, trocar_senha, provisoria_ate, banido)
        values ($1, tecnica_auth.hash_senha($2), $3, $4, true, now() + interval '48 hours', $5) returning id`,
        [email || `${username}@${TECH_DOMAIN}`, senha, JSON.stringify(meta), JSON.stringify({ role, cliente_id: clienteId, username }), b.ativo === false])).rows[0].id;
      await c.query(`insert into tecnica.user_roles (user_id, role, updated_by) values ($1, $2, $3)
        on conflict (user_id) do update set role = excluded.role, updated_by = excluded.updated_by`, [id, role, caller.id]);
      await c.query("update tecnica.profiles set nome = $2, username = $3, telefone = $4, cargo = $5, cliente_id = $6, ativo = $7 where id = $1",
        [id, nome, username, telefone || null, cargo, clienteId, b.ativo !== false]);
      // senha gerada pelo sistema + WhatsApp: o código vai pelo bot depois do commit (codigoParaConta)
      return { ok: true, user_id: id, ...(gerada ? { senha_provisoria: senha, __envio: b.ativo !== false && !cobrado(await situacao(c, id)) && { id, telefone: telefone || null, username, nova: true } } : {}) };
    }

    const userId = str(b.user_id, 36);
    if (!userId) throw new Erro(400, "Usuário não informado.");
    const alvo = await papelDe(userId);
    if (!alvo) throw new Erro(404, "Usuário não encontrado.");
    if (!podeGerir(alvo)) throw new Erro(403, "Você não pode alterar este usuário.");

    if (b.action === "update") {
      const patch = {};
      if (b.nome !== undefined) { const n = str(b.nome); if (n.length < 3) throw new Erro(400, "Informe o nome completo."); patch.nome = n; }
      if (b.telefone !== undefined) { const t = digitos(b.telefone); if (t && (t.length < 10 || t.length > 11)) throw new Erro(400, "Telefone inválido. Use (99) 99999-9999."); patch.telefone = t || null; }
      if (b.cargo !== undefined) patch.cargo = str(b.cargo, 80) || null;
      if (b.username !== undefined) {
        const u = str(b.username, 30).toLowerCase();
        if (!USER_RE.test(u)) throw new Erro(400, "Usuário inválido: use 3 a 30 letras minúsculas, números, ponto, hífen ou _.");
        if ((await c.query("select 1 from tecnica.profiles where username = $1 and id <> $2", [u, userId])).rowCount) throw new Erro(409, "Este nome de usuário já está em uso.");
        patch.username = u;
      }
      if (b.role !== undefined) {
        const novo = papel(b.role);
        if (userId === caller.id && novo !== alvo) throw new Erro(403, "Você não pode alterar o seu próprio perfil de acesso.");
        if (!podeGerir(novo)) throw new Erro(403, "Somente o Administrador Master pode conceder perfis administrativos.");
        if (novo !== alvo) await c.query("update tecnica.user_roles set role = $2, updated_by = $3 where user_id = $1", [userId, novo, caller.id]);
        patch.cliente_id = novo === "cliente" ? str(b.cliente_id, 36) || null : null;
        if (novo === "cliente" && !patch.cliente_id) throw new Erro(400, "Selecione o cliente vinculado a este acesso.");
      } else if (b.cliente_id !== undefined && alvo === "cliente") patch.cliente_id = str(b.cliente_id, 36) || null;
      if (b.nova_senha) {
        const ns = String(b.nova_senha);
        if (!SEIS.test(ns)) throw new Erro(400, "A senha provisória tem 6 números.");
        await c.query(`update tecnica_auth.users set encrypted_password = tecnica_auth.hash_senha($2), trocar_senha = true, provisoria_ate = now() + interval '48 hours',
          provisoria_erros = 0, sessao_versao = sessao_versao + 1 where id = $1`, [userId, ns]);
      }
      const ks = Object.keys(patch);
      if (ks.length) await c.query(`update tecnica.profiles set ${ks.map((k, i) => `${q(k)} = $${i + 2}`).join(", ")} where id = $1`, [userId, ...ks.map((k) => patch[k])]);
      return { ok: true };
    }
    if (b.action === "set_active") {
      const ativo = b.ativo === true;
      if (userId === caller.id) throw new Erro(403, "Você não pode desativar a sua própria conta.");
      await c.query("update tecnica.profiles set ativo = $2 where id = $1", [userId, ativo]);
      await c.query("update tecnica_auth.users set banido = $2, sessao_versao = sessao_versao + case when $2 then 1 else 0 end where id = $1", [userId, !ativo]);
      if (!ativo) await c.query("delete from tecnica_auth.sessoes where user_id = $1", [userId]);
      return { ok: true };
    }
    if (b.action === "reset_password") {
      const senha = provisoria();
      await c.query(`update tecnica_auth.users set encrypted_password = tecnica_auth.hash_senha($2), trocar_senha = true, provisoria_ate = now() + interval '48 hours',
        provisoria_erros = 0, sessao_versao = sessao_versao + 1 where id = $1`, [userId, senha]);
      await c.query("delete from tecnica_auth.sessoes where user_id = $1", [userId]);
      const p = (await c.query("select telefone, username, ativo from tecnica.profiles where id = $1", [userId])).rows[0];
      return { ok: true, senha_provisoria: senha, __envio: p?.ativo && !cobrado(await situacao(c, userId)) && { id: userId, telefone: p.telefone || null, username: p.username, nova: false } };
    }
    if (b.action === "reset_2fa") {
      if (!ADMIN.includes(alvo)) throw new Erro(400, "Só administradores usam as duas etapas.");
      if (userId === caller.id) throw new Erro(403, "Para trocar o seu autenticador, use o seu Perfil.");
      await c.query("delete from tecnica_auth.duas_etapas where user_id = $1", [userId]);
      await c.query("delete from tecnica_auth.codigos_reserva where user_id = $1", [userId]);
      await c.query("update tecnica_auth.users set sessao_versao = sessao_versao + 1 where id = $1", [userId]);
      await c.query("delete from tecnica_auth.sessoes where user_id = $1", [userId]);
      log("info", "duas_etapas_zeradas", { por: caller.id, de: userId });
      return { ok: true };
    }
    throw new Erro(400, "Ação inválida.");
  });
}

// ---------------------------------------------------------------- WhatsApp do bot (tela de admin)
// O bot (repo tecnica-bot) não tem página web: ele grava o status e o QR no schema dele e o app só lê.
async function exigirAdmin(req) {
  const s = await exigirSessao(req);
  const eu = (await pool.query("select r.role, p.ativo from tecnica.user_roles r join tecnica.profiles p on p.id = r.user_id where r.user_id = $1", [s.id])).rows[0];
  if (!eu?.ativo || !ADMIN.includes(eu.role)) throw new Erro(403, "Só administradores veem o WhatsApp do bot.", "42501");
  return s;
}
const semBot = (e) => e?.code === "42P01" || e?.code === "3F000" || e?.code === "42501";
async function botWhatsapp() {
  try {
    const r = (await pool.query(`select estado, numero, qr_svg, atualizado_em from ${BOT_SCHEMA}.wa_estado where id = 1`)).rows[0];
    if (!r) return { instalado: false };
    const numero = r.numero ? `${r.numero.slice(0, 4)}…${r.numero.slice(-4)}` : null;
    // Grupo onde o bot responde (bot v0.3.0+). Separado para a tela não sumir com um bot mais antigo.
    const grupo = (await pool.query(`select grupo_nome from ${BOT_SCHEMA}.wa_estado where id = 1`).catch(() => ({ rows: [] }))).rows[0]?.grupo_nome ?? null;
    return { instalado: true, estado: r.estado, numero, grupo, qr_svg: r.estado === "aguardando_qr" ? r.qr_svg : null, atualizado_em: r.atualizado_em };
  } catch (e) { if (semBot(e)) return { instalado: false }; throw e; }
}

// ---------------------------------------------------------------- roteador
/** Devolve true se tratou o pedido. */
export async function api(req, res, path) {
  if (!path.startsWith("/api/")) return false;
  try {
    conferirOrigem(req);
    const m = req.method;
    if (path === "/api/auth/entrar" && m === "POST") return await entrar(req, res), true;
    if (path === "/api/erro-tela" && m === "POST") return await erroTela(req, res), true;
    if (path === "/api/auth/sair" && m === "POST") {
      const t = cookies(req)[COOKIE];
      if (t) await pool.query("delete from tecnica_auth.sessoes where token_hash = $1", [sha(t)]);
      return json(res, 200, { ok: true }, { "Set-Cookie": [setCookie("", 0), setCookie("", 0, COOKIE_ETAPA)] }), true;
    }
    if (path === "/api/auth/sessao" && m === "GET") {
      const s = await sessao(req);
      if (s) return json(res, 200, entrou(s)), true;
      // página recarregada entre a senha e o código: a tela volta para o passo certo
      const etapa = await tx(async (c) => ((await lerEtapa(c, req, "codigo")) ? "codigo" : (await lerEtapa(c, req, "cadastrar")) ? "cadastrar" : null));
      return json(res, 200, { user: null, etapa }), true;
    }
    if (path === "/api/auth/acesso" && m === "GET") {
      const s = await exigirSessao(req, { mesmoComTroca: true });
      const r = await comUsuario(s.id, async (c) => ({
        profile: (await c.query("select * from tecnica.profiles where id = $1", [s.id])).rows[0] ?? null,
        role: (await c.query("select role from tecnica.user_roles where user_id = $1", [s.id])).rows[0]?.role ?? null,
      }));
      return json(res, 200, r), true;
    }
    if (path === "/api/auth/senha" && m === "POST") return await trocarSenha(req, res), true;
    if (path === "/api/auth/codigo/pedir" && m === "POST") return await pedirCodigo(req, res), true;
    if (path === "/api/auth/codigo/verificar" && m === "POST") return await verificarCodigo(req, res), true;
    if (path === "/api/auth/codigo/confirmar" && m === "POST") return await confirmarCodigo(req, res), true;

    if (path === "/api/auth/etapa/confirmar" && m === "POST") return await confirmarEtapa(req, res), true;
    if (path === "/api/auth/duas-etapas" && m === "GET") return await verDuasEtapas(req, res), true;
    if (path === "/api/auth/duas-etapas/iniciar" && m === "POST") return await iniciarCadastro(req, res), true;
    if (path === "/api/auth/duas-etapas/ativar" && m === "POST") return await ativarCadastro(req, res), true;
    if (path === "/api/auth/duas-etapas/recuperar" && m === "POST") return await recuperarComAutenticador(req, res), true;

    if (path === "/api/bot/whatsapp" && m === "GET") {
      await exigirAdmin(req);
      return json(res, 200, await botWhatsapp(), { "Cache-Control": "no-store" }), true;
    }
    if (path === "/api/bot/whatsapp/qr" && m === "POST") {
      await exigirAdmin(req);
      try { await pool.query(`update ${BOT_SCHEMA}.wa_estado set pedir_qr = true where id = 1`); }
      catch (e) { if (semBot(e)) throw new Erro(409, "O bot ainda não está ligado a este sistema."); throw e; }
      return json(res, 200, { ok: true }), true;
    }
    if (path === "/api/bot/whatsapp/grupo" && m === "DELETE") {
      await exigirAdmin(req);
      try { await pool.query(`update ${BOT_SCHEMA}.wa_estado set grupo_jid = null, grupo_nome = null where id = 1`); }
      catch (e) { if (semBot(e)) throw new Erro(409, "O bot ainda não está ligado a este sistema."); throw e; }
      return json(res, 200, { ok: true }), true;
    }
    if (path === "/api/dados" && m === "POST") {
      const s = await exigirSessao(req);
      return json(res, 200, { data: await dados(s.id, await corpoJson(req)) }), true;
    }
    const rpcM = path.match(/^\/api\/rpc\/([a-z_]+)$/);
    if (rpcM && m === "POST") {
      const s = await exigirSessao(req);
      return json(res, 200, { data: await rpc(s.id, rpcM[1], (await corpoJson(req)).args) }), true;
    }
    if (path === "/api/usuarios" && m === "POST") {
      const s = await exigirSessao(req);
      return json(res, 200, await codigoParaConta(await usuarios(s, await corpoJson(req)))), true;
    }
    if (path === "/api/arquivos/assinar" && m === "POST") {
      const s = await exigirSessao(req);
      const b = await corpoJson(req);
      return json(res, 200, { url: await assinarArquivo(s.id, String(b.bucket ?? ""), b.path) }), true;
    }
    const arq = path.match(/^\/api\/arquivos\/([a-z]+)\/(.+)$/);
    if (arq) {
      const [, bucket, nome] = arq;
      if (m === "GET" || m === "HEAD") {
        const b = await bucketInfo(bucket);
        if (b.public) return await lerArquivo(res, bucket, nome, "public, max-age=3600"), true;
        const u = new URL(req.url ?? "/", "http://x");
        if (assinaturaValida(bucket, nome, u.searchParams.get("exp"), u.searchParams.get("t"))) return await lerArquivo(res, bucket, nome, "private, max-age=1800"), true;
        throw new Erro(403, "Link vencido ou sem permissão.", "42501");
      }
      const s = await exigirSessao(req);
      if (m === "POST") return await enviarArquivo(req, s.id, bucket, nome), json(res, 200, { path: nome }), true;
      if (m === "DELETE") {
        await comUsuario(s.id, (c) => c.query("delete from tecnica_storage.objects where bucket_id = $1 and name = $2", [bucket, nome]));
        return json(res, 200, { ok: true }), true;
      }
    }
    throw new Erro(404, "Rota não encontrada.");
  } catch (e) {
    if (e instanceof Erro) return json(res, e.status, { code: e.code, message: e.message }), true;
    if (e?.code && typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) {
      // erro do Postgres: mesmo formato que o PostgREST entregava ao app
      return json(res, e.code === "42501" ? 403 : 400, { code: e.code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null }), true;
    }
    console.error("[tecnica] erro na API:", e);
    return json(res, 500, { code: "500", message: "Erro inesperado. Tente novamente." }), true;
  }
}

export async function bancoOk() {
  // prazo curto: o monitor de fora não pode ficar 10 s esperando
  let t;
  try { return await Promise.race([pool.query("select 1").then(() => true), new Promise((ok) => { t = setTimeout(() => ok(false), 3000); })]); }
  catch { return false; } finally { clearTimeout(t); }
}

/** Erro que acontece na tela de alguém e ninguém vê: vem do avisarErros (src/lib/avisarErro.ts) e vai para o log. Sem sessão: o login também quebra. */
export async function erroTela(req, res) {
  const lim = await pool.query("select count(*)::int n from tecnica_auth.tentativas_ip where ip = $1 and criado_em > now() - interval '1 hour'", [`erro-tela:${ipDe(req)}`]);
  if (lim.rows[0].n >= 30) return json(res, 429, { ok: false });
  await pool.query("insert into tecnica_auth.tentativas_ip (ip) values ($1)", [`erro-tela:${ipDe(req)}`]);
  const b = await corpoJson(req, 5_000);
  const corta = (v, n) => String(v ?? "").slice(0, n);
  log("erro", "tela", { versao: corta(b.versao, 20), mensagem: corta(b.mensagem, 300), onde: corta(b.onde, 1500), tela: corta(b.tela, 120) });
  json(res, 200, { ok: true });
}
