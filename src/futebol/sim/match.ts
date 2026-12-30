// Núcleo da partida: cria o estado e avança um passo fixo de DT. Sem DOM, determinístico por semente.
import { adaptLevel, createAIMemory, decide } from "./ai.ts";
import { stepBall } from "./ball.ts";
import { DIFFICULTY_LEVEL, DT } from "./constants.ts";
import { helperCommand, humanCommand, newHuman, updateSwitch } from "./control.ts";
import { emit, getCtx, isRestart, LOCKED, setAction, setCtx } from "./ctx.ts";
import type { Ctx, KeeperMem } from "./ctx.ts";
import { FORMATIONS } from "./formations.ts";
import { autoRestart, keeperCommand } from "./keeper.ts";
import { canReach, performKick } from "./kick.ts";
import {
  bodyContact,
  doSkill,
  dribble,
  handPos,
  integratePlayers,
  movePlayer,
  resolveTackles,
  startTackle,
  tryControl,
} from "./players.ts";
import {
  checkBounds,
  FORCE_TAKE,
  FORCE_TAKE_HUMAN,
  GOAL_TIME,
  HALF_TIME,
  kickoff,
  restartMove,
  startSecondHalf,
  updateClock,
  updateRestart,
} from "./rules.ts";
import type {
  FormationId,
  HumanInput,
  MatchConfig,
  MatchEvent,
  MatchState,
  PlayerCommand,
  PlayerDef,
  PlayerState,
  Role,
  TeamDef,
  TeamId,
  TeamStats,
} from "./types.ts";
import { angDiff, clamp, hyp, inOwnBox, mulberry, speedOf } from "./util.ts";

export const EMPTY_INPUT: HumanInput = Object.freeze({
  moveX: 0,
  moveZ: 0,
  sprint: false,
  passDown: false,
  passUp: false,
  lobDown: false,
  lobUp: false,
  throughDown: false,
  throughUp: false,
  shootDown: false,
  shootUp: false,
  skill: false,
  switchPlayer: false,
});

const LINE: Record<Role, number> = {
  GOL: -9,
  ZAG: 0,
  LAT: 0.7,
  VOL: 1.6,
  MEI: 2.4,
  PON: 3.2,
  ATA: 3.8,
};
/** encaixa os 10 de linha nas vagas pelo papel, casando primeiro os papéis iguais. */
function lineup(team: TeamDef, f: FormationId): PlayerDef[] {
  const slots = FORMATIONS[f],
    pool = team.players.slice(1, 11),
    out: PlayerDef[] = [];
  out[0] = team.players[0];
  for (let i = 1; i < 11; i++) {
    const k = pool.findIndex((d) => d.role === slots[i].role);
    if (k >= 0) out[i] = pool.splice(k, 1)[0];
  }
  for (let i = 1; i < 11; i++) {
    if (out[i]) continue;
    let k = 0;
    pool.forEach((d, j) => {
      if (
        Math.abs(LINE[d.role] - LINE[slots[i].role]) <
        Math.abs(LINE[pool[k].role] - LINE[slots[i].role])
      )
        k = j;
    });
    out[i] = pool.splice(k, 1)[0];
  }
  return out;
}
const stats = (): TeamStats => ({
  goals: 0,
  shots: 0,
  shotsOnTarget: 0,
  possession: 0,
  passes: 0,
  passesOk: 0,
  fouls: 0,
  corners: 0,
  offsides: 0,
  yellows: 0,
  reds: 0,
  saves: 0,
  tackles: 0,
});
const keeperMem = (): KeeperMem => ({
  flight: -1,
  since: 0,
  errZ: 0,
  errY: 0,
  react: 0.25,
  holdT: 0,
  plan: 0,
});
const v0 = () => ({ x: 0, y: 0, z: 0 });
const baseLevel = (cfg: MatchConfig, t: TeamId) => {
  const l = DIFFICULTY_LEVEL[cfg.difficulty];
  return cfg.human[t] ? Math.max(0.55, l * 0.85) : l; // companheiros do humano não ficam bobos no fácil
};

