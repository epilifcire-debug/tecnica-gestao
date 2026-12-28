// Código do Google Authenticator (TOTP, RFC 6238), código de reserva e cifra do segredo. Só cálculo: banco e rotas ficam em api.mjs.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PASSO = 30;

export function base32(buf) {
  let bits = 0, v = 0, s = "";
  for (const b of buf) {
    v = ((v << 8) | b) & 0xfff; bits += 8;
    while (bits >= 5) { bits -= 5; s += B32[(v >> bits) & 31]; }
  }
  return bits ? s + B32[(v << (5 - bits)) & 31] : s;
}

export function codigoTotp(segredo, passo) {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(passo));
  const h = createHmac("sha1", segredo).update(c).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Devolve o passo que bateu (um para cada lado, por causa do relógio do celular) ou null. Passo já usado não vale de novo. */
export function conferirTotp(segredo, codigo, ultimoPasso = 0, agora = Date.now()) {
  if (!/^\d{6}$/.test(codigo)) return null;
  const atual = Math.floor(agora / 1000 / PASSO);
  for (const p of [atual, atual - 1, atual + 1])
    if (p > ultimoPasso && timingSafeEqual(Buffer.from(codigoTotp(segredo, p)), Buffer.from(codigo))) return p;
  return null;
}

export const novoSegredo = () => randomBytes(20);
export const enderecoOtp = (segredo, conta) =>
  `otpauth://totp/${encodeURIComponent(`Técnica Gestão:${conta}`)}?secret=${base32(segredo)}&issuer=${encodeURIComponent("Técnica Gestão")}`;

// sem 0/O, 1/I/L: a pessoa copia do papel
const RESERVA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const novaReserva = () => Array.from({ length: 10 }, () => RESERVA[randomInt(RESERVA.length)]).join("");
export const limparReserva = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const chave = (appSecret) => Buffer.from(hkdfSync("sha256", appSecret, "", "duas-etapas", 32));
/** O id da pessoa entra na conta: segredo copiado para outra linha do banco não abre. */
export function cifrar(segredo, userId, appSecret) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", chave(appSecret), iv).setAAD(Buffer.from(userId));
  const dados = Buffer.concat([c.update(segredo), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]).toString("base64");
}
export function decifrar(texto, userId, appSecret) {
  const b = Buffer.from(texto, "base64");
  const d = createDecipheriv("aes-256-gcm", chave(appSecret), b.subarray(0, 12)).setAAD(Buffer.from(userId)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
