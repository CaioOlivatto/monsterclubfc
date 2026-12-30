// IA dos jogadores de linha. Age só por PlayerCommand: nenhuma vantagem física, só decisão.
import type { MatchState, PlayerCommand, PlayerState, TeamId } from "./types.ts";
import type { AIMemory, PlayerBrain } from "./ai-team.ts";
import { newMemory, rand, reaction, refresh } from "./ai-team.ts";
import { shotCommand, withBall } from "./ai-ball.ts";
import { celebrateDecide, setPieceDecide } from "./ai-setpiece.ts";
import { HL, clamp, hyp, lerp, topSpeed } from "./ai-util.ts";

export type { AIMemory } from "./ai-team.ts";

const STILL: Readonly<PlayerCommand> = { moveX: 0, moveZ: 0, sprint: false };

/** Uma memória por partida, compartilhada pelos 22 (a análise coletiva é feita uma vez por passo). */
export function createAIMemory(seed: number): AIMemory {
  return newMemory(seed);
}

/** Vai ao alvo, com zona morta (sem tremedeira) e corrida só quando compensa. */
function moveTo(
  p: PlayerState,
  P: PlayerBrain,
  x: number,
  z: number,
  urgent: boolean,
  tight = false,
): PlayerCommand {
  const dx = x - p.pos.x,
    dz = z - p.pos.z,
    d = hyp(dx, dz);
  const stop = tight ? 0.15 : P.moving ? 0.5 : 1.3;
  if (d < stop) {
    P.moving = false;
    return { ...STILL };
  }
  P.moving = true;
  const k = Math.min(1, d / (tight ? 0.9 : 2.6)) / d;
  const sprint = d > (urgent ? 2.5 : 13) && p.stamina > (urgent ? 0.08 : 0.35);
  return { moveX: dx * k, moveZ: dz * k, sprint };
}

function chase(s: MatchState, m: AIMemory, p: PlayerState, P: PlayerBrain): PlayerCommand {
  const b = s.ball,
    dir = s.attackDir[p.team];
  const db = hyp(b.pos.x - p.pos.x, b.pos.z - p.pos.z);
  const u = p.pos.x * dir,
    v = p.pos.z * dir;
  // de primeira: finaliza cruzamento/rebote, ou afasta na própria área
  if (db < 1.5 && b.pos.y < 2.5 && p.touchCooldown <= 0 && b.lastTouch !== p.id) {
    const crowd = m.it[bestOpp(m, p.team)] < 0.7;
    if (u > HL - 15 && Math.abs(v) < 11 && (b.pos.y > 0.6 || crowd)) {
      return {
        moveX: dir * 0.5,
        moveZ: 0,
        sprint: false,
        kick: shotCommand(s, m, p, b.pos.y > 1 ? 0.6 : 0.75),
      };
    }
    // bola indo para o nosso gol com rival em cima: põe para escanteio, longe das traves
    if (u < -30 && Math.abs(v) > 5.5 && crowd && b.vel.x * dir < 1) {
      return {
        moveX: 0,
        moveZ: 0,
        sprint: false,
        kick: { type: "clear", dirX: -dir, dirZ: Math.sign(p.pos.z) * 0.4, power: 0.3 },
      };
    }
    if (u < -HL + 20 && Math.abs(v) < 20 && b.pos.y > 0.9 && crowd) {
      return {
        moveX: dir * 0.5,
        moveZ: 0,
        sprint: false,
        kick: { type: "clear", dirX: dir, dirZ: Math.sign(p.pos.z || 1) * 0.7, power: 0.8 },
      };
    }
  }
  const sp = hyp(b.vel.x, b.vel.z);
  let x = m.ix[p.id],
    z = m.iz[p.id];
  const t = m.it[p.id];
  if (db < 2 && b.pos.y < 1.2) {
    x = b.pos.x + b.vel.x * 0.12;
    z = b.pos.z + b.vel.z * 0.12;
  } else if (sp > 4 && t < 90) {
    // vem ao encontro da bola se houver rival disputando
    const rival = m.it[bestOpp(m, p.team)];
    if (rival < t + 0.7) {
      x = lerp(x, b.pos.x, 0.12);
      z = lerp(z, b.pos.z, 0.12);
    }
  }
  const d = hyp(x - p.pos.x, z - p.pos.z);
  const c = moveTo(p, P, x, z, true, true);
  // não precisa de pique se chega folgado
  const slack = t - d / 5.2;
  c.sprint = d > 1.2 && (slack < 0.25 || m.it[bestOpp(m, p.team)] < t + 0.8) && p.stamina > 0.03;
  return c;
}
function bestOpp(m: AIMemory, team: TeamId): number {
  const o0 = team === 0 ? 11 : 0;
  let b = o0;
  for (let j = o0 + 1; j < o0 + 11; j++) if (m.it[j] < m.it[b]) b = j;
  return b;
}

