// Duas etapas contra um banco DESCARTÁVEL (nunca o da Shard), com o mesmo banco em três servidores:
//   node tests/duasEtapas.api.test.mjs <url opcional> <url obrigatoria> <url desligada>
// DATABASE_URL e APP_SECRET iguais aos dos servidores; Master "eric" já criado.
import assert from "node:assert/strict";
import { pool } from "../server/db.mjs";
import { codigoTotp } from "../server/duasEtapas.mjs";

const [OPC, OBR, DES] = process.argv.slice(2);
const jar = {};
async function req(quem, path, json, base = OPC) {
  const r = await fetch(base + path, { method: json ? "POST" : "GET", headers: { "Content-Type": "application/json", Cookie: Object.entries(jar[quem] ?? {}).map((p) => p.join("=")).join("; ") }, body: json && JSON.stringify(json) });
  for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); (jar[quem] ??= {})[k] = v; }
  return { status: r.status, body: await r.json() };
}
const ok = (c, m) => { assert.ok(c, m); console.log("ok ", m); };
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bytes = (s) => { let b = ""; for (const x of s) b += B32.indexOf(x).toString(2).padStart(5, "0"); return Buffer.from(b.match(/.{8}/g).map((x) => parseInt(x, 2))); };
const agora = () => Math.floor(Date.now() / 30000);
const cod = (chave, d = 0) => codigoTotp(bytes(chave), agora() + d);
const errado = (chave) => { const v = [-1, 0, 1, 2].map((d) => cod(chave, d)); let n = 0; while (v.includes(String(n).padStart(6, "0"))) n++; return String(n).padStart(6, "0"); };
const limpar = () => pool.query("delete from tecnica.login_tentativas; delete from tecnica_auth.tentativas_ip");
const novoPasso = (login) => pool.query("update tecnica_auth.duas_etapas d set ultimo_passo = 0 from tecnica.profiles p where p.id = d.user_id and p.username = $1", [login]); // no teste não dá para esperar 30 s
const entrar = (quem, login, senha, base) => req(quem, "/api/auth/entrar", { login, senha, etapas: true }, base);
const lista = (quem, base) => req(quem, "/api/dados", { op: "list", table: "obras" }, base);
const senhaDe = (u, s) => pool.query("update tecnica_auth.users u set encrypted_password = tecnica_auth.hash_senha($2), trocar_senha = false, provisoria_ate = null from tecnica.profiles p where p.id = u.id and p.username = $1", [u, s]);

await limpar();
await senhaDe("eric", "Mestre1234");
let r = await entrar("m", "eric", "Mestre1234");
ok(r.status === 200 && r.body.user, "opcional: Master sem cadastro entra como hoje");
for (const [u, role] of [["adm.um", "administrador"], ["adm.dois", "administrador"], ["colab.x", "colaborador"]])
  assert.equal((await req("m", "/api/usuarios", { action: "create", nome: "Pessoa Teste", username: u, role, telefone: "79999990000" })).status, 200);
for (const u of ["adm.um", "adm.dois", "colab.x"]) await senhaDe(u, "Senha12345");
const id = async (u) => (await pool.query("select id from tecnica.profiles where username = $1", [u])).rows[0].id;

// cadastro pelo Perfil
r = await req("m", "/api/auth/duas-etapas/iniciar", { senha: "errada" }); ok(r.status === 400, "iniciar pede a senha certa");
r = await req("m", "/api/auth/duas-etapas/iniciar", { senha: "Mestre1234" });
const chave = r.body.chave; ok(/^otpauth:\/\/totp\/.*secret=/.test(r.body.endereco) && chave.length === 32, "iniciar devolve o QR");
await entrar("m2", "eric", "Mestre1234");
r = await req("m", "/api/auth/duas-etapas/ativar", { codigo: errado(chave) }); ok(r.status === 400, "código errado não ativa");
r = await req("m", "/api/auth/duas-etapas/ativar", { codigo: cod(chave) });
const reserva = r.body.reserva; ok(reserva.length === 8, "ativar devolve 8 códigos de reserva");
ok((await lista("m")).status === 200, "a sessão que ativou continua valendo");
ok((await lista("m2")).status === 401, "as outras sessões caem");
const guardado = (await pool.query("select segredo from tecnica_auth.duas_etapas")).rows[0].segredo;
ok(!guardado.includes(chave) && !Buffer.from(guardado, "base64").includes(bytes(chave)), "segredo cifrado no banco");

