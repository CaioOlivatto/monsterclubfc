// Regras: saída, laterais, escanteios, tiros de meta, faltas, pênaltis, impedimento, gols e relógio.
import { stepBall } from "./ball.ts";
import { BALL, DT, GOAL, PITCH } from "./constants.ts";
import { emit, setAction } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import type { MatchState, Phase, PlayerCommand, PlayerState, TeamId, Vec3 } from "./types.ts";
import { clamp, distXZ, hyp, inGoalMouth, inOwnBox, other, ownGoalX } from "./util.ts";

const L = PITCH.halfLength,
  W = PITCH.halfWidth,
  R = BALL.radius;
export const GOAL_TIME = 4.5,
  HALF_TIME = 3,
  FORCE_TAKE = 3.5,
  FORCE_TAKE_HUMAN = 9;
const WAIT: Record<string, number> = {
  kickoff: 1.2,
  throwIn: 0.9,
  corner: 2.2,
  goalKick: 1.8,
  freeKick: 2,
  penalty: 2.6,
};

function clearFlight(c: Ctx) {
  c.pass = null;
  c.shot = null;
  c.offside = null;
  c.assist = null;
  c.noTouch = null;
  c.kicker = null;
  c.pending.fill(null);
  c.flight++;
}
function pickTaker(s: MatchState, phase: Phase, team: TeamId, pos: Vec3): number {
  const men = s.players.filter((p) => p.team === team && !p.sentOff);
  if (phase === "goalKick") return men[0].id;
  const out = men.filter((p) => p.index !== 0);
  if (!out.length) return men[0].id;
  const gx = s.attackDir[team] * L;
  let f = (p: PlayerState) => -distXZ(p.pos, pos);
  if (phase === "penalty") f = (p) => p.def.attrs.chute;
  else if (phase === "corner")
    f = (p) =>
      p.def.attrs.passe -
      distXZ(p.pos, pos) * 0.5 -
      (p.role === "ZAG" || p.role === "ATA" ? 25 : 0);
  else if (phase === "kickoff")
    f = (p) => (p.role === "ATA" ? 50 : 0) - Math.abs(p.slot.z) * 5 + p.slot.x * 20;
  else if (phase === "freeKick" && hyp(gx - pos.x, pos.z) < 32)
    f = (p) => p.def.attrs.chute - distXZ(p.pos, pos) * 0.8;
  return out.reduce((a, b) => (f(b) > f(a) ? b : a)).id;
}

export function startRestart(s: MatchState, c: Ctx, phase: Phase, team: TeamId, pos: Vec3): void {
  clearFlight(c);
  s.phase = phase;
  s.phaseTime = 0;
  s.ball.owner = null;
  s.ball.held = false;
  c.placed = false;
  c.poss = team;
  c.stops++;
  const p = { x: pos.x, y: R, z: pos.z };
  s.setPiece = { phase, team, pos: p, taker: pickTaker(s, phase, team, p), wait: WAIT[phase] };
  if (phase === "corner") s.stats[team].corners++;
  if (phase !== "kickoff") emit(s, c, { type: phase as "throwIn", team, pos: { ...p } });
}

/** Coloca os times para a saída de bola. */
export function kickoff(s: MatchState, c: Ctx, team: TeamId): void {
  startRestart(s, c, "kickoff", team, { x: 0, y: R, z: 0 });
  c.placed = true;
  s.ball.pos = { x: 0, y: R, z: 0 };
  s.ball.vel = { x: 0, y: 0, z: 0 };
  s.ball.spin = { x: 0, y: 0, z: 0 };
  s.ball.lastTouch = null;
  const taker = s.setPiece!.taker;
  let mate = -1,
    md = Infinity;
  for (const p of s.players) {
    if (p.sentOff) continue;
    const d = s.attackDir[p.team];
    let x = Math.min(p.slot.x - 0.24, -0.03) * L * 0.98;
    if (p.index === 0) x = -0.96 * L;
    let z = p.slot.z * W * 0.92;
    if (p.team !== team && hyp(x, z) < PITCH.circle + 0.6)
      x = -Math.sqrt(Math.max(0, (PITCH.circle + 0.6) ** 2 - z * z));
    p.pos = { x: x * d, y: 0, z: z * d };
    p.vel = { x: 0, y: 0, z: 0 };
    p.facing = d > 0 ? 0 : Math.PI;
    p.touchCooldown = 0;
    setAction(p, "idle", 0);
    if (p.team === team && p.id !== taker && p.index !== 0) {
      const q = hyp(p.pos.x, p.pos.z);
      if (q < md) {
        md = q;
        mate = p.id;
      }
    }
  }
  const d = s.attackDir[team],
    t = s.players[taker];
  t.pos = { x: -0.55 * d, y: 0, z: 0 };
  if (mate >= 0) s.players[mate].pos = { x: -5 * d, y: 0, z: 4 * d };
  emit(s, c, { type: "kickoff", team });
}

