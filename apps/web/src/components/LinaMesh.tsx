import { useEffect, useImperativeHandle, useRef } from "react";
import type { Ref } from "react";
import type { Motion, Pose } from "../lib/lina";
import { CANVAS_ASPECT, CANVAS_FILL, HEAD_RADIUS, MESH_AMOUNT, RIG, STILL, drift, headPoint, markPoint, meshState, smooth } from "../lib/rig";
import type { MarkId, MeshState } from "../lib/rig";
import type { Gaze } from "../hooks/useGaze";

export interface LinaMeshHandle {
  /** Onde está, na janela, um ponto marcado da pose de agora. */
  point: (id: MarkId) => { x: number; y: number } | null;
}

interface LinaMeshProps {
  pose: Pose;
  motion: Motion;
  gaze: Gaze;
  /** Sobe a cada clique: ela dá um pulo. */
  presses: number;
  /** Muda para o movimento do humor recomeçar. */
  motionKey: number;
  /** O endereço da imagem de uma camada. */
  src: (pose: Pose, layer: string) => string;
  /** O navegador tirou o WebGL desta tela: quem usa volta para a Lina em camadas. */
  onLost: () => void;
  ref?: Ref<LinaMeshHandle>;
}

/* As contas deste shader são as de `deformPoint` (lib/rig.ts), mais o rabo de cavalo e a passagem de uma pose a outra. */
const VERTEX = `#version 300 es
in vec2 aUv;
uniform float uAspect, uFit, uRot, uTilt, uBreath, uChestY, uFeet, uSway, uTime, uWave, uSwing, uRoll, uGrow;
uniform int uKind;                       // 0 corpo e piscada, 1 rabo de cavalo, 2 parte que gira
uniform vec2 uPivot, uHead, uTurn, uShift, uMove;
out vec2 vUv;
vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
// A cabeça: o miolo do rosto anda mais que a borda, e a borda não anda nada.
vec2 head(vec2 p) {
  vec2 d = (p - uHead) / ${HEAD_RADIUS.toFixed(3)}; float r2 = dot(d, d);
  float w = pow(max(0.0, 1.0 - r2), 2.0), core = pow(max(0.0, 1.0 - r2 / 0.3), 2.0), wide = pow(max(0.0, 1.0 - r2 / 2.6), 2.0);
  vec2 q = uHead + rot(p - uHead, uTilt * w);
  return q + uTurn * (0.55 * w + 0.45 * core) + uShift * wide;
}
void main() {
  vUv = aUv;
  vec2 p = vec2(aUv.x * uAspect, aUv.y);                      // em alturas do desenho, y para baixo
  if (uKind == 1) {
    vec2 d = p - uPivot; float len = length(d);
    float a = uSwing * smoothstep(0.0, 0.12, len) + uWave * len * 4.0 * (0.11 * sin(uTime * 2.3 - len * 9.0) + 0.07 * sin(uTime * 1.4 - len * 5.0 + 1.0));
    p = uPivot + rot(d, a) + (head(uPivot) - uPivot);         // preso na cabeça, dobrando ao longo do fio
  } else {
    if (uKind == 2) p = uPivot + rot(p - uPivot, uRot);
    p = head(p);
  }
  float hip = mix(uChestY, uFeet, 0.45);                       // respiração: dos quadris para cima sobe; o peito abre
  p.y -= uBreath * 0.007 * (1.0 - smoothstep(uChestY, hip, p.y));
  vec2 dc = p - vec2(uHead.x, uChestY);
  p.x += dc.x * 0.045 * uBreath * exp(-dot(dc, dc) / 0.012);
  float h = max(0.0, uFeet - p.y);                             // o corpo pende: quanto mais longe dos pés, mais desloca
  p.x += uSway * h * h;
  vec2 g = rot(vec2(p.x - uAspect * 0.5, p.y - uFeet) * uGrow, uRoll);   // o corpo inteiro, pelos pés
  float fx = g.x * uFit + uMove.x, fy = 1.0 - (1.0 - (uFeet + g.y)) * uFit - uMove.y;
  vec2 c = vec2(0.5 + fx * ${(CANVAS_FILL / CANVAS_ASPECT).toFixed(5)}, 1.0 - (1.0 - fy) * ${CANVAS_FILL.toFixed(5)});
  gl_Position = vec4(c.x * 2.0 - 1.0, 1.0 - 2.0 * c.y, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv; uniform sampler2D uTex; uniform float uAlpha; out vec4 o;
void main() { o = texture(uTex, vUv) * uAlpha; }`;

const COLUMNS = 40;
const ROWS = 60;
const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** Este navegador desenha a Lina em malha? Pede WebGL 2 e confere uma vez só. */
let supported: boolean | null = null;
export function meshSupported(): boolean {
  if (supported === null) {
    try {
      supported = typeof document !== "undefined" && !!document.createElement("canvas").getContext("webgl2");
    } catch {
      supported = false;
    }
  }
  return supported;
}

interface Painter {
  frame: (stamp: number) => void;
  dispose: () => void;
}

