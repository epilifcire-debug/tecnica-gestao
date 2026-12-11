import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { AlertTriangle, Inbox, WifiOff } from "lucide-react";
import { ErrorScreen } from "../ErrorScreen";
import { Button } from "./Button";
import { Skeleton } from "./Feedback";
import { friendlyError } from "@/lib/errors";

export function EmptyState({ title, text, action, icon }: { title: string; text?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line px-6 py-12 text-center animate-fade-up">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-surface-2 text-muted">{icon ?? <Inbox className="h-6 w-6" />}</div>
      <p className="font-medium">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-muted">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  return (
    <div role="alert" className="flex flex-col items-center rounded-2xl border border-bad/30 bg-bad/5 px-6 py-10 text-center">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-bad/15 text-red-300">{offline ? <WifiOff className="h-6 w-6" /> : <AlertTriangle className="h-6 w-6" />}</div>
      <p className="font-medium">{offline ? "Você está sem conexão" : "Não foi possível carregar"}</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{friendlyError(error)}</p>
      {onRetry && <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>Tentar novamente</Button>}
    </div>
  );
}

export function NoPermission() {
  return <ErrorScreen kind="sem_permissao" full={false} />;
}

/** Registro que não existe (ou que o perfil não enxerga): mesma página 404 do app. */
export function NotFoundState() {
  return <ErrorScreen kind="404" full={false} />;
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-line/50 p-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

/** Renderiza loading / erro / vazio / conteúdo de forma consistente */
export function QueryView<T>({ q, empty, children, skeleton }: {
  q: { isLoading: boolean; isError: boolean; error: unknown; data: T | undefined; refetch: () => unknown };
  empty?: ReactNode; children: (data: T) => ReactNode; skeleton?: ReactNode;
}) {
  const lento = useLento(q.isLoading);
  if (q.isLoading && !lento) return <Carregando>{skeleton ?? <ListSkeleton />}</Carregando>;
  if (lento) return <ErrorState error={new Error("O servidor está demorando para responder.")} onRetry={() => q.refetch()} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data as T;
  if (empty && (d == null || (Array.isArray(d) && d.length === 0))) return <>{empty}</>;
  return <>{children(d)}</>;
}

/** Passou de 10s carregando: troca o skeleton por erro, nunca fica girando para sempre. */
function useLento(loading: boolean) {
  const [lento, setLento] = useState(false);
  useEffect(() => { setLento(false); if (!loading) return; const t = setTimeout(() => setLento(true), 10_000); return () => clearTimeout(t); }, [loading]);
  return lento && loading;
}

/** Container de carregamento: leitor de tela ouve um texto curto, não os blocos. */
export function Carregando({ children, label = "Carregando…" }: { children: ReactNode; label?: string }) {
  return <div aria-busy="true"><span className="sr-only" role="status">{label}</span><div aria-hidden="true">{children}</div></div>;
}
