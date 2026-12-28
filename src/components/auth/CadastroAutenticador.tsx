import { useEffect, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { renderSVG } from "uqr";
import { api, type AuthSnapshot } from "@/data/api";
import { Button } from "@/components/ui/Button";
import CodigoOtp, { type EstadoOtp } from "@/components/auth/CodigoOtp";
import { friendlyError } from "@/lib/errors";

const copiar = (texto: string, aviso: string) =>
  navigator.clipboard.writeText(texto).then(() => toast.success(aviso), () => toast.error("Não consegui copiar. Selecione o texto e copie."));

/** Cadastro do Google Authenticator: QR, primeiro código e os 8 códigos de reserva (aparecem uma vez só). */
export function CadastroAutenticador({ senha, codigoAtual, onPronto, onVoltar, textoFinal }: {
  senha?: string; codigoAtual?: string; onPronto: (s: AuthSnapshot) => void; onVoltar?: () => void; textoFinal: string;
}) {
  const [chave, setChave] = useState<{ endereco: string; chave: string } | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [estado, setEstado] = useState<EstadoOtp>("digitando");
  const [err, setErr] = useState<string | null>(null);
  const [feito, setFeito] = useState<(AuthSnapshot & { reserva: string[] }) | null>(null);
  const [mostrarReserva, setMostrarReserva] = useState(false);

  useEffect(() => {
    let vivo = true;
    // o atraso de 0 evita pedir duas vezes no modo estrito: o código atual só vale uma
    const t = setTimeout(() => api().startTwoStep(senha, codigoAtual).then((r) => vivo && setChave(r), (x) => vivo && setFalha(friendlyError(x))));
    return () => { vivo = false; clearTimeout(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const digitar = async (v: string) => {
    setCodigo(v); setErr(null);
    if (estado === "erro") setEstado("digitando");
    if (v.length !== 6) return;
    setEstado("conferindo");
    try { setFeito(await api().activateTwoStep(v)); setEstado("ok"); }
    catch (x) { setEstado("erro"); setErr(friendlyError(x)); setTimeout(() => setCodigo(""), 450); }
  };

  // some assim que o código dá certo: sair dali perderia os códigos de reserva
  const voltar = onVoltar && !feito && <button type="button" onClick={onVoltar} className="block w-full text-center text-sm text-muted hover:text-ink">Voltar para a senha</button>;
  if (falha) return <div className="space-y-5"><p role="alert" className="rounded-xl border border-bad/30 bg-bad/10 px-3.5 py-3 text-sm text-red-200">{falha}</p>{voltar}</div>;
  if (!chave) return <div className="h-64 animate-pulse rounded-xl bg-surface-2" role="status" aria-label="Preparando o cadastro" />;

  if (feito && mostrarReserva)
    return (
      <div className="auth-entra space-y-4">
        <div>
          <h3 className="text-lg font-bold">Guarde os códigos de reserva</h3>
          <p className="mt-1 text-sm text-muted">Se você perder o celular, cada um serve para entrar uma vez. Eles não aparecem de novo: guarde no papel ou num gerenciador de senhas, fora deste celular.</p>
        </div>
        <ul className="grid grid-cols-2 gap-2 rounded-xl bg-surface-2 p-3 font-mono text-[15px] tabular-nums">
          {feito.reserva.map((c) => <li key={c} className="select-all py-0.5 text-center">{c}</li>)}
        </ul>
        <Button variant="secondary" className="w-full" icon={<Copy className="h-4 w-4" />} onClick={() => copiar(`Técnica Gestão — códigos de reserva\n${feito.reserva.join("\n")}`, "Códigos copiados.")}>Copiar códigos</Button>
        <Button size="lg" className="w-full" onClick={() => onPronto(feito)}>{textoFinal}</Button>
      </div>
    );

  return (
    <div className="space-y-5">
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted">
        <li>Instale o <b className="text-ink">Google Authenticator</b> no celular.</li>
        <li>No aplicativo, toque em <b className="text-ink">+</b> e leia este QR. Se estiver neste mesmo celular, use o botão ou a chave abaixo.</li>
        <li>Digite aqui o código de 6 números que aparecer.</li>
      </ol>
      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(chave.endereco, { border: 2 }))}`} alt="QR code para cadastrar no Google Authenticator"
        className="mx-auto aspect-square w-full max-w-[190px] rounded-xl bg-white p-1" />
      <div className="grid gap-2 sm:grid-cols-2">
        <a href={chave.endereco} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface-2 px-3 text-sm hover:border-pearl/50"><ExternalLink className="h-4 w-4" />Abrir no autenticador</a>
        <Button variant="secondary" className="text-sm" icon={<Copy className="h-4 w-4" />} onClick={() => copiar(chave.chave, "Chave copiada. No autenticador, escolha inserir chave de configuração.")}>Copiar chave</Button>
      </div>
      <CodigoOtp valor={codigo} onChange={digitar} estado={estado} onFimOk={() => setMostrarReserva(true)} />
      {err && <p className="text-center text-[13px] text-bad" role="alert">{err}</p>}
      {voltar}
    </div>
  );
}
