import { useEffect, useRef, useState, type CSSProperties } from 'react'
import './otp.css'

// Código de 6 números (WhatsApp ou e-mail). Um input de verdade fica por cima das caixas (colar, teclado numérico
// e o preenchimento automático de código do celular funcionam). estado: digitando | conferindo | erro | ok
// visto: ao acertar, as caixas viram o V; false só as deixa verdes (quem comemora é o Cadeado)
export type EstadoOtp = 'digitando' | 'conferindo' | 'erro' | 'ok'
export default function CodigoOtp({ valor, onChange, estado = 'digitando', visto = true, onFimOk }: { valor: string; onChange: (v: string) => void; estado?: EstadoOtp; visto?: boolean; onFimOk?: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [entrando, setEntrando] = useState(true) // pontos viram caixas só na primeira vez
  useEffect(() => {
    input.current?.focus()
    const t = setTimeout(() => setEntrando(false), 800)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    if (estado !== 'ok') return
    const reduzir = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const t = setTimeout(() => onFimOk?.(), reduzir ? 0 : 1850)
    return () => clearTimeout(t)
  }, [estado]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (estado === 'erro') input.current?.focus() }, [estado])

  return (
    <div className={`otp${entrando && estado === 'digitando' ? ' otp--entrada' : ''} otp--${estado}${visto ? '' : ' otp--sem-visto'}`} onClick={() => input.current?.focus()}>
      <input ref={input} className="otp-input" value={valor} aria-label="Código de 6 números"
        inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={estado === 'conferindo' || estado === 'ok'}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} aria-hidden="true" className={`otp-caixa${estado === 'digitando' && i === Math.min(valor.length, 5) ? ' ativa' : ''}`}
          style={{ '--i': i } as CSSProperties}>
          {valor[i] ? <span key={valor[i] + i} className="otp-digito">{valor[i]}</span> : null}
        </div>
      ))}
    </div>
  )
}
