import { useEffect, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { LogoMark } from "@/components/ui/Logo";
import { Button } from "@/components/ui/Button";

/** Aviso de nova versão: atualiza só quando o usuário confirmar (sem reload no meio de um formulário). */
export function UpdatePrompt() {
  const [nova, setNova] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [update, setUpdate] = useState<null | ((reload?: boolean) => Promise<void>)>(null);
  useEffect(() => {
    if (import.meta.env.MODE === "demo" || !("serviceWorker" in navigator)) return;
    import("virtual:pwa-register").then(({ registerSW }) => {
      const fn = registerSW({
        onNeedRefresh: async () => {
          let v = "";
          try { v = (await (await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: "no-store" })).json()).version ?? ""; } catch { /* sem versão: aviso genérico */ }
          setNova(v || "nova");
        },
        onRegisteredSW: (_u, reg) => { if (reg) setInterval(() => reg.update(), 60 * 60_000); },
      });
      setUpdate(() => fn);
    }).catch(() => { /* PWA indisponível: app segue como site */ });
  }, []);
  if (!nova) return null;
  return (
    <div role="dialog" aria-label="Nova versão disponível" className="fixed inset-x-3 bottom-20 z-50 mx-auto max-w-md overflow-hidden rounded-2xl border border-pearl/40 bg-surface shadow-2xl lg:bottom-6 lg:left-auto lg:right-6 lg:mx-0">
      <div className="h-1.5 w-full" style={{ background: "repeating-linear-gradient(45deg,#ECE7DF 0 10px,#0c0c0e 10px 20px)" }} aria-hidden />
      <div className="flex items-start gap-3 p-4">
        <LogoMark className="mt-0.5 w-8 shrink-0 text-ink" />
        <div className="flex-1">
          <p className="font-semibold">Nova versão do app</p>
          <p className="mt-0.5 text-sm tabular-nums text-muted">v{__APP_VERSION__}{nova !== "nova" && <> → <span className="text-pearl-soft">v{nova}</span></>}</p>
          <p className="mt-1 text-[13px] text-muted">Salve o que estiver editando antes de atualizar.</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" loading={atualizando} icon={<RefreshCw className="h-4 w-4" />} onClick={() => { setAtualizando(true); update?.(true); }}>{atualizando ? "Atualizando…" : "Atualizar agora"}</Button>
            <Button size="sm" variant="ghost" disabled={atualizando} onClick={() => setNova(null)}>Depois</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Convite de instalação discreto, só quando o navegador permite e uma vez por semana no máximo. */
export function InstallPrompt() {
  const [evt, setEvt] = useState<any>(null);
  useEffect(() => {
    let last = 0; try { last = Number(localStorage.getItem("tecnica-install-dismiss") || 0); } catch { /* */ }
    if (Date.now() - last < 7 * 864e5) return;
    const h = (e: Event) => { e.preventDefault(); setEvt(e); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  if (!evt) return null;
  const close = () => { try { localStorage.setItem("tecnica-install-dismiss", String(Date.now())); } catch { /* */ } setEvt(null); };
  return (
    <div className="fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xl lg:bottom-6">
      <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" className="h-10 w-10 rounded-full" />
      <div className="flex-1 text-sm"><p className="font-medium">Instalar o app Técnica</p><p className="text-xs text-muted">Acesso rápido pela tela inicial.</p></div>
      <Button size="sm" icon={<Download className="h-4 w-4" />} onClick={async () => { evt.prompt(); await evt.userChoice; setEvt(null); }}>Instalar</Button>
      <button onClick={close} aria-label="Agora não" className="text-muted"><X className="h-4 w-4" /></button>
    </div>
  );
}
