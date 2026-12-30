// Bola parada e comemoração: posicionamento coletivo (recalculado a cada ~0,25 s) e cobrança.
import type { KickCommand, MatchState, PlayerCommand, PlayerState, TeamId } from "./types.ts";
import type { AIMemory } from "./ai-team.ts";
import { gauss, rand } from "./ai-team.ts";
import { powerFor, shotCommand } from "./ai-ball.ts";
import {
  gone,
  humanOf,
  HL,
  HW,
  clamp,
  hyp,
  isKeeper,
  lerp,
  nearestOpp,
  passChance,
  pitchValue,
} from "./ai-util.ts";

const CORNER_ATT: [number, number][] = [
  [47, 3.2],
  [46.5, -1],
  [43.5, 0.8],
  [46, -5.5],
  [42, -7],
  [34, 2],
];
const CORNER_DEF: [number, number][] = [
  [-50.8, 3.4],
  [-47, 2],
  [-47, -2.5],
  [-37, 4],
];

function layout(s: MatchState, m: AIMemory): void {
  const sp = s.setPiece!;
  const T = m.spTargets;
  for (let k = 0; k < 2; k++) {
    const team = k as TeamId,
      dir = s.attackDir[team],
      b0 = k * 11;
    const att = sp.team === team;
    const bu = sp.pos.x * dir,
      bv = sp.pos.z * dir,
      side = bv >= 0 ? 1 : -1;
    const human = humanOf(s, team);
    const free: number[] = [];
    const set = (i: number, u: number, v: number): void => {
      T[i].x = u * dir;
      T[i].z = v * dir;
    };
    for (let i = b0; i < b0 + 11; i++) {
      const p = s.players[i],
        P = m.p[i];
      T[i].x = P.tx;
      T[i].z = P.tz; // padrão: o bloco normal
      if (!isKeeper(i) && !gone(p) && i !== sp.taker && i !== human) free.push(i);
    }
    /** preenche vagas com os mais aptos/próximos. */
    const fill = (
      spots: [number, number][],
      pref: (p: PlayerState) => number,
      flip: number,
    ): void => {
      for (const [u, v] of spots) {
        let best = -1,
          bd = 1e9;
        for (let n = 0; n < free.length; n++) {
          const p = s.players[free[n]];
          const d = hyp(p.pos.x * dir - u, p.pos.z * dir - v * flip) * 0.35 + pref(p);
          if (d < bd) {
            bd = d;
            best = n;
          }
        }
        if (best < 0) return;
        set(free[best], u, v * flip);
        free.splice(best, 1);
      }
    };
    const kickoffShape = (): void => {
      for (const i of free) {
        const p = s.players[i];
        set(
          i,
          Math.min(-1.2, (p.slot.x < 0.1 ? p.slot.x : 0.02) * HL * 0.85 - 2),
          p.slot.z * HW * 0.85,
        );
      }
    };
    /** marcação individual de quem está perto do nosso gol. */
    const manMark = (limitU: number): void => {
      const o0 = b0 === 0 ? 11 : 0;
      for (let j = o0; j < o0 + 11 && free.length > 1; j++) {
        const o = s.players[j];
        if (isKeeper(j) || gone(o) || j === sp.taker || T[j].x * dir > limitU) continue;
        const ox = T[j].x * 0.4 + o.pos.x * 0.6,
          oz = T[j].z * 0.4 + o.pos.z * 0.6;
        let best = -1,
          bd = 1e9;
        for (let n = 0; n < free.length; n++) {
          const p = s.players[free[n]];
          const d =
            hyp(p.pos.x - ox, p.pos.z - oz) + (p.role === "ATA" ? 9 : p.role === "ZAG" ? -3 : 0);
          if (d < bd) {
            bd = d;
            best = n;
          }
        }
        const gx = -HL * dir - ox,
          gz = -oz,
          g = hyp(gx, gz) || 1;
        const id = free[best];
        T[id].x = ox + (gx / g) * 1.1;
        T[id].z = oz + (gz / g) * 1.1;
        free.splice(best, 1);
      }
    };

    switch (s.phase) {
      case "kickoff":
        kickoffShape();
        if (att)
          fill(
            [
              [-0.8, 4],
              [-10, -7],
            ],
            (p) => (p.role === "ATA" ? 0 : p.role === "MEI" || p.role === "VOL" ? 1 : 9),
            1,
          );
        break;
      case "corner":
        if (att) {
          fill(
            [[bu - 9, bv - side * 7]],
            (p) => (p.role === "PON" || p.role === "MEI" ? 0 : 12),
            1,
          );
          fill(
            CORNER_ATT,
            (p) => (p.role === "ATA" || p.role === "ZAG" ? 0 : p.role === "LAT" ? 30 : 7),
            side,
          );
          fill(
            [
              [4, -10],
              [4, 10],
              [16, 0],
            ],
            () => 0,
            1,
          );
        } else {
          fill([[4, -4]], (p) => (p.role === "ATA" ? -20 : 0), side);
          fill(CORNER_DEF, (p) => (p.role === "LAT" || p.role === "MEI" ? 0 : 5), side);
          manMark(-30);
        }
        break;
      case "penalty": {
        // fora da área, atrás da bola e a 9,15 m da marca
        const g = att ? 1 : -1;
        const vs = [-5, 5, -9, 9, -13, 13, 0, -17, 17];
        fill(
          vs.map((v): [number, number] => [
            g * (HL - 18.5 - (v === 0 ? 2.5 : 0)),
            v + (att ? 1.2 : -1.2),
          ]),
          (p) => (p.role === "ZAG" && att ? 20 : 0),
          1,
        );
        break;
      }
      case "goalKick":
        if (att) {
          for (const i of free) {
            const p = s.players[i];
            if (p.role === "ZAG") set(i, -HL + 13, (p.slot.z >= 0 ? 1 : -1) * 14);
            else if (p.role === "LAT") set(i, -HL + 25, Math.sign(p.slot.z) * 28);
            else set(i, p.slot.x * HL * 0.8 + 4, p.slot.z * HW * 0.85);
          }
        } else {
          const st = s.config.teams[team].style.pressao;
          for (const i of free) {
            const p = s.players[i];
            const f = (p.slot.x + 0.7) / 0.96;
            set(
              i,
              Math.min(HL - 19, lerp(-14, 2, st) + f * lerp(28, 34, st)),
              p.slot.z * HW * 0.75,
            );
          }
        }
        break;
      case "freeKick": {
        const du = HL - (att ? bu : -bu);
        const gd = hyp(du, bv);
        if (!att && gd < 32) {
          // barreira na linha bola → trave mais próxima
          const n = Math.abs(bv) > 18 ? 2 : gd < 25 ? 4 : 3;
          const gx = -HL - bu,
            gz = side * 1.9 - bv,
            gl = hyp(gx, gz);
          const wx = bu + (gx / gl) * 9.6,
            wz = bv + (gz / gl) * 9.6;
          const wall: [number, number][] = [];
          for (let a = 0; a < n; a++) {
            const off = (a - (n - 1) / 2) * 0.72;
            wall.push([wx - (gz / gl) * off, wz + (gx / gl) * off]);
          }
          fill(
            wall,
            (p) => (p.role === "ATA" || p.role === "MEI" ? 0 : p.role === "ZAG" ? 14 : 4),
            1,
          );
        }
        if (att && gd < 42) {
          const lim = Math.min(m.team[team].oppLine - 0.6, HL - 6);
          fill(
            [
              [Math.min(lim, 44), side * 4],
              [Math.min(lim, 45), -side * 3],
              [Math.min(lim, 42), -side * 8],
              [Math.min(lim, 38), side],
            ],
            (p) => (p.role === "ATA" || p.role === "ZAG" ? 0 : 8),
            1,
          );
          fill([[bu - 4, bv - side * 7]], (p) => (p.role === "MEI" ? 0 : 5), 1);
        } else if (!att && gd < 42) manMark(-HL + 26);
        break;
      }
      case "throwIn":
        if (att) {
          const fwd = Math.min(bu + 11, HL - 4);
          fill(
            [
              [clamp(bu + 5, -HL + 4, HL - 4), bv - side * 6],
              [clamp(bu - 6, -HL + 4, HL - 4), bv - side * 8],
              [fwd, bv - side * 3.5],
            ],
            (p) => (p.role === "ZAG" ? 12 : 0),
            1,
          );
        } else {
          // encosta nos receptores sem invadir os 2 m do cobrador
          const o0 = b0 === 0 ? 11 : 0;
          const near = [];
          for (let j = o0; j < o0 + 11; j++)
            if (j !== sp.taker && !isKeeper(j) && hyp(T[j].x - sp.pos.x, T[j].z - sp.pos.z) < 14)
              near.push(j);
          fill(
            near.slice(0, 4).map((j): [number, number] => [T[j].x * dir - 1.6, T[j].z * dir]),
            () => 0,
            1,
          );
        }
        break;
      default:
    }
    // distâncias regulamentares
    const min = sp.phase === "throwIn" ? 2.6 : 9.6;
    for (let i = b0; i < b0 + 11; i++) {
      if (i === sp.taker) continue;
      if (!att && s.phase !== "goalKick") {
        const dx = T[i].x - sp.pos.x,
          dz = T[i].z - sp.pos.z,
          d = hyp(dx, dz);
        if (d < min) {
          const gx = -HL * dir - sp.pos.x,
            gz = -sp.pos.z,
            g = hyp(gx, gz) || 1;
          const ux = d > 0.5 ? dx / d : gx / g,
            uz = d > 0.5 ? dz / d : gz / g;
          T[i].x = sp.pos.x + ux * min;
          T[i].z = sp.pos.z + uz * min;
          if (Math.abs(T[i].z) > HW - 1 || Math.abs(T[i].x) > HL - 0.5) {
            T[i].x = sp.pos.x + (gx / g) * min;
            T[i].z = sp.pos.z + (gz / g) * min;
          }
        }
      }
      if (s.phase === "kickoff") T[i].x = Math.min(T[i].x * dir, -0.6) * dir;
      T[i].x = clamp(T[i].x, -HL + 0.6, HL - 0.6);
      T[i].z = clamp(T[i].z, -HW + 0.6, HW - 0.6);
    }
  }
}

