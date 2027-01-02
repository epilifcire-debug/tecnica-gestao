import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, LogIn } from "lucide-react";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/ui/Button";
import { Field, Input, PasswordInput } from "@/components/ui/Form";
import { friendlyError } from "@/lib/errors";
import { validEmail } from "@/lib/format";
import { IS_DEMO } from "@/lib/env";
import { AuthCard } from "./AuthCard";
import { Cadeado } from "@/components/auth/Cadeado";
import type { EstadoOtp } from "@/components/auth/CodigoOtp";
import { RecuperarSenha } from "./RecuperarSenha";
import { EtapaCodigo } from "./EtapaCodigo";
import { api } from "@/data/api";
import { setSegurarEntrada } from "@/auth/segurarEntrada";
import { entrarComLogo, trocarComLogo } from "@/lib/abertura";

const CadastroAutenticador = lazy(() => import("@/components/auth/CadastroAutenticador").then((m) => ({ default: m.CadastroAutenticador })));
type Modo = "entrar" | "recuperar" | "codigo" | "cadastrar";
const PAINEL: Record<Modo, [string, string, string]> = {
  entrar: ["PLANEJAMENTO · EXECUÇÃO · RESULTADOS", "Obras bem geridas, resultados reais.", "Entre com seu usuário ou e-mail para acompanhar obras, RDOs e compras."],
  recuperar: ["ACESSO", "Criar ou recuperar senha", "Enviamos um código de 6 números para o WhatsApp da sua conta."],
  codigo: ["ACESSO", "Mais uma etapa", "Contas de administrador entram com a senha e o código do Google Authenticator."],
  cadastrar: ["ACESSO", "Proteja a sua conta", "Contas de administrador agora usam o Google Authenticator. O cadastro é feito uma vez só."],
};
const DemoLogins = IS_DEMO ? lazy(() => import("./DemoLogins")) : null;

function statusMsg(st?: string): string | null {
  if (st === "inactive") return "Seu acesso está desativado. Procure o administrador.";
  if (st === "no_profile") return "Seu usuário não possui perfil de acesso configurado.";
  if (st === "error") return "Não foi possível validar seu acesso. Verifique sua conexão e tente novamente.";
  return null;
}

