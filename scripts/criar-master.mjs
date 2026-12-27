// Cria (ou redefine) o Administrador Master com senha provisória de 6 números, válida por 48 h.
// Uso, dentro do app na Shard: node scripts/criar-master.mjs [e-mail] [usuario]
// Padrão: MASTER_EMAIL do .env e usuário "eric". Mostra a provisória uma vez; a troca é obrigatória no 1º acesso.
import { randomInt } from "node:crypto";
import { pool, tx } from "../server/db.mjs";

const email = (process.argv[2] || process.env.MASTER_EMAIL || "").trim().toLowerCase();
const usuario = (process.argv[3] || "eric").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^[a-z0-9._-]{3,30}$/.test(usuario)) {
  console.error("Informe e-mail e usuário válidos (ou MASTER_EMAIL no .env)."); process.exit(1);
}
const senha = String(randomInt(0, 1_000_000)).padStart(6, "0");
const id = await tx(async (c) => {
  const atual = (await c.query("select id from tecnica_auth.users where lower(email) = $1", [email])).rows[0];
  if (atual) {
    await c.query(`update tecnica_auth.users set encrypted_password = tecnica_auth.hash_senha($2), trocar_senha = true, banido = false,
      provisoria_ate = now() + interval '48 hours', provisoria_erros = 0, sessao_versao = sessao_versao + 1 where id = $1`, [atual.id, senha]);
    await c.query("update tecnica.user_roles set role = 'admin_master' where user_id = $1", [atual.id]);
    await c.query("update tecnica.profiles set ativo = true where id = $1", [atual.id]);
    return atual.id;
  }
  // o gatilho do banco faz do 1º usuário o Admin Master; se já houver outro, promove depois
  const novo = (await c.query(`insert into tecnica_auth.users (email, encrypted_password, raw_user_meta_data, raw_app_meta_data, trocar_senha, provisoria_ate)
    values ($1, tecnica_auth.hash_senha($2), $3, $4, true, now() + interval '48 hours') returning id`,
    [email, senha, JSON.stringify({ nome: "Eric Filipe", username: usuario }), JSON.stringify({ username: usuario })])).rows[0].id;
  await c.query("insert into tecnica.user_roles (user_id, role) values ($1, 'admin_master') on conflict (user_id) do update set role = 'admin_master'", [novo]);
  return novo;
});
console.log(`Admin Master pronto: usuário "${usuario}" ou ${email}. Senha provisória: ${senha} (vale 48 h; troca no 1º acesso). id ${id}`);
await pool.end();
