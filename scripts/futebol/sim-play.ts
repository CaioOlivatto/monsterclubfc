// Joga partidas completas IA x IA verificando invariantes a cada passo. Usado por sim-check.ts (worker).
import { parentPort, workerData } from "node:worker_threads";
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { WORLD } from "../../src/futebol/sim/ball.ts";
import { DT, SPEED } from "../../src/futebol/sim/constants.ts";
import { createMatch, drainEvents, stepMatch } from "../../src/futebol/sim/match.ts";
import type { Difficulty, FormationId, MatchState } from "../../src/futebol/sim/types.ts";

export interface Result {
  seed: number;
  score: [number, number];
  stats: MatchState["stats"];
  ownGoals: number;
  seconds: number;
  ms: number;
  problems: string[];
  events: Record<string, number>;
  hash: string;
  possLost: number;
}
const FORMS: FormationId[] = ["4-4-2", "4-3-3", "3-5-2", "4-2-3-1"];
const DIFFS: Difficulty[] = ["normal", "dificil", "facil", "lenda"];

export function invariants(s: MatchState): string | null {
  const b = s.ball;
  for (const v of [b.pos.x, b.pos.y, b.pos.z, b.vel.x, b.vel.y, b.vel.z, b.spin.y])
    if (!Number.isFinite(v)) return "NaN na bola";
  if (
    Math.abs(b.pos.x) > WORLD.x + 0.01 ||
    Math.abs(b.pos.z) > WORLD.z + 0.01 ||
    b.pos.y < 0.1 ||
    b.pos.y > 45
  )
    return `bola fora do mundo ${JSON.stringify(b.pos)}`;
  for (const p of s.players) {
    const v = Math.hypot(p.vel.x, p.vel.z);
    if (!Number.isFinite(v + p.pos.x + p.pos.z + p.facing + p.stamina))
      return `NaN no jogador ${p.id}`;
    if (v > SPEED.sprintMax + 1e-6) return `jogador ${p.id} a ${v} m/s`;
    if (!p.sentOff && (Math.abs(p.pos.x) > 56 || Math.abs(p.pos.z) > 37.5))
      return `jogador ${p.id} fora do campo`;
  }
  if (s.phase === "play" && b.owner !== null && s.players[b.owner].sentOff)
    return "expulso com a bola";
  return null;
}

export function play(
  seed: number,
  halfMinutes = 4,
  difficulty: Difficulty = DIFFS[seed % 4],
): Result {
  const t0 = performance.now();
  const s = createMatch({
    teams: [TEAMS[0], TEAMS[1]],
    formations: [FORMS[seed % 4], FORMS[(seed * 3 + 1) % 4]],
    difficulty,
    adaptive: false,
    halfMinutes,
    human: [false, false],
    seed,
  });
  const problems: string[] = [],
    events: Record<string, number> = {};
  let lastOut = 0,
    stuck = 0,
    own = 0,
    still = 0;
  const max = (halfMinutes * 2 * 60 * 1.3 + 90) / DT;
  let n = 0;
  for (; n < max && s.phase !== "fullTime"; n++) {
    stepMatch(s, [null, null]);
    const bad = invariants(s);
    if (bad && problems.length < 5) problems.push(`t=${s.t.toFixed(2)} ${bad}`);
    if (s.phase !== "play") {
      stuck = s.phaseTime;
      if (stuck > 14 && lastOut !== 1) {
        problems.push(`fase ${s.phase} travada`);
        lastOut = 1;
      }
    } else lastOut = 0;
    const loose =
      s.phase === "play" && s.ball.owner === null && Math.hypot(s.ball.vel.x, s.ball.vel.z) < 0.2;
    still = loose ? still + DT : 0;
    if (still > 6) {
      problems.push(`bola parada sem dono em t=${s.t.toFixed(1)}`);
      still = -1e9;
    }
    for (const e of drainEvents(s)) {
      events[e.type] = (events[e.type] ?? 0) + 1;
      if (e.type === "goal" && e.ownGoal) own++;
    }
  }
  if (s.phase !== "fullTime") problems.push("não chegou ao fim");
  if (s.score[0] !== s.scorers.filter((g) => g.team === 0).length)
    problems.push("placar diferente da lista de gols");
  const h = s.players.reduce((a, p) => a + p.pos.x * (p.id + 1) + p.pos.z, 0);
  return {
    seed,
    score: s.score,
    stats: s.stats,
    ownGoals: own,
    seconds: n * DT,
    ms: performance.now() - t0,
    problems,
    events,
    hash: h.toFixed(9),
    possLost: 0,
  };
}
if (parentPort && workerData?.seeds)
  for (const seed of workerData.seeds as number[])
    parentPort.postMessage(play(seed, workerData.halfMinutes));
