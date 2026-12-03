import type { Answer } from "@app/contract";
import type { GabaritoStatus, Phase, PokeMood } from "./lina";
import { topicOf } from "./lina";

/**
 * A LINA EM CENA. Em cada resposta ela faz alguma coisa na mesa: aponta o trecho citado, guarda as moedas da taxa,
 * pesa os dois documentos que se contradizem, dá de ombros para a pasta vazia, carimba a tentativa de enganar,
 * comemora o gabarito. Aqui fica o roteiro: qual cena, em que tempos, e para onde ela olha. A tela só desenha.
 */

/** Um lado de um assunto em que os documentos se contradizem: o que vai no cartão que ela segura. */
export interface ConflictSide {
  /** "Regulamento do Fundo" */
  title: string;
  /** "2.1" */
  section: string;
}

export type Scene =
  | { kind: "point" }
  | { kind: "coins" }
  | { kind: "weigh"; left: ConflictSide; right: ConflictSide }
  | { kind: "shrug" }
  | { kind: "refuse"; question: string }
  | { kind: "confetti" };

export type SceneKind = Scene["kind"];

export interface SceneInput {
  phase: Phase;
  answer?: Pick<Answer, "question" | "citations" | "conflict">;
  gabarito?: GabaritoStatus | null;
  /** Humor de cliques seguidos: enquanto durar, ela só reage ao clique. */
  poke?: PokeMood | null;
  /** O placar ou o "Colocar no seu site" está aberto por cima da mesa. */
  covered?: boolean;
}

/** A cena de agora, ou null quando ela não está fazendo nada na mesa. A prioridade é a de `linaLook`. */
export function sceneOf({ phase, answer, gabarito, poke, covered }: SceneInput): Scene | null {
  if (poke) return null;
  if (gabarito === "perfect") return { kind: "confetti" };
  if (gabarito || covered || !answer) return null;
  if (phase === "refused") return { kind: "refuse", question: answer.question };
  if (phase === "abstained") {
    const sides = answer.conflict?.sides ?? [];
    if (sides.length < 2) return { kind: "shrug" };
    const [left, right] = sides;
    return {
      kind: "weigh",
      left: { title: left.documentTitle, section: left.section },
      right: { title: right.documentTitle, section: right.section },
    };
  }
  if (phase === "answered" && answer.citations.length > 0) return { kind: topicOf(answer.citations) === "fees" ? "coins" : "point" };
  return null;
}

/**
 * Os tempos de cada cena, em ms desde que ela começa. A cada tempo a cena avança um passo; o passo 0 é o começo.
 * - point: 1 a linha sai do dedo; 2 ela volta a olhar para a frente.
 * - coins: 1 as moedas saem do trecho; 2 ela volta a olhar para a frente.
 * - weigh: 1 os cartões aparecem nas mãos; de 1 a 4 ela olha de um para o outro; 5 olha para a frente.
 * - shrug: 1 ela volta a olhar para a frente.
 * - refuse: 1 o papel chega; 2 o carimbo bate; 3 o papel cai; 4 o papel some.
 */
export const BEATS: Record<SceneKind, number[]> = {
  point: [450, 2600],
  coins: [1700, 3000],
  weigh: [300, 980, 1660, 2340, 3020],
  shrug: [1600],
  refuse: [150, 1100, 1900, 2700],
  confetti: [],
};

/** A linha do dedo leva este tempo para chegar ao trecho; o grifo começa quando ela chega. */
export const POINT_LINE_MS = 550;

/** Para onde ela olha num passo da cena. `ahead` é para a frente, sem alvo. */
export type SceneLook = "sheet" | "left" | "right" | "folder" | "note" | "away" | "ahead";

export function sceneLook(kind: SceneKind, beat: number): SceneLook {
  switch (kind) {
    case "point":
      return beat < 2 ? "sheet" : "ahead";
    case "coins":
      return beat < 1 ? "sheet" : "ahead";
    case "weigh":
      if (beat < 1 || beat > 4) return "ahead";
      return beat % 2 ? "left" : "right";
    case "shrug":
      return beat < 1 ? "folder" : "ahead";
    case "refuse":
      if (beat < 1 || beat > 3) return "ahead";
      return beat < 3 ? "note" : "away";
    case "confetti":
      return "ahead";
  }
}