export function commitFoul(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  victim: PlayerState,
  slide: boolean,
  behind: boolean,
): void {
  if (s.phase !== "play") return;
  s.stats[p.team].fouls++;
  const pos = { ...victim.pos };
  setAction(victim, "stumble", slide ? 1.2 : 0.8);
  emit(s, c, { type: "whistle", whistle: "short" });
  emit(s, c, {
    type: "foul",
    team: p.team,
    player: p.id,
    power: slide ? 0.9 : 0.5,
    pos: { ...pos },
  });
  const pen = inOwnBox(s, p.team, pos.x, pos.z);
  const r = c.rng(),
    red = slide && behind ? 0.05 : 0,
    yellow = slide ? (behind ? 0.62 : 0.3) : behind ? 0.16 : 0.06;
  if (r < red) sendOff(s, c, p);
  else if (r < red + yellow) giveYellow(s, c, p);
  if (pen)
    startRestart(s, c, "penalty", victim.team, {
      x: ownGoalX(s, p.team) + s.attackDir[p.team] * PITCH.penaltySpot,
      y: R,
      z: 0,
    });
  else
    startRestart(s, c, "freeKick", victim.team, {
      x: clamp(pos.x, -L + 0.5, L - 0.5),
      y: R,
      z: clamp(pos.z, -W + 0.5, W - 0.5),
    });
}
export function giveYellow(s: MatchState, c: Ctx, p: PlayerState): void {
  p.yellows++;
  s.stats[p.team].yellows++;
  emit(s, c, { type: "yellow", team: p.team, player: p.id });
  if (p.yellows >= 2) sendOff(s, c, p);
}
export function sendOff(s: MatchState, c: Ctx, p: PlayerState): void {
  p.sentOff = true;
  s.stats[p.team].reds++;
  p.vel = { x: 0, y: 0, z: 0 };
  p.pos = { x: -s.attackDir[p.team] * (3 + p.index), y: 0, z: -W - 5 };
  setAction(p, "idle", 0);
  if (s.controlled[p.team] === p.id) s.controlled[p.team] = null;
  emit(s, c, { type: "red", team: p.team, player: p.id });
}

export function offsideCall(s: MatchState, c: Ctx, p: PlayerState): void {
  const at = c.offsidePos[p.id] ?? p.pos;
  s.stats[p.team].offsides++;
  emit(s, c, { type: "whistle", whistle: "short" });
  emit(s, c, { type: "offside", team: p.team, player: p.id, pos: { ...at } });
  startRestart(s, c, "freeKick", other(p.team), {
    x: clamp(at.x, -L + 1, L - 1),
    y: R,
    z: clamp(at.z, -W + 1, W - 1),
  });
}

