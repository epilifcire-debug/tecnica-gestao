// Autoteste: npm run test:oc
import { resumoCustos } from "./oc";
const ocs = [
  { id: "1", total: 384, situacao: "emitida", status_pagamento: "pendente" },
  { id: "2", total: 7680, situacao: "emitida", status_pagamento: "pendente" },
  { id: "3", total: 14704.83, situacao: "emitida", status_pagamento: "faturado" },
  { id: "4", total: 0, situacao: "a_regularizar", status_pagamento: "pendente" },
];
const pags = [{ oc_id: "1", valor: 384, comprovado: false }, { oc_id: "2", valor: 3840, comprovado: true }];
const r = resumoCustos(ocs, pags);
const eq = (a: number, b: number, m: string) => { if (Math.abs(a - b) > 0.001) throw new Error(`${m}: ${a} ≠ ${b}`); };
eq(r.total, 22768.83, "total"); eq(r.comprovado, 3840, "comprovado"); eq(r.informado, 384, "informado"); eq(r.saldo, 18544.83, "saldo");
if (r.linhas[0].status !== "pago_informado" || r.linhas[1].status !== "parcial" || r.linhas[2].status !== "faturado") throw new Error("status");
if (r.aRegularizar.length !== 1) throw new Error("a regularizar");
console.log("oc.test ok");