export function createMatch(config: MatchConfig): MatchState {
  const players: PlayerState[] = [];
  for (const t of [0, 1] as const) {
    const defs = lineup(config.teams[t], config.formations[t]);
    FORMATIONS[config.formations[t]].forEach((sl, i) =>
      players.push({
        id: t * 11 + i,
        team: t,
        index: i,
        def: defs[i],
        role: sl.role,
        slot: { x: sl.x, z: sl.z },
        pos: v0(),
        vel: v0(),
        facing: 0,
        stamina: 1,
        action: "idle",
        actionTime: 0,
        actionDur: 0,
        actionDir: v0(),
        sentOff: false,
        yellows: 0,
        touchCooldown: 0,
      }),
    );
  }
  const rng = mulberry(config.seed);
  const first: TeamId = rng() < 0.5 ? 0 : 1;
  const s: MatchState = {
    config: { ...config, halfMinutes: clamp(config.halfMinutes || 4, 0.25, 45) },
    t: 0,
    phase: "kickoff",
    phaseTime: 0,
    half: 1,
    clock: 0,
    stoppage: 0,
    attackDir: [1, -1],
    players,
    ball: { pos: v0(), vel: v0(), spin: v0(), owner: null, held: false, lastTouch: null },
    score: [0, 0],
    setPiece: null,
    controlled: [null, null],
    charge: [null, null],
    passTarget: [null, null],
    stats: [stats(), stats()],
    scorers: [],
    aiLevel: [baseLevel(config, 0), baseLevel(config, 1)],
  };
  const n22 = () => new Array<number>(22).fill(0);
  const c: Ctx = {
    rng,
    events: [],
    mem: createAIMemory((config.seed ^ 0x5bd1e995) >>> 0),
    cmds: Array.from({ length: 22 }, () => ({ moveX: 0, moveZ: 0, sprint: false })),
    pending: new Array(22).fill(null),
    skillCd: n22(),
    skillUntil: n22(),
    tackleCd: n22(),
    rolled: new Array<boolean>(22).fill(true),
    triedUntil: n22(),
    flight: 0,
    flightT: 0,
    triedFlight: new Array<number>(22).fill(-1),
    kicker: null,
    kickerUntil: 0,
    noTouch: null,
    noTouchUntil: 0,
    pass: null,
    shot: null,
    offside: null,
    offsidePos: [],
    assist: null,
    poss: null,
    touchT: 0,
    human: [newHuman(), newHuman()],
    keeper: [keeperMem(), keeperMem()],
    stops: 0,
    overtime: 0,
    kickoffTeam: first,
    firstKickoff: first,
    placed: true,
  };
  setCtx(s, c);
  kickoff(s, c, first);
  c.stops = 0;
  return s;
}

export function drainEvents(s: MatchState): MatchEvent[] {
  const c = getCtx(s),
    e = c.events;
  c.events = [];
  return e;
}

function gatherCommands(
  s: MatchState,
  c: Ctx,
  inputs: [HumanInput | null, HumanInput | null],
): void {
  const live = s.phase === "play" || isRestart(s.phase);
  for (const t of [0, 1] as const) {
    if (!s.config.human[t]) {
      s.controlled[t] = null;
      s.charge[t] = null;
      s.passTarget[t] = null;
      continue;
    }
    if (live) updateSwitch(s, c, t, inputs[t] ?? EMPTY_INPUT);
    else {
      s.charge[t] = null;
      s.passTarget[t] = null;
      c.human[t].charging = null;
      c.human[t].buffer = null;
    }
  }
  const helpers: (number | null)[] = [null, null];
  for (const t of [0, 1] as const) {
    const id = s.controlled[t];
    if (!live || id === null) continue;
    let cmd = humanCommand(s, c, t, inputs[t] ?? EMPTY_INPUT);
    helpers[t] = c.human[t].helper;
    if (id === t * 11 && !cmd.kick) {
      // goleiro na mão do humano: reposição automática
      const k = keeperCommand(s, c, t, true);
      if (k.kick) cmd = k;
    }
    c.cmds[id] = cmd;
  }
  for (const p of s.players) {
    if (p.sentOff || (live && s.controlled[p.team] === p.id)) continue;
    c.cmds[p.id] =
      p.index === 0
        ? keeperCommand(s, c, p.team, false)
        : helpers[p.team] === p.id
          ? helperCommand(s, c, p)
          : decide(s, p.id, c.mem);
  }
  if (s.setPiece)
    for (const p of s.players) if (!p.sentOff) c.cmds[p.id] = restartMove(s, p, c.cmds[p.id]);
}