function bestPass(
  s: MatchState,
  m: AIMemory,
  p: PlayerState,
  maxD: number,
  boxBonus: number,
): { to: number; u: number; k: KickCommand } | null {
  const dir = s.attackDir[p.team],
    b0 = p.team === 0 ? 0 : 11;
  const throwIn = s.phase === "throwIn";
  const line =
    throwIn || s.phase === "corner" || s.phase === "goalKick" ? 99 : m.team[p.team].oppLine;
  const x0 = s.ball.pos.x,
    z0 = s.ball.pos.z;
  let best: { to: number; u: number; k: KickCommand } | null = null;
  for (let i = b0; i < b0 + 11; i++) {
    const q = s.players[i];
    if (i === p.id || gone(q) || (isKeeper(i) && s.phase !== "kickoff")) continue;
    if (isKeeper(i)) continue;
    const x = q.pos.x + q.vel.x * 0.4,
      z = q.pos.z + q.vel.z * 0.4;
    const D = hyp(x - x0, z - z0);
    if (D < 3.5 || D > maxD || x * dir > line) continue;
    const loft = throwIn ? D > 14 : D > 26;
    const pr =
      passChance(s, p.team, x0, z0, x, z, throwIn ? 10 : loft ? 17 : 10 + D * 0.1, loft, 0.15) *
      (1 - D * 0.006);
    const open = Math.min(nearestOpp(s, p.team, x, z), 8) / 8;
    let ut = pr * (0.05 + pitchValue(x * dir, z * dir)) + open * 0.02 + gauss(m) * 0.003;
    if (x * dir > 36 && Math.abs(z) < 12) ut += boxBonus * (0.5 + open);
    if (!best || ut > best.u) {
      const type = boxBonus > 0 && x * dir > 36 ? "cross" : loft ? "long" : "short";
      best = {
        to: i,
        u: ut,
        k: { type, dirX: x - x0, dirZ: z - z0, power: powerFor(type, D), targetId: i },
      };
    }
  }
  return best;
}

