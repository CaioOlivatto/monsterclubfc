// Matemática e avaliações puras usadas pela IA. Tudo no "referencial de ataque":
// u = metros na direção do gol adversário, v = largura (rotação de 180° quando o time ataca -x).
import { paceOf } from "./wounds.ts";
import { gone as simGone } from "./util.ts";
import type { MatchState, PlayerState, TeamId } from "./types.ts";
import { GOAL, PITCH, SPEED } from "./constants.ts";

export const HL = PITCH.halfLength;
export const HW = PITCH.halfWidth;

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
export const hyp = (x: number, z: number): number => Math.sqrt(x * x + z * z);
export const logistic = (x: number): number => 1 / (1 + Math.exp(-x));
/** fora do lance: expulso, nocauteado, na maca, caído ou preso. Ninguém conta com ele. */
export const gone = (p: PlayerState): boolean =>
  simGone(p) || p.action === "down" || p.action === "ko" || p.action === "stretcher" || p.action === "grabbed";
/** fora do campo de verdade (não vale nem para impedimento). */
export const offPitch = (p: PlayerState): boolean => p.sentOff || p.outTime > 0;
/** jogador que o humano move com as próprias mãos; no modo "fight" o time inteiro joga pela IA. */
export const humanOf = (s: MatchState, team: TeamId): number | null =>
  s.config.humanMode === "fight" ? null : s.controlled[team];
export const isKeeper = (id: number): boolean => id === 0 || id === 11;
export const teamOf = (id: number): TeamId => (id < 11 ? 0 : 1);

/** Velocidade máxima física do jogador (só para PREVER; quem move é a simulação). */
/** Machucado de perna e de braço, 0..1 (ausente = ileso). A pior das duas manda. */
export const limp = (p: PlayerState): number =>
  p.wounds ? Math.max(p.wounds.legL, p.wounds.legR) * 0.75 + Math.min(p.wounds.legL, p.wounds.legR) * 0.25 : 0;
export const badArm = (p: PlayerState): number =>
  p.wounds ? Math.max(p.wounds.armL, p.wounds.armR) * 0.75 + Math.min(p.wounds.armL, p.wounds.armR) * 0.25 : 0;
export function topSpeed(p: PlayerState): number {
  const s = SPEED.sprintMin + (SPEED.sprintMax - SPEED.sprintMin) * (p.def.attrs.velocidade / 99);
  return s * (0.85 + 0.15 * clamp(p.stamina, 0, 1)) * paceOf(p); // quem manca não conta com a corrida
}

/** Valor da posse em (u,v): chance aproximada de o ataque virar gol. */
export function pitchValue(u: number, v: number): number {
  const prog = clamp((u + HL) / (2 * HL), 0, 1);
  const du = HL - u,
    dv = v * 1.2;
  return 0.01 + 0.07 * prog * prog + 0.17 * Math.exp(-(du * du + dv * dv) / 180);
}
/** Custo de perder a bola em (u,v). */
export const lossCost = (u: number, v: number): number => 0.012 + 0.6 * pitchValue(-u, -v);

/** Chance de gol sem bloqueio a partir de (u,v). */
export function shotChance(u: number, v: number): number {
  const du = Math.max(0.3, HL - u);
  const d = hyp(du, v);
  const a1 = Math.atan2(GOAL.halfWidth - v, du),
    a2 = Math.atan2(-GOAL.halfWidth - v, du);
  return logistic(-0.6 - 0.115 * d + 1.3 * (a1 - a2));
}

/** Probabilidade de um passe chegar, olhando adversários na linha e no destino. */
export function passChance(
  s: MatchState,
  team: TeamId,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  speed: number,
  lofted: boolean,
  mateTime: number,
): number {
  const dx = x1 - x0,
    dz = z1 - z0;
  const D2 = dx * dx + dz * dz;
  const D = Math.sqrt(D2) || 0.01;
  const T = D / speed;
  let worst = 9;
  const from = team === 0 ? 11 : 0;
  for (let j = from; j < from + 11; j++) {
    const o = s.players[j];
    if (gone(o)) continue;
    const ox = o.pos.x + o.vel.x * 0.15,
      oz = o.pos.z + o.vel.z * 0.15;
    let k = ((ox - x0) * dx + (oz - z0) * dz) / D2;
    if (k < -0.05) continue;
    k = clamp(k, 0, 1);
    // bola alta só pode ser cortada na saída ou na chegada
    if (lofted && k > 0.12 && k < 0.8) k = 0.85;
    const lat = hyp(ox - x0 - dx * k, oz - z0 - dz * k);
    const reach = 0.75 + 5.6 * Math.max(0, T * k - 0.22);
    let m = (lat - reach) / 1.3;
    if (k > 0.8) {
      // disputa no destino: quem chega antes
      const od = hyp(ox - x1, oz - z1);
      const race = (od - 0.7) / 6 + 0.15 - Math.max(mateTime, T);
      m = Math.max(m, race * 2.6 + (lofted ? 0 : 0.35));
    }
    if (m < worst) worst = m;
  }
  return logistic(worst * 1.9 + 1.0);
}

/** Distância do adversário (de linha ou goleiro) mais próximo de um ponto. */
export function nearestOpp(s: MatchState, team: TeamId, x: number, z: number): number {
  let best = 1e9;
  const from = team === 0 ? 11 : 0;
  for (let j = from; j < from + 11; j++) {
    const o = s.players[j];
    if (gone(o)) continue;
    const dx = o.pos.x - x,
      dz = o.pos.z - z,
      d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