/** pedido de chute: de primeira é imediato; com a bola dominada, gira o corpo antes (até ~0,2 s). */
function requestKick(s: MatchState, c: Ctx, p: PlayerState, cmd: PlayerCommand): void {
  const k = cmd.kick!;
  if (c.pending[p.id] || p.action === "stumble" || p.action === "slide" || p.action === "dive")
    return;
  if (s.ball.owner !== p.id) {
    if (canReach(s, p) && c.noTouch !== p.id && s.ball.owner === null) firstTime(s, c, p, k);
    return;
  }
  const a =
    hyp(k.dirX, k.dirZ) > 0.05 ? Math.abs(angDiff(p.facing, Math.atan2(k.dirZ, k.dirX))) : 0;
  c.pending[p.id] = { cmd: k, at: s.t + 0.05 + (a / Math.PI) * 0.17 };
  setAction(
    p,
    s.ball.held ? "throw" : k.type === "short" || k.type === "through" ? "pass" : "kick",
    0.5,
    { x: k.dirX, y: 0, z: k.dirZ },
  );
}
function firstTime(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  k: NonNullable<PlayerCommand["kick"]>,
): void {
  if (c.offside?.[p.id]) {
    tryControl(s, c);
    return;
  }
  if (c.pass && c.pass.team === p.team && c.pass.by !== p.id) {
    if (c.pass.type !== "clear") s.stats[p.team].passesOk++;
    c.assist = { by: c.pass.by, to: p.id };
  } else c.assist = null;
  c.poss = p.team;
  performKick(s, c, p, k, null);
}

function applyActions(s: MatchState, c: Ctx): void {
  for (const p of s.players) {
    if (p.sentOff) continue;
    const cmd = c.cmds[p.id];
    if (cmd.skill) doSkill(s, c, p, cmd.skill.dirX, cmd.skill.dirZ);
    if (cmd.tackle && s.phase === "play") startTackle(s, c, p, cmd.tackle);
    if (cmd.dive && p.index === 0 && s.phase === "play" && !LOCKED(p) && s.ball.owner !== p.id) {
      const dz = cmd.dive.z - p.pos.z,
        n = Math.sign(dz) || 1;
      // salto: impulso lateral limitado ao mesmo teto físico de qualquer jogador
      const v = clamp((Math.abs(dz) - 0.9) / 0.36, 0, 4.7);
      p.vel.x *= 0.3;
      p.vel.z = n * v;
      setAction(p, "dive", 1.15, {
        x: 0,
        y: clamp(cmd.dive.y, 0, 2.4),
        z: Math.abs(dz) < 0.35 ? n * 0.3 : n,
      });
    }
    if (cmd.kick && s.phase === "play") requestKick(s, c, p, cmd);
    const pend = c.pending[p.id];
    if (pend) {
      if (s.ball.owner !== p.id || s.phase !== "play") {
        c.pending[p.id] = null;
        continue;
      }
      if (s.t >= pend.at) {
        c.pending[p.id] = null;
        performKick(s, c, p, pend.cmd, null);
      }
    }
  }
}

function stepRestart(s: MatchState, c: Ctx): void {
  const free = updateRestart(s, c),
    sp = s.setPiece!;
  if (!free) return;
  const t = s.players[sp.taker],
    cmd = c.cmds[t.id];
  let k = cmd.kick;
  if (k && sp.phase === "penalty") k = { ...k, type: "shot" };
  if (k && sp.phase === "throwIn" && k.type !== "long") k = { ...k, type: "short" };
  const limit = WAITED[sp.phase] + (s.config.human[sp.team] ? FORCE_TAKE_HUMAN : FORCE_TAKE);
  if (k) performKick(s, c, t, k, sp.phase);
  else if (s.phaseTime > limit) autoRestart(s, c, t);
  else return;
  s.phase = "play";
  s.phaseTime = 0;
  s.setPiece = null;
  c.poss = t.team;
  s.charge = [null, null];
}
const WAITED: Record<string, number> = {
  kickoff: 1.2,
  throwIn: 3,
  corner: 5,
  goalKick: 3,
  freeKick: 5,
  penalty: 5,
};

