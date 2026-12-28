// Teste da API nova contra um banco DESCARTÁVEL (nunca o da Shard): node tests/api.test.mjs http://localhost:8088
// Precisa de DATABASE_URL do mesmo banco do servidor e de um Admin Master criado por scripts/criar-master.mjs.
import assert from "node:assert/strict";
import { pool } from "../server/db.mjs";

const BASE = process.argv[2] || "http://localhost:8088";
const jar = {};
async function req(quem, path, { json, method, body, headers = {} } = {}) {
  const h = { ...headers, ...(jar[quem] ? { Cookie: jar[quem] } : {}) };
  if (json !== undefined) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + path, { method: method ?? (json !== undefined || body ? "POST" : "GET"), headers: h, body: json !== undefined ? JSON.stringify(json) : body });
  const sc = r.headers.get("set-cookie"); if (sc) jar[quem] = sc.split(";")[0];
  const ct = r.headers.get("content-type") ?? "";
  return { status: r.status, body: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
const ok = (c, m) => { assert.ok(c, m); console.log("ok ", m); };

// master com senha conhecida
await pool.query("update tecnica_auth.users u set encrypted_password = tecnica_auth.hash_senha('Mestre1234'), trocar_senha = false, provisoria_ate = null from tecnica.user_roles r where r.user_id = u.id and r.role = 'admin_master'");
await pool.query("delete from tecnica.login_tentativas; delete from tecnica_auth.tentativas_ip");

let r = await req("m", "/api/auth/entrar", { json: { login: "eric", senha: "errada" } });
ok(r.status === 400 && /invalid login/i.test(r.body.message), "senha errada não entra");
r = await req("m", "/api/auth/entrar", { json: { login: "eric", senha: "Mestre1234" } });
ok(r.status === 200 && !r.body.trocar_senha, "master entra pelo usuário");
r = await req("m", "/api/auth/acesso");
ok(r.body.role === "admin_master", "papel admin_master");

// cliente + obra + colaborador
const cli = (await req("m", "/api/dados", { json: { op: "insert", table: "clientes", row: { nome: "Condomínio Teste" } } })).body.data;
const obra = (await req("m", "/api/dados", { json: { op: "insert", table: "obras", row: { nome: "Obra A", cliente_id: cli.id, status: "em_andamento", valor_contratado: 1000 } } })).body.data;
const obraB = (await req("m", "/api/dados", { json: { op: "insert", table: "obras", row: { nome: "Obra B", status: "em_andamento" } } })).body.data;
ok(typeof obra.valor_contratado === "number" && typeof obra.codigo === "number", "numeric e identity chegam como número");
r = await req("m", "/api/usuarios", { json: { action: "create", nome: "Colab Teste", username: "colab.t", role: "colaborador" } });
ok(r.status === 200 && /^\d{6}$/.test(r.body.senha_provisoria), "criar sem senha gera provisória de 6 números");
const prov = r.body.senha_provisoria, colabId = r.body.user_id;
await req("m", "/api/dados", { json: { op: "insert", table: "obra_usuarios", row: { obra_id: obra.id, user_id: colabId } } });
await req("m", "/api/dados", { json: { op: "insert", table: "lancamentos", row: { tipo: "receita", status: "pago", descricao: "Sinal", valor: 500, obra_id: obra.id, cliente_id: cli.id, pago_em: "2026-12-01" } } });

r = await req("c", "/api/auth/entrar", { json: { login: "colab.t", senha: prov } });
ok(r.status === 200 && r.body.trocar_senha, "provisória entra e pede troca");
r = await req("c", "/api/dados", { json: { op: "list", table: "obras" } });
ok(r.status === 403, "com provisória, dados ficam bloqueados");
r = await req("c", "/api/auth/senha", { json: { senha: "Colab12345" } });
ok(r.status === 200, "troca a senha");
r = await req("c", "/api/dados", { json: { op: "list", table: "obras", opts: { order: [{ col: "nome" }] }, embed: [{ alias: "cliente", table: "clientes", fk: "cliente_id", cols: "id,nome" }] } });
ok(r.body.data.length === 1 && r.body.data[0].cliente?.nome === "Condomínio Teste", "colaborador vê só a obra dele, com o cliente embutido");
r = await req("c", "/api/dados", { json: { op: "list", table: "lancamentos" } });
ok(r.body.data.length === 0, "colaborador não vê financeiro");
r = await req("c", "/api/dados", { json: { op: "remove", table: "obras", id: obraB.id } });
ok(r.status === 403 && r.body.code === "42501", "exclusão negada pela policy devolve 42501");
r = await req("c", "/api/dados", { json: { op: "list", table: "obras", opts: { eq: { "nome; drop table x": 1 } } } });
ok(r.status === 400, "campo fora da lista é recusado");
r = await req("c", "/api/usuarios", { json: { action: "create", nome: "X Y", username: "xy.z", role: "administrador" } });
ok(r.status === 403, "colaborador não gerencia usuários");
r = await req("m", "/api/rpc/dashboard_resumo", { json: { args: { p_inicio: "2026-12-01", p_fim: "2026-12-31" } } });
ok(r.body.data?.recebido === 500, "dashboard_resumo do master soma o recebido");
r = await req("c", "/api/rpc/dashboard_resumo", { json: { args: { p_inicio: "2026-12-01", p_fim: "2026-12-31" } } });
ok(Number(r.body.data?.recebido) === 0, "dashboard do colaborador sem valores");
const soma = (x) => JSON.stringify(x.body.data).includes("500");
for (const [fn, args] of [["receitas_gastos_mensal", { p_ano: 2026 }], ["saldo_diario", { p_inicio: "2026-12-01", p_fim: "2026-12-31" }]]) {
  r = await req("m", `/api/rpc/${fn}`, { json: { args } });
  ok(r.status === 200 && Array.isArray(r.body.data) && soma(r), `${fn} do master traz o recebido`);
  r = await req("c", `/api/rpc/${fn}`, { json: { args } });
  ok(!soma(r), `${fn} do colaborador sem valores`);
}
r = await req("c", "/api/rpc/resetar_tudo", { json: { args: {} } });
ok(r.status === 404, "função fora da lista é recusada");

// arquivos
const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a40000000049454e44ae426082", "hex");
r = await req("c", `/api/arquivos/obras/${obra.id}/foto.png`, { body: png, headers: { "Content-Type": "image/png" } });
ok(r.status === 200, "colaborador envia foto na obra dele");
r = await req("c", `/api/arquivos/obras/${obraB.id}/foto.png`, { body: png, headers: { "Content-Type": "image/png" } });
ok(r.status === 403, "e não envia em obra alheia");
r = await req("c", "/api/arquivos/assinar", { json: { bucket: "obras", path: `${obra.id}/foto.png` } });
const url = r.body.url;
r = await req("anon", url);
ok(r.status === 200 && Buffer.from(r.body).equals(png), "link assinado abre sem login");
r = await req("anon", url.replace(/t=[^&]+/, "t=xxx"));
ok(r.status === 403, "link adulterado é recusado");
r = await req("anon", `/api/arquivos/obras/${obra.id}/foto.png`);
ok(r.status === 403, "arquivo privado sem link é recusado");

// desativar derruba a sessão; reset gera provisória
r = await req("m", "/api/usuarios", { json: { action: "set_active", user_id: colabId, ativo: false } });
r = await req("c", "/api/dados", { json: { op: "list", table: "obras" } });
ok(r.status === 401, "desativado perde a sessão na hora");
r = await req("c", "/api/auth/entrar", { json: { login: "colab.t", senha: "Colab12345" } });
ok(r.status === 400 && /desativado/.test(r.body.message), "desativado não entra");
await req("m", "/api/usuarios", { json: { action: "set_active", user_id: colabId, ativo: true } });
r = await req("m", "/api/usuarios", { json: { action: "reset_password", user_id: colabId } });
ok(/^\d{6}$/.test(r.body.senha_provisoria), "redefinir gera provisória");
for (let i = 0; i < 5; i++) await req("x", "/api/auth/entrar", { json: { login: "colab.t", senha: "000000" } });
r = await req("x", "/api/auth/entrar", { json: { login: "colab.t", senha: r.body.senha_provisoria } });
ok(r.status === 400, "provisória morre depois de 5 erros");

// limite por e-mail
const email = (await pool.query("select email from tecnica_auth.users u join tecnica.user_roles r on r.user_id = u.id where r.role = 'admin_master'")).rows[0].email;
for (let i = 0; i < 10; i++) await req("y", "/api/auth/entrar", { json: { login: email, senha: "x" + i } });
r = await req("y", "/api/auth/entrar", { json: { login: email, senha: "Mestre1234" } });
ok(r.status === 400 && /Muitas tentativas/.test(r.body.message), "10 erros pelo e-mail travam o login");

// recuperar senha: resposta igual exista ou não a conta
r = await req("z", "/api/auth/codigo/pedir", { json: { login: "nao.existe" } });
ok(r.status === 200, "pedir código de conta inexistente responde igual");
r = await req("z", "/api/auth/codigo/verificar", { json: { login: "colab.t", codigo: "123456" } });
ok(r.status === 400, "código sem pedido é recusado");

// origem de outro site
r = await req("m", "/api/dados", { json: { op: "list", table: "obras" }, headers: { Origin: "https://outro.efcsys.com" } });
ok(r.status === 403 || !process.env.APP_URL, "outra origem é recusada (com APP_URL)");
console.log("\nTudo certo.");
await pool.end();
