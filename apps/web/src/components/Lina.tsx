import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { CSSProperties, Ref } from "react";
import { poseOf } from "../lib/lina";
import type { Look, Pose } from "../lib/lina";
import { POSES, RIG } from "../lib/rig";
import type { MarkId } from "../lib/rig";
import type { Gaze } from "../hooks/useGaze";
import { LinaMesh, meshSupported } from "./LinaMesh";
import type { LinaMeshHandle } from "./LinaMesh";

/** O que as cenas da mesa perguntam à Lina. Posições em px da janela. */
export interface LinaHandle {
  /** Onde está um ponto marcado da pose de agora (ponta do dedo, palma...), ou null se a pose não tem esse ponto. */
  point: (id: MarkId) => { x: number; y: number } | null;
  /** O quadro dela na tela. */
  box: () => DOMRect | null;
}

interface LinaProps {
  /** Lado do quadro em px, sem o brilho em volta. Até 64 px (sem brilho), aparece só o rosto, num círculo. */
  size: number;
  look: Look;
  /** Nome para leitor de tela, com o humor: "Lina brava". */
  label: string;
  gaze?: Gaze;
  /** Brilho em volta, na cor do humor, nas Linas grandes. */
  halo?: boolean;
  /** Com onPoke a Lina vira botão: clicar nela conta para o humor. */
  onPoke?: () => void;
  onHover?: (on: boolean) => void;
  /** Sobe a cada clique, para repetir o apertão e a onda. */
  presses?: number;
  /** Muda quando chega uma nova recusa, para a tremida recomeçar. */
  shakeKey?: number;
  /** Rosto pulsando enquanto procura. */
  pulsing?: boolean;
  /** Desenha a Lina grande em malha (WebGL), onde o navegador deixa e o sistema não pede menos movimento. */
  mesh?: boolean;
  ref?: Ref<LinaHandle>;
}

const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const art = (file: string) => `${import.meta.env.BASE_URL}lina/${file}.webp`;
const layer = (pose: Pose, name: string) => art(`rig/${pose}/${name}`);

/** Baixa as poses uma vez, logo na primeira Lina: trocar de pose não espera a rede. */
let preloaded = false;
function preloadPoses() {
  if (preloaded || typeof Image === "undefined") return;
  preloaded = true;
  for (const pose of POSES) for (const name of RIG[pose].layers) new Image().src = layer(pose, name);
  for (const file of ["rosto", "rosto-blink"]) new Image().src = art(file);
}

/** Alterna entre duas classes iguais: trocar a classe faz o navegador repetir a animação. */
const replay = (base: string, n: number) => (n ? `${base}--${n % 2 ? "a" : "b"}` : "");

/**
 * A LINA, a mascote da Glina (kit oficial do Hacklab, em public/lina/). Cada humor tem a sua pose, e a cor do humor
 * fica no brilho atrás dela; a personagem nunca é recolorida nem esticada. O corpo inteiro pula, treme ou balança
 * conforme `look`, e se inclina na direção do mouse. Pequena, vira o rosto num círculo com o anel na cor do humor.
 * Toda animação para quando o sistema pede menos movimento (styles.css). Com `mesh`, a Lina grande é desenhada por
 * LinaMesh.tsx, sem o brilho; as cenas da mesa acham a ponta do dedo e as palmas pelo `ref`, nos dois desenhos.
 */
export function Lina({ size, look, label, gaze = { x: 0, y: 0 }, halo = false, onPoke, onHover, presses = 0, shakeKey = 0, pulsing = false, mesh = false, ref }: LinaProps) {
  useEffect(preloadPoses, []);
  const small = !halo && size <= 64;
  const pad = halo ? Math.round(size * 0.24) : 0;
  const pose = poseOf(look);
  const [lost, setLost] = useState(false);
  const [meshed] = useState(() => mesh && !small && meshSupported() && !calm());
  const drawn = meshed && !lost;
  const rootRef = useRef<HTMLElement>(null);
  const meshRef = useRef<LinaMeshHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      point: (id) => {
        if (meshRef.current) return meshRef.current.point(id);
        const mark = rootRef.current?.querySelector(`[data-mark="${id}"]`);
        if (!mark) return null;
        const at = mark.getBoundingClientRect();
        return { x: at.left, y: at.top };
      },
      box: () => rootRef.current?.getBoundingClientRect() ?? null,
    }),
    [],
  );
  const motion = look.motion === "shake" ? `lina__motion--${shakeKey % 2 ? "shake-a" : "shake-b"}` : `lina__motion--${look.motion}`;
  const rootStyle = { "--lina": `${size}px`, "--pad": `${pad}px`, "--fit": RIG[pose].fit } as CSSProperties;

  const body = small ? (
    <span className={`lina__motion ${motion}`} aria-hidden="true">
      <span className={`lina__press ${replay("lina__press", presses)}`}>
        <img className="lina__face-img" src={art("rosto")} alt="" draggable={false} />
        <img className="lina__face-img lina__face-blink" src={art("rosto-blink")} alt="" draggable={false} />
      </span>
    </span>
  ) : drawn ? (
    <LinaMesh ref={meshRef} pose={pose} motion={look.motion} gaze={gaze} presses={presses} motionKey={shakeKey} src={layer} onLost={() => setLost(true)} />
  ) : (
    <>
      {halo && <span className="lina__halo" aria-hidden="true" />}
      {halo && presses > 0 && <span key={presses} className="lina__ripple" aria-hidden="true" />}
      <span className="lina__lean" aria-hidden="true" style={{ transform: `translate(${gaze.x * size * 0.05}px, ${gaze.y * size * 0.03}px)` }}>
        <span className={`lina__motion ${motion}`}>
          <span className={`lina__press ${replay("lina__press", presses)}`}>
            {/* key: trocar de pose remonta a imagem e repete o aparecer */}
            <span key={pose} className={`lina__figure lina__rig rig--${pose} ${replay("tap", presses)}`} style={{ aspectRatio: `${RIG[pose].w} / ${RIG[pose].h}` }}>
              {RIG[pose].layers.map((name) => (
                <img key={name} className={`rig__${name}`} src={layer(pose, name)} alt="" draggable={false} />
              ))}
              {/* os pontos que as cenas procuram: cada um anda junto com a parte que o carrega */}
              {Object.entries(RIG[pose].marks).map(([id, mark]) => (
                <span key={id} className={`rig__${mark.layer} rig__mark`}>
                  <i data-mark={id} style={{ left: `${mark.at[0]}%`, top: `${mark.at[1]}%` }} />
                </span>
              ))}
            </span>
          </span>
        </span>
      </span>
    </>
  );

  const className = `lina lina--mood-${look.mood} lina--${look.tone}${small ? " lina--face" : " lina--figure"}${halo ? " lina--halo" : ""}${drawn ? " lina--mesh" : ""}${pulsing ? " lina--pulsing" : ""}`;
  if (!onPoke) {
    return (
      <span ref={rootRef} className={className} style={rootStyle} role="img" aria-label={label}>
        {body}
      </span>
    );
  }
  return (
    <button
      ref={rootRef as Ref<HTMLButtonElement>}
      type="button"
      className={`${className} lina--button`}
      style={rootStyle}
      aria-label={label}
      onClick={onPoke}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      onFocus={() => onHover?.(true)}
      onBlur={() => onHover?.(false)}
    >
      {body}
    </button>
  );
}
