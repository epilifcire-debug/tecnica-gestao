// Postgres da Shard: conexão, transação e migrações (modelo efcsys-skills/skills/postgres/modelo/db.mjs).
import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Falta a variável DATABASE_URL (Postgres da Shard).");
export const SCHEMA = process.env.DB_SCHEMA || "tecnica";
if (!/^[a-z][a-z0-9_]*$/.test(SCHEMA)) throw new Error("DB_SCHEMA aceita só letras minúsculas, números e _.");

// O certificado da Shard é interno: TLS sem validar a cadeia. O pg dá preferência ao ssl da URL, por isso ele sai de lá.
const endereco = new URL(url);
endereco.searchParams.delete("ssl");
endereco.searchParams.delete("sslmode");
const base = {
  connectionString: endereco.toString(),
  ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 10_000,
  application_name: SCHEMA,
  options: `-c search_path=${SCHEMA}`,
};

export const pool = new pg.Pool({
  ...base,
  max: Number(process.env.DB_POOL_MAX || 5),
  idleTimeoutMillis: 30_000,
  statement_timeout: 30_000,
  idle_in_transaction_session_timeout: 30_000,
});
// Sem isto, reiniciar o banco derruba o app: o erro de uma conexão parada vira exceção não tratada.
pool.on("error", (e) => console.error("Banco: conexão perdida", e.message));

export const q = (texto, params) => pool.query(texto, params);

/** Transação: tudo ou nada. Dentro dela usar só o `c`, nunca `q` nem chamada externa. */
export async function tx(fn) {
  const c = await pool.connect();
  let falha;
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch((erro) => { falha = erro; });
    throw e;
  } finally {
    c.release(falha);
  }
}

/** Aplica os .sql da pasta em ordem, uma vez cada. Duas subidas ao mesmo tempo não se atropelam. */
export async function migrar(dir = fileURLToPath(new URL("../db/", import.meta.url))) {
  const c = new pg.Client(base); // sem limite de tempo: índice ou carga pode passar de 30 s
  await c.connect();
  try {
    await c.query("SELECT pg_advisory_lock(hashtext($1))", [`migrar:${SCHEMA}`]);
    // os schemas da Técnica são criados uma vez pelo admin (scripts/papeis-admin.mjs); o dono não tem CREATE no banco
    const { rows } = await c.query("SELECT to_regnamespace($1) IS NOT NULL AS existe", [SCHEMA]);
    if (!rows[0].existe) throw new Error(`O schema ${SCHEMA} não existe: rode scripts/papeis-admin.mjs com o usuário do painel.`);
    await c.query("CREATE TABLE IF NOT EXISTS migracoes (arquivo text PRIMARY KEY, aplicado_em timestamptz NOT NULL DEFAULT now())");
    const feitos = new Set((await c.query("SELECT arquivo FROM migracoes")).rows.map((r) => r.arquivo));
    for (const arq of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      if (feitos.has(arq)) continue;
      const sql = await readFile(join(dir, arq), "utf8");
      try {
        await c.query("BEGIN");
        await c.query(sql);
        await c.query("INSERT INTO migracoes (arquivo) VALUES ($1)", [arq]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw new Error(`Migração ${arq} falhou: ${e.message}`, { cause: e });
      }
      console.log(`Banco: aplicado ${arq}`);
    }
  } finally {
    await c.end(); // também solta a trava
  }
}
