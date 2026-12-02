import type { CSSProperties } from "react";
import { faceFor } from "../lib/lina";
import type { Eye, Look } from "../lib/lina";
import type { Gaze } from "../hooks/useGaze";

interface LinaProps {
  /** Diâmetro em px. As medidas do rosto são as de uma Lina de 120 px, em escala. */
  size: number;
  look: Look;
  /** Nome para leitor de tela, com o humor: "Lina brava". */
  label: string;
  gaze?: Gaze;
  /** Brilho em volta, nas Linas grandes. */
  halo?: boolean;
  /** Com onPoke a Lina vira botão: clicar nela conta para o humor. */
  onPoke?: () => void;
  onHover?: (on: boolean) => void;
  /** Sobe a cada clique, para repetir o apertão e a onda. */
  presses?: number;
  /** Muda quando chega uma nova recusa, para a tremida recomeçar. */
  shakeKey?: number;
  /** Mini-Lina pulsando enquanto procura. */
  pulsing?: boolean;
}

const TONES = ["green", "amber", "blue", "red"] as const;

/** Alterna entre duas classes iguais: trocar a classe faz o navegador repetir a animação. */
const replay = (base: string, n: number) => (n ? `${base}--${n % 2 ? "a" : "b"}` : "");

function eyeStyle([w, h, r, rot]: Eye, k: number): CSSProperties {
  return { width: w * k, height: h * k, borderRadius: r * k, transform: `rotate(${rot}deg)` };
}

/**
 * A LINA. Uma bolha que respira, com olhos que piscam. O humor muda olhos, sobrancelhas, bochechas e boca; a cor e o
 * movimento vêm de `look` (lib/lina.ts). Toda animação para quando o sistema pede menos movimento (styles.css).
 */
export function Lina({ size, look, label, gaze = { x: 0, y: 0 }, halo = false, onPoke, onHover, presses = 0, shakeKey = 0, pulsing = false }: LinaProps) {
  const k = size / 120;
  const pad = halo ? Math.round(size * 0.24) : 0;
  const face = faceFor(look.mood);
  const motion = look.motion === "shake" ? `lina__motion--${shakeKey % 2 ? "shake-a" : "shake-b"}` : `lina__motion--${look.motion}`;
  const rootStyle = { "--k": k, "--lina": `${size}px`, "--pad": `${pad}px` } as CSSProperties;

  const body = (
    <>
      {halo && <span className="lina__halo" aria-hidden="true" />}
      {halo && presses > 0 && <span key={presses} className="lina__ripple" aria-hidden="true" />}
      <span className="lina__lean" aria-hidden="true" style={{ transform: `translate(${gaze.x * size * 0.06}px, ${gaze.y * size * 0.06}px)` }}>
        <span className={`lina__motion ${motion}`}>
          <span className={`lina__press ${replay("lina__press", presses)}`}>
            <span className={`lina__body${pulsing ? " lina__body--pulsing" : ""}`}>
              {TONES.map((tone) => (
                <span key={tone} className={`lina__layer lina__layer--${tone}`} />
              ))}
              <span className="lina__shine" />
              <span className="lina__gaze" style={{ transform: `translate(${gaze.x * size * 0.11}px, ${gaze.y * size * 0.09}px)` }}>
                <span className={`lina__face${look.mood === "thinking" ? " lina__face--scan" : ""}`}>
                  <span className={`lina__brows${face.brows ? " lina__brows--on" : ""}`}>
                    <span className="lina__brow" style={{ transform: `rotate(${face.brows?.[0] ?? 0}deg)` }} />
                    <span className="lina__brow" style={{ transform: `rotate(${face.brows?.[1] ?? 0}deg)` }} />
                  </span>
                  <span className="lina__eyes">
                    <span className="lina__eye" style={eyeStyle(face.eyes[0], k)} />
                    <span className="lina__eye" style={eyeStyle(face.eyes[1], k)} />
                  </span>
                  <span className="lina__cheeks" style={{ opacity: face.blush }}>
                    <span className="lina__cheek" />
                    <span className="lina__cheek" />
                  </span>
                  {face.mouth && <span className={`lina__mouth lina__mouth--${face.mouth}`} />}
                </span>
              </span>
            </span>
          </span>
        </span>
      </span>
    </>
  );

  const className = `lina lina--${look.tone}${halo ? " lina--halo" : ""}`;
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
