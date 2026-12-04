import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import { useI18n } from "../i18n";
import type { Gaze } from "../hooks/useGaze";
import { gazeToward } from "../lib/rig";
import { BEATS, sceneLook } from "../lib/scene";
import type { Scene } from "../lib/scene";
import type { LinaHandle } from "./Lina";

interface Point {
  x: number;
  y: number;
}

const CONFETTI = ["#ffe58a", "#0b6b52", "#8a3b12", "#fffdf7", "#c77700"];
const COINS = [0, 1, 2, 3];

/** Os papéis de confete: posição, queda e giro sorteados uma vez por cena. */
function confetti(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    left: Math.random() * 100,
    color: CONFETTI[i % CONFETTI.length],
    drift: (Math.random() - 0.5) * 160,
    spin: (Math.random() - 0.5) * 900,
    duration: 1700 + Math.random() * 1500,
    delay: Math.random() * 900,
  }));
}

/** A mesa guarda as respostas da conversa uma embaixo da outra: a cena é com a que está à vista. */
const onDeskOf = (page: Element): Element => page.querySelector(".desk__page--on") ?? page;

/**
 * A LINA EM CENA, na mesa. Uma camada por cima da página, que não recebe clique, onde a Lina faz a resposta: a linha
 * que sai do dedo dela até o item citado, as moedas da taxa que vão para o cofrinho, os dois documentos que se
 * contradizem nas mãos, a pergunta recusada com o carimbo, o confete do gabarito. O roteiro vem de lib/scene.ts;
 * aqui só se desenha e se diz para onde ela olha (`onGaze`). A cada quadro a camada pergunta à Lina onde estão o
 * dedo e as palmas, então tudo acompanha o gesto dela. Quem pede menos movimento não vê esta camada: a mesa já
 * mostra o grifo e os carimbos parados. Com a Lina em cima da mesa em vez de ao lado (janela estreita), também não.
 */
