import type { Motion, Pose } from "./lina";

/**
 * O DESENHO DA LINA EM PEÇAS. Cada pose do kit é uma pilha de camadas; aqui ficam as medidas de cada pose e as contas
 * da Lina em malha (WebGL), a versão em que a arte deforma de leve: a cabeça vira, o tronco respira, o cabelo ondula.
 * As mesmas contas dizem onde está a ponta do dedo ou a palma da mão, para as cenas da mesa ligarem um papel a elas.
 * Tudo aqui é função pura.
 */

/** Um ponto do desenho que as cenas precisam achar: ponta do dedo, fenda do cofrinho, palmas. */
export type MarkId = "tip" | "slot" | "palmL" | "palmR" | "palm";

export interface RigPose {
  /** Tamanho do desenho, em px. */
  w: number;
  h: number;
  /** Escala da pose no quadro: "braços cruzados" vem num enquadramento mais fechado. */
  fit: number;
  /** As camadas, de trás para a frente. */
  layers: string[];
  /** O pivô de cada parte que gira, em % do desenho (os mesmos do styles.css). */
  pivots: Record<string, [number, number]>;
  /** O centro da cabeça e a linha dos pés, em alturas do desenho. */
  head: [number, number];
  feet: number;
  /** Quanto o rabo de cavalo balança nesta pose (1 é o normal). */
  tail: number;
  /** Os pontos marcados: a camada que os carrega e a posição, em % do desenho. */
  marks: Partial<Record<MarkId, { layer: string; at: [number, number] }>>;
}

const pose = (
  size: [number, number],
  fit: number,
  layers: string[],
  pivots: RigPose["pivots"],
  head: [number, number],
  feet: number,
  tail: number,
  marks: RigPose["marks"] = {},
): RigPose => ({ w: size[0], h: size[1], fit, layers, pivots, head, feet, tail, marks });

const TALL: [number, number] = [1024, 1536];

export const RIG: Record<Pose, RigPose> = {
  ola: pose(TALL, 1, ["tail", "base", "hand", "blink"], { tail: [35.16, 24.74], hand: [26.17, 39.32] }, [0.361, 0.289], 0.936, 1),
  prancheta: pose(TALL, 1, ["tail", "base", "hand"], { tail: [34.57, 18.29], hand: [46.95, 51.81] }, [0.36, 0.285], 0.929, 0.6),
  pensando: pose(TALL, 1, ["tail", "base", "hand", "blink"], { tail: [35.64, 19.4], hand: [48.8, 45.72] }, [0.359, 0.274], 0.939, 0.9),
  explicando: pose(TALL, 1, ["tail", "base", "forearm", "blink"], { tail: [31.74, 26.37], forearm: [68.07, 47.22] }, [0.353, 0.293], 0.923, 1, {
    tip: { layer: "forearm", at: [86.7, 38.5] },
  }),
  cofrinho: pose(TALL, 1, ["tail", "base", "piggy", "blink"], { tail: [36.33, 14.71], piggy: [43.85, 52.47] }, [0.361, 0.279], 0.954, 0.6, {
    slot: { layer: "piggy", at: [55, 41.5] },
  }),
  comparando: pose(
    TALL,
    1,
    ["tail", "base", "arm-left", "arm-right", "blink"],
    { tail: [37.598, 23.438], "arm-left": [31.719, 48.587], "arm-right": [65.342, 49.017] },
    [0.361, 0.283],
    0.922,
    1,
    { palmL: { layer: "arm-left", at: [19.5, 41] }, palmR: { layer: "arm-right", at: [77.3, 41] } },
  ),
  "bracos-cruzados": pose([600, 830], 0.8, ["tail", "foot", "base", "blink"], { tail: [37.667, 18.313], foot: [57.667, 86.988] }, [0.381, 0.318], 0.929, 0.5),
  alerta: pose(TALL, 1, ["tail", "base", "hand", "blink"], { tail: [42.188, 18.62], hand: [66.016, 50.846] }, [0.354, 0.298], 0.924, 1, {
    palm: { layer: "hand", at: [69.5, 49] },
  }),
  comemorando: pose(
    TALL,
    1,
    ["tail", "arm-left", "arm-right", "base", "blink"],
    { tail: [45.117, 16.667], "arm-left": [36.719, 37.109], "arm-right": [63.77, 38.086] },
    [0.368, 0.257],
    0.868,
    0.8,
  ),
};

export const POSES = Object.keys(RIG) as Pose[];

/** `on` liga a Lina em malha; qualquer outro valor deixa a Lina em camadas rígidas. */
export function meshEnabled(value: string | undefined): boolean {
  return value === "on";
}

/* ------------------------------------------------------------------------------------------------------------------
 * A MALHA. As medidas abaixo são em "alturas do desenho": 1 é a altura de uma pose em escala 1.
 * ---------------------------------------------------------------------------------------------------------------- */

