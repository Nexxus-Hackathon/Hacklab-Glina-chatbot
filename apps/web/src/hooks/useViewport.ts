import { useSyncExternalStore } from "react";
import { DESK_MIN_WIDTH, layoutFor } from "../lib/layout";
import type { Layout } from "../lib/layout";

function media(query: string) {
  return {
    subscribe(onChange: () => void) {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    get: () => window.matchMedia(query).matches,
  };
}

const wide = media(`(min-width: ${DESK_MIN_WIDTH}px)`);
const calm = media("(prefers-reduced-motion: reduce)");

/** Se a página está dentro de um iframe, no site de outra pessoa. Moldura de outro domínio também conta. */
function isEmbedded(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** Mesa ou conversa, se o sistema pede menos movimento e se a página está num iframe. */
export function useViewport(): { layout: Layout; reducedMotion: boolean; embedded: boolean } {
  const isWide = useSyncExternalStore(wide.subscribe, wide.get);
  const reducedMotion = useSyncExternalStore(calm.subscribe, calm.get);
  return { layout: layoutFor(isWide ? DESK_MIN_WIDTH : 0), reducedMotion, embedded: isEmbedded() };
}
