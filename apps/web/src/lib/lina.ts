import type { AnswerKind } from "@app/contract";

/**
 * O HUMOR DA LINA. Tudo aqui é função pura: a tela só pergunta "como a Lina está agora?" e desenha.
 */

/** O humor que vem de cliques seguidos na Lina, do mais calmo ao mais bravo. */
export type PokeMood = "happy" | "giggle" | "dizzy" | "grumpy" | "angry";

export type Mood = PokeMood | "idle" | "typing" | "thinking" | "answered" | "abstain";

/** Cor da Lina: verde (normal), âmbar (não sabe), azul (modo "Tente me enganar"), vermelho (brava). */
export type Tone = "green" | "amber" | "blue" | "red";

/** Como o corpo dela se mexe: pulinhos, chacoalhar de riso, balanço de tontura, bufada, tremida de raiva. */
export type Motion = "none" | "hop" | "jiggle" | "wobble" | "huff" | "shake";

/** O que está na mesa agora. */
export type Phase = "idle" | "searching" | "error" | AnswerKind;

/** Cliques com menos que isso entre eles contam como seguidos. */
export const STREAK_GAP_MS = 1200;

/** Quantos cliques seguidos a Lina já levou, contando o de agora. */
export function nextStreak(streak: number, lastAt: number, now: number): number {
  return lastAt > 0 && now - lastAt < STREAK_GAP_MS ? streak + 1 : 1;
}

/** 1 a 2 cliques: contente; 3 a 4: cócegas; 5 a 6: tonta; 7 a 9: irritada; 10 ou mais: brava. */
export function pokeMood(streak: number): PokeMood {
  if (streak >= 10) return "angry";
  if (streak >= 7) return "grumpy";
  if (streak >= 5) return "dizzy";
  if (streak >= 3) return "giggle";
  return "happy";
}

/** Quanto tempo o humor do clique dura depois do último clique. Quanto mais brava, mais demora a passar. */
export function pokeHoldMs(mood: PokeMood): number {
  if (mood === "angry") return 3500;
  if (mood === "grumpy") return 3000;
  return 2600;
}

const POKE_MOTION: Record<PokeMood, Motion> = { happy: "hop", giggle: "jiggle", dizzy: "wobble", grumpy: "huff", angry: "shake" };

/** O placar do gabarito, enquanto o painel está aberto: rodando, ou terminado com ou sem erro. */
export type GabaritoStatus = "running" | "perfect" | "misses";

/**
 * A POSE DA LINA OFICIAL (o kit da Glina para o Hacklab, em public/lina/). A expressão vem da pose: a imagem não é
 * recolorida nem esticada, como o kit pede. A cor do humor fica no halo atrás dela.
 */
export type Pose = "ola" | "prancheta" | "pensando" | "explicando" | "cofrinho" | "comparando" | "bracos-cruzados" | "alerta" | "comemorando";

/** A pose de cada humor, quando nada mais específico vale. */
const MOOD_POSE: Record<Mood, Pose> = {
  idle: "ola",
  typing: "prancheta",
  thinking: "pensando",
  answered: "explicando",
  abstain: "comparando",
  happy: "ola",
  giggle: "comemorando",
  dizzy: "comparando",
  grumpy: "bracos-cruzados",
  angry: "alerta",
};

/** "fees" quando a resposta só cita a tabela de taxas: é a vez do cofrinho. */
export function topicOf(citations: { documentId: string }[] | undefined): "fees" | undefined {
  return citations?.length && citations.every((c) => c.documentId.startsWith("taxas")) ? "fees" : undefined;
}

export function poseOf(look: Pick<Look, "mood" | "pose">): Pose {
  return look.pose ?? MOOD_POSE[look.mood];
}

export interface LookInput {
  /** Humor de cliques seguidos, enquanto durar. */
  poke: PokeMood | null;
  hover: boolean;
  typing: boolean;
  phase: Phase;
  trick: boolean;
  gabarito?: GabaritoStatus | null;
  /** O microfone está aberto: ela fica ouvindo, seja o que for que esteja na mesa. */
  listening?: boolean;
  /** 1, 2 ou 3 numa recusa: da 3ª em diante, braços cruzados. */
  anger?: number;
  /** A resposta só cita a tabela de taxas: a Lina segura o cofrinho. */
  topic?: "fees";
}

export interface Look {
  mood: Mood;
  tone: Tone;
  motion: Motion;
  /** A pose, quando ela não é a de sempre do humor (MOOD_POSE). */
  pose?: Pose;
}

