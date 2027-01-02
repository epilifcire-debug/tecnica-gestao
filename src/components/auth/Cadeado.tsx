import type { CSSProperties } from 'react'
import type { EstadoOtp } from './CodigoOtp'
import './cadeado.css'

const GIROS = [58, -47, -66, 52, 41, -61]
const ESPESSURA = Array.from({ length: 15 }, (_, i) => -22 + i * 3)
const ARCO = 'M25 140V62a50 50 0 0 1 100 0V98' // perna direita curta: é a que solta

/** Cadeado da segunda etapa: cada número encaixa um sexto da logo; só abre com estado "ok", que vem do servidor. */
export function Cadeado({ digitos, estado }: { digitos: number; estado: EstadoOtp }) {
  return (
    <div className={`cadeado cadeado--${estado}`} aria-hidden="true">
      <div className="cadeado-cena"><div className="cadeado-corpo">
        {ESPESSURA.map((z) => <div key={z} className="cadeado-camada" style={{ transform: `translateZ(${z}px)`, filter: `brightness(${0.62 + (z + 22) / 110})` }} />)}
        <svg className="cadeado-arco" viewBox="0 0 150 150" fill="none">
          <defs>
            <linearGradient id="cadeado-metal" x1="0" x2="1"><stop stopColor="#6f6d69" /><stop offset=".5" stopColor="#b9b5ae" /><stop offset="1" stopColor="#5c5a57" /></linearGradient>
            <filter id="cadeado-brilho" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" /></filter>
          </defs>
          <path d={ARCO} stroke="#45433f" strokeWidth="29" />
          <path d={ARCO} stroke="url(#cadeado-metal)" strokeWidth="26" />
          <path d={ARCO} stroke="#e9e5dd" strokeWidth="12" transform="translate(-3 -3)" filter="url(#cadeado-brilho)" />
          <path d={ARCO} stroke="#fff" strokeWidth="3.5" transform="translate(-5 -5)" filter="url(#cadeado-brilho)" />
        </svg>
        <div className="cadeado-frente"><div className="cadeado-janela">
          {GIROS.map((g, i) => <i key={i} className={`cadeado-pino${i < digitos ? ' dentro' : ''}`} style={{ '--g': `${g}deg`, '--i': i, top: 20.5 + Math.floor(i / 2) * 28 } as CSSProperties} />)}
        </div></div>
      </div></div>
      <div className="cadeado-selo">{estado === 'ok' ? 'Aberto' : 'Trancado'}</div>
    </div>
  )
}
