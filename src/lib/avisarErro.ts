// Erro que acontece no celular da pessoa e ninguém vê: manda para o log do servidor (POST /api/erro-tela).
// Modelo: efcsys-skills/skills/frontend/modelo/avisar-erro.js
import { IS_DEMO } from "./env";

const vistos = new Set<string>();
export function avisarErro(erro: unknown) {
  if (IS_DEMO) return;
  const e = erro as { message?: string; stack?: string; name?: string } | undefined;
  if (e?.name === "AbortError") return;
  const mensagem = String(e?.message ?? erro).slice(0, 300);
  if (vistos.has(mensagem) || vistos.size >= 5) return; // o mesmo erro em laço não vira enxurrada
  vistos.add(mensagem);
  fetch("/api/erro-tela", {
    method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ versao: __APP_VERSION__, mensagem, onde: String(e?.stack ?? "").slice(0, 1500), tela: location.pathname }), // sem "?": pode ter dado pessoal
  }).catch(() => {});
}

export function avisarErros() {
  addEventListener("error", (ev) => { if (ev.error) avisarErro(ev.error); });
  addEventListener("unhandledrejection", (ev) => avisarErro(ev.reason));
}
