import test from "node:test";
import assert from "node:assert/strict";
import { base32, cifrar, codigoTotp, conferirTotp, decifrar, limparReserva, novaReserva } from "../server/duasEtapas.mjs";

const S = Buffer.from("12345678901234567890"); // segredo dos vetores da RFC 6238

test("vetores da RFC 6238 (6 últimos números)", () => {
  for (const [t, c] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]])
    assert.equal(codigoTotp(S, Math.floor(t / 30)), c);
  assert.equal(base32(S), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
});
test("tolera 1 passo, recusa 2, repetido e formato errado", () => {
  const t = 1234567890_000, p = Math.floor(t / 30000);
  for (const d of [-1, 0, 1]) assert.equal(conferirTotp(S, codigoTotp(S, p + d), 0, t), p + d);
  for (const d of [-2, 2]) assert.equal(conferirTotp(S, codigoTotp(S, p + d), 0, t), null);
  assert.equal(conferirTotp(S, codigoTotp(S, p), p, t), null);
  for (const x of ["", "12345", "abcdef", "1234567"]) assert.equal(conferirTotp(S, x, 0, t), null);
});
test("segredo cifrado só abre para a própria pessoa e com o mesmo APP_SECRET", () => {
  const c = cifrar(S, "a", "x".repeat(32));
  assert.deepEqual(decifrar(c, "a", "x".repeat(32)), S);
  assert.throws(() => decifrar(c, "b", "x".repeat(32)));
  assert.throws(() => decifrar(c, "a", "y".repeat(32)));
});
test("código de reserva aceita espaço, traço e minúscula", () => {
  const r = novaReserva();
  assert.match(r, /^[A-Z2-9]{10}$/);
  assert.equal(limparReserva(` ${r.slice(0, 5).toLowerCase()}-${r.slice(5)} `), r);
});