interface Live {
  pose: Pose;
  motion: Motion;
  gaze: Gaze;
  /** O último quadro desenhado: `point` usa os mesmos números. */
  state: MeshState;
  /** A pose que está na tela (a pedida entra quando as imagens dela chegam). */
  shown: Pose | null;
  motionT: number;
  pressT: number;
}

function createPainter(canvas: HTMLCanvasElement, live: Live, src: (pose: Pose, layer: string) => string): Painter | null {
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: true });
  if (!gl) return null;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };
  const program = gl.createProgram();
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  if (!program || !vertex || !fragment) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const locations = new Map<string, WebGLUniformLocation | null>();
  const u = (name: string) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name) ?? null;
  };

  // a malha: uma grade sobre a imagem, a mesma para todas as camadas
  const corners: number[] = [];
  const triangles: number[] = [];
  for (let y = 0; y <= ROWS; y++) for (let x = 0; x <= COLUMNS; x++) corners.push(x / COLUMNS, y / ROWS);
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLUMNS; x++) {
      const i = y * (COLUMNS + 1) + x;
      triangles.push(i, i + 1, i + COLUMNS + 1, i + 1, i + COLUMNS + 2, i + COLUMNS + 1);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(triangles), gl.STATIC_DRAW);
  const aUv = gl.getAttribLocation(program, "aUv");
  gl.enableVertexAttribArray(aUv);
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  // as imagens de uma pose viram textura quando ela entra; as de poses antigas são soltas
  let disposed = false;
  const loaded = new Map<Pose, { textures: Record<string, WebGLTexture>; ready: boolean }>();
  const load = (name: Pose) => {
    if (loaded.has(name)) return;
    const entry = { textures: {} as Record<string, WebGLTexture>, ready: false };
    loaded.set(name, entry);
    let missing = RIG[name].layers.length;
    for (const layer of RIG[name].layers) {
      const image = new Image();
      image.onload = () => {
        if (disposed) return;
        const texture = gl.createTexture();
        if (!texture) return;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        entry.textures[layer] = texture;
        if (--missing === 0) entry.ready = true;
      };
      image.src = src(name, layer);
    }
  };
  const prune = (keep: (Pose | null)[]) => {
    for (const [name, entry] of loaded) {
      if (loaded.size <= 4) break;
      if (keep.includes(name) || !entry.ready) continue;
      for (const texture of Object.values(entry.textures)) gl.deleteTexture(texture);
      loaded.delete(name);
    }
  };

  let previous: Pose | null = null;
  let fade = 1;
  let t = 0;
  let poseT = 0;
  let last = 0;
  const turn = { x: 0, y: 0 };
  let turnSpeed = 0;
  let swing = 0;
  let blinkAt = 2;
  let blinkEnd = 0;

  const draw = (name: Pose, alpha: number, shift: [number, number], state: MeshState) => {
    const rig = RIG[name];
    const entry = loaded.get(name);
    if (!entry?.ready) return;
    const aspect = rig.w / rig.h;
    gl.uniform1f(u("uAspect"), aspect);
    gl.uniform1f(u("uFit"), rig.fit);
    gl.uniform2f(u("uHead"), rig.head[0], rig.head[1]);
    gl.uniform1f(u("uChestY"), rig.head[1] + 0.2);
    gl.uniform1f(u("uFeet"), rig.feet);
    gl.uniform2f(u("uTurn"), state.turn[0], state.turn[1]);
    gl.uniform1f(u("uTilt"), state.tilt);
    gl.uniform2f(u("uShift"), shift[0], shift[1]);
    gl.uniform1f(u("uBreath"), state.breath);
    gl.uniform1f(u("uSway"), state.sway);
    gl.uniform2f(u("uMove"), state.move[0], state.move[1]);
    gl.uniform1f(u("uRoll"), state.roll);
    gl.uniform1f(u("uGrow"), state.grow);
    gl.uniform1f(u("uTime"), t);
    gl.uniform1f(u("uWave"), rig.tail * MESH_AMOUNT);
    gl.uniform1f(u("uSwing"), swing * MESH_AMOUNT + rig.tail * 2.2 * RAD * Math.sin((TAU * t) / 3.4));
    gl.uniform1f(u("uAlpha"), alpha);
    for (const layer of rig.layers) {
      if (layer === "blink" && t > blinkEnd) continue;
      const pivot = rig.pivots[layer];
      gl.uniform1i(u("uKind"), layer === "tail" ? 1 : pivot ? 2 : 0);
      if (pivot) gl.uniform2f(u("uPivot"), (pivot[0] / 100) * aspect, pivot[1] / 100);
      gl.uniform1f(u("uRot"), (state.parts[layer] ?? 0) * RAD);
      gl.bindTexture(gl.TEXTURE_2D, entry.textures[layer]);
      gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_SHORT, 0);
    }
  };

  const frame = (stamp: number) => {
    const dt = Math.min(0.034, (stamp - last) / 1000 || 0.016);
    last = stamp;
    t += dt;
    poseT += dt;
    live.motionT += dt;
    live.pressT += dt;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // a pose pedida entra quando as imagens dela chegam
    load(live.pose);
    if (live.shown !== live.pose && loaded.get(live.pose)?.ready) {
      previous = live.shown;
      live.shown = live.pose;
      fade = previous ? 0 : 1;
      poseT = 0;
    }
    const shown = live.shown;
    if (!shown) return;

    // o olhar chega aos poucos; sem alvo, um vai e vem leve. O cabelo fica para trás quando a cabeça vira
    const still = live.gaze.x === 0 && live.gaze.y === 0;
    const target = still ? { x: 0.22 * drift(t * 0.45, 11), y: 0.15 * drift(t * 0.38, 4) } : live.gaze;
    const ease = 1 - Math.exp(-dt * 5);
    const before = turn.x;
    turn.x += (target.x - turn.x) * ease;
    turn.y += (target.y - turn.y) * ease;
    turnSpeed += ((turn.x - before) / dt - turnSpeed) * (1 - Math.exp(-dt * 8));
    swing += (-turnSpeed * 0.09 - swing) * (1 - Math.exp(-dt * 4));
    if (t > blinkAt) {
      blinkEnd = t + 0.11;
      blinkAt = t + (Math.random() < 0.18 ? 0.3 : 2.2 + Math.random() * 3.8);
    }

    const state = meshState(shown, live.motion, turn, { t, poseT, motionT: live.motionT, pressT: live.pressT });
    live.state = state;
    if (previous) {
      // a cabeça de uma pose viaja até a da outra enquanto uma apaga e a outra acende
      fade = Math.min(1, fade + dt / 0.42);
      const e = smooth(fade);
      const a = headPoint(previous);
      const b = headPoint(shown);
      const k = CANVAS_ASPECT / CANVAS_FILL;
      const from = RIG[previous].fit;
      const to = RIG[shown].fit;
      const old = meshState(previous, "none", turn, { t, poseT, motionT: 0, pressT: 1 });
      draw(previous, 1 - smooth((fade - 0.3) / 0.7), [((b.x - a.x) * k * e) / from, ((b.y - a.y) * e) / (CANVAS_FILL * from)], { ...old, move: state.move, roll: state.roll, grow: state.grow });
      draw(shown, smooth(fade / 0.7), [((a.x - b.x) * k * (1 - e)) / to, ((a.y - b.y) * (1 - e)) / (CANVAS_FILL * to)], state);
      if (fade >= 1) {
        prune([shown, previous, live.pose]);
        previous = null;
      }
    } else draw(shown, 1, [0, 0], state);
  };

  return {
    frame,
    dispose: () => {
      disposed = true;
      for (const entry of loaded.values()) for (const texture of Object.values(entry.textures)) gl.deleteTexture(texture);
      loaded.clear();
    },
  };
}

