import type { Row } from "@/data/types";
import { CLIMA } from "@/data/types";
import { date, maskCpfCnpj, maskPhone, money, number, pad } from "./format";

/** PDFs com identidade Técnica Engenharia (gerados no navegador, sem servidor). */
async function lib() {
  const [{ jsPDF }, auto] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { jsPDF, autoTable: auto.default };
}

const PEARL: [number, number, number] = [176, 170, 160]; // pérola escurecida p/ contraste no papel
const DARK: [number, number, number] = [12, 15, 20];

function header(doc: any, titulo: string, sub: string, empresa: Row | null) {
  const w = doc.internal.pageSize.getWidth();
  doc.setFillColor(...DARK); doc.rect(0, 0, w, 30, "F");
  doc.setFillColor(245, 245, 245);
  [0, 1, 2].forEach((i) => doc.roundedRect(14, 8 + i * 5.2, 14, 3.4, 0.4, 0.4, "F"));
  doc.setTextColor(245, 245, 245); doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text("TECNICA", 32, 13.5);
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); doc.setCharSpace(1.6); doc.text("ENGENHARIA", 32, 17.5);
  doc.setTextColor(...PEARL); doc.setFontSize(5.5); doc.text("GESTÃO DE OBRAS", 32, 21.5); doc.setCharSpace(0);
  doc.setTextColor(245, 245, 245); doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.text(titulo, w - 14, 14, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(190, 196, 205); doc.text(sub, w - 14, 20, { align: "right" });
  if (empresa) {
    const linha = [empresa.razao_social, empresa.cnpj && `CNPJ ${maskCpfCnpj(empresa.cnpj)}`, empresa.telefone && maskPhone(empresa.telefone), empresa.email].filter(Boolean).join("  •  ");
    doc.setFontSize(7); doc.text(linha, w - 14, 25, { align: "right" });
  }
  doc.setTextColor(30, 30, 30);
}

function footer(doc: any, empresa: Row | null) {
  const n = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...PEARL); doc.setLineWidth(0.4); doc.line(14, h - 14, w - 14, h - 14);
    doc.setFontSize(7.5); doc.setTextColor(110, 110, 110);
    doc.text(empresa?.rodape_documentos || "Técnica Engenharia — Planejamento • Execução • Resultados", 14, h - 9);
    const assinatura = empresa?.assinatura_visivel === false ? "" : "Desenvolvido por EFCsys • Todos os direitos reservados.";
    doc.text(`${assinatura}${assinatura ? "   " : ""}Página ${i} de ${n}`, w - 14, h - 9, { align: "right" });
  }
}

function label(doc: any, k: string, v: string, x: number, y: number, maxW = 80) {
  doc.setFontSize(7.5); doc.setTextColor(120, 120, 120); doc.text(k.toUpperCase(), x, y);
  doc.setFontSize(10); doc.setTextColor(25, 25, 25);
  const lines = doc.splitTextToSize(v || "—", maxW);
  doc.text(lines, x, y + 4.6);
  return y + 4.6 + lines.length * 4.4;
}

