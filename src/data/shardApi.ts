import type { Api, AuthSnapshot, Etapa, ListOpts } from "./api";
import type { Role, Row } from "./types";
import { RELATIONS } from "./schema";
import { UserError } from "@/lib/errors";

/**
 * API do próprio servidor (server/api.mjs), no lugar do Supabase. Mesma interface do supabaseApi antigo:
 * as telas não mudam. Sessão em cookie httpOnly; erros chegam como { code, message } do Postgres.
 */
type Listener = (s: AuthSnapshot, event: string) => void;
const listeners = new Set<Listener>();
const emit = (s: AuthSnapshot, event: string) => listeners.forEach((l) => l(s, event));

async function call<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const r = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    ...(json !== undefined ? { method: rest.method ?? "POST", body: JSON.stringify(json), headers: { "Content-Type": "application/json" } } : {}),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && body?.code === "PGRST301") emit({ user: null }, "SIGNED_OUT");
    throw Object.assign(new Error(body?.message || `Erro ${r.status}`), { code: body?.code, status: r.status, details: body?.details });
  }
  return body as T;
}

type Entrou = { user: AuthSnapshot["user"]; trocar_senha?: boolean };
const foto = (r: Entrou): AuthSnapshot => ({ user: r.user, recovery: !!r.trocar_senha });
const avisar = (s: AuthSnapshot) => { if (s.recovery) emit(s, "PASSWORD_RECOVERY"); emit({ user: s.user }, "SIGNED_IN"); };

const embeds = (table: string, embed?: string[]) =>
  embed?.map((alias) => {
    const rel = RELATIONS[table]?.[alias];
    if (!rel) throw new Error(`Relação desconhecida: ${table}.${alias}`);
    return { alias, ...rel };
  });
const dados = async (b: Row) => (await call<{ data: any }>("/api/dados", { json: b })).data;
const arqUrl = (bucket: string, path: string) => `/api/arquivos/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;

export const shardApi: Api = {
  list: (table, opts?: ListOpts) => dados({ op: "list", table, opts, embed: embeds(table, opts?.embed) }),
  get: (table, id, embed, key = "id") => dados({ op: "get", table, id, key, embed: embeds(table, embed) }),
  insert: (table, row) => dados({ op: "insert", table, row }),
  update: (table, id, patch, key = "id") => dados({ op: "update", table, id, patch, key }),
  async remove(table, id, key = "id") { await dados({ op: "remove", table, id, key }); },
  async removeWhere(table, eq) { await dados({ op: "removeWhere", table, eq }); },
  async rpc(fn, args) { return (await call<{ data: any }>(`/api/rpc/${fn}`, { json: { args: args ?? {} } })).data; },
  async invoke(fn, body) {
    if (fn !== "admin-users") throw new Error("Função indisponível.");
    try { return await call("/api/usuarios", { json: body }); }
    catch (e: any) { throw e?.code === "P0001" ? new UserError(e.message) : e; }
  },

  async upload(bucket, path, file) {
    await call(`${arqUrl(bucket, path)}`, { method: "POST", body: file, headers: { "Content-Type": (file as File).type || "application/octet-stream" } });
    return path;
  },
  async fileUrl(bucket, path) {
    if (bucket === "avatars" || bucket === "empresa") return arqUrl(bucket, path);
    return (await call<{ url: string }>("/api/arquivos/assinar", { json: { bucket, path } })).url;
  },
  async removeFile(bucket, path) { await call(arqUrl(bucket, path), { method: "DELETE" }); },

  async getSession() {
    const s = await call<Entrou & { etapa?: Etapa | null }>("/api/auth/sessao");
    return { ...foto(s), etapa: s.etapa };
  },
  onAuthChange(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  async signIn(login, password) {
    // aceita nome de usuário OU e-mail; o servidor confere e conta as tentativas
    const r = await call<Entrou & { etapa?: Etapa }>("/api/auth/entrar", { json: { login: login.trim().toLowerCase(), senha: password, etapas: true } });
    if (r.etapa) return r.etapa;
    avisar(foto(r));
    return null;
  },
  async confirmStep(codigo) { return foto(await call<Entrou>("/api/auth/etapa/confirmar", { json: { codigo } })); },
  startTwoStep: (senha, codigo) => call("/api/auth/duas-etapas/iniciar", { json: { senha, codigo } }),
  async activateTwoStep(codigo) {
    const r = await call<Entrou & { reserva: string[] }>("/api/auth/duas-etapas/ativar", { json: { codigo } });
    return { ...foto(r), reserva: r.reserva };
  },
  async finishSignIn(s) { avisar(s); },
  twoStepStatus: () => call("/api/auth/duas-etapas"),
  async recoverWithTwoStep(login, codigo, reserva, senha) {
    avisar(foto(await call<Entrou>("/api/auth/duas-etapas/recuperar", { json: { login: login.trim().toLowerCase(), codigo, reserva, senha } })));
  },
  async signOut() {
    await call("/api/auth/sair", { method: "POST", json: {} }).catch(() => {});
    emit({ user: null }, "SIGNED_OUT");
  },
  async requestPasswordReset(login) { await call("/api/auth/codigo/pedir", { json: { login: login.trim().toLowerCase() } }); },
  async verifyResetCode(login, codigo) { await call("/api/auth/codigo/verificar", { json: { login: login.trim().toLowerCase(), codigo } }); },
  async confirmResetCode(login, codigo, senha) {
    const r = await call<{ user: AuthSnapshot["user"] }>("/api/auth/codigo/confirmar", { json: { login: login.trim().toLowerCase(), codigo, senha } });
    emit({ user: r.user }, "SIGNED_IN");
  },
  async updatePassword(password) { await call("/api/auth/senha", { json: { senha: password } }); },
  async loadAccess() {
    const r = await call<{ profile: Row | null; role: Role | null }>("/api/auth/acesso");
    return { profile: r.profile, role: r.role };
  },
  watchAccess(_userId, cb) {
    // sem tempo real: revalida a cada 2 min e ao voltar para a aba (o servidor já derruba a sessão de quem é desativado)
    const t = window.setInterval(cb, 120_000);
    const vis = () => document.visibilityState === "visible" && cb();
    document.addEventListener("visibilitychange", vis);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  },
};
