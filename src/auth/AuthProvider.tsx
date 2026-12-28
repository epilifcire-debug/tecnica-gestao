import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/data/api";
import type { Etapa } from "@/data/api";
import type { Profile, Role } from "@/data/types";
import { friendlyError } from "@/lib/errors";

export type Status = "loading" | "anon" | "ready" | "inactive" | "no_profile" | "error";

interface AuthCtx {
  status: Status;
  userId: string | null;
  profile: Profile | null;
  role: Role | null;
  recovery: boolean;
  /** Admin que recarregou a página entre a senha e o código. */
  etapa: Etapa | null;
  /** Entra e devolve como ficou o acesso (ex.: "inactive") ou a etapa que falta (admin com duas etapas). */
  signIn(email: string, password: string): Promise<Status | Etapa>;
  signOut(reason?: string): Promise<void>;
  refresh(): Promise<void>;
}
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>("loading");
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [etapa, setEtapa] = useState<Etapa | null>(null);
  const roleRef = useRef<Role | null>(null);

  const clearLocal = useCallback(() => {
    qc.clear(); // remove dados sensíveis em cache
    setProfile(null); setRole(null); setUserId(null); roleRef.current = null;
  }, [qc]);

  const loadAccess = useCallback(async (uid: string): Promise<Status> => {
    try {
      const { profile: p, role: r } = await api().loadAccess(uid);
      if (!p || !r) { setStatus("no_profile"); return "no_profile"; }
      if (!p.ativo) {
        await api().signOut();
        clearLocal();
        setStatus("inactive");
        return "inactive";
      }
      if (roleRef.current && roleRef.current !== r) {
        qc.clear(); // papel mudou: descarta dados carregados com a permissão anterior
        toast.info("Seu perfil de acesso foi atualizado.");
      }
      roleRef.current = r;
      // revalidação periódica sem mudança: mantém o mesmo objeto para não redesenhar o app inteiro
      setProfile((old) => (old && JSON.stringify(old) === JSON.stringify(p) ? old : (p as Profile))); setRole(r); setUserId(uid); setStatus("ready");
      return "ready";
    } catch (e) {
      toast.error(friendlyError(e, "Não foi possível validar seu acesso."));
      setStatus((s) => (s === "loading" ? "error" : s));
      return "error";
    }
  }, [clearLocal, qc]);

  useEffect(() => {
    let alive = true;
    // sem rede a sessão pode não responder: depois de 15 s mostra a tela de erro com "Tentar novamente"
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 15_000));
    Promise.race([api().getSession(), timeout]).then((s) => {
      if (!alive) return;
      if (s.recovery) setRecovery(true); // senha provisória: troca obrigatória antes de usar o app
      if (s.user) loadAccess(s.user.id); else { setEtapa(s.etapa ?? null); setStatus("anon"); }
    }).catch(() => {
      if (alive) setStatus((st) => (st === "loading" ? "error" : st));
    });
    const off = api().onAuthChange((s, event) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      if (event === "SIGNED_OUT" || !s.user) { clearLocal(); setStatus((st) => (st === "inactive" ? st : "anon")); return; }
      if (event === "SIGNED_IN" || event === "USER_UPDATED") loadAccess(s.user.id);
    });
    return () => { alive = false; off(); };
  }, [loadAccess, clearLocal]);

  // Usuário desativado / papel alterado enquanto está logado
  useEffect(() => {
    if (!userId) return;
    return api().watchAccess(userId, () => loadAccess(userId));
  }, [userId, loadAccess]);

  const value = useMemo<AuthCtx>(() => ({
    status, userId, profile, role, recovery, etapa,
    async signIn(email, password) {
      const falta = await api().signIn(email, password);
      if (falta) return falta;
      const s = await api().getSession();
      return s.user ? await loadAccess(s.user.id) : "anon";
    },
    async signOut(reason) {
      await api().signOut();
      clearLocal();
      setRecovery(false);
      setEtapa(null);
      setStatus("anon");
      try { sessionStorage.removeItem("tecnica-last-route"); } catch { /* */ }
      if (reason) toast.info(reason);
    },
    async refresh() { if (userId) await loadAccess(userId); },
  }), [status, userId, profile, role, recovery, etapa, loadAccess, clearLocal]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth fora do AuthProvider");
  return c;
}