function take(s: MatchState, m: AIMemory, p: PlayerState): KickCommand {
  const dir = s.attackDir[p.team];
  const bu = s.ball.pos.x * dir,
    bv = s.ball.pos.z * dir;
  const gd = hyp(HL - bu, bv);
  let r: ReturnType<typeof bestPass> = null;
  if (s.phase === "penalty") {
    const lvl = clamp(s.aiLevel[p.team], 0, 1);
    const z = (rand(m) < 0.5 ? -1 : 1) * lerp(2.2, 3.05, lvl) + gauss(m) * lerp(0.55, 0.15, lvl);
    return {
      type: "shot",
      dirX: dir,
      dirZ: (z - s.ball.pos.z) / 11,
      power: 0.72 + rand(m) * 0.15,
      aim: { z, y: 0.3 + rand(m) * 1.2 },
    };
  }
  if (s.phase === "freeKick" && gd < 29 && Math.abs(bv) < 17 && rand(m) < 0.8) {
    const k = shotCommand(s, m, p, 0.55 + gd / 80, (rand(m) < 0.5 ? -1 : 1) * 0.45);
    k.aim!.y = 1.5 + rand(m) * 0.6; // por cima da barreira
    return k;
  }
  if (s.phase === "corner") r = bestPass(s, m, p, 50, rand(m) < 0.85 ? 0.3 : 0);
  else if (s.phase === "freeKick" && gd < 42) r = bestPass(s, m, p, 45, 0.25);
  else if (s.phase === "throwIn") r = bestPass(s, m, p, 20, 0);
  else if (s.phase === "kickoff") r = bestPass(s, m, p, 24, 0);
  else r = bestPass(s, m, p, 45, 0);
  if (r) {
    m.pass = { to: r.to, from: p.id, t: s.t };
    return r.k;
  }
  return {
    type: s.phase === "throwIn" ? "short" : "long",
    dirX: s.phase === "kickoff" ? -dir : dir * 0.7,
    dirZ: -Math.sign(s.ball.pos.z || 1) * 0.6,
    power: 0.45,
  };
}

