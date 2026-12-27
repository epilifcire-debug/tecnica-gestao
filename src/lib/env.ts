/**
 * Configuração em tempo de EXECUÇÃO: o servidor (server.mjs) gera /config.js. O app novo fala só com a
 * API do próprio servidor (/api), então basta saber que o /config.js é deste servidor (BACKEND "shard").
 * Um PWA antigo que ainda espera o Supabase cai na tela de configuração e se atualiza sozinho.
 */
type RuntimeEnv = { BACKEND?: string };
const rt: RuntimeEnv = (typeof window !== "undefined" && (window as unknown as { __ENV__?: RuntimeEnv }).__ENV__) || {};

/** Modo demonstração: só existe no build "demo" (preview). Produção sempre usa a API do servidor. */
export const IS_DEMO = import.meta.env.VITE_DEMO === "true";
export const CONFIG_OK = IS_DEMO || rt.BACKEND === "shard" || import.meta.env.DEV;
