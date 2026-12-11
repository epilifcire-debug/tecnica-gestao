import { Component, type ReactNode } from "react";
import { LogoMark } from "./ui/Logo";

/** Tela de erro da Técnica: aparece se alguma tela quebrar, em vez de página em branco. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { erro: Error | null }> {
  state = { erro: null as Error | null };
  static getDerivedStateFromError(erro: Error) { return { erro }; }
  componentDidCatch(erro: Error) { console.error("[tecnica] erro na tela:", erro); }
  render() {
    if (!this.state.erro) return this.props.children;
    // chunk antigo depois de um deploy: recarregar resolve
    const deploy = /dynamically imported module|Loading chunk|Importing a module script failed/i.test(this.state.erro.message);
    return (
      <div className="grid min-h-dvh place-items-center bg-bg px-6 text-center">
        <div className="max-w-sm">
          <LogoMark className="mx-auto h-12 w-12 text-pearl-soft" />
          <h1 className="mt-6 text-xl font-semibold">{deploy ? "Uma nova versão foi publicada" : "Algo saiu do prumo"}</h1>
          <p className="mt-2 text-sm text-muted">{deploy ? "Recarregue para usar a versão mais recente do app." : "Esta tela teve um erro inesperado. Seus dados estão salvos — recarregue para continuar."}</p>
          <div className="mt-6 flex justify-center gap-2">
            <button className="h-11 rounded-xl bg-pearl-soft px-5 text-[15px] font-medium text-bg" onClick={() => location.reload()}>Recarregar</button>
            <a href="/" className="grid h-11 place-items-center rounded-xl border border-line px-5 text-[15px]">Ir ao início</a>
          </div>
          <p className="mt-8 text-[10px] tabular-nums text-muted/70">v{__APP_VERSION__}</p>
        </div>
      </div>
    );
  }
}