export async function pdfOrcamento(orc: Row, itens: Row[], empresa: Row | null) {
  const { jsPDF, autoTable } = await lib();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  header(doc, `ORÇAMENTO Nº ${pad(orc.numero)}`, `Emissão ${date(orc.data_emissao)}${orc.validade ? `  •  Válido até ${date(orc.validade)}` : ""}`, empresa);
  let y = 40;
  const c = orc.cliente ?? {};
  y = Math.max(
    label(doc, "Cliente", c.nome ?? "", 14, y, 90),
    label(doc, "Documento", c.documento ? maskCpfCnpj(c.documento) : "", 110, y, 40),
    label(doc, "Contato", [c.telefone && maskPhone(c.telefone), c.email].filter(Boolean).join(" • "), 150, y, 46),
  ) + 3;
  y = Math.max(label(doc, "Obra / Objeto", orc.obra?.nome ? `${orc.obra.nome} — ${orc.titulo}` : orc.titulo, 14, y, 120), label(doc, "Endereço", c.endereco ?? "", 140, y, 56)) + 4;

  autoTable(doc, {
    startY: y,
    head: [["#", "Serviço", "Un.", "Qtd.", "Valor unit.", "Subtotal"]],
    body: itens.map((i, n) => [n + 1, i.descricao, i.unidade, number(i.quantidade), money(i.valor_unitario), money(i.subtotal)]),
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 2.4, lineColor: [225, 225, 225] },
    headStyles: { fillColor: DARK, textColor: [245, 245, 245], fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 9, halign: "center" }, 2: { cellWidth: 14, halign: "center" }, 3: { cellWidth: 18, halign: "right" }, 4: { cellWidth: 28, halign: "right" }, 5: { cellWidth: 30, halign: "right" } },
    alternateRowStyles: { fillColor: [248, 247, 244] },
  });
  y = (doc as any).lastAutoTable.finalY + 6;
  const w = doc.internal.pageSize.getWidth();
  const linha = (k: string, v: string, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(bold ? 12 : 9.5);
    doc.text(k, w - 70, y); doc.text(v, w - 14, y, { align: "right" }); y += bold ? 7 : 5.5;
  };
  linha("Subtotal", money(orc.subtotal));
  if (Number(orc.desconto) > 0) linha("Desconto", `− ${money(orc.desconto)}`);
  doc.setDrawColor(...PEARL); doc.line(w - 70, y - 3, w - 14, y - 3); y += 2;
  linha("TOTAL", money(orc.total), true);
  doc.setFont("helvetica", "normal");
  if (orc.condicoes) { y += 4; y = label(doc, "Condições", orc.condicoes, 14, y, 180); }
  if (orc.observacoes) { y += 2; y = label(doc, "Observações", orc.observacoes, 14, y, 180); }
  y = Math.max(y + 22, 250);
  if (y < 270) {
    doc.setDrawColor(150, 150, 150); doc.line(20, y, 90, y); doc.line(120, y, 190, y);
    doc.setFontSize(8); doc.setTextColor(110, 110, 110);
    doc.text(empresa?.nome_fantasia ?? "Técnica Engenharia", 55, y + 4.5, { align: "center" });
    doc.text(c.nome ? `De acordo — ${c.nome}` : "De acordo — Cliente", 155, y + 4.5, { align: "center" });
  }
  footer(doc, empresa);
  return doc;
}

export async function pdfRdo(rdo: Row, obra: Row, empresa: Row | null, fotos: { url: string; legenda?: string }[] = []) {
  const { jsPDF, autoTable } = await lib();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  header(doc, "RELATÓRIO DIÁRIO DE OBRA", `RDO — ${date(rdo.data)}`, empresa);
  let y = 40;
  y = Math.max(label(doc, "Obra", obra.nome, 14, y, 90), label(doc, "Endereço", obra.endereco ?? "", 110, y, 86)) + 3;
  y = Math.max(
    label(doc, "Clima (manhã)", CLIMA[rdo.clima_manha as keyof typeof CLIMA] ?? "—", 14, y, 40),
    label(doc, "Clima (tarde)", CLIMA[rdo.clima_tarde as keyof typeof CLIMA] ?? "—", 60, y, 40),
    label(doc, "Efetivo", rdo.efetivo_total != null ? `${rdo.efetivo_total} pessoas` : "—", 110, y, 40),
    label(doc, "Responsável", rdo.autor?.nome ?? "", 150, y, 46),
  ) + 3;
  autoTable(doc, {
    startY: y,
    body: [
      ["Equipe", rdo.equipe || "—"],
      ["Serviços executados", rdo.servicos_executados || "—"],
      ["Ocorrências", rdo.ocorrencias || "Nenhuma ocorrência registrada."],
      ["Observações", rdo.observacoes || "Sem observações adicionais."],
    ],
    theme: "grid",
    styles: { fontSize: 9.5, cellPadding: 3, lineColor: [225, 225, 225], valign: "top" },
    columnStyles: { 0: { cellWidth: 42, fontStyle: "bold", fillColor: [246, 244, 238] } },
  });
  y = (doc as any).lastAutoTable.finalY + 8;
  const imgs = fotos.slice(0, 6);
  if (imgs.length) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("Registro fotográfico", 14, y); doc.setFont("helvetica", "normal"); y += 4;
    const cw = 58, ch = 42;
    for (let i = 0; i < imgs.length; i++) {
      const col = i % 3, row = Math.floor(i / 3);
      if (y + row * (ch + 9) + ch > 275) break;
      try {
        const data = await toDataUrl(imgs[i].url);
        doc.addImage(data, "JPEG", 14 + col * (cw + 4), y + row * (ch + 9), cw, ch, undefined, "FAST");
        if (imgs[i].legenda) { doc.setFontSize(7.5); doc.text(imgs[i].legenda!, 14 + col * (cw + 4), y + row * (ch + 9) + ch + 4); }
      } catch { /* foto indisponível: segue sem ela */ }
    }
  }
  const h = doc.internal.pageSize.getHeight();
  doc.setDrawColor(150, 150, 150); doc.line(20, h - 32, 90, h - 32); doc.line(120, h - 32, 190, h - 32);
  doc.setFontSize(8); doc.setTextColor(110, 110, 110);
  doc.text("Responsável técnico", 55, h - 27.5, { align: "center" }); doc.text("Fiscalização / Cliente", 155, h - 27.5, { align: "center" });
  footer(doc, empresa);
  return doc;
}

