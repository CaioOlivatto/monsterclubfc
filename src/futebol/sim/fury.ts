// Chute de fogo: barra do time, condições, e a jogada (carga, voo, impacto). Uma vez por partida por time.
import { BALL, DT, GOAL, PITCH, PLAYER, SPEED } from "./constants.ts";
import { emit, LOCKED, setAction } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import { performKick } from "./kick.ts";
import { gainBall } from "./players.ts";
import { checkBounds } from "./rules.ts";
import type { FuryState, MatchState, PlayerState, StrikeLevel, TeamId } from "./types.ts";
import { clamp, distXZ, gone, hyp, other } from "./util.ts";

export const FURY = {
  /** por golpe não punido, conforme a força */ hit: [0.045, 0.085, 0.13],
  ko: 0.4,
  flee: 0.25,
  /** distância máxima do gol (m) */ range: 27,
  /** chute forte: este valor, ou estar entre os 4 melhores do time */ power: 78,
  charge: 0.55,
  speed: 33,
  /** passo do goleiro para a frente da bola (m/s) */ brace: 6,
  push: SPEED.sprintMax,
  /** goleiro a partir deste nível pode segurar */ keeper: 80,
  save: 0.25,
} as const;

export const newFury = (start?: [number, number]): FuryState => {
  const b = (v: number | undefined) => (Number.isFinite(v) ? clamp(v!, 0, 1) : 0);
  return {
    bar: [b(start?.[0]), b(start?.[1])],
    used: [false, false],
    shooter: [null, null],
    active: null,
  };
};

function add(s: MatchState, c: Ctx, t: TeamId, v: number): void {
  const f = s.fury!;
  if (f.used[t] || f.bar[t] >= 1) return;
  // partida curta enche mais depressa: a chance de soltar não depende do tempo escolhido
  const pace = clamp(3 / s.config.halfMinutes, 0.8, 2.5);
  f.bar[t] = Math.min(1, f.bar[t] + v * pace);
  if (f.bar[t] >= 1) emit(s, c, { type: "furyReady", team: t });
}
export const feedFury = (s: MatchState, c: Ctx, t: TeamId, level: StrikeLevel) =>
  add(s, c, t, FURY.hit[level - 1]);
export const wonFight = (s: MatchState, c: Ctx, t: TeamId, ko: boolean) =>
  add(s, c, t, ko ? FURY.ko : FURY.flee);
/** juiz puniu ou alguém fugiu da briga. */
export function drainFury(s: MatchState, t: TeamId): void {
  s.fury!.bar[t] = 0;
}

export function strongFoot(s: MatchState, p: PlayerState): boolean {
  if (p.index === 0) return false;
  const k = p.def.attrs.chute;
  if (k >= FURY.power) return true;
  let better = 0;
  for (const q of s.players)
    if (q.team === p.team && q.index !== 0 && q.def.attrs.chute > k) better++;
  return better < 4;
}

/** Quem pode soltar agora, por time. */
export function updateFury(s: MatchState): void {
  const f = s.fury!,
    b = s.ball;
  for (const t of [0, 1] as const) {
    f.shooter[t] = null;
    if (f.used[t] || f.bar[t] < 1 || f.active || s.phase !== "play" || b.owner === null || b.held)
      continue;
    const p = s.players[b.owner];
    if (p.team !== t || gone(p) || LOCKED(p) || p.action === "strike" || !strongFoot(s, p))
      continue;
    const dir = s.attackDir[t],
      ahead = PITCH.halfLength - p.pos.x * dir;
    if (ahead > 2 && hyp(ahead, p.pos.z) <= FURY.range) f.shooter[t] = p.id;
  }
}

/** Começa a jogada, se as condições valem. */
export function startFire(s: MatchState, c: Ctx, p: PlayerState): boolean {
  const f = s.fury!;
  if (f.active || f.shooter[p.team] !== p.id || s.ball.owner !== p.id || s.phase !== "play")
    return false;
  f.used[p.team] = true;
  f.bar[p.team] = 0;
  f.shooter = [null, null];
  f.active = { team: p.team, player: p.id, stage: "charge", t: 0 };
  c.pending.fill(null);
  s.challenge = null;
  const dir = s.attackDir[p.team];
  p.facing = Math.atan2(-p.pos.z, PITCH.halfLength * dir - p.pos.x);
  setAction(p, "kick", FURY.charge);
  return true;
}

