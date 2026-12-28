import { useEffect } from "react";
import { PainelNaTela } from "@/components/PainelNaTela";
import { LogoMark } from "@/components/ui/Logo";

/**
 * Tela de "nova versão em obra": aparece quando o app não consegue ler a configuração,
 * o que em produção acontece enquanto a Shard publica uma versão nova (servidor reiniciando).
 * Fica tentando sozinha e abre o app assim que o servidor volta.
 */
export function ConfigMissing() {
  useEffect(() => {
    if (import.meta.env.DEV) return;
    let parar = false;
    const tentar = async () => {
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}config.js?t=${Date.now()}`, { cache: "no-store" });
        const txt = r.ok ? await r.text() : "";
        if (!parar && /"BACKEND":"shard"/.test(txt)) location.reload();
      } catch { /* ainda publicando */ }
    };
    const id = setInterval(tentar, 10_000);
    return () => { parar = true; clearInterval(id); };
  }, []);

  return (
    <div className="grid min-h-dvh place-items-center bg-bg px-6 py-10 text-center">
      <PainelNaTela anima={false} />
      <div className="w-full max-w-sm">
        <LogoMark className="mx-auto mb-8 w-10 text-ink" />
        <PlacaObra />
        <h1 className="mt-6 font-display text-xl font-semibold">Estamos trabalhando numa nova versão</h1>
        <p className="mt-2 text-sm text-muted">Daqui a alguns minutos o sistema estará de volta, já na versão nova. Esta tela abre o sistema sozinha quando terminar.</p>
        <p className="mt-5 inline-flex items-center gap-2 text-[13px] text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full bg-pearl-soft motion-reduce:animate-none" aria-hidden />
          Verificando a cada 10 segundos
        </p>
        <div className="mt-6 flex justify-center">
          <button className="h-11 rounded-xl bg-pearl-soft px-5 text-[15px] font-medium text-bg" onClick={() => location.reload()}>Tentar agora</button>
        </div>
        {import.meta.env.DEV && (
          <p className="mt-6 text-[12px] text-muted">Dev: rode o servidor (node server.mjs) com DATABASE_URL no .env.</p>
        )}
        <p className="mt-10 text-[11px] text-muted/80">
          <a href="https://www.efcsys.com" target="_blank" rel="noreferrer" className="hover:text-pearl"><span className="opacity-70">by:</span> <span className="font-semibold">efcsys</span></a>
          <span className="block text-[10px] tabular-nums opacity-70">v{__APP_VERSION__}</span>
        </p>
      </div>
    </div>
  );
}

/** Placa de obra em dois postes, no mesmo traço do cavalete das telas de erro. */
function PlacaObra() {
  return (
    <svg viewBox="0 0 240 170" className="mx-auto w-60" role="img" aria-label="Placa de obra: nova versão em andamento">
      <defs>
        <pattern id="faixas-placa" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="20" height="20" fill="#0c0c0e" /><rect width="10" height="20" fill="#ECE7DF" />
        </pattern>
      </defs>
      <path d="M70 120v46M170 120v46" stroke="#8A8F98" strokeWidth="7" strokeLinecap="round" />
      <path d="M58 166h24M158 166h24" stroke="#8A8F98" strokeWidth="4" strokeLinecap="round" />
      <rect x="18" y="8" width="204" height="116" rx="6" fill="#121215" stroke="#ECE7DF" strokeOpacity=".6" />
      <rect x="18" y="8" width="204" height="20" rx="6" fill="url(#faixas-placa)" />
      <rect x="18" y="20" width="204" height="8" fill="url(#faixas-placa)" />
      <text x="120" y="56" textAnchor="middle" fontSize="12" fontWeight="600" fill="#8A8F98" fontFamily="Montserrat, Inter, sans-serif" letterSpacing="3">TÉCNICA ENGENHARIA</text>
      <text x="120" y="84" textAnchor="middle" fontSize="20" fontWeight="700" fill="#FAF8F4" fontFamily="Montserrat, Inter, sans-serif" letterSpacing="2">EM OBRA</text>
      <text x="120" y="106" textAnchor="middle" fontSize="11" fill="#ECE7DF" fontFamily="Montserrat, Inter, sans-serif" letterSpacing="1.5">NOVA VERSÃO A CAMINHO</text>
    </svg>
  );
}