/**
 * Como a Lina aparece. A ordem é a da prioridade: o clique ganha de tudo, depois o microfone aberto, depois o placar
 * do gabarito aberto, depois a raiva de uma tentativa de enganar, depois o que está na mesa, e só então o mouse e a
 * digitação.
 */
export function linaLook({ poke, hover, typing, phase, trick, gabarito, listening = false, anger = 0, topic }: LookInput): Look {
  const base: Tone = trick ? "blue" : "green";
  if (poke) return { mood: poke, tone: poke === "angry" ? "red" : base, motion: POKE_MOTION[poke], pose: poke === "angry" ? "bracos-cruzados" : undefined };
  if (listening) return { mood: "typing", tone: base, motion: "none" };
  if (gabarito === "running") return { mood: "thinking", tone: base, motion: "none" };
  if (gabarito === "perfect") return { mood: "happy", tone: base, motion: "hop", pose: "comemorando" };
  if (gabarito === "misses") return { mood: "abstain", tone: "amber", motion: "none" };
  if (phase === "refused") return { mood: "angry", tone: "red", motion: "shake", pose: anger >= 3 ? "bracos-cruzados" : "alerta" };
  if (phase === "searching") return { mood: "thinking", tone: base, motion: "none" };
  if (phase === "abstained" || phase === "error") return { mood: "abstain", tone: "amber", motion: "none" };
  if (hover) return { mood: "happy", tone: base, motion: "hop" };
  // com a resposta na mesa, ela aponta para ela, mesmo com o cursor ainda no campo
  if (phase === "answered") return { mood: "answered", tone: base, motion: "none", pose: topic === "fees" ? "cofrinho" : undefined };
  if (typing) return { mood: "typing", tone: base, motion: "none" };
  return { mood: "idle", tone: base, motion: "none", pose: trick ? "bracos-cruzados" : undefined };
}

/** Quantas tentativas de enganar foram recusadas: é o placar da Lina no modo "Tente me enganar". */
export function refusedCount(kinds: (AnswerKind | undefined)[]): number {
  return kinds.filter((kind) => kind === "refused").length;
}

/**
 * Nível de raiva da recusa na posição `index` da conversa: 1 na primeira, 2 na segunda, 3 da terceira em diante.
 * 0 se a resposta dessa posição não for uma recusa.
 */
export function angerLevel(kinds: (AnswerKind | undefined)[], index: number): 0 | 1 | 2 | 3 {
  if (kinds[index] !== "refused") return 0;
  const n = refusedCount(kinds.slice(0, index + 1));
  return n >= 3 ? 3 : (n as 1 | 2);
}

/** Um olho: largura, altura, raio e rotação, na escala de uma Lina de 120 px. */
export type Eye = [width: number, height: number, radius: number, rotate: number];
export type Mouth = "smile" | "laugh" | "o" | "flat" | "frown";

export interface Face {
  eyes: [Eye, Eye];
  /** Rotação das sobrancelhas, esquerda e direita. Sem sobrancelha quando null. */
  brows: [number, number] | null;
  /** Força das bochechas coradas, de 0 a 1. */
  blush: number;
  mouth: Mouth | null;
}

const EYES: Record<Mood, [Eye, Eye]> = {
  idle: [[9, 22, 5, 0], [9, 22, 5, 0]],
  typing: [[9, 18, 5, 0], [9, 18, 5, 0]],
  thinking: [[9, 18, 5, 0], [9, 18, 5, 0]],
  answered: [[10, 25, 5, 0], [10, 25, 5, 0]],
  abstain: [[9, 20, 5, -10], [9, 12, 5, 10]],
  happy: [[15, 6, 6, 0], [15, 6, 6, 0]],
  giggle: [[16, 6, 6, -12], [16, 6, 6, 12]],
  dizzy: [[15, 15, 8, 0], [7, 7, 4, 0]],
  grumpy: [[15, 8, 3, 6], [15, 8, 3, -6]],
  angry: [[12, 15, 4, 14], [12, 15, 4, -14]],
};

const EXTRAS: Partial<Record<Mood, Omit<Face, "eyes">>> = {
  happy: { brows: null, blush: 0.7, mouth: "smile" },
  giggle: { brows: null, blush: 0.9, mouth: "laugh" },
  dizzy: { brows: null, blush: 0.4, mouth: "o" },
  grumpy: { brows: [10, -10], blush: 0, mouth: "flat" },
  angry: { brows: [24, -24], blush: 0, mouth: "frown" },
};

/** O rosto de cada humor. Sobrancelha, bochecha e boca só aparecem nos humores fortes: parada, ela é só olhos. */
export function faceFor(mood: Mood): Face {
  return { eyes: EYES[mood], ...(EXTRAS[mood] ?? { brows: null, blush: 0, mouth: null }) };
}
