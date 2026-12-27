import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Clock3, FileDown, FileSpreadsheet, PenLine, Plus, Receipt, ShieldCheck, Trash2, Undo2, Upload } from "lucide-react";
import { api } from "@/data/api";
import type { Obra, Row } from "@/data/types";
import { useAuth } from "@/auth/AuthProvider";
import { isGestor } from "@/auth/permissions";
import { useList, useSave } from "@/lib/hooks";
import { friendlyError, UserError } from "@/lib/errors";
import { date, maskCpfCnpj, money, today } from "@/lib/format";
import { lerComprovante, type Leitura } from "@/lib/comprovante";
import { OC_PAG_LABEL, OC_SITUACAO, ocNumero, ocPagamentos, resumoCustos } from "@/lib/oc";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Layout";
import { Badge, Skeleton } from "@/components/ui/Feedback";
import { Carregando, EmptyState, ErrorState, ListSkeleton } from "@/components/ui/States";
import { Modal, useConfirm } from "@/components/ui/Modal";
import { Field, Input, Select, Switch, Textarea } from "@/components/ui/Form";
import { openFile } from "./DocsTab";
import { SolicitacoesMaterial } from "./SolicitacoesMaterial";

const TABELAS = ["ordens_compra", "oc_itens", "oc_pagamentos", "oc_assinaturas"];

/** Dados das OCs de uma obra (a RLS já entrega só o que o perfil pode ver). */
function useCompras(obraId: string) {
  const ocs = useList<Row>("ordens_compra", { eq: { obra_id: obraId }, order: [{ col: "numero" }, { col: "created_at" }] });
  const ids = (ocs.data ?? []).map((o) => o.id);
  const on = ids.length > 0;
  const pags = useList<Row>("oc_pagamentos", { in: { oc_id: ids }, order: [{ col: "data" }] }, on);
  const ass = useList<Row>("oc_assinaturas", { in: { oc_id: ids } }, on);
  return { ocs, pags: on ? pags.data ?? [] : [], ass: on ? ass.data ?? [] : [] };
}

async function dadosPdf(obra: Obra) {
  const [{ pdfOrdemCompra, pdfRelatorioCustos, savePdf }, cfg, cli] = await Promise.all([
    import("@/lib/pdf"), api().list<Row>("empresa_config", { limit: 1 }), obra.cliente_id ? api().get<Row>("clientes", obra.cliente_id) : null,
  ]);
  return { pdfOrdemCompra, pdfRelatorioCustos, savePdf, empresa: cfg[0] ?? null, cliente: cli };
}

export async function baixarOcPdf(obra: Obra, oc: Row, pags: Row[], ass: Row[]) {
  try {
    const [d, itens] = await Promise.all([dadosPdf(obra), api().list<Row>("oc_itens", { eq: { oc_id: oc.id }, order: [{ col: "ordem" }] })]);
    d.savePdf(await d.pdfOrdemCompra(oc, itens, obra, d.cliente, pags, d.empresa, ass.filter((a) => a.oc_id === oc.id)), `${ocNumero(oc).replace("/", "-")} - ${oc.fornecedor_nome}.pdf`);
  } catch (e) { toast.error(friendlyError(e, "Não foi possível gerar o PDF.")); }
}

/** Providências automáticas do relatório, a partir do que falta em cada OC. */
function providencias(ocs: Row[], pags: Row[], ass: Row[]) {
  const out: string[] = [];
  for (const o of ocs.filter((x) => x.situacao === "emitida" || x.situacao === "rascunho")) {
    const p = ocPagamentos(o, pags);
    const f: string[] = [];
    if (!o.fornecedor_cnpj) f.push("informar o CNPJ do fornecedor");
    if (p.informado > 0) f.push(`anexar o comprovante do pagamento informado (${money(p.informado)})`);
    if (p.saldo > 0 && o.situacao === "emitida") f.push(`cliente pagar ${money(p.saldo)} e anexar o comprovante no app`);
    if (o.situacao === "rascunho") f.push("concluir e emitir a OC");
    else if (!ass.some((a) => a.oc_id === o.id && a.parte === "cliente")) f.push("colher a assinatura do cliente");
    if (f.length) out.push(`${ocNumero(o).replace(/\/\d+$/, "")} (${o.fornecedor_nome}): ${f.join("; ")}.`);
  }
  return out;
}