/**
 * A LINA EM MALHA. As mesmas camadas do kit, desenhadas em WebGL numa grade que deforma de leve: a cabeça vira para
 * onde ela olha, o tronco respira, o cabelo ondula e uma pose passa para a outra. As cores não mudam. Só entra com
 * `VITE_LINA_MESH=on`; sem isso, ou sem WebGL 2, vale a Lina em camadas rígidas de Lina.tsx.
 */
export function LinaMesh({ pose, motion, gaze, presses, motionKey, src, onLost, ref }: LinaMeshProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef<Live>({ pose, motion, gaze, state: STILL, shown: null, motionT: 0, pressT: 1 });

  useEffect(() => {
    live.current.pose = pose;
    live.current.gaze = gaze;
  }, [pose, gaze]);
  useEffect(() => {
    live.current.motion = motion;
    live.current.motionT = 0;
  }, [motion, motionKey]);
  useEffect(() => {
    if (presses > 0) live.current.pressT = 0;
  }, [presses]);

  const srcRef = useRef(src);
  const lostRef = useRef(onLost);
  useEffect(() => {
    srcRef.current = src;
    lostRef.current = onLost;
  }, [src, onLost]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const painter = createPainter(canvas, live.current, (name, layer) => srcRef.current(name, layer));
    if (!painter) {
      lostRef.current();
      return;
    }
    let id = requestAnimationFrame(function loop(stamp) {
      id = requestAnimationFrame(loop);
      painter.frame(stamp);
    });
    const lost = () => lostRef.current();
    canvas.addEventListener("webglcontextlost", lost);
    return () => {
      cancelAnimationFrame(id);
      canvas.removeEventListener("webglcontextlost", lost);
      painter.dispose();
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      point: (id) => {
        const canvas = canvasRef.current;
        const { shown, state } = live.current;
        const at = shown && markPoint(shown, id, state);
        if (!canvas || !at) return null;
        const box = canvas.getBoundingClientRect();
        return { x: box.left + at.x * box.width, y: box.top + at.y * box.height };
      },
    }),
    [],
  );

  return <canvas ref={canvasRef} className="lina__mesh" />;
}