function goal(s: MatchState, c: Ctx, sideX: number): void {
  const team: TeamId = s.attackDir[0] === sideX ? 0 : 1; // ataca esse lado
  const toucher = s.ball.lastTouch ?? team * 11;
  let who = toucher,
    own = false;
  if (s.players[toucher].team !== team) {
    if (c.shot && c.shot.team === team && s.t - c.shot.t < 3.5) who = c.shot.by;
    else own = true;
  }
  if (!own) {
    // conta como chute no alvo; gol sem chute registrado (desvio, cruzamento) vira chute
    if (!(c.shot && c.shot.team === team)) s.stats[team].shots++;
    if (!c.shot?.counted) s.stats[team].shotsOnTarget++;
  }
  let assist: number | undefined;
  const by =
    c.assist && c.assist.to === who
      ? c.assist.by
      : c.pass && c.pass.team === team && c.pass.by !== who
        ? c.pass.by
        : null;
  if (!own && by !== null) assist = by;
  s.score[team]++;
  s.stats[team].goals++;
  s.scorers.push({
    team,
    player: who,
    minute: Math.min(s.half === 1 ? 45 : 90, Math.floor(s.clock / 60) + 1),
    ownGoal: own,
  });
  emit(s, c, {
    type: "goal",
    team,
    player: who,
    ownGoal: own,
    assist,
    power: 1,
    pos: { ...s.ball.pos },
  });
  emit(s, c, { type: "whistle", whistle: "long" });
  clearFlight(c);
  s.ball.owner = null;
  s.ball.held = false;
  c.poss = null;
  s.phase = "goal";
  s.phaseTime = 0;
  s.setPiece = null;
  c.kickoffTeam = other(team);
  c.stops += 2;
  if (!own) setAction(s.players[who], "celebrate", 0);
}

/** Chamado a cada subpasso da bola em jogo. true = jogo parou. */
export function checkBounds(s: MatchState, c: Ctx): boolean {
  if (s.phase !== "play") return true;
  const b = s.ball,
    p = b.pos,
    ax = Math.abs(p.x);
  if (ax > L + R) {
    const sx = p.x > 0 ? 1 : -1;
    if (inGoalMouth(p.z, p.y)) {
      goal(s, c, sx);
      return true;
    }
    const att: TeamId = s.attackDir[0] === sx ? 0 : 1,
      def = other(att);
    const last = b.lastTouch === null ? att : s.players[b.lastTouch].team;
    if (
      c.shot &&
      c.shot.team === att &&
      Math.abs(p.z) < GOAL.halfWidth + 2.5 &&
      p.y < GOAL.height + 2
    )
      emit(s, c, {
        type: "nearMiss",
        team: att,
        player: c.shot.by,
        power: clamp(1 - (Math.abs(p.z) - 3.6) / 3, 0.3, 1),
        pos: { ...p },
      });
    emit(s, c, { type: "whistle", whistle: "short" });
    const sz = p.z >= 0 ? 1 : -1;
    if (last === att)
      startRestart(s, c, "goalKick", def, { x: sx * (L - PITCH.smallBoxDepth), y: R, z: sz * 6 });
    else startRestart(s, c, "corner", att, { x: sx * (L - 0.35), y: R, z: sz * (W - 0.35) });
    return true;
  }
  if (Math.abs(p.z) > W + R) {
    const last = b.lastTouch === null ? 0 : s.players[b.lastTouch].team;
    emit(s, c, { type: "whistle", whistle: "short", power: 0.4 });
    startRestart(s, c, "throwIn", other(last), {
      x: clamp(p.x, -L + 1, L - 1),
      y: R,
      z: Math.sign(p.z) * W,
    });
    return true;
  }
  return false;
}

