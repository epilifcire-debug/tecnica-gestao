import { useEffect, useState } from "react";
import { MessageCircle, QrCode, RefreshCw, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Layout";
import { Badge } from "@/components/ui/Feedback";

/**
 * WhatsApp do bot do dono (repo tecnica-bot). O bot não tem página web: ele grava o status e o QR no banco
 * e esta tela só lê, de 3 em 3 segundos enquanto está aberta. Só administradores veem (o servidor confere).
 */
type Estado = { instalado: boolean; estado?: string; numero?: string | null; qr_svg?: string | null; grupo?: string | null };
const ROTULO: Record<string, [string, "ok" | "warn" | "bad" | "muted"]> = {
  conectado: ["Conectado", "ok"], aguardando_qr: ["Aguardando leitura do QR", "warn"], conectando: ["Conectando", "warn"],
  reconectando: ["Reconectando", "warn"], iniciando: ["Iniciando", "warn"], desconectado: ["Desconectado", "bad"],
  qr_expirado: ["QR expirou", "bad"], bloqueado: ["Número recusado pelo WhatsApp", "bad"], erro: ["Com erro", "bad"],
};

export function BotWhatsapp() {
  const [d, setD] = useState<Estado | null>(null);
  const [pedindo, setPedindo] = useState(false);

  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/api/bot/whatsapp", { credentials: "same-origin", cache: "no-store" });
        if (r.ok && vivo) setD(await r.json());
      } catch { /* sem internet: tenta de novo no próximo ciclo */ }
    };
    ler();
    const t = setInterval(ler, 3000);
    return () => { vivo = false; clearInterval(t); };
  }, []);

  const novoQr = async () => {
    setPedindo(true);
    try {
      const r = await fetch("/api/bot/whatsapp/qr", { method: "POST", credentials: "same-origin" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Não deu certo agora.");
      toast.success("Pedi um QR novo ao bot. Ele aparece aqui em alguns segundos.");
    } catch (e) { toast.error((e as Error).message); }
    finally { setPedindo(false); }
  };

  const desativarGrupo = async () => {
    try {
      const r = await fetch("/api/bot/whatsapp/grupo", { method: "DELETE", credentials: "same-origin" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Não deu certo agora.");
      setD((x) => (x ? { ...x, grupo: null } : x));
      toast.success("O bot parou de responder no grupo.");
    } catch (e) { toast.error((e as Error).message); }
  };

  const [rotulo, tom] = ROTULO[d?.estado ?? ""] ?? ["Carregando", "muted"];
  return (
    <Card title="WhatsApp do bot" icon={<MessageCircle className="h-4 w-4" />} action={d?.instalado ? <Badge tone={tom}>{rotulo}</Badge> : undefined}>
      {!d ? (
        <div className="h-24 animate-pulse rounded-xl bg-surface-2" />
      ) : !d.instalado ? (
        <p className="text-sm text-muted">O bot do WhatsApp ainda não está ligado a este sistema.</p>
      ) : d.estado === "conectado" ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">Tudo certo. O bot está conectado{d.numero ? <> no número <span className="tabular-nums text-ink">{d.numero}</span></> : null} e responde só os números do dono.</p>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-2 p-3">
            <p className="flex items-center gap-2 text-sm text-muted">
              <Users className="h-4 w-4 shrink-0" />
              {d.grupo ? <>Respondendo no grupo <b className="text-ink">{d.grupo}</b></> : <>Nenhum grupo ativo. Mande <b className="text-ink">ativar bot</b> dentro do grupo.</>}
            </p>
            {d.grupo ? <Button variant="secondary" size="sm" onClick={desativarGrupo}>Desativar grupo</Button> : null}
          </div>
        </div>
      ) : d.qr_svg ? (
        <div className="grid items-center gap-5 sm:grid-cols-[240px_1fr]">
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(d.qr_svg)}`} alt="QR code para conectar o WhatsApp do bot"
            className="mx-auto aspect-square w-full max-w-[240px] rounded-xl bg-white p-3" />
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted">
            <li>Abra o WhatsApp no celular do chip do bot.</li>
            <li>Toque em <b className="text-ink">Aparelhos conectados</b> e depois em <b className="text-ink">Conectar aparelho</b>.</li>
            <li>Aponte a câmera para este QR. Ele se renova sozinho a cada 20 segundos.</li>
          </ol>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{d.estado === "qr_expirado" ? "O QR ficou sem leitura e o bot parou para economizar." : "O bot está se conectando ao WhatsApp."}</p>
          <Button variant="secondary" size="sm" loading={pedindo} icon={d.estado === "qr_expirado" ? <QrCode className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />} onClick={novoQr}>Gerar novo QR</Button>
        </div>
      )}
    </Card>
  );
}
