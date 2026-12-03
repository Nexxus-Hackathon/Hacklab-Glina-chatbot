import { describe, expect, it } from "vitest";
import { CANVAS_ASPECT, CANVAS_FILL, POSES, RIG, STILL, deformPoint, gazeToward, gesture, headPoint, markPoint, meshEnabled, meshState } from "./rig";
import type { MeshState } from "./rig";

const clock = (t: number) => ({ t, poseT: t, motionT: t, pressT: 10 });
const ahead = { x: 0, y: 0 };

describe("o desenho da Lina em peças", () => {
  it("Sem WebGL ou com menos movimento: a malha só liga com VITE_LINA_MESH=on", () => {
    expect(meshEnabled("on")).toBe(true);
    for (const value of [undefined, "", "off", "ON", "1", "true"]) expect(meshEnabled(value)).toBe(false);
  });

  it("Cada pose tem as camadas do kit, com pivô para toda parte que gira e ponto marcado numa camada que existe", () => {
    expect(POSES).toHaveLength(9);
    for (const name of POSES) {
      const rig = RIG[name];
      expect(rig.layers).toContain("base");
      expect(rig.layers[0] === "tail" && rig.pivots.tail).toBeTruthy();
      for (const layer of Object.keys(rig.pivots)) expect(rig.layers).toContain(layer);
      for (const mark of Object.values(rig.marks)) expect(rig.pivots[mark.layer]).toBeDefined();
      for (const layer of Object.keys(gesture(name, 1.3))) expect(rig.pivots[layer]).toBeDefined();
    }
    expect(Object.keys(RIG.explicando.marks)).toEqual(["tip"]);
    expect(Object.keys(RIG.cofrinho.marks)).toEqual(["slot"]);
    expect(Object.keys(RIG.comparando.marks)).toEqual(["palmL", "palmR"]);
    expect(Object.keys(RIG.alerta.marks)).toEqual(["palm"]);
  });

  it("Lina viva: parada, um ponto do desenho fica onde a imagem inteira o poria na tela", () => {
    const rig = RIG.explicando;
    // o meio da linha dos pés fica no meio da tela, embaixo
    const feet = deformPoint(rig, null, [50, 100], STILL);
    expect(feet.x).toBeCloseTo(0.5, 6);
    expect(feet.y).toBeCloseTo(1, 6);
    // o topo da imagem fica a uma altura de pose acima
    const top = deformPoint(rig, null, [50, 0], STILL);
    expect(top.y).toBeCloseTo(1 - CANVAS_FILL, 6);
    // a largura acompanha a proporção do desenho
    const right = deformPoint(rig, null, [100, 100], STILL);
    expect(right.x - 0.5).toBeCloseTo(((rig.w / rig.h / 2) * CANVAS_FILL) / CANVAS_ASPECT, 6);
    // "braços cruzados" entra menor, apoiada no mesmo chão
    const small = deformPoint(RIG["bracos-cruzados"], null, [50, 0], STILL);
    expect(small.y).toBeCloseTo(1 - CANVAS_FILL * 0.8, 6);
  });

  it("Lina viva: a respiração e o balanço mexem o tronco e a cabeça, e os pés não saem do chão", () => {
    for (const t of [0.4, 1.7, 3.1, 5.9]) {
      const state = meshState("ola", "none", { x: 0.6, y: -0.3 }, clock(t));
      const feet = deformPoint(RIG.ola, null, [50, RIG.ola.feet * 100], state);
      const still = deformPoint(RIG.ola, null, [50, RIG.ola.feet * 100], STILL);
      expect(feet.x).toBeCloseTo(still.x, 6);
      expect(feet.y).toBeCloseTo(still.y, 6);
    }
    const state = meshState("ola", "none", { x: 1, y: 0 }, clock(1.05));
    const head = deformPoint(RIG.ola, null, [54, 29], state);
    expect(head.x).toBeGreaterThan(deformPoint(RIG.ola, null, [54, 29], STILL).x);
  });

  it("Lina viva: a deformação é pequena, de poucos centésimos da altura dela", () => {
    for (const name of POSES) {
      for (const look of [{ x: 1, y: 1 }, { x: -1, y: -1 }]) {
        const state: MeshState = { ...meshState(name, "none", look, clock(2.3)), parts: {} };
        for (const at of [[30, 20], [54, 29], [50, 45], [40, 70]] as [number, number][]) {
          const a = deformPoint(RIG[name], null, at, state);
          const b = deformPoint(RIG[name], null, at, STILL);
          expect(Math.hypot((a.x - b.x) * CANVAS_ASPECT, a.y - b.y)).toBeLessThan(0.06);
        }
      }
    }
  });

  it("Aponta a citação: a ponta do dedo acompanha o giro do antebraço", () => {
    const at = (degrees: number) => markPoint("explicando", "tip", { ...STILL, parts: { forearm: degrees } });
    const rest = at(0);
    const raised = at(-10);
    expect(rest && raised).toBeTruthy();
    // o dedo aponta para a direita do corpo; girando para trás, a ponta sobe
    expect(rest!.x).toBeGreaterThan(0.6);
    expect(raised!.y).toBeLessThan(rest!.y);
    expect(markPoint("ola", "tip", STILL)).toBeNull();
  });

  it("Documentos se contradizem: as palmas ficam uma de cada lado do corpo", () => {
    const left = markPoint("comparando", "palmL", STILL);
    const right = markPoint("comparando", "palmR", STILL);
    expect(left!.x).toBeLessThan(0.5);
    expect(right!.x).toBeGreaterThan(0.5);
    expect(Math.abs(left!.y - right!.y)).toBeLessThan(0.02);
  });

  it("Clique: o pulo e os movimentos do humor levam o corpo inteiro, sem mudar a proporção", () => {
    const hop = meshState("ola", "hop", ahead, { t: 1, poseT: 1, motionT: 0.28, pressT: 10 });
    expect(hop.move[1]).toBeCloseTo(0.06, 3);
    expect(hop.grow).toBe(1);
    const pressed = meshState("ola", "none", ahead, { t: 1, poseT: 1, motionT: 1, pressT: 0.25 });
    expect(pressed.move[1]).toBeCloseTo(0.08, 3);
    const huff = meshState("bracos-cruzados", "huff", ahead, { t: 1, poseT: 1, motionT: 0.45, pressT: 10 });
    expect(huff.grow).toBeGreaterThan(1);
    // a escala é a mesma nos dois eixos: a distância entre dois pontos cresce por igual na largura e na altura
    const span = (state: MeshState, a: [number, number], b: [number, number]) => {
      const p = deformPoint(RIG.ola, null, a, state);
      const q = deformPoint(RIG.ola, null, b, state);
      return Math.hypot((p.x - q.x) * CANVAS_ASPECT, p.y - q.y);
    };
    const grown = { ...STILL, grow: 1.04 };
    expect(span(grown, [20, 80], [80, 80]) / span(STILL, [20, 80], [80, 80])).toBeCloseTo(1.04, 6);
    expect(span(grown, [50, 60], [50, 90]) / span(STILL, [50, 60], [50, 90])).toBeCloseTo(1.04, 6);
    const shake = meshState("alerta", "shake", ahead, { t: 9, poseT: 9, motionT: 6, pressT: 10 });
    expect(Math.abs(shake.move[0])).toBeLessThan(0.001);
  });

  it("Troca de pose: a cabeça de cada pose tem lugar certo na tela, para uma viajar até a outra", () => {
    for (const name of POSES) {
      const head = headPoint(name);
      expect(head.x).toBeGreaterThan(0.38);
      expect(head.x).toBeLessThan(0.62);
      expect(head.y).toBeGreaterThan(0.3);
      expect(head.y).toBeLessThan(0.58);
    }
  });

  it("Olhar parado segue o cursor: o olhar aponta para o alvo e satura com a distância", () => {
    const from = { x: 100, y: 100 };
    expect(gazeToward(from, { x: 1000, y: 100 })).toEqual({ x: 1, y: 0 });
    const near = gazeToward(from, { x: 100, y: 170 });
    expect(near.x).toBeCloseTo(0, 6);
    expect(near.y).toBeCloseTo(0.25, 6);
    expect(gazeToward(from, from)).toEqual({ x: 0, y: 0 });
  });
});
