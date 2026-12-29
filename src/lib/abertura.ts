// Abertura da Técnica: as três barras da logo entram, respiram enquanto o painel carrega e viram as janelas que mostram o painel.
//   entrarComLogo(ir)            depois do login: cobre a tela, chama ir() e espera o painel;
//   painelPronto()               quem está na tela avisa. Abre a camada do login ou a #abertura do index.html
//                                (app aberto já logado ou página atualizada);
//   trocarComLogo(card, onMeio)  troca entrar ↔ recuperar senha dentro do card: as barras crescem, cobrem e voltam para a logo.
// O desenho mora só no index.html; aqui ele é copiado e lido.
const molde = typeof document === "undefined" ? null : (document.getElementById("abertura")?.cloneNode(true) as HTMLElement | null);
const ABRIR_MS = 760;
const TROCA_MS = 1100;
const ESPERA_MAX = 8000; // painel não respondeu: abre assim mesmo, com o carregando por baixo

const parado = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const espera = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const limita = (t: number) => Math.min(1, Math.max(0, t));
let avisar: (() => void) | null = null; // entrada em andamento, esperando o painel

type Caixa = { x: number; y: number; w: number; h: number; r: number };
const ret = ({ x, y, w, h, r }: Caixa) => {
  r = Math.min(r, w / 2, h / 2);
  const n = (v: number) => v.toFixed(1);
  return `M${n(x + r)} ${n(y)}H${n(x + w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + w)} ${n(y + r)}V${n(y + h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + w - r)} ${n(y + h)}H${n(x + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + h - r)}V${n(y + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`;
};
const mistura = (a: Caixa, b: Caixa, t: number): Caixa => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t, r: a.r + (b.r - a.r) * t });

/** As três faixas que cobrem uma área L×A. sobra: quanto cada faixa passa da vizinha (0 nas janelas, que não podem se sobrepor). */
const faixas = (L: number, A: number, sobra = 0): Caixa[] =>
  [0, 1, 2].map((i) => {
    const y0 = i ? (i * A) / 3 - sobra : -2, y1 = i < 2 ? ((i + 1) * A) / 3 + sobra : A + 2;
    return { x: -2, y: y0, w: L + 4, h: y1 - y0, r: 0 };
  });

/** A logo no meio de uma área L×A (mesma proporção do logo-mark.svg: barras 120×18, vão 13). */
const logoNoMeio = (L: number, A: number): Caixa[] => {
  const w = Math.min(L * 0.34, 132), h = (w * 18) / 120, vao = (w * 13) / 120, y0 = A / 2 - (3 * h + 2 * vao) / 2;
  return [0, 1, 2].map((i) => ({ x: (L - w) / 2, y: y0 + i * (h + vao), w, h, r: (w * 3) / 120 }));
};

/** Barra i no ponto p da ida (de → para), com a de cima saindo primeiro. */
const passo = (de: Caixa[], para: Caixa[], p: number) => de.map((c, i) => mistura(c, para[i], ease(limita((p - i * 0.09) / 0.82))));

/** As barras da logo crescem como janelas até sobrar só o painel. */
function abrir(camada: HTMLElement) {
  const { innerWidth: L, innerHeight: A } = window;
  const de = [...camada.querySelectorAll<SVGRectElement>(".ab-barra")].map((b) => {
    const r = b.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, r: (r.height * 3) / 18 };
  });
  const para = faixas(L, A);

  // por cima das janelas: no começo ainda são as barras cheias, que somem aos poucos, e um filete perolado em volta
  const topo = document.createElement("div");
  topo.className = "abertura-topo";
  topo.setAttribute("aria-hidden", "true");
  topo.style.cssText = "position:fixed;inset:0;z-index:2147483001;pointer-events:none;overflow:hidden";
  topo.innerHTML = `<svg width="100%" height="100%"><path fill="#F5F5F5"/><path fill="none" stroke="#E2DED6" stroke-width="2.5"/></svg>`;
  document.body.append(topo);
  const [cheio, filete] = topo.querySelectorAll("path");
  camada.style.pointerEvents = "none"; // já dá para tocar no painel

  return new Promise<void>((fim) => {
    let t0: number | undefined;
    requestAnimationFrame(function quadro(agora) {
      t0 ??= agora;
      const p = Math.min(1, (agora - t0) / ABRIR_MS), d = passo(de, para, p).map(ret).join("");
      camada.style.clipPath = `path(evenodd, "M0 0L${L} 0L${L} ${A}L0 ${A}Z${d}")`;
      cheio.setAttribute("d", d); filete.setAttribute("d", d);
      cheio.style.opacity = String(Math.max(0, 1 - p / 0.3));
      filete.style.opacity = String(Math.min(1, (1 - p) / 0.25));
      if (p < 1) return requestAnimationFrame(quadro);
      topo.remove(); fim();
    });
  });
}

