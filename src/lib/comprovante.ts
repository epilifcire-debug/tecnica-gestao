/** Leitura gratuita do comprovante em PDF do banco: extrai valor e data do texto do arquivo (sem IA). */

const MESES: Record<string, string> = { jan: "01", fev: "02", mar: "03", abr: "04", mai: "05", jun: "06", jul: "07", ago: "08", set: "09", out: "10", nov: "11", dez: "12" };

export type Leitura = { valor: number | null; data: string | null };

/** Recebe o texto do PDF e acha valor (R$) e data (yyyy-mm-dd). Prefere o que aparece junto de "valor"/"data". */
export function lerTextoComprovante(texto: string): Leitura {
  const linhas = texto.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const reValor = /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/g;
  const num = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));
  const valoresDa = (l: string) => [...l.matchAll(reValor)].map((m) => num(m[1]));

  let valor: number | null = null;
  for (const [i, l] of linhas.entries()) {
    if (!/valor|total|pago|transferid|quantia/i.test(l) || /tarifa|saldo|limite|juros|multa|desconto/i.test(l)) continue;
    const v = valoresDa(l)[0] ?? valoresDa(linhas[i + 1] ?? "")[0];
    if (v) { valor = v; break; }
  }
  if (valor === null) {
    // sem rótulo: o valor que mais se repete (comprovante costuma repetir o valor pago)
    const todos = linhas.flatMap(valoresDa).filter((v) => v > 0);
    const freq = new Map<number, number>();
    todos.forEach((v) => freq.set(v, (freq.get(v) ?? 0) + 1));
    valor = [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  const datasDa = (l: string) => {
    const out: string[] = [];
    for (const m of l.matchAll(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g)) out.push(`${m[3]}-${m[2]}-${m[1]}`);
    for (const m of l.matchAll(/\b(\d{1,2})(?:\s+de)?\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?(?:\s+de)?\s+(\d{4})\b/gi))
      out.push(`${m[3]}-${MESES[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`);
    return out.filter((d) => !Number.isNaN(Date.parse(d)));
  };
  let data: string | null = null;
  for (const [i, l] of linhas.entries()) {
    if (!/data|pago em|realizad|efetuad|transfer|pagamento em|em:/i.test(l) || /vencimento|validade|nascimento/i.test(l)) continue;
    const d = datasDa(l)[0] ?? datasDa(linhas[i + 1] ?? "")[0];
    if (d) { data = d; break; }
  }
  data ??= linhas.flatMap(datasDa)[0] ?? null;
  return { valor, data };
}

/** Extrai o texto de um PDF no navegador (pdf.js carregado só quando precisa). */
export async function textoDoPdf(arquivo: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) });
  const doc = await task.promise;
  const paginas: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 3); p++) {
    const c = await (await doc.getPage(p)).getTextContent();
    paginas.push(c.items.map((it: any) => (it.str ?? "") + (it.hasEOL ? "\n" : " ")).join(""));
  }
  await task.destroy();
  return paginas.join("\n");
}

/** null quando não é PDF ou o PDF não tem texto (foto/scan): o cliente digita como antes. */
export async function lerComprovante(arquivo: File): Promise<Leitura | null> {
  if (arquivo.type !== "application/pdf" && !/\.pdf$/i.test(arquivo.name)) return null;
  const texto = await textoDoPdf(arquivo);
  if (texto.replace(/\s/g, "").length < 20) return null;
  const r = lerTextoComprovante(texto);
  return r.valor || r.data ? r : null;
}