export default function Login({ inicial = "entrar" }: { inicial?: "entrar" | "recuperar" }) {
  const { signIn, status, etapa } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string; status?: string } };
  const [email, setEmail] = useState(() => new URLSearchParams(window.location.search).get("u")?.slice(0, 254) ?? ""); // link do WhatsApp: ?u=usuario
  const [senha, setSenha] = useState("");
  const [errors, setErrors] = useState<{ email?: string; senha?: string }>({});
  const [erro, setErro] = useState<string | null>(() => statusMsg(status) ?? statusMsg(loc.state?.status));
  // conta desativada ou sem perfil enquanto estava no app
  useEffect(() => { const m = statusMsg(status); if (m) setErro(m); }, [status]);
  const [busy, setBusy] = useState(false);
  const [modo, setModo] = useState<Modo>(etapa ?? inicial); // etapa: recarregou a página entre a senha e o código
  const [cadeado, setCadeado] = useState<{ digitos: number; estado: EstadoOtp }>({ digitos: 0, estado: "digitando" });
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => () => setSegurarEntrada(false), []);

  // troca entrar ↔ recuperar senha: as barras da logo cobrem o card e voltam (tabela "Quem usa qual" do efcsys-skills)
  const trocar = (proximo: Modo) => {
    if (!card.current) return setModo(proximo);
    trocarComLogo(card.current, () => { setModo(proximo); setErro(null); nav(proximo === "recuperar" ? "/esqueci-senha" : "/login", { replace: true, state: loc.state }); });
  };

  // login certo (ação que devolve false ainda não entrou): a logo cobre a tela, o painel carrega por baixo e as barras se abrem já no painel
  const entrarNoPainel = async (acao: () => Promise<unknown>) => {
    setSegurarEntrada(true);
    try { if ((await acao()) === false) { setSegurarEntrada(false); return; } } catch (x) { setSegurarEntrada(false); throw x; }
    await entrarComLogo(() => {
      const from = loc.state?.from;
      if (from && from !== "/login") nav(from, { replace: true });
      setSegurarEntrada(false);
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return; // impede múltiplos envios
    const er: typeof errors = {};
    const login = email.trim();
    if (!login) er.email = "Informe seu usuário ou e-mail.";
    else if (login.includes("@") && !validEmail(login)) er.email = "E-mail inválido.";
    else if (!login.includes("@") && login.length < 3) er.email = "Usuário inválido.";
    if (!senha) er.senha = "Informe sua senha.";
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true); setErro(null);
    try {
      await entrarNoPainel(async () => {
        const st = await signIn(email, senha);
        if (st === "codigo" || st === "cadastrar") { setSenha(""); trocar(st); return false; }
        // o AuthProvider valida perfil/ativo; PublicOnly redireciona conforme o papel
        const m = statusMsg(st);
        if (m) throw new Error(m);
      });
    } catch (err) {
      setErro(friendlyError(err, "Não foi possível entrar. Tente novamente."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard ref={card} painel={PAINEL[modo]} figura={modo === "codigo" ? <Cadeado {...cadeado} /> : undefined}>
      {modo === "codigo" ? (
        <EtapaCodigo onVoltar={() => trocar("entrar")} onMudar={(digitos, estado) => setCadeado({ digitos, estado })} onEntrar={(s) => entrarNoPainel(() => api().finishSignIn(s))} />
      ) : modo === "cadastrar" ? (
        <div className="auth-entra">
          <h2 className="mb-4 text-2xl font-bold">Cadastre o autenticador</h2>
          <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-surface-2" />}>
            <CadastroAutenticador onVoltar={() => trocar("entrar")} textoFinal="Já guardei, entrar" onPronto={(s) => entrarNoPainel(() => api().finishSignIn(s))} />
          </Suspense>
        </div>
      ) : modo === "recuperar" ? (
        <RecuperarSenha loginInicial={email} onVoltar={() => trocar("entrar")} onEntrar={entrarNoPainel} />
      ) : (
        <div className="auth-entra">
          <div className="text-center lg:text-left">
            <h2 className="text-2xl font-bold">Bem-vindo!</h2>
            <p className="mt-1 text-sm text-muted">Faça login para continuar</p>
          </div>
          <form onSubmit={submit} noValidate className="mt-7 space-y-4">
            {erro && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-bad/30 bg-bad/10 px-3.5 py-3 text-sm text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{erro}</div>}
            <Field label="Usuário ou e-mail" htmlFor="email" error={errors.email} required>
              <Input id="email" type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" placeholder="seu.usuario ou seu@email.com" value={email}
                invalid={!!errors.email} onChange={(e) => { setEmail(e.target.value); setErrors((x) => ({ ...x, email: undefined })); }} disabled={busy} />
            </Field>
            <Field label="Senha" htmlFor="senha" error={errors.senha} required>
              <PasswordInput id="senha" autoComplete="current-password" placeholder="••••••••" value={senha}
                invalid={!!errors.senha} onChange={(e) => { setSenha(e.target.value); setErrors((x) => ({ ...x, senha: undefined })); }} disabled={busy} />
            </Field>
            <div className="flex justify-end">
              <button type="button" onClick={() => trocar("recuperar")} className="text-sm text-pearl-soft hover:underline">Esqueci minha senha</button>
            </div>
            <Button type="submit" size="lg" className="w-full" loading={busy} icon={!busy && <LogIn className="h-4 w-4" />}>{busy ? "Entrando…" : "Entrar"}</Button>
          </form>
          {DemoLogins && <Suspense fallback={null}><DemoLogins onPick={(e: string) => { setEmail(e); setSenha("demonstracao"); }} /></Suspense>}
          <p className="mt-8 text-center text-xs text-muted">Acesso restrito. Contas são criadas pelo administrador.</p>
        </div>
      )}
    </AuthCard>
  );
}