/** Durante a bola parada: cobrador vai à bola e adversários respeitam a distância. */
export function restartMove(s: MatchState, p: PlayerState, cmd: PlayerCommand): PlayerCommand {
  const sp = s.setPiece;
  if (!sp) return cmd;
  const go = (x: number, z: number, sprint: boolean): PlayerCommand => {
    const dx = x - p.pos.x,
      dz = z - p.pos.z,
      d = hyp(dx, dz),
      k = d > 0.05 ? Math.min(1, d * 0.6) / d : 0;
    return { ...cmd, moveX: dx * k, moveZ: dz * k, sprint: sprint && d > 3 };
  };
  if (p.id === sp.taker) {
    const t = takerSpot(s);
    return go(t.x, t.z, true);
  }
  const lim = legalPos(s, p);
  if (lim && hyp(lim.x - p.pos.x, lim.z - p.pos.z) > 0.05)
    return go(lim.x + (lim.x - p.pos.x) * 0.3, lim.z + (lim.z - p.pos.z) * 0.3, true);
  return cmd;
}
export function takerSpot(s: MatchState): { x: number; z: number } {
  const sp = s.setPiece!,
    d = s.attackDir[sp.team];
  if (sp.phase === "throwIn") return { x: sp.pos.x, z: sp.pos.z + Math.sign(sp.pos.z) * 0.15 };
  if (sp.phase === "corner")
    return { x: sp.pos.x + d * 0.35, z: sp.pos.z + Math.sign(sp.pos.z) * 0.45 };
  return { x: sp.pos.x - d * 0.6, z: sp.pos.z };
}
/** posição legal mais próxima, ou null se já está legal. */
export function legalPos(s: MatchState, p: PlayerState): { x: number; z: number } | null {
  const sp = s.setPiece!,
    b = sp.pos,
    own = p.team === sp.team,
    d = s.attackDir[p.team];
  let { x, z } = p.pos;
  if (sp.phase === "penalty") {
    if (p.index === 0 && !own) return { x: ownGoalX(s, p.team) + d * 0.15, z: 0 };
    const g = Math.sign(b.x),
      edge = L - PITCH.boxDepth - 0.4;
    if (x * g > edge) x = g * edge;
    if (hyp(x - b.x, z - b.z) < PITCH.circle)
      x = b.x - g * Math.sqrt(Math.max(0, (PITCH.circle + 0.1) ** 2 - (z - b.z) ** 2));
    return x !== p.pos.x ? { x, z } : null;
  }
  if (sp.phase === "kickoff" && x * d > -0.3) x = -0.3 * d;
  if (!own) {
    const min = sp.phase === "throwIn" ? 2 : PITCH.circle;
    if (sp.phase === "goalKick") {
      const g = Math.sign(b.x);
      if (x * g > L - PITCH.boxDepth && Math.abs(z) < PITCH.boxHalfWidth)
        x = g * (L - PITCH.boxDepth - 0.3);
    } else {
      const gd = hyp(x - b.x, z - b.z);
      const onLine =
        sp.phase === "freeKick" &&
        Math.abs(x - ownGoalX(s, p.team)) < 0.7 &&
        Math.abs(z) < GOAL.halfWidth; // sobre a linha do gol pode
      if (gd < min && !onLine) {
        // empurra para longe da bola, sempre para dentro do campo
        let nx = gd > 0.05 ? (x - b.x) / gd : -Math.sign(b.x || 1),
          nz = gd > 0.05 ? (z - b.z) / gd : 0;
        if (sp.phase !== "kickoff")
          for (let i = 0; i < 24; i++) {
            const a = Math.atan2(nz, nx),
              k = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.26;
            const qx = b.x + Math.cos(a + k) * (min + 0.05),
              qz = b.z + Math.sin(a + k) * (min + 0.05);
            if (Math.abs(qx) < L - 0.2 && Math.abs(qz) < W - 0.2) {
              nx = Math.cos(a + k);
              nz = Math.sin(a + k);
              break;
            }
          }
        else {
          nx = -d * Math.abs(nx) || -d;
          const n = hyp(nx, nz);
          nx /= n;
          nz /= n;
        }
        x = b.x + nx * (min + 0.05);
        z = b.z + nz * (min + 0.05);
      }
    }
  }
  return x !== p.pos.x || z !== p.pos.z ? { x, z } : null;
}