/** Acompanha, fecha o caminho do gol e só dá o bote na hora certa. */
function press(s: MatchState, m: AIMemory, p: PlayerState, P: PlayerBrain): PlayerCommand {
  const b = s.ball,
    team = p.team,
    dir = s.attackDir[team];
  const lvl = clamp(s.aiLevel[team], 0, 1);
  if (b.owner === null) return moveTo(p, P, P.tx, P.tz, true);
  const o = s.players[b.owner];
  if (o.team === team || b.held) return moveTo(p, P, P.tx, P.tz, false);

  const contain = P.job === "contain";
  const lag = reaction(s, team) * 0.45; // lê o portador com atraso
  const ox = o.pos.x - o.vel.x * lag * 0.5,
    oz = o.pos.z - o.vel.z * lag * 0.5;
  const gx = -HL * dir - ox,
    gz = -oz * 0.85,
    g = hyp(gx, gz) || 1;
  const dist = hyp(o.pos.x - p.pos.x, o.pos.z - p.pos.z);
  const db = hyp(b.pos.x - p.pos.x, b.pos.z - p.pos.z);
  const goalSide = (p.pos.x - o.pos.x) * dir < 0.3;
  const ou = o.pos.x * dir,
    ov = o.pos.z * dir;
  const inBox = p.pos.x * dir < -HL + 17.5 && Math.abs(p.pos.z) < 21;
  const danger = ou < -HL + 26 && Math.abs(ov) < 22;
  const speed = hyp(o.vel.x, o.vel.z);

  const engage = s.t >= P.engageAt && (!contain || danger);
  let gap = contain ? (danger ? 1.6 : 3.5) : engage ? 0.7 : lerp(3.2, 1.9, lvl);
  if (danger) gap = Math.min(gap, 1.1);
  const ahead = clamp(dist / topSpeed(p), 0, 0.8);
  let x = ox + o.vel.x * ahead + (gx / g) * gap,
    z = oz + o.vel.z * ahead + (gz / g) * gap;
  if (engage && dist < 2.2) {
    x = b.pos.x + b.vel.x * 0.1;
    z = b.pos.z + b.vel.z * 0.1;
  }
  const c = moveTo(p, P, x, z, true, true);
  c.sprint = (dist > 4 || !goalSide || speed > 5) && p.stamina > 0.06;

  // bote em pé: bola ao alcance e não pelas costas
  const fx = Math.cos(o.facing),
    fz = Math.sin(o.facing);
  const behind = (p.pos.x - o.pos.x) * fx + (p.pos.z - o.pos.z) * fz < -0.25;
  if (engage && db < 1.35 && s.t > P.tackleAt && p.actionDur - p.actionTime <= 0.01) {
    const clean = !behind || db < 0.75;
    if (clean && !(inBox && behind)) {
      // adversário com bola solta do pé (correndo) é o melhor momento
      const good = hyp(b.pos.x - o.pos.x, b.pos.z - o.pos.z) > 0.55 || db < 0.95;
      P.tackleAt = s.t + (good ? lerp(1.5, 0.75, lvl) : 0.15);
      if (good || rand(m) < 0.15) return { ...c, tackle: "stand" };
    }
  }
  // carrinho: último recurso, fora da área, de lado, com alguém escapando
  if (
    !contain &&
    !inBox &&
    !goalSide &&
    !behind &&
    s.t > P.slideAt &&
    db > 1.3 &&
    db < 2.4 &&
    speed > 5.5 &&
    ou < 0
  ) {
    P.slideAt = s.t + 2;
    if (rand(m) < (danger ? 0.35 : 0.08) && p.yellows === 0) {
      P.slideAt = s.t + 20;
      return { ...c, tackle: "slide" };
    }
  }
  return c;
}

export function decide(state: MatchState, playerId: number, mem: AIMemory): PlayerCommand {
  const p = state.players[playerId];
  refresh(state, mem);
  if (p.sentOff) return { ...STILL };
  if (state.phase === "goal" || state.phase === "halfTime" || state.phase === "fullTime")
    return celebrateDecide(state, playerId);
  if (state.phase !== "play" && state.setPiece) return setPieceDecide(state, playerId, mem);

  const P = mem.p[playerId];
  if (state.ball.owner === playerId) return withBall(state, mem, p);
  switch (P.job) {
    case "chase":
      return state.ball.owner === null ? chase(state, mem, p, P) : moveTo(p, P, P.tx, P.tz, false);
    case "press":
    case "contain":
      return press(state, mem, p, P);
    case "mark":
    case "cover":
      return moveTo(p, P, P.tx, P.tz, P.urgent, true);
    case "run":
      return moveTo(p, P, P.tx, P.tz, true, true);
    default:
      return moveTo(p, P, P.tx, P.tz, P.urgent);
  }
}

/**
 * Dificuldade adaptativa: devolve o próximo nível do time `team` a partir do base, conforme
 * placar, chutes e posse do outro time (humano). Fica em base ±0,2 e muda no máximo 0,002 por
 * chamada; pode ser chamada a cada passo. Só afeta decisão, nunca física.
 */
export function adaptLevel(state: MatchState, team: TeamId, base: number): number {
  const o: TeamId = team === 0 ? 1 : 0;
  const h = state.stats[o],
    a = state.stats[team];
  const poss = h.possession + a.possession;
  const share = poss > 30 ? h.possession / poss - 0.5 : 0;
  const edge =
    (state.score[o] - state.score[team]) * 0.45 + (h.shots - a.shots) * 0.06 + share * 1.2;
  const target = clamp(
    base + 0.2 * Math.tanh(edge),
    Math.max(0, base - 0.2),
    Math.min(1, base + 0.2),
  );
  const cur = state.aiLevel[team];
  if (!(Math.abs(cur - base) <= 0.2001)) return target;
  return clamp(cur + clamp(target - cur, -0.002, 0.002), 0, 1);
}
