// Junta tudo: desenha a fotografia interpolada da partida ao vivo ou do replay.
import * as THREE from "three";
import type { MatchState } from "../sim/types.ts";
import { CameraRig, type Focus, type Shot } from "./camera.ts";
import { createBall, createGoals, createGroundMarks, createPitch } from "./field.ts";
import { resolveKits } from "./kits.ts";
import { PlayersView, REFEREES } from "./players.ts";
import { B_OFFSET, P_STRIDE, PLAYERS, SNAP_SIZE, SnapshotBuffer } from "./snapshot.ts";
import { createStadium } from "./stadium.ts";

export type Quality = "auto" | "baixa" | "media" | "alta";
interface Preset {
  scale: number;
  min: number;
  msaa: boolean;
  shadows: number;
}
export const PRESETS: Record<Quality, Preset> = {
  auto: { scale: 1, min: 0.55, msaa: false, shadows: 1 },
  baixa: { scale: 0.7, min: 0.45, msaa: false, shadows: 0 },
  media: { scale: 1, min: 0.6, msaa: false, shadows: 1 },
  alta: { scale: 1, min: 0.7, msaa: true, shadows: 2 },
};
const LEVELS = [1, 0.9, 0.8, 0.7, 0.62, 0.55, 0.45];

interface Cut {
  from: number;
  to: number;
  speed: number;
  shot: Shot;
}
export class WebGLUnavailable extends Error {}