/** Avança a fase parada; devolve true quando a cobrança está liberada. */
export function updateRestart(s: MatchState, c: Ctx): boolean {
  const sp = s.setPiece!,
    b = s.ball,
    t = s.players[sp.taker];
  if (t.sentOff) {
    sp.taker = pickTaker(s, sp.phase, sp.team, sp.pos);
    return false;
  }
  if (!c.placed) {
    if (s.phaseTime < 0.65)
      stepBall(b, DT, {
        onNet: (v) => emit(s, c, { type: "net", power: clamp(v / 25, 0, 1), pos: { ...b.pos } }),
      });
    else c.placed = true;
    if (!c.placed) return false;
  }
  b.pos = { ...sp.pos };
  b.vel = { x: 0, y: 0, z: 0 };
  b.spin = { x: 0, y: 0, z: 0 };
  const spot = takerSpot(s),
    near = hyp(t.pos.x - spot.x, t.pos.z - spot.z);
  sp.wait = Math.max(near < 0.5 ? 0 : 0.05, sp.wait - DT);
  if (sp.wait <= 0 && s.phaseTime < 5.5)
    for (const p of s.players) {
      // espera quem ainda está saindo da distância
      if (p.sentOff || p.id === t.id || p.index === 0) continue;
      const q = legalPos(s, p);
      if (q && hyp(q.x - p.pos.x, q.z - p.pos.z) > 0.12) {
        sp.wait = 0.05;
        break;
      }
    }
  if (sp.wait > 0 && s.phaseTime > 7.5) {
    t.pos.x = spot.x;
    t.pos.z = spot.z;
    sp.wait = 0;
  }
  if (near < 0.6) {
    b.owner = t.id;
    if (sp.phase === "throwIn") {
      b.held = true;
      b.pos = { x: t.pos.x, y: 2.05, z: sp.pos.z };
      if (t.action !== "hold") setAction(t, "hold", 0);
    }
    if (near < 0.25) {
      t.vel.x *= 0.5;
      t.vel.z *= 0.5;
    }
  } else {
    b.owner = null;
    b.held = false;
  }
  if (sp.wait > 0) return false;
  for (const p of s.players) {
    // liberada: distância obrigatória de verdade
    if (p.sentOff || p.id === t.id) continue;
    const q = legalPos(s, p);
    if (!q) continue;
    if (sp.phase === "penalty" && p.index === 0 && p.team !== sp.team) {
      // só anda sobre a linha
      p.pos.x = q.x;
      p.pos.z = clamp(p.pos.z, -1.2, 1.2);
      continue;
    }
    p.pos.x = q.x;
    p.pos.z = q.z;
  }
  return true;
}

export function updateClock(s: MatchState, c: Ctx): void {
  if (s.phase === "goal" || s.phase === "halfTime" || s.phase === "fullTime") return;
  s.clock += (DT * 45) / s.config.halfMinutes;
  const end = s.half * 2700;
  if (s.stoppage === 0 && s.clock > end - 60)
    s.stoppage = clamp(Math.round(1 + c.stops * 0.07), 1, 5);
  const limit = end + s.stoppage * 60;
  if (s.stoppage === 0 || s.clock < limit) return;
  c.overtime += DT;
  // deixa terminar ataque claro, chute no ar ou cobrança perigosa, com limite rígido em tempo real
  const b = s.ball,
    team = c.poss;
  let wait = 0;
  if (s.phase === "penalty") wait = 20;
  else if (c.shot && s.phase === "play") wait = 12;
  else if (s.phase === "play" && team !== null && b.pos.x * s.attackDir[team] > L - 30) wait = 8;
  if (c.overtime < wait) return;
  endHalf(s, c);
}
function endHalf(s: MatchState, c: Ctx): void {
  clearFlight(c);
  s.setPiece = null;
  s.phaseTime = 0;
  c.overtime = 0;
  s.ball.owner = null;
  s.ball.held = false;
  const last = s.half === 2;
  s.phase = last ? "fullTime" : "halfTime";
  emit(s, c, { type: "whistle", whistle: last ? "final" : "long" });
  emit(s, c, { type: last ? "fullTime" : "halfTime" });
}
export function startSecondHalf(s: MatchState, c: Ctx): void {
  s.half = 2;
  s.clock = 2700;
  s.stoppage = 0;
  c.stops = 0;
  c.overtime = 0;
  s.attackDir = [-s.attackDir[0] as 1 | -1, -s.attackDir[1] as 1 | -1];
  for (const p of s.players) p.stamina = Math.min(1, p.stamina + 0.35);
  kickoff(s, c, other(c.firstKickoff));
}
