// Gera db/002_tecnica.sql a partir de supabase/SETUP_COMPLETO.sql, trocando os nomes que colidiriam no
// servidor efcsys (dividido com outros apps). Regras e policies ficam idênticas; o teste de RLS trocado prova isso.
// Uso: node scripts/gerar-schema.mjs  (também gera /tmp/tecnica-rls-teste.sql a partir de supabase/tests/01_rls_teste.sql)
import { readFileSync, writeFileSync } from "node:fs";

export function trocar(sql) {
  return sql
    .replace(/\bpublic\./g, "tecnica.")
    .replace(/\bin schema public\b/g, "in schema tecnica")
    .replace(/\bauth\./g, "tecnica_auth.")
    .replace(/\bstorage\.(objects|buckets|foldername)\b/g, "tecnica_storage.$1")
    .replace(/\bextensions\./g, "tecnica_ext.")
    .replace(/\bwith schema extensions\b/g, "with schema tecnica_ext")
    .replace(/\bauthenticated\b/g, "tecnica_autenticado")
    .replace(/\banon\b/g, "tecnica_anon")
    .replace(/\bservice_role\b/g, "tecnica_dono");
}

const raiz = new URL("../", import.meta.url);
const ler = (p) => readFileSync(new URL(p, raiz), "utf8");
const cab = "-- GERADO por scripts/gerar-schema.mjs a partir de supabase/SETUP_COMPLETO.sql. Não editar à mão.\n";
let sql = trocar(ler("supabase/SETUP_COMPLETO.sql"));
// a extensão é criada pelo admin (db/admin/papeis.sql); o dono não tem permissão de banco inteiro
sql = sql.replace(/create extension if not exists pgcrypto with schema tecnica_ext;\n/, "");
writeFileSync(new URL("db/002_tecnica.sql", raiz), cab + sql);
writeFileSync("/tmp/tecnica-rls-teste.sql", trocar(ler("supabase/tests/01_rls_teste.sql")).replace(/\brole tecnica_autenticado\b/g, "role tecnica_autenticado"));
console.log("ok: db/002_tecnica.sql");
