// Cria o Admin Master se ainda não houver nenhum (o app também faz isso ao subir).
// A senha vem de MASTER_SENHA, digitada pelo Eric no painel; vale como provisória (48 h, troca no 1º acesso).
// Uso: node scripts/criar-master.mjs
import { pool } from "../server/db.mjs";
import { garantirMaster } from "../server/master.mjs";

console.log(`Admin Master: ${await garantirMaster({ email: process.env.MASTER_EMAIL, senha: process.env.MASTER_SENHA })}`);
await pool.end();
