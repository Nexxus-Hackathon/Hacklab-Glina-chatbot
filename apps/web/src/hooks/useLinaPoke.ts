import { useCallback, useEffect, useRef, useState } from "react";
import { nextStreak, pokeHoldMs, pokeMood } from "../lib/lina";
import type { PokeMood } from "../lib/lina";

/**
 * Cliques na Lina. Cada clique conta na sequência (se veio logo depois do anterior) e muda o humor dela por alguns
 * segundos. `presses` sobe a cada clique, para a tela repetir o apertão e a onda.
 */
export function useLinaPoke() {
  const [state, setState] = useState<{ mood: PokeMood | null; happyCount: number; presses: number }>({
    mood: null,
    happyCount: 0,
    presses: 0,
  });
  const streak = useRef(0);
  const lastAt = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const poke = useCallback(() => {
    const now = Date.now();
    streak.current = nextStreak(streak.current, lastAt.current, now);
    lastAt.current = now;
    const mood = pokeMood(streak.current);
    setState((s) => ({ mood, happyCount: mood === "happy" ? s.happyCount + 1 : s.happyCount, presses: s.presses + 1 }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      streak.current = 0;
      setState((s) => ({ ...s, mood: null }));
    }, pokeHoldMs(mood));
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { ...state, poke };
}
