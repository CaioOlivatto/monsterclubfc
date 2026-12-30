// Estado interno da simulação (não faz parte do contrato), preso ao MatchState por WeakMap.
import type { AIMemory } from "./ai.ts";
import type {
  KickCommand,
  KickType,
  MatchEvent,
  MatchState,
  Phase,
  PlayerCommand,
  PlayerState,
  TeamId,
  Vec3,
} from "./types.ts";

export interface HumanCtl {
  prev: { pass: boolean; lob: boolean; through: boolean; shoot: boolean };
  /** botão sendo carregado em contexto de ataque. */
  charging: { type: KickType; t: number } | null;
  buffer: { type: KickType; power: number; dirX: number; dirZ: number; until: number } | null;
  tackle: { kind: "stand" | "slide"; until: number } | null;
  switchLock: number;
  lastPoss: TeamId | null;
  helper: number | null;
  autoTackle: number;
  /** direção do direcional quando o passe saiu: mantida, não atrapalha a recepção. */ sent: {
    x: number;
    z: number;
    by: number;
  } | null;
}
export interface KeeperMem {
  flight: number;
  since: number;
  errZ: number;
  errY: number;
  react: number;
  holdT: number;
  plan: number;
}
export interface Ctx {
  rng: () => number;
  events: MatchEvent[];
  mem: AIMemory;
  cmds: PlayerCommand[];
  pending: ({ cmd: KickCommand; at: number } | null)[];
  skillCd: number[];
  skillUntil: number[];
  tackleCd: number[];
  rolled: boolean[];
  triedUntil: number[];
  /** muda a cada chute/desvio. */ flight: number;
  flightT: number;
  triedFlight: number[];
  kicker: number | null;
  kickerUntil: number;
  noTouch: number | null;
  noTouchUntil: number;
  pass: {
    by: number;
    team: TeamId;
    target: number | null;
    t: number;
    type: KickType;
    aim: { x: number; z: number } | null;
  } | null;
  shot: { by: number; team: TeamId; t: number; counted: boolean; danger: number } | null;
  offside: boolean[] | null;
  offsidePos: Vec3[];
  assist: { by: number; to: number } | null;
  poss: TeamId | null;
  touchT: number;
  human: [HumanCtl, HumanCtl];
  keeper: [KeeperMem, KeeperMem];
  stops: number;
  overtime: number;
  kickoffTeam: TeamId;
  firstKickoff: TeamId;
  placed: boolean;
}
const store = new WeakMap<MatchState, Ctx>();
export const setCtx = (s: MatchState, c: Ctx) => {
  store.set(s, c);
};
export function getCtx(s: MatchState): Ctx {
  const c = store.get(s);
  if (!c) throw new Error("MatchState não criado por createMatch");
  return c;
}
export function emit(s: MatchState, c: Ctx, e: Omit<MatchEvent, "t">) {
  c.events.push({ ...e, t: s.t });
  if (c.events.length > 400) c.events.splice(0, 200); // ninguém drenando
}
export const LOCKED = (p: PlayerState) =>
  p.action === "stumble" || p.action === "slide" || p.action === "dive";
export function setAction(p: PlayerState, action: PlayerState["action"], dur: number, dir?: Vec3) {
  p.action = action;
  p.actionTime = 0;
  p.actionDur = dur;
  p.actionDir = dir ?? { x: Math.cos(p.facing), y: 0, z: Math.sin(p.facing) };
}
export const RESTART: Phase[] = ["kickoff", "throwIn", "corner", "goalKick", "freeKick", "penalty"];
export const isRestart = (p: Phase) => RESTART.includes(p);
