import type { Texts } from "../i18n/pt";
import type { Phase, PokeMood } from "./lina";

/** Cor do balão: acompanha o humor da Lina. */
export type BubbleTone = "plain" | "green" | "amber" | "blue" | "red";

export interface SpeechInput {
  phase: Phase;
  poke: PokeMood | null;
  /** Quantos cliques "contentes" já foram, para as frases irem se revezando. */
  happyCount: number;
  hover: boolean;
  typing: boolean;
  trick: boolean;
  /** A pergunta em busca, para o "Procurando: …". */
  question?: string;
  /** 1, 2 ou 3 numa recusa: quanto mais vezes tentam enganar, mais brava a fala. */
  anger: number;
}

/** O que a Lina diz no balão, e de que cor. O clique tem a palavra final, como no humor. */
export function speech(t: Texts, s: SpeechInput): { text: string; tone: BubbleTone } {
  if (s.poke === "happy") return { text: t.say.poke.happy[(s.happyCount - 1 + t.say.poke.happy.length) % t.say.poke.happy.length], tone: "plain" };
  if (s.poke === "angry") return { text: t.say.poke.angry, tone: "red" };
  if (s.poke === "grumpy") return { text: t.say.poke.grumpy, tone: "amber" };
  if (s.poke) return { text: t.say.poke[s.poke], tone: "plain" };
  switch (s.phase) {
    case "searching":
      return { text: s.question ? t.say.searching(s.question) : t.say.searching(""), tone: "plain" };
    case "answered":
      return { text: t.say.answered, tone: "green" };
    case "abstained":
      return { text: t.say.abstained, tone: "amber" };
    case "refused":
      return { text: t.say.refused[Math.max(1, Math.min(3, s.anger)) - 1], tone: "red" };
    case "error":
      return { text: t.say.error, tone: "amber" };
    default:
      if (s.typing) return { text: t.say.typing, tone: "plain" };
      if (s.hover) return { text: t.say.hover, tone: "plain" };
      return s.trick ? { text: t.say.idleTrick, tone: "blue" } : { text: t.say.idle, tone: "plain" };
  }
}
