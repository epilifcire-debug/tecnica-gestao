import { avisarErro } from "@/lib/avisarErro";
import { Component, type ReactNode } from "react";
import { ErrorScreen } from "./ErrorScreen";

/** Se alguma tela quebrar, mostra a tela de erro da Técnica em vez de página em branco. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { erro: Error | null }> {
  state = { erro: null as Error | null };
  static getDerivedStateFromError(erro: Error) { return { erro }; }
  componentDidCatch(erro: Error) { console.error("[tecnica] erro na tela:", erro); avisarErro(erro); }
  render() {
    const e = this.state.erro;
    if (!e) return this.props.children;
    const offline = !navigator.onLine;
    return <ErrorScreen kind={offline ? "offline" : "erro"} detalhe={`${e.name}: ${e.message}\nv${__APP_VERSION__} · ${location.pathname}`} />;
  }
}
