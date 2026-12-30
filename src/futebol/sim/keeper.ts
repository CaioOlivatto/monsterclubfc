// Goleiro: posição, leitura do chute, mergulho, saída, reposição. Só decide PlayerCommand;
// nível e atributo mudam reação e erro de leitura, nunca velocidade.
import { predictCross, predictPath } from "./ball.ts";
import { DT, GOAL, PITCH, SPEED } from "./constants.ts";
import { LOCKED } from "./ctx.ts";
import { isFallen } from "./fight.ts";
import type { Ctx } from "./ctx.ts";
import { handsAllowed, performKick } from "./kick.ts";
import type { KickCommand, MatchState, PlayerCommand, PlayerState, TeamId } from "./types.ts";
import {
  gone,
  clamp,
  distXZ,
  gauss,
  hyp,
  inOwnBox,
  lerp,
  nearestOpponent,
  ownGoalX,
} from "./util.ts";

const L = PITCH.halfLength;
export const HOLD_LIMIT = 5;

/** anda até um ponto freando na chegada. */
export function steer(p: PlayerState, x: number, z: number, sprint = false): PlayerCommand {
  const dx = x - p.pos.x,
    dz = z - p.pos.z,
    d = hyp(dx, dz);
  if (d < 0.06) return { moveX: 0, moveZ: 0, sprint: false };
  const top = sprint ? 7.5 : SPEED.jog,
    k = Math.min(1, (d * 4.5) / top) / d;
  return { moveX: dx * k, moveZ: dz * k, sprint: sprint && d > 1.2 };
}

/** melhor saída de bola: companheiro livre e perto, senão lançamento. */
export function distribute(s: MatchState, p: PlayerState, forceLong = false): KickCommand {
  const dir = s.attackDir[p.team];
  let best: PlayerState | null = null,
    bs = -Infinity;
  for (const q of s.players) {
    if (q.team !== p.team || q.id === p.id || gone(q)) continue;
    const d = distXZ(q.pos, p.pos),
      free = nearestOpponent(s, q).d;
    if (d < 7 || d > 34) continue;
    let lane = 9;
    for (const o of s.players) {
      if (o.team === p.team || gone(o)) continue;
      const ux = (q.pos.x - p.pos.x) / d,
        uz = (q.pos.z - p.pos.z) / d,
        rx = o.pos.x - p.pos.x,
        rz = o.pos.z - p.pos.z;
      const al = rx * ux + rz * uz;
      if (al > 0 && al < d) lane = Math.min(lane, Math.abs(rx * uz - rz * ux) - al * 0.12);
    }
    const sc = Math.min(free, 12) + Math.min(lane, 5) * 1.3 - Math.abs(d - 18) * 0.12;
    if (free > 5 && lane > 1.3 && sc > bs) {
      bs = sc;
      best = q;
    }
  }
  if (best && !forceLong)
    return {
      type: "short",
      dirX: best.pos.x - p.pos.x,
      dirZ: best.pos.z - p.pos.z,
      power: 0.45,
      targetId: best.id,
    };
  let far: PlayerState | null = null;
  bs = -Infinity;
  for (const q of s.players) {
    if (q.team !== p.team || q.index === 0 || gone(q)) continue;
    const d = distXZ(q.pos, p.pos);
    if (d < 30 || d > 62) continue;
    const sc =
      nearestOpponent(s, q).d + q.def.attrs.fisico * 0.04 + (q.pos.x - p.pos.x) * dir * 0.05;
    if (sc > bs) {
      bs = sc;
      far = q;
    }
  }
  return far
    ? {
        type: "long",
        dirX: far.pos.x - p.pos.x,
        dirZ: far.pos.z - p.pos.z,
        power: 0.8,
        targetId: far.id,
      }
    : { type: "clear", dirX: dir, dirZ: p.pos.z > 0 ? 0.35 : -0.35, power: 0.9 };
}

/** tempo e ponto em que p chega à bola rolando/caindo. */
export function intercept(
  s: MatchState,
  p: PlayerState,
  path: { t: number; x: number; y: number; z: number }[],
  maxY = 1.3,
): { t: number; x: number; z: number } {
  for (const q of path) {
    if (q.y > maxY) continue;
    if (Math.max(0, hyp(q.x - p.pos.x, q.z - p.pos.z) - 0.6) / 6.6 + 0.15 <= q.t) return q;
  }
  const e = path[path.length - 1];
  return { t: e.t + hyp(e.x - p.pos.x, e.z - p.pos.z) / 6.6, x: e.x, z: e.z };
}