function holdBall(s: MatchState, p: PlayerState): void {
  const b = s.ball;
  if (p.action !== "throw" && p.action !== "dive" && p.action !== "catch" && p.action !== "hold")
    setAction(p, "hold", 0);
  if (!inOwnBox(s, p.team, p.pos.x, p.pos.z)) {
    p.pos.x -= p.vel.x * 2 * DT;
    p.pos.z -= p.vel.z * 2 * DT;
  }
  b.pos = handPos(p, p.action === "dive" ? 0.4 : 1.1);
  const lim = 52.2;
  b.pos.x = clamp(b.pos.x, -lim, lim);
  b.vel = { x: p.vel.x, y: 0, z: p.vel.z };
}

export function stepMatch(s: MatchState, inputs: [HumanInput | null, HumanInput | null]): void {
  const c = getCtx(s),
    b = s.ball;
  s.t += DT;
  s.phaseTime += DT;
  if (s.phase === "goal" && s.phaseTime >= GOAL_TIME) kickoff(s, c, c.kickoffTeam);
  else if (s.phase === "halfTime" && s.phaseTime >= HALF_TIME) startSecondHalf(s, c);

  gatherCommands(s, c, inputs);
  for (const p of s.players) {
    if (p.sentOff) continue;
    p.actionTime += DT;
    p.touchCooldown = Math.max(0, p.touchCooldown - DT);
    c.skillCd[p.id] = Math.max(0, c.skillCd[p.id] - DT);
    c.tackleCd[p.id] = Math.max(0, c.tackleCd[p.id] - DT);
    const holding = b.held && b.owner === p.id;
    if (
      (p.actionDur > 0 && p.actionTime >= p.actionDur) ||
      (p.action === "hold" && !holding) ||
      (p.action === "celebrate" && s.phase !== "goal")
    )
      setAction(p, "idle", 0);
    movePlayer(s, c, p, c.cmds[p.id]);
    if (p.actionDur === 0 && p.action !== "hold" && p.action !== "celebrate") {
      const a = speedOf(p) > 0.4 ? "run" : "idle";
      if (a !== p.action) setAction(p, a, 0);
    }
  }
  integratePlayers(s);

  if (s.setPiece) stepRestart(s, c);
  else if (s.phase === "play") {
    resolveTackles(s, c);
    if (s.phase === "play") applyActions(s, c);
    if (s.phase === "play") {
      if (b.owner !== null) {
        const o = s.players[b.owner];
        if (b.held) holdBall(s, o);
        else dribble(s, c, o, c.cmds[o.id]);
      }
      if (!b.held) {
        stepBall(b, DT, {
          onPost: (v) =>
            emit(s, c, { type: "post", power: clamp(v / 25, 0.1, 1), pos: { ...b.pos } }),
          onNet: (v) =>
            emit(s, c, { type: "net", power: clamp(v / 25, 0.1, 1), pos: { ...b.pos } }),
          onBounce: (v) => {
            if (v > 1.5)
              emit(s, c, { type: "bounce", power: clamp(v / 14, 0, 1), pos: { ...b.pos } });
          },
          onSub: () => bodyContact(s, c) || b.held || checkBounds(s, c),
        });
        if (s.phase === "play") tryControl(s, c);
      }
    }
  } else
    stepBall(b, DT, {
      onNet: (v) => emit(s, c, { type: "net", power: clamp(v / 25, 0, 1), pos: { ...b.pos } }),
    });

  if (s.phase === "play" && c.poss !== null) s.stats[c.poss].possession += DT;
  updateClock(s, c);
  if (s.config.adaptive)
    for (const t of [0, 1] as const) {
      if (!s.config.human[t] && s.config.human[t === 0 ? 1 : 0])
        s.aiLevel[t] = adaptLevel(s, t, baseLevel(s.config, t));
    }
}