// login
r = await req("a", "/api/auth/entrar", { login: "eric", senha: "Mestre1234" }); ok(r.status === 400 && /atualizar/.test(r.body.message), "app antigo recebe aviso para atualizar");
r = await entrar("a", "eric", "Mestre1234"); ok(r.body.etapa === "codigo" && !r.body.user && !jar.a.tecnica_sessao, "senha certa pede o código e não cria sessão");
ok((await lista("a")).status === 401, "sem o código não lê dados");
ok((await req("a", "/api/auth/sessao")).body.etapa === "codigo", "recarregar volta para o passo do código");
r = await req("a", "/api/auth/etapa/confirmar", { codigo: cod(chave) }); ok(r.status === 400, "código já usado não vale de novo");
await novoPasso("eric");
r = await req("a", "/api/auth/etapa/confirmar", { codigo: cod(chave) }); ok(r.status === 200 && r.body.user, "código certo entra");
ok((await lista("a")).status === 200, "e lê dados");
await entrar("b", "eric", "Mestre1234");
r = await req("b", "/api/auth/etapa/confirmar", { codigo: reserva[0].toLowerCase() }); ok(r.status === 200, "código de reserva entra");
await entrar("b2", "eric", "Mestre1234");
r = await req("b2", "/api/auth/etapa/confirmar", { codigo: reserva[0] }); ok(r.status === 400, "código de reserva só vale uma vez");
await entrar("c", "eric", "Mestre1234"); await entrar("c2", "eric", "Mestre1234"); await novoPasso("eric");
const corrida = await Promise.all(["c", "c2"].map((q) => req(q, "/api/auth/etapa/confirmar", { codigo: cod(chave) })));
ok(corrida.filter((x) => x.status === 200).length === 1, "mesmo código em dois pedidos ao mesmo tempo: só um entra");

// limites
await limpar(); await entrar("d", "eric", "Mestre1234");
for (let i = 0; i < 5; i++) await req("d", "/api/auth/etapa/confirmar", { codigo: errado(chave) });
await novoPasso("eric");
r = await req("d", "/api/auth/etapa/confirmar", { codigo: cod(chave) }); ok(r.status === 400 && /de novo/.test(r.body.message), "5 erros matam a etapa");
await entrar("d", "eric", "Mestre1234");
for (let i = 0; i < 5; i++) await req("d", "/api/auth/etapa/confirmar", { codigo: errado(chave) });
await entrar("d", "eric", "Mestre1234");
r = await req("d", "/api/auth/etapa/confirmar", { codigo: cod(chave) }); ok(r.status === 429, "10 erros bloqueiam o autenticador, mesmo com etapa nova");
r = await req("d", "/api/auth/etapa/confirmar", { codigo: reserva[1] }); ok(r.status === 200, "e o código de reserva ainda entra");
await limpar();

// recuperar senha: admin sem WhatsApp, colaborador com
const fila = async () => (await pool.query("select count(*)::int n from tecnica_bot.saida")).rows[0].n;
let n = await fila();
await pool.query("update tecnica.profiles set telefone = '79999990000' where username = 'eric'");
r = await req("z", "/api/auth/codigo/pedir", { login: "eric" }); ok(r.status === 200 && (await fila()) === n, "Master cadastrado não recebe código pelo WhatsApp");
await req("z", "/api/auth/codigo/pedir", { login: "colab.x" }); ok((await fila()) === n + 1, "colaborador continua recebendo");
const rec = (x) => req("z", "/api/auth/duas-etapas/recuperar", { login: "eric", codigo: cod(chave), reserva: reserva[2], senha: "Nova123456", ...x });
await novoPasso("eric"); ok((await rec({ reserva: "AAAAA-AAAAA" })).status === 400, "recuperar sem reserva certa é recusado");
await novoPasso("eric"); ok((await rec({ codigo: errado(chave) })).status === 400, "recuperar sem o autenticador é recusado");
ok((await rec({ login: "colab.x" })).status === 400, "colaborador não usa esse caminho");
await novoPasso("eric"); ok((await rec({})).status === 200 && (await lista("z")).status === 200, "autenticador + reserva trocam a senha e entram");
ok((await lista("a")).status === 401, "senha nova derruba as sessões antigas");

