import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, type AuthSnapshot } from "@/data/api";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Form";
import CodigoOtp, { type EstadoOtp } from "@/components/auth/CodigoOtp";
import { friendlyError } from "@/lib/errors";

/** Segunda etapa do login de Admin e Master: código do Google Authenticator ou código de reserva. */
export function EtapaCodigo({ onVoltar, onMudar, onEntrar }: { onVoltar: () => void; onMudar: (digitos: number, estado: EstadoOtp) => void; onEntrar: (s: AuthSnapshot) => void }) {
  const [reserva, setReserva] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [estado, setEstado] = useState<EstadoOtp>("digitando");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pronto = useRef<AuthSnapshot | null>(null);

  // o cadeado fica no lado da marca do card: acompanha o código daqui (o de reserva não tem 6 números)
  useEffect(() => { onMudar(reserva ? 0 : codigo.length, estado); }, [reserva, codigo, estado]); // eslint-disable-line react-hooks/exhaustive-deps

  const digitar = async (v: string) => {
    setCodigo(v); setErr(null);
    if (estado === "erro") setEstado("digitando");
    if (v.length !== 6) return;
    setEstado("conferindo");
    try { pronto.current = await api().confirmStep(v); setEstado("ok"); }
    catch (x) { setEstado("erro"); setErr(friendlyError(x)); setTimeout(() => setCodigo(""), 450); }
  };
  const enviarReserva = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (codigo.replace(/[^a-z0-9]/gi, "").length !== 10) { setErr("O código de reserva tem 10 letras e números."); return; }
    setBusy(true); setErr(null);
    try { onEntrar(await api().confirmStep(codigo)); }
    catch (x) { setErr(friendlyError(x)); setBusy(false); }
  };
  const alternar = () => { setReserva((r) => !r); setCodigo(""); setErr(null); setEstado("digitando"); };

  return (
    <div className="auth-entra">
      <button type="button" onClick={onVoltar} className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Voltar para a senha</button>
      <h2 className="text-2xl font-bold">{reserva ? "Código de reserva" : "Confirme que é você"}</h2>
      <p className="mt-1 text-sm text-muted">{reserva ? "Digite um dos códigos que você guardou. Cada um vale uma vez." : "Abra o Google Authenticator e digite o código da Técnica Gestão."}</p>
      {reserva ? (
        <form onSubmit={enviarReserva} noValidate className="mt-6 space-y-4">
          <Field label="Código de reserva" htmlFor="reserva" error={err} required>
            <Input id="reserva" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCDE-23456" maxLength={14} value={codigo} invalid={!!err}
              onChange={(e) => { setCodigo(e.target.value); setErr(null); }} disabled={busy} />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy}>Entrar</Button>
        </form>
      ) : (
        <>
          <div className="mt-8"><CodigoOtp valor={codigo} onChange={digitar} estado={estado} visto={false} onFimOk={() => pronto.current && onEntrar(pronto.current)} /></div>
          {err && <p className="mt-4 text-center text-[13px] text-bad" role="alert">{err}</p>}
        </>
      )}
      <div className="mt-8 flex justify-center">
        <button type="button" className="text-sm text-pearl-soft hover:underline" onClick={alternar}>{reserva ? "Usar o Google Authenticator" : "Usar código de reserva"}</button>
      </div>
    </div>
  );
}
