import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

export interface Gaze {
  x: number;
  y: number;
}

const GLANCES: Gaze[] = [{ x: -0.8, y: -0.2 }, { x: 0.8, y: -0.25 }, { x: 0, y: 0 }, { x: 0.3, y: 0.6 }, { x: -0.35, y: 0.5 }, { x: 0, y: 0 }];

/**
 * Para onde a Lina olha: para o cursor, quando ele se mexe na página; parado o cursor por 4 s, ela dá umas olhadas
 * em volta. Valores de -1 a 1 em cada eixo, a partir do centro da Lina.
 */
export function useGaze(target: RefObject<HTMLElement | null>, followMouse: boolean): Gaze {
  const [gaze, setGaze] = useState<Gaze>({ x: 0, y: 0 });
  const lastMove = useRef(0);

  useEffect(() => {
    if (!followMouse) return;
    let frame = 0;
    let pending: Gaze | null = null;
    const onMove = (event: MouseEvent) => {
      const el = target.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = event.clientX - (r.left + r.width / 2);
      const dy = event.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / 280);
      pending = { x: (dx / d) * k, y: (dy / d) * k };
      lastMove.current = Date.now();
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (pending) setGaze(pending);
        });
      }
    };
    const onLeave = () => setGaze({ x: 0, y: 0 });
    window.addEventListener("mousemove", onMove);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
      cancelAnimationFrame(frame);
    };
  }, [target, followMouse]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (Date.now() - lastMove.current < 4000) return;
      setGaze(GLANCES[Math.floor(Math.random() * GLANCES.length)]);
    }, 2200);
    return () => window.clearInterval(id);
  }, []);

  return gaze;
}