export function createRenderer(canvas: HTMLCanvasElement, state: MatchState, quality: Quality) {
  THREE.ColorManagement.enabled = false; // cores escritas direto como aparecem na tela
  const preset = PRESETS[quality];
  let gl: THREE.WebGLRenderer;
  try {
    gl = new THREE.WebGLRenderer({
      canvas,
      antialias: preset.msaa,
      alpha: false,
      stencil: true,
      depth: true,
      powerPreference: "high-performance",
    });
  } catch (e) {
    throw new WebGLUnavailable(String(e));
  }
  gl.outputColorSpace = THREE.LinearSRGBColorSpace;
  gl.setClearColor(0x05040f);
  gl.info.autoReset = true;

  const teams = state.config.teams,
    kits = resolveKits(teams);
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = true;
  const pitch = createPitch(),
    goals = createGoals(),
    ball = createBall(),
    marks = createGroundMarks(),
    stadium = createStadium(teams, kits);
  const players = new PlayersView(
    teams,
    state.players.map((p) => p.def),
    kits,
  );
  players.setShadows(preset.shadows);
  scene.add(pitch.mesh, goals.group, stadium.group, marks.group, players.group, ball.mesh);

  const rig = new CameraRig(),
    buffer = new SnapshotBuffer(),
    view = new Float32Array(SNAP_SIZE),
    spots = new Float32Array((PLAYERS + REFEREES) * 3);
  buffer.push(state);
  let now = 0,
    excite = 0,
    width = 1,
    height = 1,
    level = 0,
    scorer: number | null = null;
  let cuts: Cut[] | null = null,
    cut = 0,
    head = 0;
  const focus: Focus = { x: 0, y: 0, z: 0, vx: 0, vz: 0 },
    subject: Focus = { x: 0, y: 0, z: 0, vx: 0, vz: 0 };
  const applySize = () => {
    const s = Math.min(preset.scale, LEVELS[level]);
    gl.setPixelRatio(1);
    gl.setSize(Math.max(2, Math.round(width * s)), Math.max(2, Math.round(height * s)), false);
  };
  const v3 = new THREE.Vector3();

  return {
    kits,
    get replaying() {
      return cuts !== null;
    },
    get scale() {
      return Math.min(preset.scale, LEVELS[level]);
    },
    /** Uma fotografia por passo da simulação. */
    push(s: MatchState) {
      buffer.push(s);
    },
    snapshots() {
      return buffer.count;
    },
    cheer(v: number) {
      excite = Math.max(excite, v);
    },
    setScorer(id: number | null) {
      scorer = id;
    },
    startReplay(goalAt: number, side: number) {
      const old = buffer.oldest(),
        end = buffer.count - 1,
        c = (a: number, b: number, speed: number, shot: Shot): Cut => ({
          from: Math.max(old, goalAt + a * 60),
          to: Math.min(end, goalAt + b * 60),
          speed,
          shot,
        });
      cuts = [c(-3.4, 0.9, 0.62, "replaySide"), c(-1.5, 0.8, 0.36, "replayGoal")];
      cut = 0;
      head = cuts[0].from;
      rig.setGoalSide(side);
    },
    stopReplay() {
      cuts = null;
    },
    resize(w: number, h: number) {
      width = Math.max(2, w);
      height = Math.max(2, h);
      rig.setAspect(width / height);
      applySize();
    },
    /** Resolução dinâmica: desce ou sobe um degrau. Retorna se mudou. */
    step(dir: 1 | -1) {
      const lim = LEVELS.findIndex((l) => l <= preset.min + 1e-6),
        start = Math.max(
          0,
          LEVELS.findIndex((l) => l <= preset.scale + 1e-6),
        );
      const next = clamp(level + dir, start, lim < 0 ? LEVELS.length - 1 : lim);
      if (next === level) return false;
      level = next;
      applySize();
      return true;
    },
    /** dt real do quadro; alpha = fração até o próximo passo. */
    frame(s: MatchState, dt: number, alpha: number, showMarks: boolean) {
      now += dt;
      let shot: Shot =
          s.phase === "goal" && s.phaseTime > 0.9 && scorer !== null ? "celebrate" : "live",
        step = dt;
      if (cuts) {
        const c = cuts[cut];
        step = dt * c.speed;
        head += step * 60;
        shot = c.shot;
        if (head >= c.to) {
          cut++;
          if (cut >= cuts.length) {
            cuts = null;
          } else head = cuts[cut].from;
        }
        buffer.sample(head, view);
      } else buffer.sample(buffer.count - 2 + alpha, view);
      const b = B_OFFSET;
      focus.x = view[b];
      focus.y = view[b + 1];
      focus.z = view[b + 2];
      focus.vx = view[b + 3];
      focus.vz = view[b + 5];
      if (scorer !== null) {
        const k = scorer * P_STRIDE;
        subject.x = view[k];
        subject.z = view[k + 2];
      }
      excite *= Math.exp(-dt / 2.6);
      const near = Math.max(0, (Math.abs(focus.x) - 26) / 26) * 0.35;
      stadium.update(now, Math.min(1, Math.max(excite, s.phase === "goal" ? 0.95 : near)), !cuts);
      players.update(view, step, now, spots);
      goals.update({ x: focus.x, y: focus.y, z: focus.z, vx: focus.vx }, step, now);
      rig.update(shot, focus, scorer !== null ? subject : null, s.setPiece !== null, dt);
      ball.update(
        focus.x,
        focus.y,
        focus.z,
        focus.vx,
        focus.vz,
        view[b + 7],
        view[b + 9] > 0.5,
        step,
        rig.camera.position.distanceTo(ball.mesh.position),
      );
      marks.spots(spots, focus.x, focus.y, focus.z, preset.shadows === 0);
      const live = showMarks && !cuts && s.phase !== "goal";
      for (const t of [0, 1] as const) {
        const id = live ? s.controlled[t] : null,
          tg = live ? s.passTarget[t] : null,
          k = (id ?? 0) * P_STRIDE,
          q = (tg ?? 0) * P_STRIDE;
        marks.mark(t, view[k], view[k + 1], view[k + 2], view[k + 3], now, id !== null);
        marks.target(t, view[q], view[q + 2], now, tg !== null && tg !== id);
      }
      gl.render(scene, rig.camera);
    },
    /** Posição na tela (px CSS) de um jogador da última fotografia; null se fora da vista. */
    project(id: number, up: number): { x: number; y: number } | null {
      const k = id * P_STRIDE;
      v3.set(view[k], view[k + 1] + up, view[k + 2]).project(rig.camera);
      return v3.z > 1 || Math.abs(v3.x) > 1.05 || Math.abs(v3.y) > 1.05
        ? null
        : { x: (v3.x * 0.5 + 0.5) * width, y: (0.5 - v3.y * 0.5) * height };
    },
    info() {
      const c = gl.getContext(),
        dbg = c.getExtension("WEBGL_debug_renderer_info");
      return {
        gpu: String(c.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : c.RENDERER)),
        calls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
        width: canvas.width,
        height: canvas.height,
        scale: Math.min(preset.scale, LEVELS[level]),
        quality,
        msaa: preset.msaa,
      };
    },
    dispose() {
      [pitch, goals, ball, marks, stadium, players].forEach((o) => o.dispose());
      scene.clear();
      gl.dispose();
      gl.forceContextLoss();
    },
  };
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export type MatchRenderer = ReturnType<typeof createRenderer>;
