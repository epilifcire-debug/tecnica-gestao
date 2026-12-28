// Abertura da Técnica: as três barras da logo sobem, o capacete cai em cima e vira a janela que mostra o painel.
//   entrarComCapacete(ir)  depois do login: cobre a tela, chama ir() e espera o painel;
//   painelPronto()         quem está na tela avisa. Abre a camada do login ou a #abertura do index.html
//                          (app aberto já logado ou página atualizada).
// O desenho mora só no index.html; aqui ele é copiado e lido.
const molde = typeof document === "undefined" ? null : (document.getElementById("abertura")?.cloneNode(true) as HTMLElement | null);
const CENTRO: [number, number] = [3, -5]; // ponto do capacete que vai para o meio da tela enquanto ele cresce
const RAIO = 17;                          // folga em volta desse ponto
const ABRIR_MS = 720;
const ESPERA_MAX = 8000;                  // painel não respondeu: abre assim mesmo, com o carregando por baixo

const parado = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const espera = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
let avisar: (() => void) | null = null; // entrada em andamento, esperando o painel

type Matriz = [number, number, number, number, number, number];
/** Reescreve o desenho já na posição da tela: clip-path não aceita transform. Só comandos com pares x y. */
export const naTela = (d: string, [a, b, c, e, x0, y0]: Matriz) =>
  d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${(a * x + c * y + x0).toFixed(1)} ${(b * x + e * y + y0).toFixed(1)}`);

/** O capacete, de onde estiver, cresce como janela até sobrar só o painel. */
function abrir(camada: HTMLElement) {
  const casco = camada.querySelector<SVGPathElement>(".ab-casco")!;
  const d = casco.getAttribute("d")!;
  const m = casco.getScreenCTM()!;
  const { innerWidth: L, innerHeight: A } = window;
  const s0 = Math.hypot(m.a, m.b), s1 = (1.08 * Math.hypot(L, A)) / 2 / RAIO, giro = Math.atan2(m.b, m.a);
  const cx = m.a * CENTRO[0] + m.c * CENTRO[1] + m.e, cy = m.b * CENTRO[0] + m.d * CENTRO[1] + m.f;

  // contorno por cima da janela; no começo ainda é o capacete, que some aos poucos
  const topo = document.createElement("div");
  topo.className = "abertura-topo";
  topo.setAttribute("aria-hidden", "true");
  topo.style.cssText = "position:fixed;inset:0;z-index:2147483001;pointer-events:none;overflow:hidden";
  topo.innerHTML = `<svg width="100%" height="100%"><g><g>${casco.outerHTML}${camada.querySelector(".ab-riscos")!.outerHTML}</g><path d="${d}" fill="none" stroke="#E2DED6" stroke-width="3" vector-effect="non-scaling-stroke"/></g></svg>`;
  document.body.append(topo);
  const grupo = topo.querySelector("g")!, cheio = grupo.querySelector("g")!;
  camada.style.pointerEvents = "none"; // já dá para tocar no painel

  return new Promise<void>((fim) => {
    let t0: number | undefined;
    requestAnimationFrame(function quadro(agora) {
      t0 ??= agora;
      const p = Math.min(1, (agora - t0) / ABRIR_MS), z = p ** 1.7, q = 1 - z;
      const s = s0 * (s1 / s0) ** z, g = giro * q, cos = Math.cos(g) * s, sen = Math.sin(g) * s;
      const x = L / 2 + (cx - L / 2) * q, y = A / 2 + (cy - A / 2) * q;
      const mt: Matriz = [cos, sen, -sen, cos, x - cos * CENTRO[0] + sen * CENTRO[1], y - sen * CENTRO[0] - cos * CENTRO[1]];
      camada.style.clipPath = `path(evenodd, "M0 0L${L} 0L${L} ${A}L0 ${A}Z${naTela(d, mt)}")`;
      grupo.setAttribute("transform", `matrix(${mt.join(" ")})`);
      cheio.style.opacity = String(Math.max(0, 1 - p / 0.35));
      if (p < 1) return requestAnimationFrame(quadro);
      topo.remove(); fim();
    });
  });
}

export async function entrarComCapacete(ir: () => unknown) {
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
    await Promise.all([espera(1000), Promise.race([pronto, espera(ESPERA_MAX)])]); // o capacete termina de pousar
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
  // termina a chegada depressa, em vez de cortar o capacete no ar
  const chegada = camada.getAnimations({ subtree: true }).filter((a) => ["ab-cai", "ab-sobe", "ab-surge"].includes((a as CSSAnimation).animationName));
  await Promise.all(chegada.map((a) => { a.playbackRate = 2.5; return a.finished.catch(() => {}); }));
  await abrir(camada);
  camada.remove();
}
