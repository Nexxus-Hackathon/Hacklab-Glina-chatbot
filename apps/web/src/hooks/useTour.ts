import { useCallback, useEffect, useRef, useState } from "react";
import { loadTourSeen, saveTourSeen } from "../lib/tour";

export interface TourControl {
  /** O tour está aberto por cima da tela. */
  active: boolean;
  /** Abre o tour do primeiro passo (o botão "Refazer o tour"). */
  start(): void;
  /** Fecha o tour, concluído ou pulado: dos dois jeitos ele conta como visto. */
  close(): void;
}

/**
 * O ESTADO DO TOUR. Com `autoStart`, abre uma vez, quando a tela está pronta (a abertura acabou) e o navegador não
 * tem a marca de visto (lib/tour.ts). Fechar grava a marca; quem fechou e abriu de novo pelo botão vê tudo outra vez.
 */
export function useTour({ autoStart }: { autoStart: boolean }): TourControl {
  const [active, setActive] = useState(false);
  const started = useRef(false);
  const start = useCallback(() => setActive(true), []);
  const close = useCallback(() => {
    saveTourSeen();
    setActive(false);
  }, []);
  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    if (!loadTourSeen()) setActive(true);
  }, [autoStart]);
  return { active, start, close };
}
