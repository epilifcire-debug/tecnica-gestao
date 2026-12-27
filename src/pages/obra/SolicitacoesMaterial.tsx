import { ClipboardList } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/data/api";
import type { Row } from "@/data/types";
import { useList, useSave } from "@/lib/hooks";
import { date } from "@/lib/format";
import { Card } from "@/components/ui/Layout";
import { StatusBadge } from "@/components/ui/Feedback";
import { Select } from "@/components/ui/Form";

/** 1ª etapa das compras: o que a obra pediu (pelo bot do WhatsApp ou no app). Depois vem cotação e OC. */
const STATUS = {
  aberta: { label: "Aberta", tone: "warn" as const }, em_cotacao: { label: "Em cotação", tone: "info" as const },
  atendida: { label: "Atendida", tone: "ok" as const }, cancelada: { label: "Cancelada", tone: "bad" as const },
};
const qtd = (v: unknown) => Number(v ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

export function SolicitacoesMaterial({ obraId, gestor }: { obraId: string; gestor: boolean }) {
  const sols = useList<Row>("solicitacoes_material", { eq: { obra_id: obraId }, order: [{ col: "created_at", asc: false }] });
  const ids = (sols.data ?? []).map((s) => s.id);
  const itens = useList<Row>("solicitacao_itens", { in: { solicitacao_id: ids }, order: [{ col: "ordem" }] }, ids.length > 0);
  const mudar = useSave((a: { id: string; status: string }) => api().update("solicitacoes_material", a.id, { status: a.status }),
    { invalidate: ["solicitacoes_material"], success: "Status atualizado." });

  const lista = sols.data ?? [];
  if (sols.isError) { toast.error("Não foi possível carregar as solicitações de material."); return null; }
  if (!lista.length) return null;
  return (
    <Card title="Solicitações de material" icon={<ClipboardList className="h-4 w-4" />}>
      <ul className="divide-y divide-border">
        {lista.map((s) => (
          <li key={s.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">{s.numero ? <b className="mr-1.5 tabular-nums text-pearl">S.C {String(s.numero).padStart(3, "0")}</b> : null}<b className="text-ink">{s.solicitante}</b> <span className="text-muted">· {date(s.created_at)}{s.origem === "whatsapp" ? " · pelo WhatsApp" : ""}</span></p>
              {gestor ? (
                <Select value={s.status} onChange={(e) => mudar.mutate({ id: s.id, status: e.target.value })}
                  options={Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))} aria-label="Status da solicitação" />
              ) : <StatusBadge map={STATUS} value={s.status} />}
            </div>
            {(s.prazo_retorno || s.local_entrega || s.data_necessaria) && (
              <p className="mt-1 text-[12px] text-muted">
                {s.prazo_retorno ? `Retorno até ${date(s.prazo_retorno)}` : ""}{s.local_entrega ? ` · Entrega: ${s.local_entrega}` : ""}{s.data_necessaria ? ` · Necessário até ${date(s.data_necessaria)}` : ""}
              </p>
            )}
            <ul className="mt-1.5 space-y-0.5 text-sm text-muted">
              {(itens.data ?? []).filter((i) => i.solicitacao_id === s.id).map((i) => (
                <li key={i.id}><span className="tabular-nums text-ink">{qtd(i.quantidade)} {i.unidade}</span> · {i.descricao}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}