/** A tela da malha é mais alta que o quadro da Lina, para o pulo caber: largura / altura. */
export const CANVAS_ASPECT = 1 / 1.2;
/** Quanto da altura da tela uma pose em escala 1 ocupa (0,98 do quadro, como a Lina em camadas). */
export const CANVAS_FILL = 0.98 / 1.2;
/** O raio em que a cabeça deforma, e a força geral da deformação. */
export const HEAD_RADIUS = 0.21;
export const MESH_AMOUNT = 1.2;

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const { sin, cos, abs, exp, max, min, pow, PI } = Math;

export const smooth = (x: number) => {
  const c = min(1, max(0, x));
  return c * c * (3 - 2 * c);
};
/** Janela suave de 0 a 1: liga por `dur` segundos a cada `period`. */
const win = (t: number, period: number, dur: number, edge = 0.25) => {
  const p = ((t % period) + period) % period;
  return p > dur ? 0 : smooth(p / (dur * edge)) * smooth((dur - p) / (dur * edge));
};
/** Vai e vem que não se repete: três senos de períodos que não casam. De -1 a 1. */
export const drift = (t: number, k: number) => (sin(t * 0.83 + k) + 0.6 * sin(t * 1.37 + k * 2.1) + 0.4 * sin(t * 2.11 + k * 3.7)) / 2;
const beat = (t: number, period: number, sharp = 2) => pow(max(0, sin((TAU * t) / period)), sharp);

/** O gesto de cada pose no tempo `t` (s): os graus de cada parte, que gira inteira no seu pivô. */
export function gesture(name: Pose, t: number): Record<string, number> {
  switch (name) {
    case "ola":
      return { hand: win(t + 5, 6.5, 2.1) * (-1 + 9 * sin(TAU * 2.3 * t)) + 1.4 * drift(t, 1) };
    case "prancheta":
      return { hand: win(t, 3.4, 2.3) * (-1 + 1.7 * sin(TAU * 3.1 * t) + 0.9 * sin(TAU * 5.3 * t + 1)) + 0.4 * drift(t, 2) };
    case "pensando":
      return { hand: 4 * beat(t, 0.55) * win(t + 2.6, 3.8, 1.3) + 0.7 * drift(t, 3) };
    case "explicando":
      return { forearm: -3 * beat(t, 1.15, 1.5) * win(t + 3.2, 4.4, 2.9) + drift(t, 4) };
    case "cofrinho":
      return { piggy: win(t + 2.6, 3.6, 1.4) * 3 * sin(TAU * 3.3 * t) + 0.6 * drift(t, 5) };
    case "comparando":
      return { "arm-left": 5.5 * sin((TAU * t) / 3), "arm-right": 5.5 * sin((TAU * t) / 3 - 0.7) };
    case "bracos-cruzados":
      return { foot: -6 * beat(t, 0.4, 3) * win(t + 3, 4, 1.3, 0.15) };
    case "alerta":
      return { hand: win(t + 3.4, 4.2, 2.2) * (-3 + 5.5 * sin(TAU * 1.35 * t)) + 0.8 * drift(t, 6) };
    case "comemorando":
      return { "arm-left": 3.2 * beat(t, 0.62) * win(t, 2.8, 1.5, 0.2), "arm-right": -3.2 * beat(t + 0.2, 0.62) * win(t, 2.8, 1.5, 0.2) };
  }
}

/** Tudo o que a malha usa num quadro. O shader e `markPoint` fazem as mesmas contas com estes números. */
export interface MeshState {
  /** Quanto o rosto anda para o lado e para baixo. */
  turn: [number, number];
  /** Inclinação da cabeça, em radianos. */
  tilt: number;
  /** Respiração, de 0 (vazio) a 1 (cheio), já com a força. */
  breath: number;
  /** Quanto o corpo pende a partir dos pés. */
  sway: number;
  /** O corpo inteiro: deslocamento (x para a direita, y para cima), giro pelos pés (radianos) e escala por igual. */
  move: [number, number];
  roll: number;
  grow: number;
  /** Os graus de cada parte que gira. */
  parts: Record<string, number>;
}

export const STILL: MeshState = { turn: [0, 0], tilt: 0, breath: 0, sway: 0, move: [0, 0], roll: 0, grow: 1, parts: {} };

export interface MeshClock {
  /** Segundos desde que a Lina apareceu, desde a pose de agora, desde o movimento de agora e desde o último clique. */
  t: number;
  poseT: number;
  motionT: number;
  pressT: number;
}

/**
 * O quadro de agora. `look` é para onde ela olha (-1 a 1 em cada eixo, já suavizado por quem chama). O movimento do
 * humor mexe o corpo inteiro, sem deformar: pulo, risada, tontura, bufada (escala por igual) e tremida.
 */
