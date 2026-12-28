// node --test tests/servidor.test.mjs — peças do servidor que não precisam de banco
import test from "node:test";
import assert from "node:assert/strict";
import { bytesBatem, exigirEnv, ipDe } from "../server/http.mjs";

const req = (xff, remoto = "10.0.0.9") => ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress: remoto } });

test("ipDe conta do fim: o começo do X-Forwarded-For é inventado por quem quiser", () => {
  assert.equal(ipDe(req("1.2.3.4, 200.1.1.1"), 1), "200.1.1.1");
  assert.equal(ipDe(req("1.2.3.4, 200.1.1.1, 172.16.0.1"), 2), "200.1.1.1");
  assert.equal(ipDe(req(""), 1), "10.0.0.9");
  assert.equal(ipDe(req("200.1.1.1"), 3), "10.0.0.9"); // menos itens que proxies: não confia
});

test("exigirEnv para a subida com o nome do que falta", () => {
  const ok = { DATABASE_URL: "x", APP_URL: "https://tecnica.efcsys.com", APP_SECRET: "a".repeat(32) };
  assert.doesNotThrow(() => exigirEnv(["DATABASE_URL", "APP_URL", "APP_SECRET"], ok));
  assert.throws(() => exigirEnv(["DATABASE_URL", "APP_URL", "APP_SECRET"], { ...ok, DATABASE_URL: "" }), /DATABASE_URL/);
  assert.throws(() => exigirEnv(["APP_SECRET"], { ...ok, APP_SECRET: "curto" }), /32/);
  assert.throws(() => exigirEnv(["APP_URL"], { ...ok, APP_URL: "tecnica.efcsys.com/app" }), /APP_URL/);
});

test("bytesBatem confere os primeiros bytes, não o tipo que a tela disse", () => {
  const b = (...x) => Buffer.from(x);
  assert.ok(bytesBatem("image/jpeg", b(0xff, 0xd8, 0xff, 0xe0)));
  assert.ok(bytesBatem("application/pdf", Buffer.from("%PDF-1.7")));
  assert.ok(!bytesBatem("application/pdf", Buffer.from("<html><script>")));
  assert.ok(!bytesBatem("image/png", b(0xff, 0xd8, 0xff)));
  assert.ok(bytesBatem("image/webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 ")));
  assert.ok(bytesBatem("image/svg+xml", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')));
  assert.ok(!bytesBatem("image/svg+xml", Buffer.from('<svg onload="alert(1)"></svg>')));
  assert.ok(bytesBatem("image/vnd.dwg", Buffer.from("AC1032"))); // sem assinatura conhecida: vale a lista do bucket
});