export function LinaScene({
  scene,
  sceneKey,
  lina,
  onGaze,
}: {
  scene: Scene | null;
  /** Muda a cada resposta: a cena recomeça. Voltando a mesma (depois de um clique na Lina), ela aparece já no fim. */
  sceneKey: string;
  lina: RefObject<LinaHandle | null>;
  /** Para onde a Lina olha nesta parte da cena, ou null para ela voltar ao olhar de sempre. */
  onGaze: (gaze: Gaze | null) => void;
}) {
  const { t } = useI18n();
  const [calm] = useState(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [beat, setBeat] = useState(0);
  const played = useRef("");
  const root = useRef<HTMLDivElement>(null);
  const path = useRef<SVGPathElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const coins = useRef<(HTMLSpanElement | null)[]>([]);
  const kind = scene?.kind ?? null;
  const bits = useMemo(() => (kind === "confetti" ? confetti(70) : []), [kind, sceneKey]);

  // o relógio da cena: cada tempo de BEATS avança um passo
  useEffect(() => {
    if (!kind || calm) return;
    const times = BEATS[kind];
    if (played.current === sceneKey) {
      setBeat(times.length);
      return;
    }
    setBeat(0);
    const timers = times.map((ms, i) =>
      window.setTimeout(() => {
        setBeat(i + 1);
        if (i === times.length - 1) played.current = sceneKey;
      }, ms),
    );
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [kind, sceneKey, calm]);

  // a cada quadro: a linha acompanha a ponta do dedo, e os papéis acompanham as mãos
  useEffect(() => {
    if (!kind || calm) return;
    const page = root.current?.parentElement;
    if (!page) return;
    let id = requestAnimationFrame(function loop() {
      id = requestAnimationFrame(loop);
      const origin = root.current?.getBoundingClientRect();
      const handle = lina.current;
      if (!root.current || !origin || !handle) return;
      // em janela estreita a Lina fica em cima da mesa, não ao lado: o que liga ela ao papel não é desenhado
      const desk = page.querySelector(".desk-col")?.getBoundingClientRect();
      const box = handle.box();
      const beside = kind === "confetti" || (!!desk && !!box && box.right <= desk.left + 1);
      root.current.style.display = beside ? "" : "none";
      if (!beside) return;
      const local = (p: Point | null) => (p ? { x: p.x - origin.left, y: p.y - origin.top } : null);
      const place = (el: HTMLElement | null, p: Point | null) => {
        if (!el) return;
        el.style.visibility = p ? "visible" : "hidden";
        if (p) el.style.translate = `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`;
      };
      if (kind === "point" && path.current && dot.current) {
        const item = onDeskOf(page).querySelector(".stack__front .sheet__cited strong")?.getBoundingClientRect();
        const a = local(handle.point("tip"));
        const b = item ? local({ x: item.left - 9, y: item.top + item.height / 2 }) : null;
        const on = !!a && !!b;
        path.current.style.visibility = dot.current.style.visibility = on ? "visible" : "hidden";
        if (a && b) {
          path.current.setAttribute("d", `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${((a.x + b.x) / 2).toFixed(1)} ${(Math.min(a.y, b.y) - 46).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
          dot.current.setAttribute("cx", b.x.toFixed(1));
          dot.current.setAttribute("cy", b.y.toFixed(1));
        }
      }
      if (kind === "weigh") {
        place(left.current, local(handle.point("palmL")));
        place(right.current, local(handle.point("palmR")));
      }
      if (kind === "refuse") {
        // o papel fica na frente dela, da cintura para baixo, dentro da coluna: não cobre a folha da mesa
        place(note.current, local(box ? { x: box.left + box.width / 2, y: box.top + box.height * 0.66 } : null));
      }
    });
    return () => cancelAnimationFrame(id);
  }, [kind, calm, lina]);

  // as moedas saem do trecho grifado e caem no cofrinho
  useEffect(() => {
    if (kind !== "coins" || beat !== 1) return;
    const origin = root.current?.getBoundingClientRect();
    const page = root.current?.parentElement;
    const mark = page ? onDeskOf(page).querySelector(".stack__front .sheet__mark")?.getClientRects()[0] : undefined;
    const slot = lina.current?.point("slot");
    if (!origin || !mark || !slot) return;
    const a = { x: mark.left + Math.min(mark.width, 160) - origin.left, y: mark.top + mark.height / 2 - origin.top };
    const b = { x: slot.x - origin.left, y: slot.y - origin.top };
    const flights = coins.current.map((coin, i) =>
      coin?.animate(
        [
          { transform: `translate(${a.x}px, ${a.y}px) scale(0.6)`, opacity: 0 },
          { opacity: 1, offset: 0.15 },
          { transform: `translate(${(a.x + b.x) / 2}px, ${Math.min(a.y, b.y) - 90}px) scale(1)`, opacity: 1, offset: 0.5 },
          { transform: `translate(${b.x}px, ${b.y}px) scale(0.5)`, opacity: 1, offset: 0.95 },
          { transform: `translate(${b.x}px, ${b.y + 6}px) scale(0.3)`, opacity: 0 },
        ],
        { duration: 850, delay: i * 190, easing: "ease-in-out", fill: "both" },
      ),
    );
    return () => flights.forEach((flight) => flight?.cancel());
  }, [kind, beat, lina]);

  // o olhar de cada passo
  useEffect(() => {
    if (!kind || calm) return;
    const page = root.current?.parentElement;
    const handle = lina.current;
    const box = handle?.box();
    if (!page || !handle || !box) return;
    const head = { x: box.left + box.width / 2, y: box.top + box.height * 0.3 };
    const middle = (el: Element | null | undefined) => {
      const r = el?.getBoundingClientRect();
      return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    };
    const palm = (id: "palmL" | "palmR", dx: number) => {
      const p = handle.point(id);
      return p ? { x: p.x + dx, y: p.y - 30 } : null;
    };
    const targets: Record<ReturnType<typeof sceneLook>, Point | null> = {
      sheet: middle(onDeskOf(page).querySelector(".stack__front .sheet__cited")),
      folder: middle(onDeskOf(page).querySelector(".empty__folder")),
      left: palm("palmL", -70),
      right: palm("palmR", 70),
      note: middle(note.current),
      away: { x: box.left - 220, y: box.top + box.height * 0.2 },
      ahead: null,
    };
    const target = targets[sceneLook(kind, beat)];
    onGaze(target ? gazeToward(head, target) : null);
  }, [kind, beat, calm, lina, onGaze]);
  useEffect(() => () => onGaze(null), [kind, sceneKey, onGaze]);

  if (!scene || calm) return null;
  return (
    <div ref={root} className={`scene scene--${scene.kind} scene--beat-${beat}`} aria-hidden="true">
      {scene.kind === "point" && (
        <svg className={`scene__ink${beat >= 1 ? " scene__ink--on" : ""}`}>
          <path ref={path} pathLength={1} d="" />
          <circle ref={dot} r={4.5} />
        </svg>
      )}
      {scene.kind === "coins" &&
        COINS.map((i) => (
          <span
            key={i}
            ref={(el) => {
              coins.current[i] = el;
            }}
            className="scene__coin"
          />
        ))}
      {scene.kind === "weigh" && (
        <>
          <div ref={left} className={`scene__card scene__card--left${beat >= 1 ? " scene__card--on" : ""}`}>
            <span>
              <small>{scene.left.title}</small>
              <b>{scene.left.section}</b>
            </span>
          </div>
          <div ref={right} className={`scene__card scene__card--right${beat >= 1 ? " scene__card--on" : ""}`}>
            <span>
              <small>{scene.right.title}</small>
              <b>{scene.right.section}</b>
            </span>
          </div>
        </>
      )}
      {scene.kind === "refuse" && (
        <div ref={note} className="scene__note">
          <span className={`scene__paper${beat >= 1 ? " scene__paper--on" : ""}${beat >= 3 ? " scene__paper--drop" : ""}`}>
            <small>{t.sceneNoteLabel}</small>
            <span className="scene__question">{scene.question}</span>
            <span className={`scene__stamp${beat >= 2 ? " scene__stamp--on" : ""}`}>{t.stampRefused}</span>
          </span>
        </div>
      )}
      {bits.map((bit, i) => (
        <span
          key={i}
          className="scene__bit"
          style={{ left: `${bit.left}%`, background: bit.color, animationDuration: `${bit.duration}ms`, animationDelay: `${bit.delay}ms`, "--dx": `${bit.drift}px`, "--spin": `${bit.spin}deg` } as CSSProperties}
        />
      ))}
    </div>
  );
}