// ====================================================================== aba da obra
export function ComprasTab({ obra, portal = false }: { obra: Obra; portal?: boolean }) {
  const { role } = useAuth();
  const gestor = isGestor(role);
  const { ocs, pags, ass } = useCompras(obra.id);
  const [aberta, setAberta] = useState<Row | "nova" | null>(null);
  const [gerando, setGerando] = useState(false);
  const lista = ocs.data ?? [];
  const r = useMemo(() => resumoCustos(lista, pags), [lista, pags]);

  if (ocs.isLoading) return (
    <Carregando label="Carregando ordens de compra…">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="card p-4"><Skeleton className="h-3 w-24" /><Skeleton className="mt-2.5 h-6 w-28" /></div>)}</div>
      <div className="card mt-4 p-4"><ListSkeleton rows={4} /></div>
    </Carregando>
  );
  if (ocs.isError) return <ErrorState error={ocs.error} onRetry={() => ocs.refetch()} />;

  const relatorio = async () => {
    setGerando(true);
    try {
      const d = await dadosPdf(obra);
      const datas = lista.map((o) => o.data_emissao).filter(Boolean).sort();
      d.savePdf(await d.pdfRelatorioCustos(obra, d.cliente, lista, pags, d.empresa, { ini: datas[0], fim: today() }, providencias(lista, pags, ass)),
        `Relatorio de Custos - ${obra.nome} - ${date(today()).replace(/\//g, "-")}.pdf`);
    } catch (e) { toast.error(friendlyError(e, "Não foi possível gerar o relatório.")); } finally { setGerando(false); }
  };

  const pendentesCliente = lista.filter((o) => o.situacao === "emitida" && !ass.some((a) => a.oc_id === o.id && a.parte === "cliente")).length;
  const aPagar = lista.filter((o) => o.situacao === "emitida" && ocPagamentos(o, pags).saldo > 0).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Total das OCs", r.total], ["Pagamentos comprovados", r.comprovado], ["Pago informado, sem comprovante", r.informado], ["Saldo sem pagamento confirmado", r.saldo]].map(([k, v]) => (
          <div key={k as string} className="card p-4"><p className="text-[12px] text-muted">{k}</p><p className="mt-1 text-lg font-semibold tabular-nums">{money(v as number)}</p></div>
        ))}
      </div>

      {!portal && <SolicitacoesMaterial obraId={obra.id} gestor={gestor} />}

      {portal && pendentesCliente > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-pearl/40 bg-pearl/10 p-4 text-sm">
          <PenLine className="h-5 w-5 shrink-0 text-pearl-soft" />
          <span>{pendentesCliente === 1 ? "1 ordem de compra aguarda" : `${pendentesCliente} ordens de compra aguardam`} a sua assinatura.</span>
        </div>
      )}
      {portal && aPagar > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 text-sm">
          <Receipt className="h-5 w-5 shrink-0 text-muted" />
          <span>{aPagar === 1 ? "1 ordem de compra tem saldo a pagar." : `${aPagar} ordens de compra têm saldo a pagar.`} Depois de pagar, baixe o comprovante em PDF no app do banco, abra a OC e use <b>Anexar comprovante</b>.</span>
        </div>
      )}

      <Card title="Ordens de compra" icon={<ShieldCheck className="h-4 w-4" />}
        action={<div className="flex gap-2">
          {gestor && <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={gerando} onClick={relatorio}>Relatório de custos</Button>}
          {gestor && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setAberta("nova")}>Nova OC</Button>}
        </div>}>
        <p className="-mt-1 mb-3 text-[12.5px] text-muted">Ambiente restrito: só a administração da Técnica e o cliente desta obra veem e assinam as OCs.</p>
        {!lista.length ? <EmptyState title={portal ? "Nenhuma ordem de compra emitida ainda." : "Nenhuma OC nesta obra."} text={gestor ? "Lance a primeira ordem de compra para controlar custos e colher a assinatura do cliente." : undefined} /> : (
          <ul className="divide-y divide-line/50">
            {lista.map((o) => {
              const p = ocPagamentos(o, pags);
              const minhas = ass.filter((a) => a.oc_id === o.id);
              return (
                <li key={o.id}>
                  <button onClick={() => setAberta(o)} className="flex w-full flex-wrap items-center gap-3 py-3 text-left hover:bg-surface-2/40 sm:flex-nowrap">
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-medium tracking-wide text-pearl">{ocNumero(o)}{o.situacao !== "emitida" && <span className="ml-2 text-muted">· {OC_SITUACAO[o.situacao as keyof typeof OC_SITUACAO].label}</span>}</p>
                      <p className="truncate font-medium">{o.fornecedor_nome} — {o.objeto}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Badge tone={OC_PAG_LABEL[p.status].tone}>{OC_PAG_LABEL[p.status].label}</Badge>
                        {o.situacao === "emitida" && (["tecnica", "cliente"] as const).map((parte) => {
                          const ok = minhas.some((a) => a.parte === parte);
                          return <Badge key={parte} tone={ok ? "ok" : "muted"}>{ok ? <CheckCircle2 className="mr-1 inline h-3 w-3" /> : <Clock3 className="mr-1 inline h-3 w-3" />}{parte === "tecnica" ? "Técnica" : "Cliente"}</Badge>;
                        })}
                      </div>
                    </div>
                    <p className="font-semibold tabular-nums">{o.situacao === "a_regularizar" && !Number(o.total) ? "a informar" : money(o.total)}</p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {aberta && <OcModal obra={obra} oc={aberta === "nova" ? null : lista.find((x) => x.id === aberta.id) ?? aberta} pags={pags} ass={ass} onClose={() => setAberta(null)} onCreated={(o) => setAberta(o)} />}
    </div>
  );
}

// ====================================================================== OC (ver / editar / assinar)
type Item = { id?: string; codigo: string; descricao: string; unidade: string; quantidade: string; valor_unitario: string; a_cotar: boolean };
const vazio = (): Item => ({ codigo: "", descricao: "", unidade: "un.", quantidade: "1", valor_unitario: "", a_cotar: false });
/** Unidades fixas: evita "m3", "M³", "metro cubico" para a mesma coisa. */
const UNIDADES = ["un.", "pç", "par", "jogo", "kit", "cx", "pct", "saco", "lata", "galão", "balde", "rolo", "barra", "tubo",
  "m", "m²", "m³", "kg", "t", "L", "milheiro", "cento", "h", "diária", "mês", "verba"];
const optsUnidade = (atual: string) => (UNIDADES.includes(atual) || !atual ? UNIDADES : [atual, ...UNIDADES]).map((u) => ({ value: u, label: u }));
/** Exemplo preenchido: mostra como cadastrar uma OC (substitua pelos dados reais). */
const EXEMPLO = {
  f: { fornecedor_nome: "Casa do Construtor Ltda", fornecedor_cnpj: "11222333000181", objeto: "cimento, areia e tinta para a fachada",
    solicitante: "Técnica Engenharia", forma_pagamento: "Pix - à vista", dados_pagamento: "Chave Pix: CNPJ do fornecedor",
    prazo_entrega_obs: "Estoque imediato / a confirmar", referencia: "Orçamento nº 0001", fornecedor_contato: "(79) 0000-0000 | Vendas",
    observacoes: "Entrega combinada para a manhã; conferir lote da tinta." },
  itens: [
    { codigo: "1001", descricao: "Cimento CP II 50 kg", unidade: "saco", quantidade: "20", valor_unitario: "38,90", a_cotar: false },
    { codigo: "1002", descricao: "Areia média lavada", unidade: "m³", quantidade: "3", valor_unitario: "120,00", a_cotar: false },
    { codigo: "", descricao: "Tinta acrílica fosca branca 18 L", unidade: "lata", quantidade: "2", valor_unitario: "", a_cotar: true },
  ] as Item[],
};
const num = (v: string) => Number(String(v).replace(/\./g, "").replace(",", ".")) || 0;
const br = (v: unknown) => (v == null || v === "" ? "" : String(v).replace(".", ","));

function OcModal({ obra, oc, pags, ass, onClose, onCreated }: { obra: Obra; oc: Row | null; pags: Row[]; ass: Row[]; onClose: () => void; onCreated: (o: Row) => void }) {
  const { role, profile } = useAuth();
  const gestor = isGestor(role);
  const confirm = useConfirm();
  const minhas = oc ? ass.filter((a) => a.oc_id === oc.id) : [];
  const travada = minhas.length > 0;
  const podeEditar = gestor && !travada;
  const minhaParte = gestor ? "tecnica" : role === "cliente" ? "cliente" : null;
  const jaAssinei = minhas.some((a) => a.parte === minhaParte);

  const [f, setF] = useState<Row>(() => oc ?? {
    obra_id: obra.id, situacao: "emitida", data_emissao: today(), status_pagamento: "a_confirmar", solicitante: "Técnica Engenharia",
    local_utilizacao: [obra.endereco, obra.cidade && `${obra.cidade}/${obra.uf ?? ""}`].filter(Boolean).join(", "),
  });
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const [itens, setItens] = useState<Item[]>([vazio()]);
  const [removidos, setRemovidos] = useState<string[]>([]);
  const [assinando, setAssinando] = useState(false);
  const [pagando, setPagando] = useState(false);
  const itensQ = useList<Row>("oc_itens", { eq: { oc_id: oc?.id }, order: [{ col: "ordem" }] }, !!oc);
  useEffect(() => {
    if (itensQ.data) setItens(itensQ.data.length ? itensQ.data.map((i) => ({ id: i.id, codigo: i.codigo ?? "", descricao: i.descricao, unidade: i.unidade, quantidade: br(i.quantidade), valor_unitario: br(i.valor_unitario), a_cotar: !!i.a_cotar })) : [vazio()]);
  }, [itensQ.data]);
  const total = itens.reduce((a, i) => a + (i.a_cotar ? 0 : Math.round(num(i.quantidade) * num(i.valor_unitario) * 100) / 100), 0);
  const meusPags = oc ? pags.filter((p) => p.oc_id === oc.id) : [];
  const p = oc ? ocPagamentos(oc, pags) : null;

  const salvar = useSave(async () => {
    if (String(f.fornecedor_nome ?? "").trim().length < 2) throw new UserError("Informe o fornecedor.");
    if (!String(f.objeto ?? "").trim()) throw new UserError("Informe o objeto da compra (resumo).");
    const validos = itens.filter((i) => i.descricao.trim());
    if (f.situacao === "emitida" && (!validos.length || validos.some((i) => num(i.quantidade) <= 0))) throw new UserError("Uma OC emitida precisa de itens com quantidade.");
    const base = ["fornecedor_nome", "objeto", "data_emissao", "data_compra", "solicitante", "forma_pagamento", "dados_pagamento", "local_utilizacao",
      "prazo_entrega", "prazo_entrega_obs", "referencia", "fornecedor_contato", "recebido_em", "status_pagamento", "nf_numero", "condicoes", "observacoes", "situacao"];
    const row: Row = Object.fromEntries(base.map((k) => [k, f[k] === "" ? null : f[k] ?? null]));
    row.fornecedor_cnpj = String(f.fornecedor_cnpj ?? "").replace(/\D/g, "") || null;
    if (travada) for (const k of ["fornecedor_nome", "fornecedor_cnpj", "objeto", "data_emissao", "forma_pagamento", "dados_pagamento", "local_utilizacao", "condicoes", "situacao", "referencia", "fornecedor_contato", "prazo_entrega_obs"]) delete row[k];
    const salvo = oc ? await api().update<Row>("ordens_compra", oc.id, row) : await api().insert<Row>("ordens_compra", { ...row, obra_id: obra.id });
    if (!travada) {
      for (const id of removidos) await api().remove("oc_itens", id);
      for (const [k, i] of validos.entries()) {
        const it = { codigo: i.codigo.trim() || null, descricao: i.descricao.trim(), unidade: i.unidade || "un.", quantidade: num(i.quantidade), valor_unitario: i.a_cotar ? 0 : num(i.valor_unitario), a_cotar: i.a_cotar, ordem: k };
        if (i.id) await api().update("oc_itens", i.id, it); else await api().insert("oc_itens", { ...it, oc_id: salvo.id });
      }
    }
    return salvo;
  }, { invalidate: TABELAS, success: oc ? "OC atualizada." : "OC criada.", onDone: (r) => { setRemovidos([]); if (!oc) onCreated(r); } });

  const revogar = useSave(() => api().rpc("revogar_assinaturas_oc", { p_oc: oc!.id }), { invalidate: TABELAS, success: "Assinaturas revogadas. A OC pode ser corrigida." });
  const excluir = useSave(() => api().remove("ordens_compra", oc!.id), { invalidate: TABELAS, success: "OC excluída.", onDone: onClose });
  const tirarPag = useSave((id: string) => api().remove("oc_pagamentos", id), { invalidate: TABELAS, success: "Pagamento removido." });

  const ro = !podeEditar;
  return (
    <Modal open onClose={onClose} size="lg" busy={salvar.isPending} title={oc ? `${ocNumero(oc)} — ${oc.fornecedor_nome}` : "Nova ordem de compra"}
      footer={<div className="flex w-full flex-wrap items-center gap-2">
        {oc && <Button variant="secondary" size="sm" icon={<FileDown className="h-4 w-4" />} onClick={() => baixarOcPdf(obra, oc, pags, ass)}>PDF</Button>}
        {gestor && oc && !travada && <Button variant="ghost" size="sm" icon={<Trash2 className="h-4 w-4" />} onClick={async () => { if (await confirm({ title: `Excluir ${ocNumero(oc)}?`, text: "Itens e pagamentos desta OC também serão excluídos.", confirm: "Excluir OC", danger: true })) excluir.mutate(undefined); }}>Excluir</Button>}
        <div className="ml-auto flex gap-2">
          {oc?.situacao === "emitida" && minhaParte && !jaAssinei && <Button variant="outline-pearl" icon={<PenLine className="h-4 w-4" />} onClick={() => setAssinando(true)}>Assinar OC</Button>}
          {gestor && <Button loading={salvar.isPending} onClick={() => salvar.mutate(undefined)}>{oc ? "Salvar" : "Criar OC"}</Button>}
        </div>
      </div>}>
      <div className="space-y-5">
        {travada && gestor && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ok/40 bg-ok/10 p-3 text-[13px]">
            <ShieldCheck className="h-4 w-4 text-ok" /><span className="flex-1">OC assinada: fornecedor, itens e condições estão travados. Status, NF e recebimento continuam editáveis.</span>
            <Button size="sm" variant="ghost" icon={<Undo2 className="h-4 w-4" />} onClick={async () => { if (await confirm({ title: "Revogar as assinaturas?", text: "As duas partes precisarão assinar de novo depois da correção. A revogação fica registrada na auditoria.", confirm: "Revogar", danger: true })) revogar.mutate(undefined); }}>Revogar para corrigir</Button>
          </div>
        )}

        {!oc && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line/70 bg-surface-2/40 p-3 text-[13px]">
            <span className="flex-1 text-muted">Primeira vez? Veja uma OC preenchida de exemplo e depois troque pelos dados reais.</span>
            <Button size="sm" variant="ghost" onClick={() => { setF((x) => ({ ...x, ...EXEMPLO.f })); setItens(EXEMPLO.itens.map((i) => ({ ...i }))); }}>Preencher com exemplo</Button>
          </div>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="Fornecedor" required hint="Razão social ou nome da loja."><Input value={f.fornecedor_nome ?? ""} onChange={set("fornecedor_nome")} placeholder="Ex.: Casa do Construtor Ltda" disabled={ro} /></Field>
          <Field label="CNPJ do fornecedor" hint="Sai no PDF e na nota fiscal."><Input value={f.fornecedor_cnpj ? maskCpfCnpj(f.fornecedor_cnpj) : ""} onChange={set("fornecedor_cnpj")} placeholder="00.000.000/0000-00" inputMode="numeric" disabled={ro} /></Field>
          <Field label="Objeto (resumo)" required className="sm:col-span-2" hint="Uma linha com o que está sendo comprado. Aparece na lista e no relatório."><Input value={f.objeto ?? ""} onChange={set("objeto")} placeholder="Ex.: cimento, areia e tinta para a fachada" disabled={ro} /></Field>
          <Field label="Situação"><Select value={f.situacao} onChange={set("situacao")} disabled={ro} options={Object.entries(OC_SITUACAO).map(([v, x]) => ({ value: v, label: x.label }))} /></Field>
          <Field label="Data de emissão"><Input type="date" value={f.data_emissao ?? ""} onChange={set("data_emissao")} disabled={ro} /></Field>
          <Field label="Solicitante"><Input value={f.solicitante ?? ""} onChange={set("solicitante")} placeholder="Quem pediu a compra" disabled={!gestor} /></Field>
          <Field label="Data da compra"><Input type="date" value={f.data_compra ?? ""} onChange={set("data_compra")} disabled={!gestor} /></Field>
          <Field label="Forma de pagamento"><Input value={f.forma_pagamento ?? ""} onChange={set("forma_pagamento")} placeholder="Pix, boleto, cartão…" disabled={ro} /></Field>
          <Field label="Dados de pagamento"><Input value={f.dados_pagamento ?? ""} onChange={set("dados_pagamento")} placeholder="Chave Pix, banco…" disabled={ro} /></Field>
          <Field label="Prazo de entrega"><Input value={f.prazo_entrega_obs ?? ""} onChange={set("prazo_entrega_obs")} placeholder="Ex.: estoque imediato / a confirmar" disabled={ro} /></Field>
          <Field label="Contato do fornecedor"><Input value={f.fornecedor_contato ?? ""} onChange={set("fornecedor_contato")} placeholder="Telefone | nome do vendedor" disabled={ro} /></Field>
          <Field label="Referência" className="sm:col-span-2" hint="Orçamento do fornecedor que deu os preços. Sai no PDF e nas condições."><Input value={f.referencia ?? ""} onChange={set("referencia")} placeholder="Ex.: Orçamento nº 123 de 17/08/2026" disabled={ro} /></Field>
          <Field label="Local de entrega" className="sm:col-span-2"><Input value={f.local_utilizacao ?? ""} onChange={set("local_utilizacao")} disabled={ro} /></Field>
          {gestor && <>
            <Field label="Status do pagamento" hint="Usado enquanto não há pagamento lançado."><Select value={f.status_pagamento} onChange={set("status_pagamento")} options={[{ value: "a_confirmar", label: "A confirmar" }, { value: "pendente", label: "Pagamento pendente" }, { value: "faturado", label: "Faturado" }]} /></Field>
            <Field label="Nota fiscal"><Input value={f.nf_numero ?? ""} onChange={set("nf_numero")} placeholder="NF-e nº" /></Field>
          </>}
        </section>

        <section>
          <h3 className="mb-2 text-sm font-semibold">Itens</h3>
          <div className="mb-1 hidden grid-cols-[1fr_100px_80px_110px_36px] gap-2 px-1 text-[11.5px] text-muted sm:grid"><span>Descrição do material ou serviço</span><span>Unidade</span><span>Qtd.</span><span>Valor unit. (R$)</span><span /></div>
          <div className="space-y-2">
            {itens.map((i, k) => (
              <div key={i.id ?? k} className="grid grid-cols-[1fr_100px] gap-2 rounded-xl border border-line/60 p-2 sm:grid-cols-[1fr_100px_80px_110px_36px] sm:border-0 sm:p-0">
                <Input aria-label="Descrição" placeholder="Ex.: Cimento CP II 50 kg" value={i.descricao} disabled={ro} onChange={(e) => setItens((l) => l.map((x, j) => (j === k ? { ...x, descricao: e.target.value } : x)))} />
                <Select aria-label="Unidade" value={i.unidade} disabled={ro} options={optsUnidade(i.unidade)} onChange={(e) => setItens((l) => l.map((x, j) => (j === k ? { ...x, unidade: e.target.value } : x)))} />
                <label className="grid gap-1"><span className="text-[11px] text-muted sm:hidden">Qtd.</span>
                  <Input aria-label="Quantidade" inputMode="decimal" placeholder="Qtd." value={i.quantidade} disabled={ro} onChange={(e) => setItens((l) => l.map((x, j) => (j === k ? { ...x, quantidade: e.target.value } : x)))} />
                </label>
                <label className="grid gap-1"><span className="text-[11px] text-muted sm:hidden">Valor unit. (R$)</span>
                  <Input aria-label="Valor unitário" inputMode="decimal" placeholder="R$ unit." value={i.valor_unitario} disabled={ro} onChange={(e) => setItens((l) => l.map((x, j) => (j === k ? { ...x, valor_unitario: e.target.value } : x)))} />
                </label>
                {!ro && <button aria-label="Remover item" className="grid h-11 w-9 place-items-center text-muted hover:text-bad" onClick={() => { if (i.id) setRemovidos((r) => [...r, i.id!]); setItens((l) => (l.length > 1 ? l.filter((_, j) => j !== k) : [vazio()])); }}><Trash2 className="h-4 w-4" /></button>}
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between">
            {!ro ? <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => setItens((l) => [...l, vazio()])}>Item</Button> : <span />}
            <p className="text-sm">Total <span className="ml-2 text-lg font-semibold tabular-nums">{money(total)}</span></p>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="Condições extras" hint="As 5 condições padrão da Técnica já saem no PDF. Escreva aqui só o que for a mais, uma por linha."><Textarea rows={4} value={f.condicoes ?? ""} onChange={set("condicoes")} disabled={ro} /></Field>
          <Field label="Informações / pendências"><Textarea rows={4} value={f.observacoes ?? ""} onChange={set("observacoes")} disabled={!gestor} /></Field>
        </section>

        {oc && (
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Pagamentos</h3>
              {gestor && <Button size="sm" variant="ghost" icon={<Receipt className="h-4 w-4" />} onClick={() => setPagando(true)}>Lançar pagamento</Button>}
              {minhaParte === "cliente" && oc.situacao === "emitida" && (p?.saldo ?? 0) > 0 && <Button size="sm" variant="outline-pearl" icon={<Upload className="h-4 w-4" />} onClick={() => setPagando(true)}>Anexar comprovante</Button>}
            </div>
            {!meusPags.length ? <p className="text-sm text-muted">Nenhum pagamento lançado.</p> : (
              <ul className="divide-y divide-line/50 text-sm">
                {meusPags.map((pg) => (
                  <li key={pg.id} className="flex items-center gap-3 py-2">
                    <span className="w-20 text-muted">{date(pg.data)}</span>
                    <span className="flex-1">{pg.comprovado ? "Comprovado" : "Informado, sem comprovante"}{pg.enviado_por_cliente ? " · enviado pelo cliente" : ""}{pg.observacao ? ` · ${pg.observacao}` : ""}</span>
                    {pg.comprovante_path && <button className="text-pearl-soft underline-offset-2 hover:underline" onClick={() => openFile("obras", pg.comprovante_path)}>comprovante</button>}
                    <span className="font-medium tabular-nums">{money(pg.valor)}</span>
                    {gestor && <button aria-label="Remover pagamento" className="text-muted hover:text-bad" onClick={async () => { if (await confirm({ title: "Remover este pagamento?", confirm: "Remover", danger: true })) tirarPag.mutate(pg.id); }}><Trash2 className="h-4 w-4" /></button>}
                  </li>
                ))}
              </ul>
            )}
            {p && <p className="mt-2 text-right text-[13px] text-muted">Saldo sem pagamento confirmado: <span className="font-semibold text-ink">{money(p.saldo)}</span></p>}
          </section>
        )}

        {oc && oc.situacao === "emitida" && (
          <section>
            <h3 className="mb-2 text-sm font-semibold">Assinaturas eletrônicas</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["tecnica", "cliente"] as const).map((parte) => {
                const a = minhas.find((x) => x.parte === parte);
                return (
                  <div key={parte} className="rounded-xl border border-line/70 p-3">
                    <p className="text-[12px] text-muted">{parte === "tecnica" ? "Técnica Engenharia — elaboração / controle" : "Cliente — aprovação / ciência"}</p>
                    {a ? <>
                      {a.assinatura_img && <img src={a.assinatura_img} alt={`Assinatura de ${a.nome}`} className="mt-2 h-14 rounded bg-white/95 object-contain p-1" />}
                      <p className="mt-2 flex items-center gap-1.5 text-sm text-ok"><CheckCircle2 className="h-4 w-4" />{a.nome}</p>
                      <p className="text-[12px] text-muted">{new Date(a.assinado_em).toLocaleString("pt-BR")}</p>
                      <p className="mt-1 break-all font-mono text-[10.5px] text-muted">SHA-256 {a.documento_hash}</p>
                    </> : <p className="mt-2 flex items-center gap-1.5 text-sm text-muted"><Clock3 className="h-4 w-4" />Aguardando assinatura</p>}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {assinando && oc && <AssinarModal oc={oc} nome={profile?.nome ?? ""} onClose={() => setAssinando(false)} />}
      {pagando && oc && <PagamentoModal oc={oc} obraId={obra.id} saldo={p?.saldo ?? 0} cliente={!gestor} onClose={() => setPagando(false)} />}
    </Modal>
  );
}

// ====================================================================== assinatura
function AssinarModal({ oc, nome: nome0, onClose }: { oc: Row; nome: string; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [nome, setNome] = useState(nome0);
  const [aceite, setAceite] = useState(false);
  const [desenhou, setDesenhou] = useState(false);
  const desenhando = useRef(false);

  useEffect(() => {
    const c = canvas.current!; const r = c.getBoundingClientRect(); const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = r.width * dpr; c.height = r.height * dpr;
    const ctx = c.getContext("2d")!; ctx.scale(dpr, dpr); ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#111";
  }, []);
  const pos = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const down = (e: React.PointerEvent) => { canvas.current!.setPointerCapture(e.pointerId); desenhando.current = true; const ctx = canvas.current!.getContext("2d")!; ctx.beginPath(); ctx.moveTo(...pos(e)); };
  const move = (e: React.PointerEvent) => { if (!desenhando.current) return; const ctx = canvas.current!.getContext("2d")!; ctx.lineTo(...pos(e)); ctx.stroke(); setDesenhou(true); };
  const limpar = () => { const c = canvas.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); setDesenhou(false); };

  const assinar = useSave(() => api().rpc<Row>("assinar_oc", {
    p_oc: oc.id, p_nome: nome.trim(), p_img: desenhou ? canvas.current!.toDataURL("image/png") : null, p_user_agent: navigator.userAgent,
  }), { invalidate: TABELAS, success: "OC assinada eletronicamente.", onDone: onClose });

  return (
    <Modal open onClose={onClose} size="md" busy={assinar.isPending} title={`Assinar ${ocNumero(oc)}`}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button icon={<PenLine className="h-4 w-4" />} loading={assinar.isPending} disabled={!aceite || nome.trim().length < 3} onClick={() => assinar.mutate(undefined)}>Assinar eletronicamente</Button></div>}>
      <div className="space-y-4">
        <div className="rounded-xl border border-line/70 p-3 text-sm">
          <p className="font-medium">{oc.fornecedor_nome} — {oc.objeto}</p>
          <p className="text-muted">Valor total <span className="font-semibold text-ink">{money(oc.total)}</span> · emissão {date(oc.data_emissao)}</p>
        </div>
        <Field label="Nome completo de quem assina" required><Input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" /></Field>
        <div>
          <div className="mb-1.5 flex items-center justify-between"><span className="label mb-0">Assinatura (opcional)</span>{desenhou && <button className="text-[12px] text-muted hover:text-ink" onClick={limpar}>Limpar</button>}</div>
          <canvas ref={canvas} aria-label="Área para desenhar a assinatura com o dedo ou o mouse" className="h-36 w-full touch-none rounded-xl bg-white"
            onPointerDown={down} onPointerMove={move} onPointerUp={() => (desenhando.current = false)} onPointerLeave={() => (desenhando.current = false)} />
          <p className="mt-1 text-[12px] text-muted">Desenhe com o dedo ou o mouse. Ela aparece no PDF da OC.</p>
        </div>
        <Switch checked={aceite} onChange={setAceite} label="Li e concordo com os itens, valores e condições desta ordem de compra." />
        <p className="text-[12px] text-muted">Ficam registrados o seu usuário, a data e hora e a impressão digital (SHA-256) do conteúdo da OC. Se a OC for alterada depois, as assinaturas precisam ser refeitas.</p>
      </div>
    </Modal>
  );
}

// ====================================================================== pagamento
/** Gestor lança qualquer pagamento; o cliente informa o que pagou anexando o comprovante (obrigatório). */
function PagamentoModal({ oc, obraId, saldo, cliente, onClose }: { oc: Row; obraId: string; saldo: number; cliente: boolean; onClose: () => void }) {
  const [data, setData] = useState(today());
  const [valor, setValor] = useState(saldo ? br(saldo.toFixed(2)) : "");
  const [comprovado, setComprovado] = useState(true);
  const [obs, setObs] = useState("");
  const [arq, setArq] = useState<File | null>(null);
  const [lendo, setLendo] = useState(false);
  const [leitura, setLeitura] = useState<Leitura | "sem" | null>(null);
  const escolher = async (f: File | null) => {
    setArq(f); setLeitura(null);
    if (!f) return;
    setLendo(true);
    try {
      const r = await lerComprovante(f);
      if (r?.valor) setValor(br(r.valor.toFixed(2)));
      if (r?.data) setData(r.data);
      setLeitura(r ?? "sem");
    } catch { setLeitura("sem"); } finally { setLendo(false); }
  };
  const lido = leitura && leitura !== "sem" ? leitura : null;
  const salvar = useSave(async () => {
    const v = num(valor);
    if (v <= 0) throw new UserError("Informe o valor pago.");
    if (cliente && !arq) throw new UserError("Anexe o comprovante do pagamento.");
    let path: string | null = null;
    if (arq) {
      if (arq.size > 10 * 1024 * 1024) throw new UserError("Comprovante com mais de 10 MB.");
      path = `${obraId}/oc/${oc.id}/${Date.now()}-${arq.name.replace(/[^\w.-]+/g, "_")}`;
      await api().upload("obras", path, arq);
    }
    return api().insert("oc_pagamentos", { oc_id: oc.id, data, valor: v, comprovado: cliente || comprovado || !!path, comprovante_path: path, recebedor: oc.fornecedor_nome, observacao: obs.trim() || null });
  }, { invalidate: TABELAS, success: cliente ? "Comprovante enviado. A Técnica já pode ver o pagamento." : "Pagamento lançado.", onDone: onClose });
  return (
    <Modal open onClose={onClose} size="sm" busy={salvar.isPending} title={cliente ? `Comprovante de pagamento — ${ocNumero(oc)}` : `Pagamento — ${ocNumero(oc)}`}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={salvar.isPending} disabled={lendo} onClick={() => salvar.mutate(undefined)}>{cliente ? "Enviar comprovante" : "Lançar pagamento"}</Button></div>}>
      <div className="grid gap-3">
        {cliente && (
          <div className="rounded-xl border border-pearl/30 bg-pearl/5 p-3 text-[13px]">
            <p className="font-medium">Melhor forma de enviar o comprovante</p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-muted">
              <li>Depois de pagar, abra o comprovante no app do seu banco.</li>
              <li>Toque em <b className="text-ink">Compartilhar</b> ou <b className="text-ink">Baixar</b> e salve como <b className="text-ink">PDF</b>.</li>
              <li>Aqui, toque em <b className="text-ink">Anexar comprovante</b> e escolha o PDF salvo. O app lê a data e o valor sozinho; é só conferir e enviar.</li>
            </ol>
            <p className="mt-1.5 text-[12px] text-muted">O PDF do banco é mais legível e tem validade como prova de pagamento. Use foto ou print só se o banco não gerar PDF.</p>
          </div>
        )}
        <Field label="Comprovante" required={cliente} hint={cliente ? "De preferência o PDF baixado do app do banco (até 10 MB)." : "PDF ou foto, até 10 MB."}>
          <label className="chip w-full cursor-pointer justify-center"><Upload className="h-4 w-4" />{arq ? arq.name : "Anexar comprovante"}
            <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,image/*" onChange={(e) => escolher(e.target.files?.[0] ?? null)} /></label>
        </Field>
        <div aria-live="polite" className="empty:hidden">
          {lendo && <p className="text-[13px] text-muted">Lendo o comprovante…</p>}
          {lido && (
            <p className="rounded-xl border border-ok/40 bg-ok/10 p-2.5 text-[13px]">
              Lido do comprovante: {lido.valor ? <b>{money(lido.valor)}</b> : "valor não encontrado"}{lido.data ? <> em <b>{date(lido.data)}</b></> : ""}. Confira antes de enviar.
            </p>
          )}
          {lido?.valor && saldo > 0 && Math.abs(lido.valor - saldo) > 0.009 && (
            <p className="mt-2 rounded-xl border border-warn/40 bg-warn/10 p-2.5 text-[13px]">
              O comprovante mostra {money(lido.valor)} e o saldo desta OC é {money(saldo)}. Se foi um pagamento parcial, pode enviar; se não, confira se é o arquivo certo.
            </p>
          )}
          {leitura === "sem" && <p className="text-[13px] text-muted">Não deu para ler este arquivo automaticamente. Preencha a data e o valor.</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data do pagamento"><Input type="date" value={data} onChange={(e) => setData(e.target.value)} /></Field>
          <Field label="Valor pago (R$)" required><Input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Field>
        </div>
        {!cliente && <Switch checked={comprovado} onChange={setComprovado} label="Pagamento comprovado" />}
        <Field label="Observação"><Input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: entrada de 50%" /></Field>
      </div>
    </Modal>
  );
}
