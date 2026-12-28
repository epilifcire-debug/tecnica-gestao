import { useEffect } from "react";
import { painelPronto } from "@/lib/capacete";

/** Avisa a abertura que a tela já apareceu. Ao lado de uma página lazy, só roda depois que ela carregou. */
export function PainelNaTela({ anima = true }: { anima?: boolean }) {
  useEffect(() => { painelPronto({ anima }); }, [anima]);
  return null;
}