export function keeperCommand(s: MatchState, c: Ctx, team: TeamId, human: boolean): PlayerCommand {
  const p = s.players[team * 11],
    b = s.ball,
    k = c.keeper[team],
    g = p.def.attrs.goleiro / 99;
  const gx = ownGoalX(s, team),
    dir = s.attackDir[team],
    lvl = clamp(s.aiLevel[team], 0, 1);
  const idle: PlayerCommand = { moveX: 0, moveZ: 0, sprint: false };
  if (s.phase === "goal" || s.phase === "halfTime" || s.phase === "fullTime") return idle;

  if (s.setPiece?.taker === p.id && s.setPiece.phase === "goalKick") {
    if (human || s.setPiece.wait > 0 || s.phaseTime < 2.6) return idle;
    return { ...idle, kick: distribute(s, p, c.rng() < 0.35 - 0.2 * lvl) };
  }
  if (b.owner === p.id) {
    k.holdT += DT;
    if (b.held) {
      if (human && k.holdT < HOLD_LIMIT) return idle;
      const front = steer(p, gx + dir * 12, clamp(p.pos.z, -12, 12));
      if (k.holdT < 1.3) return idle;
      const kick = distribute(s, p);
      if (k.holdT < 2.6 && kick.type !== "short" && !human) return front;
      return { ...front, kick };
    }
    const near = nearestOpponent(s, p).d;
    if (human && k.holdT < 2.5 && near > 3) return idle;
    if (k.holdT < 0.25 && near > 4) return idle;
    return { ...idle, kick: distribute(s, p, near < 5) };
  }
  if (LOCKED(p)) return idle;

  // goleiro também luta: bate em quem invade com a bola colada nele
  if (s.phase === "play" && p.strikeCooldown <= 0 && b.owner !== null) {
    const o = s.players[b.owner];
    if (
      o.team !== team &&
      distXZ(o.pos, p.pos) < 1.25 &&
      !isFallen(o) &&
      c.rng() < 0.02 + 0.03 * lvl
    )
      return { ...idle, strike: true };
  }

  const oppHas = b.owner !== null && s.players[b.owner].team !== team;
  const bd = hyp(b.pos.x - gx, b.pos.z);

  // 1) bola indo para o gol
  const bv = Math.sqrt(b.vel.x ** 2 + b.vel.y ** 2 + b.vel.z ** 2);
  if (b.owner === null && b.vel.x * -dir > 2 && bv > 5 && !isRestartHold(s)) {
    if (k.flight !== c.flight) {
      const dd = Math.min(1, bd / 22);
      k.flight = c.flight;
      k.since = c.flightT;
      k.react = lerp(0.4, 0.19, 0.55 * lvl + 0.45 * g) * (0.85 + 0.3 * c.rng());
      const sg = lerp(1.3, 0.4, 0.4 * lvl + 0.6 * g) * (0.45 + 0.55 * dd);
      k.errZ = gauss(c.rng) * sg;
      k.errY = gauss(c.rng) * sg * 0.5;
    }
    const plane = p.pos.x;
    const cross =
      Math.abs(gx - b.pos.x) < Math.abs(gx - plane)
        ? predictCross(b, gx, 2.2)
        : predictCross(b, gx, 2.2) && predictCross(b, plane, 2.2);
    const line = predictCross(b, gx, 2.2);
    if (cross && line && Math.abs(line.z) < GOAL.halfWidth + 0.9 && line.y < GOAL.height + 0.6) {
      if (s.t - k.since < k.react) return idle;
      // a leitura melhora conforme a bola chega
      const conf = clamp(cross.t / 0.7, 0.25, 1);
      const z = cross.z + k.errZ * conf,
        y = clamp(cross.y + k.errY * conf, 0.15, 2.4);
      const dz = z - p.pos.z,
        ad = Math.abs(dz);
      if (ad > 0.55 || y > 2.15) {
        const need = clamp((ad - 0.6) / 4.6, 0.12, 0.46);
        if (cross.t <= need + 0.09) return { ...idle, dive: { z, y } };
      }
      return steer(p, p.pos.x, z, true);
    }
  }
  if (s.phase === "penalty") return idle; // na linha, esperando a batida

  // 2) bola solta que ele alcança antes, inclusive cruzamento alto
  if (b.owner === null && !b.held && s.phase === "play") {
    const path = predictPath(b, 2.2, 1 / 15);
    const hands = handsAllowed(s, c, p);
    const me = intercept(s, p, path, hands ? 2.25 : 1.2);
    const range = lerp(13, 17, lvl);
    if (
      hyp(me.x - gx, me.z) < range &&
      (inOwnBox(s, team, me.x, me.z) || hyp(me.x - gx, me.z) < 24)
    ) {
      let opp = Infinity;
      for (const o of s.players)
        if (o.team !== team && !gone(o)) opp = Math.min(opp, intercept(s, o, path).t);
      let mate = Infinity;
      for (const o of s.players)
        if (o.team === team && o.id !== p.id && !gone(o))
          mate = Math.min(mate, intercept(s, o, path).t);
      if (me.t < opp - lerp(0.25, 0.05, lvl) && (hands || me.t < mate) && c.pass?.team !== team)
        return steer(p, me.x, me.z, true);
      if (c.pass?.team === team && c.pass.target === p.id)
        return steer(p, me.x, me.z, me.t < opp + 0.4);
    }
  }
  // 3) atacante sozinho: fecha o ângulo
  if (oppHas && s.phase === "play") {
    const o = s.players[b.owner!],
      od = hyp(o.pos.x - gx, o.pos.z);
    let cover = false;
    for (const m of s.players) {
      if (m.team !== team || m.index === 0 || gone(m)) continue;
      if (
        (hyp(m.pos.x - gx, m.pos.z) < od - 0.5 && distXZ(m.pos, o.pos) < 6) ||
        distXZ(m.pos, b.pos) < 1.3
      ) {
        cover = true;
        break;
      }
    }
    const touchFar = distXZ(b.pos, o.pos) > 0.95;
    if (distXZ(b.pos, p.pos) < 2.6 && touchFar && inOwnBox(s, team, b.pos.x, b.pos.z))
      return steer(p, b.pos.x + b.vel.x * 0.15, b.pos.z + b.vel.z * 0.15, true);
    if (!cover && od < 21) {
      const ux = (gx - b.pos.x) / (bd || 1),
        uz = -b.pos.z / (bd || 1),
        gap = clamp(bd * 0.52, 1.6, 9);
      return steer(p, b.pos.x + ux * gap, b.pos.z + uz * gap, true);
    }
  }
  // 4) posição-base na bissetriz bola–gol
  const out =
    bd > 45 ? lerp(5, 11, clamp((bd - 45) / 40, 0, 1)) : clamp(0.9 + (bd - 8) * 0.12, 0.8, 5);
  const ux = (b.pos.x - gx) / (bd || 1),
    uz = b.pos.z / (bd || 1);
  const x = gx + dir * Math.max(0.5, ux * dir * out),
    z = clamp(uz * out, -3, 3);
  return steer(p, x, z, hyp(x - p.pos.x, z - p.pos.z) > 3);
}
const isRestartHold = (s: MatchState) => s.phase !== "play";

