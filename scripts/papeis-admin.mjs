// Rodar UMA vez, antes do 1º deploy, com o usuário do painel (superusuário):
//   DATABASE_ADMIN_URL=... DONO=<id-do-banco>.tecnica_dono DONO_SENHA=... node scripts/papeis-admin.mjs
// Na Shard, o proxy só aceita login com o id do banco e um ponto na frente do nome (ex.: 28244d....tecnica_dono).
// Cria o dono da Técnica (sem superusuário), os papéis das policies, os schemas só da Técnica e o pgcrypto.
import pg from "pg";

const url = process.env.DATABASE_ADMIN_URL, dono = process.env.DONO, senha = process.env.DONO_SENHA;
if (!url || !dono || !senha || senha.length < 24) { console.error("Faltam DATABASE_ADMIN_URL, DONO e DONO_SENHA (24+ caracteres)."); process.exit(1); }
const end = new URL(url); end.searchParams.delete("ssl"); end.searchParams.delete("sslmode");
const c = new pg.Client({ connectionString: end.toString(), ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false } });
await c.connect();
const id = (s) => `"${s.replace(/"/g, '""')}"`;
try {
  await c.query("begin");
  for (const p of ["tecnica_anon", "tecnica_autenticado"])
    if (!(await c.query("select 1 from pg_roles where rolname = $1", [p])).rowCount) await c.query(`create role ${p} nologin`);
  if (!(await c.query("select 1 from pg_roles where rolname = $1", [dono])).rowCount) await c.query(`create role ${id(dono)} login connection limit 10`);
  await c.query((await c.query("select format('alter role %I password %L', $1::text, $2::text) s", [dono, senha])).rows[0].s);
  await c.query(`grant tecnica_anon, tecnica_autenticado to ${id(dono)}`); // o dono troca de papel a cada pedido (SET LOCAL ROLE)
  await c.query(`grant connect on database ${id((await c.query("select current_database() d")).rows[0].d)} to ${id(dono)}`);
  for (const s of ["tecnica", "tecnica_auth", "tecnica_storage", "tecnica_ext"])
    if (!(await c.query("select to_regnamespace($1) is not null e", [s])).rows[0].e) await c.query(`create schema ${s} authorization ${id(dono)}`);
  await c.query("create extension if not exists pgcrypto with schema tecnica_ext");
  await c.query("grant usage on schema tecnica_ext to tecnica_anon, tecnica_autenticado");
  await c.query("commit");
  console.log(`ok: papéis, schemas tecnica* e pgcrypto prontos; dono ${dono}`);
} catch (e) { await c.query("rollback"); console.error("falhou:", e.message); process.exitCode = 1; } finally { await c.end(); }