// trocar a senha no Perfil mantém a pessoa dentro
r = await req("z", "/api/auth/senha", { senha: "Outra123456" }); ok(r.status === 200 && (await lista("z")).status === 200, "trocar a senha não derruba quem trocou");
// trocar de celular
r = await req("z", "/api/auth/duas-etapas/iniciar", { senha: "Outra123456" }); ok(r.status === 400, "trocar de celular pede o código atual");
r = await req("z", "/api/auth/duas-etapas/iniciar", { senha: "Outra123456", codigo: reserva[3] }); const chave2 = r.body.chave;
await entrar("e", "eric", "Outra123456"); await novoPasso("eric");
ok((await req("e", "/api/auth/etapa/confirmar", { codigo: cod(chave) })).status === 200, "o celular antigo vale até o novo confirmar");
r = await req("z", "/api/auth/duas-etapas/ativar", { codigo: cod(chave2) }); ok(r.status === 200, "celular novo ativado");
const reserva2 = r.body.reserva;
await entrar("e", "eric", "Outra123456"); await novoPasso("eric");
ok((await req("e", "/api/auth/etapa/confirmar", { codigo: cod(chave) })).status === 400, "o antigo deixa de valer");
ok((await req("e", "/api/auth/etapa/confirmar", { codigo: reserva[4] })).status === 400, "e a reserva antiga também");

// obrigatoria
await limpar(); await entrar("adm", "adm.um", "Senha12345");
ok((await lista("adm")).status === 200 && (await lista("adm", OBR)).status === 401, "ligar a exigência derruba admin sem a segunda etapa");
r = await entrar("col", "colab.x", "Senha12345", OBR); ok(r.body.user && (await lista("col", OBR)).status === 200, "colaborador entra como sempre");
ok((await req("col", "/api/auth/duas-etapas", undefined, OBR)).status === 403, "colaborador não vê as duas etapas");
r = await entrar("p1", "adm.um", "Senha12345", OBR); ok(r.body.etapa === "cadastrar", "admin sem cadastro é levado a cadastrar");
await entrar("p2", "adm.um", "Senha12345", OBR);
const k1 = (await req("p1", "/api/auth/duas-etapas/iniciar", {}, OBR)).body.chave;
ok((await req("p1", "/api/auth/duas-etapas/iniciar", {}, OBR)).body.chave === k1, "recarregar mostra o mesmo QR");
const k2 = (await req("p2", "/api/auth/duas-etapas/iniciar", {}, OBR)).body.chave;
ok(k2 !== k1, "outra etapa não enxerga o QR da primeira");
ok((await req("p1", "/api/auth/duas-etapas/ativar", { codigo: cod(k2) }, OBR)).status === 400, "nem ativa o segredo dela");
await req("p1", "/api/auth/duas-etapas/iniciar", {}, OBR).then((x) => { r = x; });
r = await req("p1", "/api/auth/duas-etapas/ativar", { codigo: cod(r.body.chave) }, OBR); ok(r.status === 200 && (await lista("p1", OBR)).status === 200, "cadastro no login já entra");
ok((await req("p2", "/api/auth/duas-etapas/iniciar", {}, OBR)).status !== 200, "etapa velha não troca o cadastro feito");

// Master zera
const um = await id("adm.um"), eu = await id("eric");
ok((await req("p1", "/api/usuarios", { action: "reset_2fa", user_id: eu }, OBR)).status === 403, "administrador não zera Master");
ok((await req("z", "/api/usuarios", { action: "reset_2fa", user_id: eu }, OBR)).status === 403, "ninguém zera o próprio");
ok((await req("z", "/api/auth/duas-etapas", undefined, OBR)).body.cadastrados.includes(um), "Master vê quem já cadastrou");
ok((await req("z", "/api/usuarios", { action: "reset_2fa", user_id: um }, OBR)).status === 200 && (await lista("p1", OBR)).status === 401, "Master zera e a pessoa sai");
n = await fila();
r = await req("z", "/api/usuarios", { action: "reset_password", user_id: um }, OBR); ok(/^\d{6}$/.test(r.body.senha_provisoria) && (await fila()) === n, "provisória de admin aparece para o Master, sem WhatsApp");
r = await entrar("p3", "adm.um", r.body.senha_provisoria, OBR); ok(r.body.etapa === "cadastrar", "provisória também passa pelas duas etapas");

// desligada
await limpar(); r = await entrar("f", "eric", "Outra123456", DES); ok(r.body.user && (await lista("f", DES)).status === 200, "desligada: Master entra só com a senha");
r = await req("f", "/api/auth/duas-etapas/iniciar", { senha: "Outra123456" }, DES); ok(r.status === 200, "desligada: cadastra outro celular só com a senha");
ok((await req("f", "/api/auth/duas-etapas/ativar", { codigo: cod(r.body.chave) }, DES)).status === 200 && (await lista("f", OBR)).status === 200, "e continua dentro quando a exigência volta");
ok(reserva2.length === 8, "fim");
console.log("\nTudo certo.");
await pool.end();
