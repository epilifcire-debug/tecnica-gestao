// Admin Master inicial: criado ao subir o app quando ainda não existe nenhum Admin Master.
// A senha vem de MASTER_SENHA, que o Eric digita no painel da Shard; ela vale como provisória (48 h, troca no 1º acesso).
import { tx } from "./db.mjs";

export async function garantirMaster({ email, senha, usuario = "eric", nome = "Eric Filipe" } = {}) {
  email = String(email ?? "").trim().toLowerCase();
  if (!email || !senha) return "sem MASTER_EMAIL/MASTER_SENHA";
  if (!/^\d{6}$/.test(String(senha))) return "MASTER_SENHA precisa ser 6 números";
  return tx(async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('tecnica:master'))");
    if ((await c.query("select 1 from tecnica.user_roles where role = 'admin_master'")).rowCount) return "já existe";
    const id = (await c.query(`insert into tecnica_auth.users (email, encrypted_password, raw_user_meta_data, raw_app_meta_data, trocar_senha, provisoria_ate)
      values ($1, tecnica_auth.hash_senha($2), $3, $4, true, now() + interval '48 hours') returning id`,
      [email, senha, JSON.stringify({ nome, username: usuario }), JSON.stringify({ username: usuario })])).rows[0].id;
    // o gatilho do banco já faz do 1º usuário o Admin Master; garante mesmo se houver outras contas
    await c.query("insert into tecnica.user_roles (user_id, role) values ($1, 'admin_master') on conflict (user_id) do update set role = 'admin_master'", [id]);
    return "criado";
  });
}