/** a onda de calor abre o corredor: ninguém fica no caminho da bola, nem ela atravessa alguém. */
function clearPath(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  tx: number,
  tz: number,
  gk: number,
): void {
  const dx = tx - p.pos.x,
    dz = tz - p.pos.z,
    l = hyp(dx, dz) || 1,
    ux = dx / l,
    uz = dz / l;
  for (const o of s.players) {
    if (o.sentOff || o.id === p.id || o.id === gk) continue;
    const rx = o.pos.x - p.pos.x,
      rz = o.pos.z - p.pos.z,
      al = rx * ux + rz * uz,
      off = rz * ux - rx * uz;
    if (al < -0.9 || al > l || Math.abs(off) > 1.25) continue;
    const k = off >= 0 ? 1 : -1;
    o.vel.x = -uz * k * 5;
    o.vel.z = ux * k * 5;
    if (!gone(o) && o.action !== "down") {
      setAction(o, "down", 1.2);
      emit(s, c, { type: "down", team: o.team, player: o.id, pos: { ...o.pos } });
    }
  }
}

/** ponto do gol cuja reta passa pelo corpo do goleiro, sem sair de dentro das traves. */
function aimZ(b: { x: number; z: number }, gk: PlayerState, gx: number): number {
  if (gone(gk)) return 0;
  const ahead = (gk.pos.x - b.x) * Math.sign(gx);
  const z = ahead > 1 ? b.z + ((gk.pos.z - b.z) * (gx - b.x)) / (gk.pos.x - b.x) : gk.pos.z;
  return clamp(z, -2.6, 2.6);
}
/** o goleiro se põe na frente da bola, em passo humano. */
function brace(s: MatchState, gk: PlayerState, gx: number, tz: number): void {
  if (gone(gk)) return;
  const b = s.ball.pos,
    dx = gx - b.x,
    dz = tz - b.z,
    l = hyp(dx, dz) || 1,
    al = clamp(((gk.pos.x - b.x) * dx + (gk.pos.z - b.z) * dz) / l, 0, l),
    mx = b.x + (dx / l) * al - gk.pos.x,
    mz = b.z + (dz / l) * al - gk.pos.z,
    m = hyp(mx, mz),
    v = m > 0.01 ? Math.min(FURY.brace, m / 0.1) / m : 0;
  gk.vel = { x: mx * v, y: 0, z: mz * v };
  gk.facing = Math.atan2(-dz, -dx);
}

