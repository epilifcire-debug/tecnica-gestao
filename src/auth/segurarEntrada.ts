import { useSyncExternalStore } from "react";
// Segura o redirecionamento do PublicOnly enquanto a cortina cobre a tela depois do login certo.
let segurando = false;
const ouvintes = new Set<() => void>();
export function setSegurarEntrada(v: boolean) { segurando = v; ouvintes.forEach((f) => f()); }
export const useSegurarEntrada = () => useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f); }, () => segurando);
