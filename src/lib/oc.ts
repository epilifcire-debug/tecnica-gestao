import type { Row, Tone } from "@/data/types";
import { pad } from "./format";

/** Situação de pagamento de uma OC, no vocabulário do Relatório de Custos da Técnica. */
export type OcPagamento = "pago_comprovado" | "pago_informado" | "parcial" | "faturado" | "a_confirmar" | "pendente";
export const OC_PAG_LABEL: Record<OcPagamento, { label: string; tone: Tone }> = {
  pago_comprovado: { label: "Pago comprovado", tone: "ok" },
  pago_informado: { label: "Pago informado", tone: "info" },
  parcial: { label: "Pago parcialmente", tone: "warn" },
  faturado: { label: "Faturado; pagamento a confirmar", tone: "violet" },
  a_confirmar: { label: "A confirmar", tone: "muted" },
  pendente: { label: "Pagamento pendente", tone: "bad" },
};
export const OC_SITUACAO = {
  rascunho: { label: "Em preparação", tone: "muted" }, emitida: { label: "Emitida", tone: "ok" },
  a_regularizar: { label: "A regularizar", tone: "warn" }, cancelada: { label: "Cancelada", tone: "bad" },
} as const satisfies Record<string, { label: string; tone: Tone }>;

export const ocNumero = (o: Row) => (o.numero ? `OC ${pad(o.numero, 3)}/${o.ano}` : "Sem OC");

/** Valores pagos (comprovados e só informados) e situação derivada dos pagamentos lançados. */
export function ocPagamentos(o: Row, pags: Row[]) {
  const meus = pags.filter((p) => p.oc_id === o.id);
  const comprovado = meus.filter((p) => p.comprovado).reduce((a, p) => a + Number(p.valor), 0);
  const informado = meus.filter((p) => !p.comprovado).reduce((a, p) => a + Number(p.valor), 0);
  const total = Number(o.total);
  const saldo = Math.max(total - comprovado - informado, 0);
  let status: OcPagamento;
  if (total > 0 && comprovado >= total) status = "pago_comprovado";
  else if (total > 0 && comprovado + informado >= total) status = "pago_informado";
  else if (comprovado + informado > 0) status = "parcial";
  else status = o.status_pagamento as OcPagamento; // pendente | a_confirmar | faturado
  return { comprovado, informado, saldo, status };
}

/** Quadro-resumo do relatório: só OCs com número (emitidas ou em preparação); canceladas e "a regularizar" ficam fora. */
export function resumoCustos(ocs: Row[], pags: Row[]) {
  const validas = ocs.filter((o) => o.situacao === "emitida" || o.situacao === "rascunho");
  const linhas = validas.map((o) => ({ o, ...ocPagamentos(o, pags) }));
  const soma = (k: "comprovado" | "informado" | "saldo") => linhas.reduce((a, l) => a + l[k], 0);
  const total = validas.reduce((a, o) => a + Number(o.total), 0);
  return {
    linhas, total, comprovado: soma("comprovado"), informado: soma("informado"), saldo: soma("saldo"),
    aRegularizar: ocs.filter((o) => o.situacao === "a_regularizar"),
  };
}