const go = (p: PlayerState, x: number, z: number, run: boolean): PlayerCommand => {
  const dx = x - p.pos.x,
    dz = z - p.pos.z,
    d = hyp(dx, dz);
  if (d < 0.35) return { moveX: 0, moveZ: 0, sprint: false };
  const k = Math.min(1, d / 1.8) / d;
  return { moveX: dx * k, moveZ: dz * k, sprint: run && d > 3.5 };
};

export function setPieceDecide(s: MatchState, id: number, m: AIMemory): PlayerCommand {
  const p = s.players[id],
    sp = s.setPiece!;
  if (m.spFor !== sp.taker || s.t - m.spAt > 1) {
    // nova bola parada
    m.spFor = sp.taker;
    m.spAt = -9;
    m.spReady = -1;
    m.spDelay =
      s.phase === "corner"
        ? 1.2 + rand(m) * 1.2
        : s.phase === "freeKick"
          ? 0.5 + rand(m) * 0.8
          : 0.15 + rand(m) * 0.6;
  }
  if (s.t - m.spAt > 0.25) {
    m.spAt = s.t;
    layout(s, m);
  }
  if (id === sp.taker) {
    const dir = s.attackDir[p.team];
    const bx = s.ball.pos.x,
      bz = s.ball.pos.z;
    if (sp.wait <= 0 && m.spReady < 0) m.spReady = s.t;
    if (m.spReady >= 0 && s.t - m.spReady >= m.spDelay) {
      const k = take(s, m, p);
      const n = hyp(k.dirX, k.dirZ) || 1;
      return { moveX: (k.dirX / n) * 0.3, moveZ: (k.dirZ / n) * 0.3, sprint: false, kick: k };
    }
    if (s.ball.owner === id && s.ball.held) return { moveX: 0, moveZ: 0, sprint: false };
    const back = s.phase === "penalty" ? 2.2 : 0.7;
    if (s.phase === "corner" || s.phase === "throwIn") {
      const l = hyp(bx, bz) || 1;
      return go(p, bx + (bx / l) * 0.5, bz + (bz / l) * 0.5, true);
    }
    return go(p, bx - dir * back, bz, true);
  }
  const t = m.spTargets[id];
  let x = t.x,
    z = t.z;
  // contorna a zona proibida em vez de atravessar
  if (
    p.team !== sp.team &&
    sp.phase !== "throwIn" &&
    s.phase !== "goalKick" &&
    s.phase !== "kickoff"
  ) {
    const dx = p.pos.x - sp.pos.x,
      dz = p.pos.z - sp.pos.z,
      d = hyp(dx, dz);
    if (d < 9.4) {
      const k = 10 / (d || 1);
      x = lerp(x, sp.pos.x + dx * k, 0.6);
      z = lerp(z, sp.pos.z + dz * k, 0.6);
    }
  }
  return go(
    p,
    x,
    z,
    hyp(x - p.pos.x, z - p.pos.z) > 9 || s.phase === "corner" || s.phase === "freeKick",
  );
}

export function celebrateDecide(s: MatchState, id: number): PlayerCommand {
  const p = s.players[id];
  if (s.phase === "goal") {
    const last = s.scorers[s.scorers.length - 1];
    if (last && last.team === p.team && !isKeeper(id)) {
      const hero = s.players[last.player];
      if (last.ownGoal || hero.team !== p.team) return go(p, 0, p.pos.z * 0.6, false);
      const dir = s.attackDir[p.team];
      const sd = hero.pos.z >= 0 ? 1 : -1;
      if (id === last.player) return go(p, dir * (HL - 4), sd * (HW - 4), s.phaseTime < 2.5);
      if (p.role === "ZAG") return go(p, p.slot.x * HL * dir * 0.4, p.pos.z * 0.8, false);
      // roda em volta do autor sem empilhar
      const a = p.index * 0.75;
      return go(p, hero.pos.x + Math.cos(a) * 2.2, hero.pos.z + Math.sin(a) * 2.2, true);
    }
    return go(
      p,
      p.slot.x * HL * 0.8 * s.attackDir[p.team],
      p.slot.z * HW * 0.8 * s.attackDir[p.team],
      false,
    );
  }
  // intervalo e fim: caminha para o centro da lateral
  const c = go(
    p,
    (p.team === 0 ? -5 : 5) + p.index * 0.6 - 3,
    -HW + 6 + (p.index % 3) * 1.6,
    false,
  );
  return { moveX: c.moveX * 0.45, moveZ: c.moveZ * 0.45, sprint: false };
}
