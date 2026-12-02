import type { Texts } from "../i18n/pt";
import type { GabaritoStatus, Phase, PokeMood } from "./lina";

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
  /** O placar do gabarito, enquanto o painel está aberto. */
  gabarito?: { status: GabaritoStatus; done: number; total: number; misses: number; paused?: boolean } | null;
  /** O erro da pergunta foi o limite da API (429): perguntas demais em pouco tempo. */
  limited?: boolean;
  /** O microfone está aberto. */
  listening?: boolean;
}

/** O que a Lina diz no balão, e de que cor. O clique tem a palavra final, como no humor; depois vem o microfone aberto. */
export function speech(t: Texts, s: SpeechInput): { text: string; tone: BubbleTone } {
  if (s.poke === "happy") return { text: t.say.poke.happy[(s.happyCount - 1 + t.say.poke.happy.length) % t.say.poke.happy.length], tone: "plain" };
  if (s.poke === "angry") return { text: t.say.poke.angry, tone: "red" };
  if (s.poke === "grumpy") return { text: t.say.poke.grumpy, tone: "amber" };
  if (s.poke) return { text: t.say.poke[s.poke], tone: "plain" };
  if (s.listening) return { text: t.say.listening, tone: "plain" };
  const g = s.gabarito;
  if (g?.status === "running" && g.paused) return { text: t.say.gabaritoPaused(g.done, g.total), tone: "amber" };
  if (g?.status === "running") return { text: t.say.gabaritoRunning(g.done, g.total), tone: "plain" };
  if (g?.status === "perfect") return { text: t.say.gabaritoPerfect(g.total), tone: "green" };
  if (g?.status === "misses") return { text: t.say.gabaritoMisses(g.misses), tone: "amber" };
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
      return { text: s.limited ? t.say.tooMany : t.say.error, tone: "amber" };
    default:
      if (s.typing) return { text: t.say.typing, tone: "plain" };
      if (s.hover) return { text: t.say.hover, tone: "plain" };
      return s.trick ? { text: t.say.idleTrick, tone: "blue" } : { text: t.say.idle, tone: "plain" };
  }
}
