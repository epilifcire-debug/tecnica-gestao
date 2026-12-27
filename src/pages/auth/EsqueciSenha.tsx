import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/data/api";
import { Button } from "@/components/ui/Button";
import { Field, Input, PasswordInput } from "@/components/ui/Form";
import CodigoOtp, { type EstadoOtp } from "@/components/auth/CodigoOtp";
import { friendlyError } from "@/lib/errors";
import { AuthLayout } from "./AuthLayout";

// Criar ou recuperar senha por código de 6 números (padrão EFCsys: skill recuperar-senha).
// O código vai pelo WhatsApp da conta (bot da Técnica). Sem WhatsApp, o administrador gera uma senha provisória.
export default function EsqueciSenha() {
  const nav = useNavigate();
  const [passo, setPasso] = useState<"pedir" | "codigo" | "senha">("pedir");
  const [login, setLogin] = useState("");
  const [codigo, setCodigo] = useState("");
  const [estado, setEstado] = useState<EstadoOtp>("digitando");
  const [s1, setS1] = useState("");
  const [s2, setS2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pedir = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (login.trim().length < 3) { setErr("Informe seu usuário ou e-mail."); return; }
    setBusy(true); setErr(null);
    try {
      await api().requestPasswordReset(login);
      setCodigo(""); setEstado("digitando"); setPasso("codigo");
    } catch (x) { setErr(friendlyError(x)); } finally { setBusy(false); }
  };

  const digitar = async (v: string) => {
    setCodigo(v); setErr(null);
    if (estado === "erro") setEstado("digitando");
    if (v.length !== 6) return;
    setEstado("conferindo");
    try { await api().verifyResetCode(login, v); setEstado("ok"); }
    catch (x) { setEstado("erro"); setErr(friendlyError(x)); setTimeout(() => setCodigo(""), 450); }
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (s1.length < 8) { setErr("A senha precisa ter ao menos 8 caracteres."); return; }
    if (s1 !== s2) { setErr("As senhas não conferem."); return; }
    setBusy(true); setErr(null);
    try {
      await api().confirmResetCode(login, codigo, s1); // já entra: o login segue pelo aviso de sessão
      toast.success("Senha criada. Bem-vindo!");
      nav("/", { replace: true });
    } catch (x) { setErr(friendlyError(x)); } finally { setBusy(false); }
  };

  return (
    <AuthLayout>
      <Link to="/login" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Voltar para entrar</Link>
      {passo === "pedir" && (
        <>
          <h1 className="text-2xl font-bold">Criar ou recuperar senha</h1>
          <p className="mt-1 text-sm text-muted">Informe seu usuário ou e-mail. Enviamos um código de 6 números para o WhatsApp da sua conta. Sem WhatsApp cadastrado, peça uma senha provisória ao administrador.</p>
          <form onSubmit={pedir} noValidate className="mt-6 space-y-4">
            <Field label="Usuário ou e-mail" htmlFor="login" error={err} required>
              <Input id="login" autoComplete="username" autoCapitalize="none" placeholder="seu.usuario" value={login} invalid={!!err}
                onChange={(e) => { setLogin(e.target.value); setErr(null); }} disabled={busy} />
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy}>Enviar código</Button>
          </form>
        </>
      )}
      {passo === "codigo" && (
        <>
          <h1 className="text-2xl font-bold">Digite o código</h1>
          <p className="mt-1 text-sm text-muted" role="status">Se a conta tiver WhatsApp cadastrado, o código chega em instantes. Ele vale 10 minutos.</p>
          <div className="mt-8"><CodigoOtp valor={codigo} onChange={digitar} estado={estado} onFimOk={() => { setPasso("senha"); setErr(null); }} /></div>
          {err && <p className="mt-4 text-center text-[13px] text-bad" role="alert">{err}</p>}
          <div className="mt-8 flex justify-center">
            <button type="button" className="text-sm text-pearl-soft hover:underline disabled:opacity-50" disabled={busy} onClick={() => pedir()}>Reenviar código</button>
          </div>
        </>
      )}
      {passo === "senha" && (
        <>
          <h1 className="text-2xl font-bold">Crie sua nova senha</h1>
          <p className="mt-1 text-sm text-muted">Mínimo de 8 caracteres.</p>
          <form onSubmit={salvar} noValidate className="mt-6 space-y-4">
            <Field label="Nova senha" htmlFor="s1" required>
              <PasswordInput id="s1" autoComplete="new-password" value={s1} onChange={(e) => { setS1(e.target.value); setErr(null); }} disabled={busy} />
            </Field>
            <Field label="Confirmar nova senha" htmlFor="s2" required error={err}>
              <PasswordInput id="s2" autoComplete="new-password" value={s2} invalid={!!err} onChange={(e) => { setS2(e.target.value); setErr(null); }} disabled={busy} />
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy}>Salvar e entrar</Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