export async function entrarComLogo(ir: () => unknown) {
  if (!molde || avisar || parado()) { await ir(); return; }
  const camada = molde.cloneNode(true) as HTMLElement;
  camada.removeAttribute("id");
  camada.className = "abertura-entrar";
  camada.querySelector(".abertura-demora")?.remove();
  const pronto = new Promise<void>((ok) => { avisar = ok; });
  document.body.append(camada);
  try {
    await espera(300); // cobriu: troca a tela por baixo
    await ir();
    await Promise.all([espera(1100), Promise.race([pronto, espera(ESPERA_MAX)])]); // as barras terminam de entrar
    await abrir(camada);
  } finally { avisar = null; camada.remove(); }
}

/** anima: false no login e nas telas de erro. Chamar de novo não faz nada. */
export async function painelPronto({ anima = true } = {}) {
  if (avisar) return avisar();
  const camada = document.getElementById("abertura");
  if (!camada || camada.dataset.saindo) return;
  const apareceu = getComputedStyle(camada).visibility === "visible"; // abriu em menos de 300 ms: nem chegou a mostrar
  if (!anima || !apareceu || parado()) return camada.remove();
  camada.dataset.saindo = "1";
  // termina a chegada depressa, em vez de cortar as barras no meio do caminho
  const chegada = camada.getAnimations({ subtree: true }).filter((a) => ["ab-entra", "ab-surge"].includes((a as CSSAnimation).animationName));
  await Promise.all(chegada.map((a) => { a.playbackRate = 2.5; return a.finished.catch(() => {}); }));
  await abrir(camada);
  camada.remove();
}

/** Troca o conteúdo do card: a logo aparece no meio, as barras crescem até cobrir, onMeio roda coberto e elas voltam para a logo. */
export function trocarComLogo(card: HTMLElement, onMeio: () => unknown) {
  if (card.dataset.transicao) return Promise.resolve(false);
  if (parado()) return Promise.resolve(onMeio()).then(() => true);
  card.dataset.transicao = "logo";
  const { width: L, height: A } = card.getBoundingClientRect();
  const logo = logoNoMeio(L, A), cobre = faixas(L, A, 1);
  const camada = (cor: string, z: number) => {
    const el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = `position:absolute;inset:0;z-index:${z};pointer-events:none;background:var(${cor});clip-path:path("M0 0Z")`;
    card.append(el);
    return el;
  };
  const corpo = camada("--transicao", 50), borda = camada("--transicao-borda", 49);
  const larga = (c: Caixa): Caixa => ({ x: c.x - 2, y: c.y - 2, w: c.w + 4, h: c.h + 4, r: c.r + 2 }); // filete em volta de cada barra
  const desenha = (cs: Caixa[], sumir: number) => {
    corpo.style.clipPath = `path("${cs.map(ret).join("")}")`;
    borda.style.clipPath = `path("${cs.map(larga).map(ret).join("")}")`;
    corpo.style.opacity = borda.style.opacity = String(sumir);
  };
  let t0 = performance.now(), trocou = false;
  return new Promise<boolean>((fim) => {
    requestAnimationFrame(function quadro(agora) {
      const t = limita((agora - t0) / TROCA_MS);
      // 0–0,12 logo surge · 0,12–0,5 cresce e cobre · 0,5–0,88 recolhe · 0,88–1 some
      if (t < 0.5) desenha(passo(logo, cobre, limita((t - 0.12) / 0.38)), limita(t / 0.12));
      else desenha(passo(cobre, logo, limita((t - 0.5) / 0.38)), limita((1 - t) / 0.12));
      if (!trocou && t >= 0.5) {
        trocou = true;
        const r = onMeio();
        if (r instanceof Promise) {
          const pausa = performance.now();
          r.finally(() => { t0 += performance.now() - pausa; requestAnimationFrame(quadro); });
          return;
        }
      }
      if (t < 1) return requestAnimationFrame(quadro);
      corpo.remove(); borda.remove(); delete card.dataset.transicao;
      fim(true);
    });
  });
}
