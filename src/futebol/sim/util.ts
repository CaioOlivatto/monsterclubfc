import { GOAL, PITCH } from "./constants.ts";
import type { MatchState, PlayerState, TeamId, Vec3 } from "./types.ts";

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const hyp = (x: number, z: number) => Math.sqrt(x * x + z * z);
export const distXZ = (a: Vec3, b: Vec3) => hyp(a.x - b.x, a.z - b.z);
export const speedOf = (p: PlayerState) => hyp(p.vel.x, p.vel.z);
/** menor diferença com sinal b - a em (-pi, pi]. */
export function angDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gauss(rng: () => number): number {
  const u = Math.max(1e-9, rng());
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng()), -2.6, 2.6);
}
export const other = (t: TeamId): TeamId => (t === 0 ? 1 : 0);
/** x do gol que o time defende. */
export const ownGoalX = (s: MatchState, t: TeamId) => -s.attackDir[t] * PITCH.halfLength;
export const inOwnBox = (s: MatchState, t: TeamId, x: number, z: number) =>
  Math.abs(z) <= PITCH.boxHalfWidth &&
  x * -s.attackDir[t] >= PITCH.halfLength - PITCH.boxDepth &&
  Math.abs(x) <= PITCH.halfLength;
export const inGoalMouth = (z: number, y: number) =>
  Math.abs(z) < GOAL.halfWidth && y < GOAL.height;
/** em duelo no canto do lance (IA x IA): fora da jogada, mas o corpo continua lá. */
export const fighting = new WeakSet<PlayerState>();
/** não participa do futebol agora: saiu, nocauteado ou lutando à parte. */
export const gone = (p: PlayerState): boolean => p.sentOff || p.outTime > 0 || fighting.has(p);
/** machucado rende até 25% menos. */
export const fitness = (p: PlayerState): number => 0.75 + 0.25 * clamp(p.health, 0, 1);
export function nearestOpponent(
  s: MatchState,
  p: PlayerState,
): { p: PlayerState | null; d: number } {
  let best: PlayerState | null = null,
    bd = Infinity;
  for (const o of s.players) {
    if (o.team === p.team || gone(o)) continue;
    const d = distXZ(o.pos, p.pos);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return { p: best, d: bd };
}
