// Junta tudo: desenha a fotografia interpolada da partida ao vivo ou do replay.
import * as THREE from "three";
import { PITCH } from "../sim/constants.ts";
import type { MatchEvent, MatchState } from "../sim/types.ts";
import { createAmbulance, type Medic } from "./ambulance.ts";
import { createStains } from "./blood.ts";
import { createEffects } from "./effects.ts";
import { type Bout, CameraRig, type Focus, type Shot } from "./camera.ts";
import { createBall, createGoals, createGroundMarks, createPitch } from "./field.ts";
import { Grapple } from "./grapple.ts";
import { resolveKits } from "./kits.ts";
import { PlayersView, REFEREES } from "./players.ts";
import { ACTIONS, B_OFFSET, P_STRIDE, PLAYERS, SNAP_SIZE, SnapshotBuffer } from "./snapshot.ts";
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
  const effects = createEffects(),
    stains = createStains(),
    ambulance = createAmbulance();
  // cartão do árbitro: uma placa que só aparece no gesto
  const cardMat = new THREE.MeshBasicMaterial({ color: 0xffd21f, side: THREE.DoubleSide }),
    cardMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.24), cardMat),
    cardAt = { x: 0, y: 0, z: 0 };
  cardMesh.visible = false;
  /** fotografia em que o chute de fogo saiu, para o replay pegar fogo de novo */
  let fireAt = -1;
  let burning = 0,
    embers = 0;
  scene.add(cardMesh);
  scene.add(effects.mesh, stains.mesh, ambulance.mesh, ambulance.bed);
  scene.add(pitch.mesh, goals.group, stadium.group, marks.group, players.group, ball.mesh);

  const grapple = new Grapple(),
    both: [number, number] = [0, 0];
  const rig = new CameraRig(),
    buffer = new SnapshotBuffer(),
    view = new Float32Array(SNAP_SIZE),
    spots = new Float32Array((PLAYERS + REFEREES) * 3);
  buffer.push(state);
  const bout: Bout = { lock: false, look: null, ax: 0, az: 0, bx: 0, bz: 0, punch: 0, room: 1.2 },
    clearing = { cx: 0, cz: 0, x: 0, z: 0, keep: [0, 0] as [number, number], wide: 2.6 },
    taken = new Uint8Array(PLAYERS),
    /** expulsos saem andando, sem ambulância */
    expelled = new Uint8Array(PLAYERS),
    KO = ACTIONS.indexOf("ko"),
    DOWN = ACTIONS.indexOf("down"),
    SPECIAL = ACTIONS.indexOf("special"),
    HEAVY = ACTIONS.indexOf("heavy");
  let pause = 0,
    blood = true,
    tending: number | null = null,
    tendT = 0;
  /** nocauteados ainda no ar: a poeira sobe quando o corpo bate no chão */
  const falling: { id: number; at: number; heavy: boolean }[] = [];
  const land = () => {
    for (let i = falling.length - 1; i >= 0; i--) {
      const f = falling[i];
      if (now < f.at) continue;
      falling.splice(i, 1);
      const k = f.id * P_STRIDE;
      effects.dust(view[k], view[k + 2], f.heavy ? 8 : 6, f.heavy ? 2.8 : 1.8);
      effects.wave(view[k], view[k + 2], f.heavy ? 5 : 3);
      rig.shake(f.heavy ? 1 : 0.7);
    }
  };
  /** seguranças da cena do cartão: chegam por trás e saem com o jogador */
  const guards: Medic[] = [0, 1].map(() => ({ x: 0, z: 0, f: 0, vx: 0, vz: 0, hold: false }));
  let escort: number | null = null,
    escortT = 0,
    sulk: number | null = null,
    /** segundos de câmera que faltam na saída do expulso */ exitT = 0,
    exiting = false,
    rage = 0,
    focused: "none" | "tend" | "card" | "exit" = "none";
  const police = (s: MatchState, dt: number) => {
    const k = s.card;
    if (k?.stage === "brawl" && k.t > 1.7 && escort === null && !ambulance.busy) {
      escort = k.player;
      escortT = 0;
      players.staff(true);
      const p = s.players[k.player];
      guards.forEach((g, i) => {
        const a = p.facing + Math.PI + (i ? 0.55 : -0.55);
        g.x = p.pos.x + Math.cos(a) * 9;
        g.z = p.pos.z + Math.sin(a) * 9;
        g.hold = false;
      });
    }
    if (escort === null) return;
    const p = s.players[escort],
      o = escort * P_STRIDE;
    escortT += dt;
    if (p.sentOff || escortT > 14 || (ambulance.busy && !k)) {
      escort = null;
      return;
    }
    if (dt <= 0) return;
    const f = view[o + 3];
    guards.forEach((g, i) => {
      const w = i ? 1 : -1,
        tx = view[o] - Math.cos(f) * 0.32 - Math.sin(f) * w * 0.68,
        tz = view[o + 2] - Math.sin(f) * 0.32 + Math.cos(f) * w * 0.68,
        dx = tx - g.x,
        dz = tz - g.z,
        d = Math.hypot(dx, dz),
        step = Math.min(d, 7.6 * dt);
      g.vx = d > 0.02 ? ((dx / d) * step) / dt : 0;
      g.vz = d > 0.02 ? ((dz / d) * step) / dt : 0;
      g.x += g.vx * dt;
      g.z += g.vz * dt;
      g.hold = d < 0.5;
      g.f =
        g.hold && Math.hypot(g.vx, g.vz) < 1
          ? Math.atan2(view[o + 2] - g.z, view[o] - g.x)
          : g.hold
            ? f
            : Math.atan2(dz, dx);
    });
  };
  /** Quem não volta mais espera caído pela ambulância, mesmo que a simulação já o tenha tirado. */
  const rescue = (s: MatchState, dt: number) => {
    for (const p of s.players)
      if (p.outTime === Infinity && !taken[p.id] && !expelled[p.id]) {
        taken[p.id] = 1;
        const [ox, oz] = grapple.offset(p.id);
        ambulance.call(p.id, p.pos.x + ox, p.pos.z + oz, p.facing);
      } else if (taken[p.id] === 2 && p.outTime <= 0 && !ambulance.queue.some((c) => c.id === p.id))
        taken[p.id] = 0; // recuperado: volta ao jogo
    const q = ambulance.queue;
    if (q.length || ambulance.busy)
      ambulance.update(dt, now, tending !== null || (s.phase !== "duel" && s.phase !== "goal"));
    for (let i = 0; i < PLAYERS; i++) if (taken[i]) view[i * P_STRIDE + 12] = 0;
    for (const c of q) {
      if (c.loaded) continue;
      const k = c.id * P_STRIDE;
      view[k] = c.x;
      view[k + 1] = c.y;
      view[k + 2] = c.z;
      view[k + 3] = c.facing;
      view[k + 4] = view[k + 5] = 0;
      view[k + 6] = KO;
      view[k + 7] = Math.max(view[k + 7], 1);
      view[k + 8] = 0;
      view[k + 12] = 1;
    }
  };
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
  const styleOf = (id: number) => state.players[id].def.fight;
  const over = (id: number) => players.throws(id);
  let qaView: number[] | null = null;
  const v3 = new THREE.Vector3();

  return {
    kits,
    /** 0..1: quanto a câmera está fechada na briga. */
    get closeness() {
      return rig.closeness;
    },
    /** Direção da câmera na briga, para o controle seguir a tela. */
    get yaw() {
      return rig.yaw;
    },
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
    setBlood(on: boolean) {
      blood = on;
      players.setBlood(on);
      if (!on) stains.clear();
    },
    /** Câmera no resgate de quem saiu de maca; a sessão segura o jogo enquanto isso. */
    tend(id: number, back = false) {
      if (back && !taken[id]) {
        taken[id] = 2;
        const [ox, oz] = grapple.offset(id),
          p = state.players[id];
        ambulance.call(id, p.pos.x + ox, p.pos.z + oz, p.facing, true);
      }
      tending = id;
      tendT = 0;
    },
    endTend() {
      tending = null;
    },
    /** expulso saindo com a câmera nele. */
    get exiting() {
      return exiting;
    },
    endExit() {
      exitT = 0;
    },
    get tending() {
      return tending !== null;
    },
    /** Efeitos dos golpes. Em duelo a imagem inteira para por um instante; em campo, só os dois. */
    fight(ev: MatchEvent[], s: MatchState) {
      for (const e of ev) {
        const a = e.player === undefined ? null : s.players[e.player],
          v = e.target === undefined ? null : s.players[e.target];
        const near = s.phase === "duel";
        if (e.type === "strike" && a) players.level(a.id, e.level ?? 1);
        if (e.type === "hit" && a && v) {
          const dx = v.pos.x - a.pos.x,
            dz = v.pos.z - a.pos.z,
            l = Math.hypot(dx, dz) || 1,
            hard = Math.min(1, (e.power ?? 0.4) + (e.heavy ? 0.35 : 0)),
            st = a.def.fight,
            zone = e.zone,
            y =
              players.contactY(a.id) ??
              (zone === "face"
                ? 1.55
                : zone === "legL" || zone === "legR"
                  ? 0.55
                  : zone
                    ? 1.15
                    : 1.25);
          if (zone) players.strikeAt(v.id, zone, hard, a?.id);
          // sangra no golpe forte ou em cima de machucado grave
          const open = zone && v.wounds ? v.wounds[zone] : 0;
          if (blood && (hard > 0.6 || open > 0.6)) {
            const k = Math.max(hard, open);
            effects.blood(
              v.pos.x - (dx / l) * 0.18,
              y,
              v.pos.z - (dz / l) * 0.18,
              dx / l,
              dz / l,
              k,
              near,
            );
            const r = 0.5 + Math.random() * 0.8;
            stains.add(
              v.pos.x + (dx / l) * r + (Math.random() - 0.5) * 0.7,
              v.pos.z + (dz / l) * r + (Math.random() - 0.5) * 0.7,
              0.35 + k * 0.4,
            );
          }
          effects.hit(
            v.pos.x - (dx / l) * 0.25,
            y,
            v.pos.z - (dz / l) * 0.25,
            dx / l,
            dz / l,
            near ? hard * 0.7 : hard,
            st === "karate" || st === "taekwondo" || st === "judo" ? 1 : 0,
            near,
          );
          rig.shake(near ? 0.35 + hard * 0.5 : 0.25 + hard * 0.35);
          if (near) pause = 0.045 + hard * 0.05;
          else {
            players.freeze(a.id, 0.05);
            players.freeze(v.id, 0.07);
          }
          if (st === "sumo" && a.action === "special") {
            effects.wave(a.pos.x, a.pos.z, 5);
            effects.dust(a.pos.x, a.pos.z, 12, 2.4);
            rig.shake(1);
          }
        } else if (e.type === "block") {
          const p = a;
          if (p)
            effects.block(
              p.pos.x + Math.cos(p.facing) * 0.4,
              1.3,
              p.pos.z + Math.sin(p.facing) * 0.4,
            );
        } else if (e.type === "down" && a) effects.dust(a.pos.x, a.pos.z, 7, 1.3);
        else if (e.type === "ko" && a) {
          falling.push({
            id: a.id,
            at: now + 0.44,
            heavy: ev.some((q) => q.type === "ambulance" && q.player === a.id),
          });
          if (blood && (a.wounds?.face ?? 0) > 0.5)
            stains.add(a.pos.x - Math.cos(a.facing) * 0.8, a.pos.z - Math.sin(a.facing) * 0.8, 0.7);
          effects.dizzy(
            a.pos.x - Math.cos(a.facing) * 0.7,
            a.pos.z - Math.sin(a.facing) * 0.7,
            Math.min(8, a.outTime === Infinity ? 5 : a.outTime),
          );
          rig.shake(0.9);
          excite = Math.max(excite, 1);
        } else if (e.type === "duelStart") excite = 1;
        else if (e.type === "refAttack" && s.referee && (e.power ?? 0) > 0.6) {
          const r = s.referee.pos;
          players.signal(7, 0.9, a ? a.pos.x : r.x, a ? a.pos.z : r.z);
          effects.hit(
            r.x,
            1.5,
            r.z,
            Math.cos(a?.facing ?? 0),
            Math.sin(a?.facing ?? 0),
            0.7,
            0,
            true,
          );
          rig.shake(0.7);
          excite = 1;
        } else if (a && (e.type === "yellow" || e.type === "red")) {
          if (e.type === "red") expelled[a.id] = 1;
          cardMat.color.set(e.type === "red" ? 0xe11d2e : 0xffd21f);
          players.signal(2, 2.6, a.pos.x, a.pos.z);
        } else if (a && e.type === "refWarn") players.signal(1, 1.8, a.pos.x, a.pos.z);
        else if (a && e.type === "refIgnore") players.signal(4, 1.8, a.pos.x, a.pos.z);
        else if (a && e.type === "refStop") players.signal(3, 1.6, a.pos.x, a.pos.z, true);
        else if (e.type === "fireShot") {
          const b = e.pos ?? s.ball.pos;
          fireAt = buffer.count - 1;
          effects.fire(b.x, 0.5, b.z, 0, 0, 22, 1.5);
          effects.wave(b.x, b.z, 7);
          rig.shake(1);
          excite = 1;
          pause = 0.09;
        } else if (e.type === "fireGoal") {
          const b = e.pos ?? s.ball.pos;
          goals.blast();
          effects.fire(b.x, 1, b.z, 0, 0, 34, 2);
          effects.dust(b.x, b.z, 10, 3);
          rig.shake(1);
          excite = 1;
        } else if (e.type === "fireSaved") {
          const b = e.pos ?? s.ball.pos;
          effects.fire(b.x, 1, b.z, 0, 0, 16, 1.2);
          rig.shake(0.8);
          excite = 1;
        }
      }
    },
    /** Aquecimento: liga tudo para a placa compilar e carregar antes do apito. */
    warmup(on: boolean) {
      if (on) {
        effects.hit(0, 1, 0, 1, 0, 1, 0, false);
        effects.dust(0, 0, 4, 1);
        effects.blood(0, 1, 0, 1, 0, 0.5, false);
        stains.add(0, 0, 0.5);
      } else stains.clear();
      ambulance.bed.visible = on;
      ambulance.mesh.visible = on;
      ambulance.mesh.position.set(-6, 0, -6);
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
      if (goalAt - fireAt > 240) fireAt = -1;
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
      // depois do vermelho, enquanto a falta não é batida, a câmera sai com o expulso
      const sp = s.setPiece,
        wait =
          !!sp &&
          !(s.config.humanMode !== "fight" && s.config.human[sp.team] && s.phaseTime >= sp.wait);
      exiting =
        exitT > 0 && s.phase !== "card" && sulk !== null && !cuts && tending === null && wait;
      if (exiting) exitT -= dt;
      else if (s.phase !== "card") exitT = 0;
      const mad = !cuts && s.card?.card === "red" && s.card.stage !== "arrive";
      rage += ((mad || exiting ? 1 : 0) - rage) * (1 - Math.exp(-dt / (mad ? 0.15 : 0.7)));
      stadium.rage(rage < 0.01 ? 0 : rage);
      let shot: Shot =
          (s.phase === "duel" && s.duel) ||
          (s.phase === "card" && s.card) ||
          exiting ||
          tending !== null
            ? "duel"
            : s.phase === "goal" && s.phaseTime > 0.9 && scorer !== null
              ? "celebrate"
              : "live",
        step = dt,
        frozen = false;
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
      } else if (pause > 0) {
        pause -= dt;
        step = 0;
        frozen = true;
      } else {
        buffer.sample(buffer.count - 2 + alpha, view);
        if (dt > 0 || ambulance.busy) rescue(s, dt);
        police(s, dt);
        land();
      }
      if (tending !== null) {
        tendT += dt;
        const c = ambulance.queue[0];
        // sai da cena assim que a maca começa a andar, ou pelo limite de tempo
        if (ambulance.done || tendT > (c?.brief ? 3.6 : 7) || !c) tending = null;
      }
      const seen = !cuts && ambulance.busy;
      if (cuts || ambulance.busy) {
        ambulance.mesh.visible = seen && ambulance.van;
        ambulance.bed.visible = seen && ambulance.medics !== null;
      }
      effects.update(now);
      stains.update(now);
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
      stadium.update(
        now,
        Math.min(1, Math.max(excite, s.phase === "goal" || s.phase === "duel" ? 0.95 : near)),
        // só a câmera de transmissão fica atrás da arquibancada de cá; de perto ela aparece inteira
        !cuts && rig.camera.position.z > 38,
      );
      const duel = !cuts && s.duel ? s.duel : null;
      // na parada do impacto a fotografia é a mesma: somar o desvio de novo jogaria os corpos longe
      if (!frozen) grapple.apply(view, duel, step, over, styleOf);
      if (duel) {
        both[0] = duel.sides[0].player;
        both[1] = duel.sides[1].player;
      }
      players.pair = duel ? both : null;
      if (duel) {
        // quem joga fica sempre à esquerda da tela
        const turn = s.config.human[1] && !s.config.human[0],
          p = duel.sides[turn ? 1 : 0],
          q = duel.sides[turn ? 0 : 1],
          i = p.player * P_STRIDE,
          j = q.player * P_STRIDE;
        bout.ax = view[i];
        bout.az = view[i + 2];
        bout.bx = view[j];
        bout.bz = view[j + 2];
        if (duel.ending === "flee" && duel.winner !== null) {
          // um saiu correndo: a câmera fica com quem venceu
          const w = duel.sides[duel.winner] === p ? i : j;
          bout.ax = bout.bx = view[w];
          bout.az = bout.bz = view[w + 2];
        }
        // golpe forte carregado: a pose espera o soltar do botão
        for (const d of duel.sides)
          if (d.move === "heavy" && view[d.player * P_STRIDE + 6] === HEAVY)
            view[d.player * P_STRIDE + 7] = d.moveTime;
        bout.punch = view[i + 6] === SPECIAL || view[j + 6] === SPECIAL ? 1 : 0;
        const flat = (k: number) => view[k + 6] === DOWN || view[k + 6] === KO;
        bout.room =
          duel.hold?.kind === "ground" || duel.hold?.kind === "choke"
            ? 1.5
            : flat(i) || flat(j)
              ? 1.95
              : 1.2;
        bout.lock = s.config.human[0] || s.config.human[1];
        bout.look = null;
        clearing.keep[0] = p.player;
        clearing.keep[1] = q.player;
        clearing.x = (bout.ax + bout.bx) / 2;
        clearing.z = (bout.az + bout.bz) / 2;
        clearing.cx = rig.camera.position.x;
        clearing.cz = rig.camera.position.z;
      }
      const hurtOne = tending !== null ? ambulance.queue[0] : undefined;
      if (hurtOne) {
        // de lado para o corpo deitado
        const cx = Math.cos(hurtOne.facing) * 0.9,
          cz = Math.sin(hurtOne.facing) * 0.9;
        bout.ax = hurtOne.x - cx;
        bout.az = hurtOne.z - cz;
        bout.bx = hurtOne.x + cx;
        bout.bz = hurtOne.z + cz;
        bout.punch = 0;
        bout.room = 0.95;
        bout.lock = false;
        bout.look = null;
        const van = ambulance.at;
        if (van) {
          // a ambulância entra no quadro junto com o jogador
          const dx = van.x - hurtOne.x,
            dz = van.z - hurtOne.z,
            d = Math.hypot(dx, dz) || 1,
            e = Math.min(d, 5.2);
          bout.ax = hurtOne.x;
          bout.az = hurtOne.z;
          bout.bx = hurtOne.x + (dx / d) * e;
          bout.bz = hurtOne.z + (dz / d) * e;
          bout.room = 2.1;
          bout.look = rig.short ? 1.1 : 1;
        }
        clearing.wide = van ? 5 : 2.6;
        const wx = (bout.ax + bout.bx) / 2,
          wz = (bout.az + bout.bz) / 2;
        clearing.keep[0] = clearing.keep[1] = hurtOne.id;
        clearing.x = wx;
        clearing.z = wz;
        clearing.cx = rig.camera.position.x;
        clearing.cz = rig.camera.position.z;
      }
      // cena do cartão: o jogador e o juiz, de lado; o jogador do humano à esquerda
      const carded = !cuts && !hurtOne && s.phase === "card" ? (s.card ?? null) : null;
      if (!hurtOne) clearing.wide = 2.6;
      if (carded && s.referee) {
        const k = carded.player * P_STRIDE,
          r = s.referee.pos,
          dx = r.x - view[k],
          dz = r.z - view[k + 2],
          d = Math.hypot(dx, dz) || 1,
          // juiz ainda longe: ele entra correndo no quadro
          e = Math.min(d, 2.6);
        bout.ax = view[k];
        bout.az = view[k + 2];
        bout.bx = view[k] + (dx / d) * e;
        bout.bz = view[k + 2] + (dz / d) * e;
        bout.punch = carded.stage === "show" ? 1 : 0;
        bout.room = 1.25;
        bout.look = rig.short ? 0.86 : 0.95;
        if (carded.card === "red" && carded.stage !== "brawl") {
          // vermelho: primeiro o juiz de perto, cartão no alto; depois abre para a arquibancada
          exitT = 2.6;
          if (carded.stage === "show") {
            bout.ax = view[k] + dx * 0.5;
            bout.az = view[k + 2] + dz * 0.5;
            bout.bx = r.x + (dx / d) * 0.7;
            bout.bz = r.z + (dz / d) * 0.7;
            bout.room = 0.9;
            bout.look = rig.short ? 1.55 : 1.75;
          } else if (carded.stage !== "arrive") {
            bout.room = 2.5;
            bout.look = rig.short ? 1 : 1.5;
          }
        }
        bout.lock = s.config.human[s.players[carded.player].team];
        clearing.keep[0] = clearing.keep[1] = carded.player;
        clearing.x = (bout.ax + bout.bx) / 2;
        clearing.z = (bout.az + bout.bz) / 2;
        clearing.cx = rig.camera.position.x;
        clearing.cz = rig.camera.position.z;
        // reação: reclama no amarelo, explode no vermelho
        const angry = carded.stage === "react" || carded.stage === "choice";
        if (carded.card !== "warning" && angry) {
          players.mood(carded.player, carded.card === "red" ? 6 : 5);
          sulk = carded.player;
        } else players.mood(carded.player, 0);
      } else if (sulk !== null) {
        if (exiting) {
          // acompanha quem sai bravo, com a torcida ao fundo
          const k = sulk * P_STRIDE,
            f = view[k + 3];
          bout.ax = view[k] - Math.cos(f);
          bout.az = view[k + 2] - Math.sin(f);
          bout.bx = view[k] + Math.cos(f);
          bout.bz = view[k + 2] + Math.sin(f);
          bout.punch = 0;
          bout.room = 1.6;
          bout.lock = false;
          bout.look = 1.4;
          clearing.keep[0] = clearing.keep[1] = sulk;
          clearing.x = view[k];
          clearing.z = view[k + 2];
          clearing.cx = rig.camera.position.x;
          clearing.cz = rig.camera.position.z;
        }
        // expulso sai bravo até sumir na lateral
        const p = s.players[sulk];
        if (!cuts && expelled[sulk] && !p.sentOff) players.mood(sulk, escort === sulk ? 0 : 6);
        else {
          players.mood(sulk, 0);
          if (p.sentOff || !expelled[sulk]) sulk = null;
        }
      }
      players.official = carded !== null;
      if (escort === null) players.staff(false);
      // do nocauteado para o cartão, ou o contrário, a câmera corta
      const subj = hurtOne ? "tend" : carded ? "card" : exiting ? "exit" : "none";
      if (subj !== focused) {
        if (subj !== "none" && focused !== "none") rig.cut();
        focused = subj;
      }
      players.clear =
        (duel || hurtOne || carded || exiting) && rig.closeness > 0.55 ? clearing : null;
      players.update(
        view,
        step,
        now,
        spots,
        cuts ? null : escort !== null ? guards : ambulance.medics,
        grapple,
        cuts ? null : (s.referee ?? null),
      );
      cardMesh.visible = !cuts && !duel && players.card(cardAt);
      if (cardMesh.visible) {
        cardMesh.position.set(cardAt.x, cardAt.y + 0.1, cardAt.z);
        cardMesh.quaternion.copy(rig.camera.quaternion);
        // de longe cresce para continuar legível
        const far = rig.camera.position.distanceTo(cardMesh.position);
        cardMesh.scale.setScalar(1 + Math.max(0, Math.min(1.6, (far - 14) / 24)));
      }
      // bola em chamas: brasa na carga, rastro no voo, fogo no impacto
      const blaze = !cuts
        ? s.fury?.active
        : fireAt >= 0 && head >= fireAt
          ? { stage: "flight" as const, t: 0 }
          : null;
      if (cuts && blaze && Math.abs(focus.x) > PITCH.halfLength + 0.3) goals.blast();
      burning += ((blaze ? 1 : 0) - burning) * (1 - Math.exp(-step / 0.12));
      ball.burn(burning < 0.01 ? 0 : burning);
      if (blaze && step > 0) {
        embers += step * (blaze.stage === "flight" ? 200 : blaze.stage === "charge" ? 60 : 70);
        const n = Math.min(5, Math.floor(embers));
        embers -= n;
        const back = blaze.stage === "flight" ? Math.random() * step : 0;
        if (n)
          effects.fire(
            focus.x - focus.vx * back,
            focus.y + 0.1,
            focus.z - focus.vz * back,
            blaze.stage === "flight" ? focus.vx : 0,
            blaze.stage === "flight" ? focus.vz : 0,
            n,
            blaze.stage === "charge" ? 0.6 + blaze.t : 1.25,
          );
      }
      goals.update({ x: focus.x, y: focus.y, z: focus.z, vx: focus.vx }, step, now);
      rig.update(
        shot,
        focus,
        scorer !== null ? subject : null,
        s.setPiece !== null,
        dt,
        duel || hurtOne || carded || exiting ? bout : null,
      );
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
      const live =
        showMarks &&
        !cuts &&
        s.phase !== "goal" &&
        s.phase !== "duel" &&
        s.phase !== "card" &&
        rig.closeness < 0.2;
      for (const t of [0, 1] as const) {
        const id = live ? s.controlled[t] : null,
          tg = live && s.config.humanMode !== "fight" ? s.passTarget[t] : null,
          k = (id ?? 0) * P_STRIDE,
          q = (tg ?? 0) * P_STRIDE;
        marks.mark(t, id ?? -1, view[k], view[k + 2], view[k + 3], now, id !== null);
        marks.target(t, view[q], view[q + 2], now, tg !== null && tg !== id);
      }
      const me = s.config.human[0] ? 0 : s.config.human[1] ? 1 : null,
        foe = live && me !== null ? (s.fightTarget?.[me] ?? null) : null,
        fk = (foe ?? 0) * P_STRIDE;
      marks.foe(view[fk], view[fk + 2], now, foe !== null);
      // contorno só em quem o humano controla, também na briga
      const mine =
        me === null || cuts || s.phase === "goal"
          ? null
          : duel
            ? duel.sides[me].player
            : carded
              ? s.players[carded.player].team === me
                ? carded.player
                : null
              : live
                ? s.controlled[me]
                : null;
      players.halo(mine, duel || carded ? 2.5 : 2, width, height);
      if (qaView) {
        rig.camera.position.set(qaView[0], qaView[1], qaView[2]);
        rig.camera.fov = qaView[6];
        rig.camera.lookAt(qaView[3], qaView[4], qaView[5]);
        rig.camera.updateProjectionMatrix();
        rig.camera.updateMatrixWorld();
      }
      gl.render(scene, rig.camera);
    },
    /** Câmera fixa para conferir poses: x y z, alvo x y z, abertura. */
    look(v: number[] | null) {
      qaView = v;
    },
    players,
    /** Posição na tela (px CSS) de um jogador da última fotografia; null se fora da vista. */
    projectBall(s: MatchState): { x: number; y: number } | null {
      const b = s.ball.pos;
      v3.set(b.x, b.y, b.z).project(rig.camera);
      return v3.z > 1 ? null : { x: (v3.x * 0.5 + 0.5) * width, y: (0.5 - v3.y * 0.5) * height };
    },
    /** Posição do árbitro na tela, para o balão. */
    projectRef(s: MatchState, up: number): { x: number; y: number } | null {
      if (!s.referee) return null;
      v3.set(s.referee.pos.x, up, s.referee.pos.z).project(rig.camera);
      return v3.z > 1 || Math.abs(v3.x) > 1.4
        ? null
        : { x: (v3.x * 0.5 + 0.5) * width, y: (0.5 - v3.y * 0.5) * height };
    },
    /** Direção e posição de quem saiu do quadro: -1..1 nos dois eixos, y para baixo; passa de 1 fora da tela. */
    aim(id: number): { x: number; y: number } {
      const k = id * P_STRIDE;
      v3.set(view[k], view[k + 1] + 1, view[k + 2]).project(rig.camera);
      const f = v3.z > 1 ? -1 : 1;
      return { x: v3.x * f, y: -v3.y * f };
    },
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
      [pitch, goals, ball, marks, stadium, players, effects, stains, ambulance].forEach((o) =>
        o.dispose(),
      );
      cardMesh.geometry.dispose();
      cardMat.dispose();
      scene.clear();
      gl.dispose();
      gl.forceContextLoss();
    },
  };
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export type MatchRenderer = ReturnType<typeof createRenderer>;