/** Um passo da jogada; substitui o jogo de bola normal enquanto dura. */
export function stepFire(s: MatchState, c: Ctx): void {
  const f = s.fury!,
    a = f.active!,
    b = s.ball,
    p = s.players[a.player],
    dir = s.attackDir[a.team],
    gk = s.players[other(a.team) * 11],
    gx = PITCH.halfLength * dir;
  a.t += DT;
  const tz =
    a.stage === "flight"
      ? b.pos.z + (b.vel.z / (b.vel.x || dir)) * (gx - b.pos.x)
      : aimZ(b.pos, gk, gx);
  if (a.stage === "charge") {
    p.vel.x *= 0.85;
    p.vel.z *= 0.85;
    p.facing = Math.atan2(tz - p.pos.z, gx - p.pos.x);
    const x = p.pos.x + Math.cos(p.facing) * 0.6,
      z = p.pos.z + Math.sin(p.facing) * 0.6,
      l = hyp(x - b.pos.x, z - b.pos.z),
      k = l > 0 ? Math.min(1, (6 * DT) / l) : 0;
    b.pos = { x: b.pos.x + (x - b.pos.x) * k, y: BALL.radius, z: b.pos.z + (z - b.pos.z) * k };
    b.vel = { x: p.vel.x, y: 0, z: p.vel.z };
    clearPath(s, c, p, gx, tz, gk.id);
    brace(s, gk, gx, tz);
    if (a.t < FURY.charge) return;
    const spin = b.spin;
    performKick(s, c, p, { type: "shot", dirX: gx - b.pos.x, dirZ: tz - b.pos.z, power: 1 }, null);
    spin.x = spin.y = spin.z = 0;
    b.spin = { x: 0, y: 0, z: 0 };
    const g = gk.def.attrs.goleiro;
    c.fireSave =
      !gone(gk) && g >= FURY.keeper && c.rng() < ((g - FURY.keeper + 4) / 23) * FURY.save;
    a.stage = "flight";
    a.t = 0;
    emit(s, c, { type: "fireShot", team: a.team, player: p.id, power: 1, pos: { ...b.pos } });
    const d = hyp(gx - b.pos.x, tz - b.pos.z) || 1;
    b.vel = {
      x: ((gx - b.pos.x) / d) * FURY.speed,
      y: ((1 - b.pos.y) / d) * FURY.speed,
      z: ((tz - b.pos.z) / d) * FURY.speed,
    };
    return;
  }
  const n = 4;
  if (a.stage === "flight") {
    clearPath(s, c, p, gx, tz, gk.id);
    brace(s, gk, gx, tz);
    for (let i = 0; i < n; i++) {
      b.pos.x += (b.vel.x * DT) / n;
      b.pos.y = Math.min(1.05, b.pos.y + (b.vel.y * DT) / n);
      b.pos.z += (b.vel.z * DT) / n;
      if (!gone(gk) && distXZ(gk.pos, b.pos) < PLAYER.radius + BALL.radius + 0.02) {
        if (c.fireSave) {
          s.stats[a.team].shotsOnTarget++;
          s.stats[gk.team].saves++;
          gk.xpFootball += 15;
          c.offside = null;
          gainBall(s, c, gk, true);
          gk.vel.x = dir * 2;
          setAction(gk, "catch", 0.6);
          emit(s, c, { type: "save", team: gk.team, player: gk.id, power: 1, pos: { ...b.pos } });
          emit(s, c, {
            type: "fireSaved",
            team: gk.team,
            player: gk.id,
            target: p.id,
            pos: { ...b.pos },
          });
          f.active = null;
          return;
        }
        a.stage = "impact";
        a.t = 0;
        setAction(gk, "down", 2.6);
        emit(s, c, {
          type: "hit",
          team: a.team,
          player: p.id,
          target: gk.id,
          zone: "body",
          heavy: true,
          power: 1,
          pos: { ...gk.pos },
        });
        break;
      }
      if (checkBounds(s, c)) return endFire(s, c, p);
    }
    if (a.stage === "flight") {
      if (a.t > 2) f.active = null;
      return;
    }
  }
  // empurra goleiro e bola juntos para dentro do gol
  const wx = dir * (PITCH.halfLength + 1.3) - gk.pos.x,
    wz = clamp(gk.pos.z, -(GOAL.halfWidth - 0.8), GOAL.halfWidth - 0.8) - gk.pos.z,
    l = hyp(wx, wz) || 1;
  gk.vel = { x: (wx / l) * FURY.push, y: 0, z: (wz / l) * FURY.push };
  const v = FURY.push;
  gk.facing = Math.atan2(p.pos.z - gk.pos.z, p.pos.x - gk.pos.x);
  b.vel = { x: (wx / l) * v, y: 0, z: (wz / l) * v };
  b.pos.x = gk.pos.x - (wx / l) * (PLAYER.radius + BALL.radius);
  b.pos.z = gk.pos.z - (wz / l) * (PLAYER.radius + BALL.radius);
  if (checkBounds(s, c)) endFire(s, c, p);
  else if (a.t > 4) f.active = null;
}

function endFire(s: MatchState, c: Ctx, p: PlayerState): void {
  const a = s.fury!.active!;
  if (s.phase === "goal") {
    emit(s, c, { type: "fireGoal", team: a.team, player: p.id, power: 1, pos: { ...s.ball.pos } });
    a.stage = "impact";
    a.t = 0;
  } else s.fury!.active = null;
}
/** fora do jogo corrido: o efeito na tela dura mais um instante. */
export function fadeFire(s: MatchState): void {
  const a = s.fury!.active;
  if (!a) return;
  a.t += DT;
  if (s.phase !== "goal" || a.t > 1.6) s.fury!.active = null;
}
