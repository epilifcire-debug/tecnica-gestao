// Autoteste: npm run test:comprovante
import { lerTextoComprovante as ler } from "./comprovante";
const casos: [string, string, number | null, string | null][] = [
  ["Pix estilo Nubank", "Comprovante de transferência\n13 DEZ 2026 - 14:32:10\nValor\nR$ 590,00\nTipo de transferência\nPix\nDestino\nO BLOCO MATERIAL DE CONSTRUCAO", 590, "2026-12-13"],
  ["Pix estilo Itaú", "comprovante de pagamento Pix\nvalor: R$ 1.320,00\ndata da transferência: 12/12/2026\nrecebedor: Macarrão Entulhos\nTarifa R$ 0,00", 1320, "2026-12-12"],
  ["Boleto pago", "Comprovante de pagamento de boleto\nData de vencimento 20/12/2026\nData do pagamento 11/12/2026\nValor do documento R$ 14.704,83\nValor pago R$ 14.704,83\nDesconto R$ 0,00", 14704.83, "2026-12-11"],
  ["Sem rótulo, valor repetido", "Comprovante\nR$ 89,60\nPara Imprima\n05/12/2026\nTotal R$ 89,60", 89.6, "2026-12-05"],
  ["Saldo antes do valor", "Saldo disponível R$ 10.000,00\nValor transferido R$ 250,00\nRealizado em 13 de dezembro de 2026", 250, "2026-12-13"],
  ["Sem nada", "foto escaneada", null, null],
];
let falhas = 0;
for (const [nome, txt, v, d] of casos) {
  const r = ler(txt);
  const ok = r.valor === v && r.data === d;
  if (!ok) { falhas++; console.log(`FALHOU ${nome}:`, r, "esperado", { valor: v, data: d }); }
}
if (falhas) throw new Error(`${falhas} caso(s) falharam`);
console.log("comprovante.test ok");