async function toDataUrl(url: string): Promise<string> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise((ok, err) => { img.onload = ok; img.onerror = err; img.src = url; });
  const c = document.createElement("canvas");
  const s = Math.min(1, 900 / img.width);
  c.width = img.width * s; c.height = img.height * s;
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}

/** Redimensiona fotos antes do upload (economia de dados no celular) */
export async function compressImage(file: File, max = 1920, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/heic") return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, err) => { img.onload = ok; img.onerror = err; img.src = url; });
    const s = Math.min(1, max / Math.max(img.width, img.height));
    if (s === 1 && file.size < 1.2 * 1024 * 1024) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? file), "image/jpeg", quality));
  } finally { URL.revokeObjectURL(url); }
}

export function savePdf(doc: any, name: string) {
  doc.save(name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w\-. ]+/g, "_"));
}

// ===================================================================== Ordem de compra
import { OC_PAG_LABEL, ocNumero, ocPagamentos, resumoCustos } from "./oc";

function assinaturas(doc: any, y: number, cliente: Row | null, ass: Row[] = []) {
  const h = doc.internal.pageSize.getHeight();
  if (y > h - 50) { doc.addPage(); y = 50; }
  const partes = [
    { x: 55, titulo: "TÉCNICA Engenharia", papel: "Elaboração / controle", a: ass.find((s) => s.parte === "tecnica") },
    { x: 155, titulo: cliente?.nome ?? "Cliente", papel: "Aprovação / ciência", a: ass.find((s) => s.parte === "cliente"),
      doc: cliente?.documento ? `${cliente.tipo_pessoa === "PF" ? "CPF" : "CNPJ"} ${maskCpfCnpj(cliente.documento)}` : "" },
  ];
  for (const p of partes) {
    if (p.a?.assinatura_img) { try { doc.addImage(p.a.assinatura_img, "PNG", p.x - 30, y - 19, 60, 18); } catch { /* imagem inválida: fica só o registro */ } }
    doc.setDrawColor(150, 150, 150); doc.line(p.x - 35, y, p.x + 35, y);
    doc.setFontSize(9); doc.setTextColor(30, 30, 30); doc.setFont("helvetica", "bold");
    doc.text(p.titulo, p.x, y + 5, { align: "center", maxWidth: 70 });
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(110, 110, 110);
    doc.text(p.papel, p.x, y + 9.5, { align: "center" });
    let yy = y + 13.5;
    if (p.doc) { doc.text(p.doc, p.x, yy, { align: "center" }); yy += 4; }
    if (p.a) {
      doc.setTextColor(40, 90, 60); doc.setFontSize(6.8);
      const quando = new Date(p.a.assinado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
      doc.text(doc.splitTextToSize(`Assinado eletronicamente por ${p.a.nome} em ${quando}`, 72), p.x, yy, { align: "center" });
      doc.setTextColor(140, 140, 140); doc.text(`SHA-256 ${String(p.a.documento_hash).slice(0, 32)}…`, p.x, yy + 6.5, { align: "center" });
    }
  }
  return y + 28;
}

function secao(doc: any, titulo: string, y: number) {
  const w = doc.internal.pageSize.getWidth();
  if (y > doc.internal.pageSize.getHeight() - 40) { doc.addPage(); y = 40; }
  doc.setFillColor(238, 235, 229); doc.rect(14, y - 4.5, w - 28, 7, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(30, 30, 30); doc.text(titulo.toUpperCase(), 16, y);
  doc.setFont("helvetica", "normal");
  return y + 6;
}

export async function pdfOrdemCompra(oc: Row, itens: Row[], obra: Row, cliente: Row | null, pags: Row[], empresa: Row | null, ass: Row[] = []) {
  const { jsPDF, autoTable } = await lib();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const curto = (cliente?.nome ?? obra.nome).replace(/^condom[ií]nio( do edif[ií]cio)?\s*/i, "").toUpperCase();
  header(doc, `${ocNumero(oc)} - ${curto}`, `Emissão ${date(oc.data_emissao)}`, empresa);
  let y = 40;
  doc.setFont("helvetica", "bold"); doc.setFontSize(11);
  doc.text(`ORDEM DE COMPRA - ${(cliente?.nome ?? obra.nome).toUpperCase()}`, 14, y); y += 4;
  const p = ocPagamentos(oc, pags);
  const doc_cli = cliente?.documento ? ` - ${cliente.tipo_pessoa === "PF" ? "CPF" : "CNPJ"} ${maskCpfCnpj(cliente.documento)}` : "";
  autoTable(doc, {
    startY: y, theme: "grid", head: [["IDENTIFICAÇÃO", "DADOS DA ORDEM"]],
    body: [
      ["Obra / centro de custo", obra.nome],
      ["Data de emissão", date(oc.data_emissao)],
      ["Fornecedor", oc.fornecedor_nome],
      ["CNPJ do fornecedor", oc.fornecedor_cnpj ? maskCpfCnpj(oc.fornecedor_cnpj) : "A informar"],
      ["Local de utilização", oc.local_utilizacao || [obra.endereco, obra.cidade && `${obra.cidade}/${obra.uf ?? ""}`].filter(Boolean).join(", ") || "—"],
      ["Forma de pagamento", oc.forma_pagamento || "A confirmar"],
      ["Dados de pagamento", oc.dados_pagamento || "Não informados - pagamento a confirmar"],
      ["Solicitante / data da compra", `${oc.solicitante || "A confirmar"} / ${oc.data_compra ? date(oc.data_compra) : "data a confirmar"}`],
      ...(oc.prazo_entrega ? [["Prazo de entrega", date(oc.prazo_entrega)]] : []),
      ...(oc.nf_numero ? [["Documento fiscal", oc.nf_numero]] : []),
      ["Comprador", `${cliente?.nome ?? "—"}${doc_cli}`],
    ],
    styles: { fontSize: 9, cellPadding: 2.4, lineColor: [225, 225, 225] },
    headStyles: { fillColor: DARK, textColor: [245, 245, 245] },
    columnStyles: { 0: { cellWidth: 58, fontStyle: "bold", fillColor: [246, 244, 238] } },
  });
  y = (doc as any).lastAutoTable.finalY + 5;
  autoTable(doc, {
    startY: y, theme: "grid",
    head: [["ITEM", "DESCRIÇÃO", "UN.", "QTD.", "UNITÁRIO", "TOTAL"]],
    body: itens.map((i, n) => [pad(n + 1, 2), i.descricao, i.unidade, number(i.quantidade), money(i.valor_unitario), money(i.subtotal)]),
    foot: [[{ content: "VALOR TOTAL DA ORDEM", colSpan: 5, styles: { halign: "left" } }, money(oc.total)]],
    styles: { fontSize: 9, cellPadding: 2.4, lineColor: [225, 225, 225] },
    headStyles: { fillColor: DARK, textColor: [245, 245, 245] },
    footStyles: { fillColor: [238, 235, 229], textColor: [20, 20, 20], fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 15, halign: "center" }, 2: { cellWidth: 14, halign: "center" }, 3: { cellWidth: 14, halign: "right" }, 4: { cellWidth: 28, halign: "right" }, 5: { cellWidth: 30, halign: "right" } },
  });
  y = (doc as any).lastAutoTable.finalY + 9;
  const conds = String(oc.condicoes ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  if (conds.length) {
    y = secao(doc, "Condições de fornecimento e aceite", y);
    doc.setFontSize(9); doc.setTextColor(40, 40, 40);
    for (const c of conds) { const l = doc.splitTextToSize(`•  ${c}`, 178); doc.text(l, 16, y); y += l.length * 4.4 + 1; }
    y += 4;
  }
  y = assinaturas(doc, Math.max(y + 22, 228), cliente, ass);
  // carimbo de situação do pagamento
  doc.saveGraphicsState();
  doc.setGState(new (doc as any).GState({ opacity: 0.13 }));
  doc.setTextColor(60, 60, 60); doc.setFont("helvetica", "bold"); doc.setFontSize(34);
  doc.text((p.status === "a_confirmar" ? "Pagamento a confirmar" : OC_PAG_LABEL[p.status].label.split(";")[0]).toUpperCase(), 105, 150, { align: "center", angle: 18 });
  doc.restoreGraphicsState();
  footer(doc, empresa);
  return doc;
}

// ===================================================================== Relatório de custos
export async function pdfRelatorioCustos(obra: Row, cliente: Row | null, ocs: Row[], pags: Row[], empresa: Row | null, periodo: { ini?: string; fim: string }, providencias: string[] = []) {
  const { jsPDF, autoTable } = await lib();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const r = resumoCustos(ocs, pags);
  const per = periodo.ini ? `${date(periodo.ini).slice(0, 5)} A ${date(periodo.fim)}` : `ATÉ ${date(periodo.fim)}`;
  header(doc, "RELATÓRIO DE CUSTOS", per, empresa);
  let y = 40;
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.text((cliente?.nome ?? obra.nome).toUpperCase(), 14, y);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(70, 70, 70);
  const linhas = [
    cliente?.documento ? `${cliente.tipo_pessoa === "PF" ? "CPF" : "CNPJ"} ${maskCpfCnpj(cliente.documento)}` : "",
    [obra.endereco, obra.cidade && `${obra.cidade}/${obra.uf ?? ""}`].filter(Boolean).join(", "),
    `Obra: ${obra.nome}`, "Gestão da obra: Técnica Engenharia", "",
    `Consolidação das compras e locações informadas até ${date(periodo.fim)}. Controle acumulado, incluindo compras anteriores ao período. Valores sem documentação completa permanecem identificados como pendências.`,
  ].filter((l, i) => l || i === 4);
  for (const l of linhas) { const t = doc.splitTextToSize(l, 182); doc.text(t, 14, y += 5); y += (t.length - 1) * 4.4; }
  y += 6;
  doc.setTextColor(30, 30, 30);
  const nums = r.linhas.map((l) => l.o.numero).filter(Boolean).sort((a, b) => a - b);
  autoTable(doc, {
    startY: y, theme: "grid", head: [["RESUMO GERAL", "VALOR"]],
    body: [
      [`Total das OCs${nums.length ? ` ${pad(nums[0], 3)} a ${pad(nums[nums.length - 1], 3)}` : ""} (1)`, money(r.total)],
      ["Pagamentos comprovados", money(r.comprovado)],
      ["Pagamento informado, sem comprovante", money(r.informado)],
      ["Saldo das OCs sem pagamento confirmado (2)", money(r.saldo)],
      [{ content: "Total conhecido", styles: { fontStyle: "bold" } }, { content: money(r.total), styles: { fontStyle: "bold" } }],
    ],
    styles: { fontSize: 9.5, cellPadding: 2.6, lineColor: [225, 225, 225] },
    headStyles: { fillColor: DARK, textColor: [245, 245, 245] }, columnStyles: { 1: { halign: "right", cellWidth: 45 } },
  });
  y = (doc as any).lastAutoTable.finalY + 4;
  doc.setFontSize(7.5); doc.setTextColor(100, 100, 100);
  const nota = doc.splitTextToSize("(1) Inclui OCs em preparação. (2) Não equivale integralmente a dívida vencida. Exclui valores informados como pagos sem comprovante." + (r.aRegularizar.length ? " Compras a regularizar sem valor informado não integram os totais." : ""), 182);
  doc.text(nota, 14, y + 2); y += nota.length * 3.6 + 6;

  autoTable(doc, {
    startY: y, theme: "grid", head: [["OC", "FORNECEDOR / OBJETO", "TOTAL (R$)", "SITUAÇÃO"]],
    body: r.linhas.sort((a, b) => (a.o.numero ?? 0) - (b.o.numero ?? 0)).map((l) => [
      pad(l.o.numero ?? 0, 3), `${l.o.fornecedor_nome} - ${l.o.objeto}`, money(l.o.total).replace(/^R\$\s*/, ""),
      OC_PAG_LABEL[l.status].label + (l.o.situacao === "rascunho" ? "; OC em preparação" : ""),
    ]),
    styles: { fontSize: 8.8, cellPadding: 2.3, lineColor: [225, 225, 225] },
    headStyles: { fillColor: DARK, textColor: [245, 245, 245] },
    columnStyles: { 0: { cellWidth: 13 }, 2: { halign: "right", cellWidth: 28 }, 3: { cellWidth: 46 } },
  });
  y = (doc as any).lastAutoTable.finalY + 10;

  const pagos = pags.filter((p) => r.linhas.some((l) => l.o.id === p.oc_id)).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  if (pagos.length) {
    y = secao(doc, "Pagamentos e condições comerciais", y);
    autoTable(doc, {
      startY: y, theme: "grid", head: [["OC", "DATA", "VALOR", "SITUAÇÃO / OBSERVAÇÃO"]],
      body: pagos.map((p) => {
        const o = r.linhas.find((l) => l.o.id === p.oc_id)!;
        return [pad(o.o.numero ?? 0, 3), date(p.data), money(p.valor),
          [p.comprovado ? (p.enviado_por_cliente ? "Comprovado (comprovante enviado pelo cliente)" : "Comprovado") : "Informado, sem comprovante", o.saldo > 0 ? `Saldo ${money(o.saldo)}` : "Quitado", p.recebedor && `Recebedor: ${p.recebedor}`, p.observacao].filter(Boolean).join(". ") + "."];
      }),
      styles: { fontSize: 8.6, cellPadding: 2.3, lineColor: [225, 225, 225] },
      headStyles: { fillColor: [60, 60, 66], textColor: [245, 245, 245] }, columnStyles: { 0: { cellWidth: 13 }, 1: { cellWidth: 22 }, 2: { cellWidth: 28, halign: "right" } },
    });
    y = (doc as any).lastAutoTable.finalY + 6;
  }
  const notas = r.linhas.filter((l) => l.o.observacoes);
  if (notas.length) {
    doc.setFontSize(8.8); doc.setTextColor(40, 40, 40);
    for (const l of notas) {
      const t = doc.splitTextToSize(`${ocNumero(l.o).replace(/\/\d+$/, "")}: ${l.o.observacoes}`, 182);
      if (y + t.length * 4.2 > 270) { doc.addPage(); y = 40; }
      doc.text(t, 14, y); y += t.length * 4.2 + 2.5;
    }
    y += 4;
  }
  if (r.aRegularizar.length) {
    y = secao(doc, "Compras e locações a regularizar", y);
    autoTable(doc, {
      startY: y, theme: "grid", head: [["Nº / MATERIAL OU SERVIÇO", "FORNECEDOR", "INFORMAÇÕES / PENDÊNCIAS"]],
      body: r.aRegularizar.map((o, i) => [`${pad(i + 1, 2)}. ${o.objeto}`, `${o.fornecedor_nome}${o.fornecedor_cnpj ? `\nCNPJ ${maskCpfCnpj(o.fornecedor_cnpj)}` : ""}`, o.observacoes || "Data, valor, documento da compra e pagamento."]),
      styles: { fontSize: 8.6, cellPadding: 2.3, lineColor: [225, 225, 225] },
      headStyles: { fillColor: [60, 60, 66], textColor: [245, 245, 245] },
    });
    y = (doc as any).lastAutoTable.finalY + 4;
    doc.setFontSize(8); doc.setTextColor(90, 90, 90);
    doc.text(doc.splitTextToSize(`Restam ${r.aRegularizar.length} compra(s) e locação(ões) a regularizar. Valores ainda não informados não são considerados zero e não integram os totais.`, 182), 14, y + 2);
    y += 12;
  }
  if (providencias.length) {
    y = secao(doc, "Conferência documental e providências", y);
    doc.setFontSize(8.8); doc.setTextColor(40, 40, 40);
    providencias.forEach((p, i) => {
      const t = doc.splitTextToSize(`${i + 1}. ${p}`, 180);
      if (y + t.length * 4.2 > 268) { doc.addPage(); y = 40; doc.setFontSize(8.8); doc.setTextColor(40, 40, 40); }
      doc.text(t, 16, y); y += t.length * 4.2 + 1.5;
    });
    y += 4;
  }
  y = secao(doc, "Assinaturas", y + 4);
  assinaturas(doc, y + 24, cliente);
  footer(doc, empresa);
  return doc;
}
