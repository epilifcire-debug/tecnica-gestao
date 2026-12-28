import type { ReactNode } from "react";
import { LogoMark } from "./ui/Logo";
import { PainelNaTela } from "./PainelNaTela";

export type ErrorKind = "404" | "erro" | "offline" | "sem_permissao";

const TEXTOS: Record<ErrorKind, { placa: string; titulo: string; texto: string }> = {
  "404": { placa: "404", titulo: "Esta página não está na planta", texto: "O endereço não existe ou foi movido. Volte ao início para seguir com as obras." },
  erro: { placa: "500", titulo: "Algo saiu do prumo", texto: "Esta tela teve um erro inesperado. Seus dados estão salvos — tente de novo." },
  offline: { placa: "OFF", titulo: "Sem sinal no canteiro", texto: "Você está sem internet. Assim que a conexão voltar, tente novamente." },
  sem_permissao: { placa: "403", titulo: "Área restrita", texto: "Seu perfil não tem acesso a esta área. Se precisar, fale com o administrador." },
};

/** Cavalete de obra interditada: o elemento marcante das telas de sistema da Técnica. */
function Cavalete({ placa }: { placa: string }) {
  return (
    <svg viewBox="0 0 240 150" className="mx-auto w-56" role="img" aria-label={`Cavalete de obra com a placa ${placa}`}>
      <defs>
        <pattern id="faixas" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="22" height="22" fill="#0c0c0e" /><rect width="11" height="22" fill="#ECE7DF" />
        </pattern>
      </defs>
      <path d="M52 52 32 146M68 52 88 146M172 52 152 146M188 52 208 146" stroke="#8A8F98" strokeWidth="6" strokeLinecap="round" />
      <rect x="20" y="40" width="200" height="30" rx="4" fill="url(#faixas)" stroke="#ECE7DF" strokeOpacity=".5" />
      <rect x="20" y="96" width="200" height="14" rx="3" fill="url(#faixas)" opacity=".75" />
      <path d="M100 70v10M140 70v10" stroke="#8A8F98" strokeWidth="2" />
      <rect x="86" y="80" width="68" height="34" rx="4" fill="#121215" stroke="#ECE7DF" strokeOpacity=".6" />
      <text x="120" y="103" textAnchor="middle" fontSize="18" fontWeight="700" fill="#FAF8F4" fontFamily="Montserrat, Inter, sans-serif" letterSpacing="2">{placa}</text>
    </svg>
  );
}

/** Tela única de 404, erro, offline e sem permissão, com a identidade da Técnica. */
export function ErrorScreen({ kind, detalhe, acao, full = true }: { kind: ErrorKind; detalhe?: string; acao?: ReactNode; full?: boolean }) {
  const t = TEXTOS[kind];
  const base = import.meta.env.BASE_URL;
  return (
    <div className={full ? "grid min-h-dvh place-items-center bg-bg px-6 py-10 text-center" : "mx-auto max-w-md py-12 text-center"}>
      <PainelNaTela anima={!full} />
      <div className="w-full max-w-sm">
        {full && <LogoMark className="mx-auto mb-8 w-10 text-ink" />}
        <Cavalete placa={t.placa} />
        <h1 className="mt-6 font-display text-xl font-semibold">{t.titulo}</h1>
        <p className="mt-2 text-sm text-muted">{t.texto}</p>
        <div className="mt-6 flex justify-center gap-2">
          {acao ?? (kind === "404" || kind === "sem_permissao"
            ? <a href={base} className="grid h-11 place-items-center rounded-xl bg-pearl-soft px-5 text-[15px] font-medium text-bg">Voltar ao início</a>
            : <>
                <button className="h-11 rounded-xl bg-pearl-soft px-5 text-[15px] font-medium text-bg" onClick={() => location.reload()}>Tentar novamente</button>
                <a href={base} className="grid h-11 place-items-center rounded-xl border border-line px-5 text-[15px]">Ir ao início</a>
              </>)}
        </div>
        {detalhe && (
          <details className="mt-6 text-left text-[12px] text-muted">
            <summary className="cursor-pointer text-center">Detalhes para o suporte</summary>
            <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface p-2">{detalhe}</pre>
          </details>
        )}
        {full && (
          <p className="mt-10 text-[11px] text-muted/80">
            <a href="https://www.efcsys.com" target="_blank" rel="noreferrer" className="hover:text-pearl"><span className="opacity-70">by:</span> <span className="font-semibold">efcsys</span></a>
            <span className="block text-[10px] tabular-nums opacity-70">v{__APP_VERSION__}</span>
          </p>
        )}
      </div>
    </div>
  );
}