export function meshState(name: Pose, motion: Motion, look: { x: number; y: number }, clock: MeshClock, amount = MESH_AMOUNT): MeshState {
  const { t, poseT, motionT: m, pressT } = clock;
  let x = 0;
  let y = 0;
  let roll = 0;
  let grow = 1;
  if (motion === "hop") y += 0.06 * abs(sin((PI * m) / 0.56));
  if (motion === "jiggle") {
    roll += 2.5 * RAD * sin(TAU * 3.5 * m);
    y += 0.01 * abs(sin(TAU * 3.5 * m));
  }
  if (motion === "wobble") roll += 4 * RAD * sin((TAU * m) / 1.15);
  if (motion === "huff") {
    const p = (m / 0.9) % 1;
    grow += 0.04 * (p < 0.55 ? smooth(p / 0.55) : 1 - smooth((p - 0.55) / 0.3));
  }
  if (motion === "shake") {
    const fade = exp(-1.6 * m);
    x += 0.03 * fade * sin(TAU * 7 * m);
    roll += 1.5 * RAD * fade * sin(TAU * 7 * m + 0.6);
  }
  if (pressT < 0.5) y += 0.08 * sin((PI * pressT) / 0.5);
  return {
    turn: [look.x * 0.026 * amount, look.y * 0.014 * amount],
    tilt: (look.x * 0.055 + 0.018 * drift(t * 0.5, 7)) * amount,
    breath: (0.5 + 0.5 * sin((TAU * t) / 4.2)) * amount,
    sway: (0.024 * sin((TAU * t) / 6.3) + 0.012 * sin((TAU * t) / 9.7 + 1.3) + 0.014 * look.x) * amount,
    move: [x, y],
    roll,
    grow,
    parts: gesture(name, poseT),
  };
}

const rotate = (x: number, y: number, a: number): [number, number] => [cos(a) * x - sin(a) * y, sin(a) * x + cos(a) * y];

/**
 * Onde vai parar um ponto do desenho (em % da imagem), preso à camada `layer`, no quadro da tela da malha: x e y de
 * 0 a 1, a partir do canto de cima à esquerda. São as contas do shader de LinaMesh.tsx, menos as do rabo de cavalo.
 */
export function deformPoint(rig: RigPose, layer: string | null, at: [number, number], s: MeshState): { x: number; y: number } {
  const aspect = rig.w / rig.h;
  let x = (at[0] / 100) * aspect;
  let y = at[1] / 100;
  const pivot = layer ? rig.pivots[layer] : undefined;
  if (pivot && layer) {
    const px = (pivot[0] / 100) * aspect;
    const py = pivot[1] / 100;
    const [rx, ry] = rotate(x - px, y - py, (s.parts[layer] ?? 0) * RAD);
    x = px + rx;
    y = py + ry;
  }
  // a cabeça: o miolo do rosto anda mais que a borda, e a borda não anda nada
  const [hx, hy] = rig.head;
  const dx = (x - hx) / HEAD_RADIUS;
  const dy = (y - hy) / HEAD_RADIUS;
  const r2 = dx * dx + dy * dy;
  const w = pow(max(0, 1 - r2), 2);
  const core = pow(max(0, 1 - r2 / 0.3), 2);
  const [tx, ty] = rotate(x - hx, y - hy, s.tilt * w);
  x = hx + tx + s.turn[0] * (0.55 * w + 0.45 * core);
  y = hy + ty + s.turn[1] * (0.55 * w + 0.45 * core);
  // a respiração: dos quadris para cima sobe, e o peito abre
  const chest = hy + 0.2;
  const hip = chest + (rig.feet - chest) * 0.45;
  y -= s.breath * 0.007 * (1 - smooth((y - chest) / (hip - chest)));
  const cx = x - hx;
  const cy = y - chest;
  x += cx * 0.045 * s.breath * exp(-(cx * cx + cy * cy) / 0.012);
  // o corpo pende: quanto mais longe dos pés, mais desloca
  const up = max(0, rig.feet - y);
  x += s.sway * up * up;
  // o corpo inteiro: escala por igual e giro, os dois pelos pés
  const [gx, gy] = rotate((x - aspect / 2) * s.grow, (y - rig.feet) * s.grow, s.roll);
  const fx = gx * rig.fit + s.move[0];
  const fy = 1 - (1 - (rig.feet + gy)) * rig.fit - s.move[1];
  return { x: 0.5 + (fx * CANVAS_FILL) / CANVAS_ASPECT, y: 1 - (1 - fy) * CANVAS_FILL };
}

/** Onde está um ponto marcado da pose, no quadro da tela da malha, ou null se a pose não tem esse ponto. */
export function markPoint(name: Pose, id: MarkId, s: MeshState): { x: number; y: number } | null {
  const mark = RIG[name].marks[id];
  return mark ? deformPoint(RIG[name], mark.layer, mark.at, s) : null;
}

/** O centro da cabeça de uma pose parada, no quadro da tela da malha. */
export function headPoint(name: Pose): { x: number; y: number } {
  const rig = RIG[name];
  return deformPoint(rig, null, [(rig.head[0] / (rig.w / rig.h)) * 100, rig.head[1] * 100], STILL);
}

/**
 * Para onde olhar, de -1 a 1 em cada eixo, para ver `target` a partir de `from` (os dois em px da tela). Perto, o
 * olhar é fraco; a `reach` px ou mais, chega ao máximo.
 */
export function gazeToward(from: { x: number; y: number }, target: { x: number; y: number }, reach = 280): { x: number; y: number } {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  const k = min(1, d / reach);
  return { x: (dx / d) * k, y: (dy / d) * k };
}
