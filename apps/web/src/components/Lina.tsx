import { useEffect } from "react";
import type { CSSProperties } from "react";
import { poseOf } from "../lib/lina";
import type { Look, Pose } from "../lib/lina";
import type { Gaze } from "../hooks/useGaze";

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
}

const POSES: Pose[] = ["ola", "prancheta", "pensando", "explicando", "cofrinho", "comparando", "bracos-cruzados", "alerta", "comemorando"];

/** Escala de cada pose para a cabeça ficar do mesmo tamanho: "braços cruzados" vem num enquadramento mais fechado. */
const POSE_FIT: Partial<Record<Pose, number>> = { "bracos-cruzados": 0.8 };

const art = (file: string) => `${import.meta.env.BASE_URL}lina/${file}.webp`;

/** As camadas de cada pose, de trás para a frente, e o tamanho do desenho. Cada parte anima em styles.css (.rig--pose). */
const RIG: Record<Pose, { w: number; h: number; layers: string[] }> = {
  ola: { w: 1024, h: 1536, layers: ["tail", "base", "hand", "blink"] },
  prancheta: { w: 1024, h: 1536, layers: ["tail", "base", "hand"] },
  pensando: { w: 1024, h: 1536, layers: ["tail", "base", "hand", "blink"] },
  explicando: { w: 1024, h: 1536, layers: ["tail", "base", "forearm", "blink"] },
  cofrinho: { w: 1024, h: 1536, layers: ["tail", "base", "piggy", "blink"] },
  comparando: { w: 1024, h: 1536, layers: ["tail", "base", "arm-left", "arm-right", "blink"] },
  "bracos-cruzados": { w: 600, h: 830, layers: ["tail", "foot", "base", "blink"] },
  alerta: { w: 1024, h: 1536, layers: ["tail", "base", "hand", "blink"] },
  comemorando: { w: 1024, h: 1536, layers: ["tail", "arm-left", "arm-right", "base", "blink"] },
};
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
 * Toda animação para quando o sistema pede menos movimento (styles.css).
 */
export function Lina({ size, look, label, gaze = { x: 0, y: 0 }, halo = false, onPoke, onHover, presses = 0, shakeKey = 0, pulsing = false }: LinaProps) {
  useEffect(preloadPoses, []);
  const small = !halo && size <= 64;
  const pad = halo ? Math.round(size * 0.24) : 0;
  const pose = poseOf(look);
  const motion = look.motion === "shake" ? `lina__motion--${shakeKey % 2 ? "shake-a" : "shake-b"}` : `lina__motion--${look.motion}`;
  const rootStyle = { "--lina": `${size}px`, "--pad": `${pad}px`, "--fit": POSE_FIT[pose] ?? 1 } as CSSProperties;

  const body = small ? (
    <span className={`lina__motion ${motion}`} aria-hidden="true">
      <span className={`lina__press ${replay("lina__press", presses)}`}>
        <img className="lina__face-img" src={art("rosto")} alt="" draggable={false} />
        <img className="lina__face-img lina__face-blink" src={art("rosto-blink")} alt="" draggable={false} />
      </span>
    </span>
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
            </span>
          </span>
        </span>
      </span>
    </>
  );

  const className = `lina lina--mood-${look.mood} lina--${look.tone}${small ? " lina--face" : " lina--figure"}${halo ? " lina--halo" : ""}${pulsing ? " lina--pulsing" : ""}`;
  if (!onPoke) {
    return (
      <span className={className} style={rootStyle} role="img" aria-label={label}>
        {body}
      </span>
    );
  }
  return (
    <button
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
