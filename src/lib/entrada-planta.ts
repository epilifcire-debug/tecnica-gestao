// Entrada no painel da Técnica ("planta"): prancha preta com grade; o traço perolado desenha a planta de uma
// estrutura, as três barras da logo sobem como andares, o nome aparece e a tela abre já no painel.
// onMeio roda com a tela coberta (troca de rota); se devolver Promise, a prancha espera. ~1,9 s no total.
const CSS = `
.planta{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:#09090B;color:#E2DED6;
 background-image:linear-gradient(rgba(226,222,214,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(226,222,214,.07) 1px,transparent 1px);
 background-size:28px 28px;animation:planta-in .28s ease-out both}
.planta svg{width:min(320px,72vw);height:auto;overflow:visible}
.planta .tr{fill:none;stroke:#E2DED6;stroke-width:1.4;stroke-linecap:round;stroke-dasharray:var(--l);stroke-dashoffset:var(--l);opacity:.75;animation:planta-tr .7s cubic-bezier(.65,0,.35,1) forwards;animation-delay:var(--d)}
.planta .cota{stroke-dasharray:3 4;opacity:.45}
.planta .bar{fill:#F5F5F5;transform-box:fill-box;transform-origin:50% 100%;transform:scaleY(0);animation:planta-bar .38s cubic-bezier(.2,.9,.25,1.2) forwards;animation-delay:var(--d)}
.planta .nome{font:600 30px/1 Montserrat,system-ui,sans-serif;letter-spacing:.14em;fill:#FAF8F4;opacity:0;animation:planta-nome .4s ease-out 1s forwards}
.planta .sub{font:400 9px/1 Montserrat,system-ui,sans-serif;letter-spacing:.5em;fill:#B0AAA0;opacity:0;animation:planta-nome .4s ease-out 1.12s forwards}
.planta.sai{animation:planta-sai .5s cubic-bezier(.65,0,.35,1) forwards}
@keyframes planta-in{from{opacity:0}}
@keyframes planta-tr{to{stroke-dashoffset:0}}
@keyframes planta-bar{to{transform:scaleY(1)}}
@keyframes planta-nome{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes planta-sai{to{opacity:0;transform:scale(1.04);filter:blur(2px)}}`;

const SVG = `<svg viewBox="0 0 240 200" aria-hidden="true">
 <path class="tr" style="--l:560;--d:.05s" d="M30 130 H210 V20 H30 Z"/>
 <path class="tr" style="--l:400;--d:.18s" d="M30 75 H210 M75 20 V130 M165 20 V130"/>
 <path class="tr" style="--l:300;--d:.3s" d="M30 20 L75 75 M75 20 L30 75 M165 20 L210 75 M210 20 L165 75"/>
 <path class="tr cota" style="--l:200;--d:.42s" d="M30 142 H210 M30 138 V146 M210 138 V146"/>
 <rect class="bar" style="--d:.62s" x="84" y="94" width="72" height="11" rx="1.5"/>
 <rect class="bar" style="--d:.74s" x="84" y="77" width="72" height="11" rx="1.5"/>
 <rect class="bar" style="--d:.86s" x="84" y="60" width="72" height="11" rx="1.5"/>
 <text class="nome" x="120" y="178" text-anchor="middle">TECNICA</text>
 <text class="sub" x="122" y="196" text-anchor="middle">GESTÃO DE OBRAS</text>
</svg>`;

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function entradaPlanta(onMeio: () => unknown) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { await onMeio(); return; }
  if (!document.getElementById("planta-css")) {
    const st = document.createElement("style"); st.id = "planta-css"; st.textContent = CSS; document.head.appendChild(st);
  }
  const el = document.createElement("div");
  el.className = "planta"; el.setAttribute("role", "status"); el.setAttribute("aria-label", "Entrando no painel");
  el.innerHTML = SVG;
  document.body.appendChild(el);
  try {
    await espera(300);                         // prancha cobriu: troca a tela por baixo
    await Promise.all([Promise.resolve(onMeio()), espera(1150)]); // termina o desenho e espera o painel
    el.classList.add("sai");
    await espera(500);
  } finally { el.remove(); }
}
