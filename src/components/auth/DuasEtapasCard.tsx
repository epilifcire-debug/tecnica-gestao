import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Layout";
import { Badge } from "@/components/ui/Feedback";
import { Field, Input, PasswordInput } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { friendlyError } from "@/lib/errors";
import { CadastroAutenticador } from "./CadastroAutenticador";

/** Perfil de Admin e Master: liga as duas etapas ou troca o celular (que também gera códigos de reserva novos). */
export function DuasEtapasCard() {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ["duas-etapas"], queryFn: () => api().twoStepStatus() });
  const [aberto, setAberto] = useState(false);
  const [senha, setSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  const [passo, setPasso] = useState<"confirmar" | "cadastro">("confirmar");
  const abrir = () => { setSenha(""); setCodigo(""); setPasso("confirmar"); setAberto(true); };
  const fechar = () => { setAberto(false); setSenha(""); setCodigo(""); qc.invalidateQueries({ queryKey: ["duas-etapas"] }); };
  const d = st.data;
  const pedeCodigo = !!d?.ativo && d.modo !== "desligada";

  return (
    <Card title="Duas etapas" icon={<ShieldCheck className="h-4 w-4" />} action={d ? <Badge tone={d.ativo ? "ok" : "warn"}>{d.ativo ? "Ligadas" : "Desligadas"}</Badge> : undefined}>
      {st.error ? <p className="text-sm text-bad" role="alert">{friendlyError(st.error)}</p> : !d ? <div className="h-16 animate-pulse rounded-xl bg-surface-2" /> : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-sm text-muted">{d.ativo
            ? <>Para entrar, você usa a senha e o código do Google Authenticator. {d.reserva === 1 ? "Resta 1 código" : `Restam ${d.reserva} códigos`} de reserva.</>
            : <>Com o Google Authenticator, a senha sozinha não abre a sua conta.</>}</p>
          <Button variant="secondary" onClick={abrir}>{d.ativo ? "Trocar celular ou códigos" : "Ligar duas etapas"}</Button>
        </div>
      )}
      <Modal open={aberto} onClose={fechar} title={d?.ativo ? "Cadastrar de novo" : "Ligar duas etapas"} size="sm">
        {passo === "confirmar" ? (
          <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (senha && (!pedeCodigo || codigo.trim())) setPasso("cadastro"); }}>
            <Field label="Sua senha" htmlFor="de-senha" required><PasswordInput id="de-senha" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></Field>
            {pedeCodigo && <Field label="Código atual" htmlFor="de-codigo" hint="Do Google Authenticator ou um código de reserva." required><Input id="de-codigo" autoComplete="one-time-code" value={codigo} maxLength={14} onChange={(e) => setCodigo(e.target.value)} /></Field>}
            <Button type="submit" className="w-full" disabled={!senha || (pedeCodigo && !codigo.trim())}>Continuar</Button>
          </form>
        ) : (
          <CadastroAutenticador senha={senha} codigoAtual={codigo || undefined} textoFinal="Já guardei" onPronto={() => { fechar(); toast.success("Duas etapas ligadas. Os outros aparelhos vão pedir para entrar de novo."); }} />
        )}
      </Modal>
    </Card>
  );
}
