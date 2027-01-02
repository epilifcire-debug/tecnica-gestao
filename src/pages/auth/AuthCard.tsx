import { forwardRef, type ReactNode } from "react";
import { ColorBends, PRESET_PEROLA } from "@/components/ui/ColorBends";
import { Logo } from "@/components/ui/Logo";
import { Signature } from "@/components/layout/Signature";
import "./auth-card.css";

/** Card de entrada (padrão EFCsys): marca (ou a `figura` no lugar dela) à esquerda, formulário à direita. As barras da logo trocam o conteúdo por dentro dele. */
export const AuthCard = forwardRef<HTMLDivElement, { painel: [string, string, string]; figura?: ReactNode; children: ReactNode }>(function AuthCard({ painel, figura, children }, ref) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-8" style={{ paddingTop: "calc(var(--safe-top) + 2rem)" }}>
      <div ref={ref} className="auth-card">
        <div className="auth-rim" aria-hidden="true" />
        <div className="auth-brand">
          <div className="auth-brand-fundo" aria-hidden="true"><ColorBends {...PRESET_PEROLA} iterations={1} /></div>
          {figura ?? <>
          <Logo variant="stack" size="md" className="items-start text-left max-[760px]:items-center max-[760px]:text-center" />
          <p className="auth-tag">{painel[0]}</p>
          <h1 className="auth-titulo">{painel[1]}</h1>
          <p className="auth-texto">{painel[2]}</p>
          </>}
        </div>
        <div className="auth-side">{children}</div>
      </div>
      <div className="mt-6 flex flex-col items-center gap-1 text-center text-[11px] text-muted"><Signature /></div>
    </main>
  );
});
