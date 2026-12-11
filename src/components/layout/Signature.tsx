import { useQuery } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useAuth } from "@/auth/AuthProvider";

/** Link da EFCsys sempre com www (endereços antigos sem www são corrigidos aqui também). */
function linkEfcsys(l?: string | null) {
  const v = (l ?? "").trim();
  if (!v || /^(https?:\/\/)?efcsys\.com\/?$/i.test(v)) return "https://www.efcsys.com";
  return v;
}

/** Assinatura EFCsys — visibilidade/texto/link controlados só pelo Admin Master (empresa_config). */
export function Signature({ className = "" }: { className?: string }) {
  const { status } = useAuth();
  const q = useQuery({ queryKey: ["empresa_config", "get"], queryFn: () => api().get<any>("empresa_config", true as any), enabled: status === "ready", staleTime: 10 * 60_000 });
  const cfg = q.data;
  const versao = <span className="block text-[10px] tabular-nums text-muted/70">v{__APP_VERSION__}</span>;
  if (cfg && cfg.assinatura_visivel === false) return versao;
  const texto = cfg?.assinatura_texto || "by: efcsys";
  const link = linkEfcsys(cfg?.assinatura_link);
  return (
    <span className="inline-flex flex-col items-center">
    <a href={link} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] tracking-wide text-muted/80 transition hover:text-pearl ${className}`}
      title="Desenvolvido por EFCsys • Todos os direitos reservados.">
      {texto.startsWith("by:") ? <><span className="opacity-70">by:</span><span className="font-semibold">{texto.replace(/^by:\s*/, "")}</span></> : texto}
    </a>
    {versao}
    </span>
  );
}