/** cobrança automática de segurança para nenhuma bola parada travar o jogo. */
export function autoRestart(s: MatchState, c: Ctx, p: PlayerState): void {
  const sp = s.setPiece!,
    dir = s.attackDir[p.team];
  let k: KickCommand;
  if (sp.phase === "penalty")
    k = {
      type: "shot",
      dirX: dir,
      dirZ: 0,
      power: 0.7,
      aim: { z: c.rng() < 0.5 ? -2.7 : 2.7, y: 0.6 },
    };
  else if (sp.phase === "corner")
    k = { type: "cross", dirX: 0, dirZ: -Math.sign(p.pos.z), power: 0.6 };
  else if (sp.phase === "goalKick") k = distribute(s, p);
  else {
    let best: PlayerState | null = null,
      bs = -Infinity;
    for (const q of s.players) {
      if (q.team !== p.team || q.id === p.id || gone(q)) continue;
      const d = distXZ(q.pos, p.pos),
        sc = Math.min(8, nearestOpponent(s, q).d) - d * 0.35;
      if (d > 2.5 && sc > bs) {
        bs = sc;
        best = q;
      }
    }
    k = best
      ? {
          type: "short",
          dirX: best.pos.x - p.pos.x,
          dirZ: best.pos.z - p.pos.z,
          power: 0.4,
          targetId: best.id,
        }
      : { type: "clear", dirX: dir, dirZ: -Math.sign(p.pos.z || 1) * 0.3, power: 0.7 };
  }
  performKick(s, c, p, k, sp.phase);
}
