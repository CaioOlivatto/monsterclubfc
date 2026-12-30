// Prova da IA: node --experimental-strip-types scripts/futebol/ia-check.ts [--rapido] [--seeds N]
// 1) cenários isolados com asserções; 2) custo por passo; 3) partidas IA x IA em até 3 workers.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { existsSync } from "node:fs";
import { adaptLevel, createAIMemory, decide } from "../../src/futebol/sim/ai.ts";
import type { AIMemory } from "../../src/futebol/sim/ai.ts";
import { DIFFICULTY_LEVEL, DT, PITCH, SPEED } from "../../src/futebol/sim/constants.ts";
import { FORMATIONS } from "../../src/futebol/sim/formations.ts";
import type {
  FormationId,
  MatchConfig,
  MatchState,
  Phase,
  PlayerCommand,
  PlayerState,
  TeamDef,
  TeamId,
  TeamStats,
  TeamStyle,
} from "../../src/futebol/sim/types.ts";

const HL = PITCH.halfLength;
const hyp = Math.hypot;

// ------------------------------------------------------------------ montagem
function team(id: string, formation: FormationId, style: TeamStyle, attr = 70): TeamDef {
  const a = {
    velocidade: attr,
    aceleracao: attr,
    passe: attr,
    chute: attr,
    drible: attr,
    defesa: attr,
    fisico: attr,
    goleiro: 20,
  };
  return {
    id,
    name: id,
    short: id.slice(0, 3).toUpperCase(),
    crest: "",
    style,
    colors: {
      shirt: "#fff",
      shirtAlt: "#000",
      shorts: "#fff",
      socks: "#fff",
      number: "#000",
      keeper: "#0f0",
      skin: "#a86",
    },
    players: FORMATIONS[formation].map((s, i) => ({
      name: `${id}${i}`,
      number: i + 1,
      role: s.role,
      attrs: { ...a, goleiro: i === 0 ? attr : 20 },
    })),
  };
}
const MID: TeamStyle = { pressao: 0.5, linha: 0.5, verticalidade: 0.5 };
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
function config(
  seed: number,
  f: [FormationId, FormationId] = ["4-4-2", "4-3-3"],
  styles: [TeamStyle, TeamStyle] = [MID, MID],
): MatchConfig {
  return {
    teams: [team("alfa", f[0], styles[0]), team("beta", f[1], styles[1])],
    formations: f,
    difficulty: "normal",
    adaptive: false,
    halfMinutes: 4,
    human: [false, false],
    seed,
  };
}
function blank(level = 1, f?: [FormationId, FormationId]): MatchState {
  const cfg = config(1, f);
  const players: PlayerState[] = [];
  for (const t of [0, 1] as TeamId[]) {
    const dir = t === 0 ? 1 : -1;
    FORMATIONS[cfg.formations[t]].forEach((s, i) =>
      players.push({
        id: t * 11 + i,
        team: t,
        index: i,
        def: cfg.teams[t].players[i],
        role: s.role,
        slot: { x: s.x, z: s.z },
        pos: { x: s.x * HL * dir, y: 0, z: s.z * PITCH.halfWidth * dir },
        vel: { x: 0, y: 0, z: 0 },
        facing: dir > 0 ? 0 : Math.PI,
        stamina: 1,
        action: "idle",
        actionTime: 0,
        actionDur: 0,
        actionDir: { x: 0, y: 0, z: 0 },
        sentOff: false,
        yellows: 0,
        touchCooldown: 0,
      }),
    );
  }
  return {
    config: cfg,
    t: 10,
    phase: "play",
    phaseTime: 10,
    half: 1,
    clock: 600,
    stoppage: 0,
    attackDir: [1, -1],
    players,
    ball: {
      pos: { x: 0, y: 0.11, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      spin: { x: 0, y: 0, z: 0 },
      owner: null,
      held: false,
      lastTouch: null,
    },
    score: [0, 0],
    setPiece: null,
    controlled: [null, null],
    charge: [null, null],
    passTarget: [null, null],
    stats: [stats(), stats()],
    scorers: [],
    aiLevel: [level, level],
  };
}
const put = (s: MatchState, id: number, x: number, z: number, vx = 0, vz = 0) => {
  const p = s.players[id];
  p.pos.x = x;
  p.pos.z = z;
  p.vel.x = vx;
  p.vel.z = vz;
};
const give = (s: MatchState, id: number) => {
  const p = s.players[id];
  s.ball.owner = id;
  s.ball.lastTouch = id;
  s.ball.pos.x = p.pos.x + Math.cos(p.facing) * 0.5;
  s.ball.pos.z = p.pos.z + Math.sin(p.facing) * 0.5;
};
/** Mini-integrador: move os jogadores com aceleração e teto; portador leva a bola; para no 1º chute. */
function run(
  s: MatchState,
  m: AIMemory,
  seconds: number,
  opt: { frozen?: number[]; onStep?: (c: PlayerCommand[]) => void } = {},
): { id: number; cmd: PlayerCommand } | null {
  const n = Math.round(seconds / DT);
  for (let k = 0; k < n; k++) {
    const cmds: PlayerCommand[] = [];
    for (let i = 0; i < 22; i++)
      cmds[i] =
        i % 11 === 0 || opt.frozen?.includes(i)
          ? { moveX: 0, moveZ: 0, sprint: false }
          : decide(s, i, m);
    opt.onStep?.(cmds);
    for (let i = 0; i < 22; i++)
      if (cmds[i].kick && (s.ball.owner === i || s.setPiece?.taker === i))
        return { id: i, cmd: cmds[i] };
    for (let i = 0; i < 22; i++) {
      const p = s.players[i],
        c = cmds[i],
        v = c.sprint ? SPEED.sprintMax * 0.9 : SPEED.jog;
      if (opt.frozen?.includes(i)) {
        p.pos.x += p.vel.x * DT;
        p.pos.z += p.vel.z * DT;
        continue;
      }
      p.vel.x += Math.max(-0.12, Math.min(0.12, c.moveX * v - p.vel.x));
      p.vel.z += Math.max(-0.12, Math.min(0.12, c.moveZ * v - p.vel.z));
      p.pos.x += p.vel.x * DT;
      p.pos.z += p.vel.z * DT;
      if (hyp(p.vel.x, p.vel.z) > 0.5) p.facing = Math.atan2(p.vel.z, p.vel.x);
    }
    const o = s.ball.owner;
    if (o !== null) {
      const p = s.players[o];
      s.ball.pos.x = p.pos.x + Math.cos(p.facing) * 0.6;
      s.ball.pos.z = p.pos.z + Math.sin(p.facing) * 0.6;
    } else {
      s.ball.pos.x += s.ball.vel.x * DT;
      s.ball.pos.z += s.ball.vel.z * DT;
      s.ball.vel.x *= 0.992;
      s.ball.vel.z *= 0.992;
    }
    s.t += DT;
    s.phaseTime += DT;
    if (s.setPiece) s.setPiece.wait -= DT;
  }
  return null;
}

let fails = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "OK   " : "FALHA"} ${name}${info ? ` (${info})` : ""}`);
};

// ------------------------------------------------------------------ cenários
function scenarios(): void {
  const N = 20;
  {
    // chute claro: cara a cara a 11 m
    let shots = 0;
    for (let k = 0; k < N; k++) {
      const s = blank(1);
      for (let j = 12; j < 22; j++) put(s, j, 10, (j - 16) * 5);
      put(s, 9, 41.5, 1);
      put(s, 10, 20, 15);
      put(s, 11, 51, 0);
      give(s, 9);
      const r = run(s, createAIMemory(k), 1.5);
      if (r?.id === 9 && r.cmd.kick?.type === "shot") shots++;
    }
    check("chute claro finaliza", shots >= N * 0.9, `${shots}/${N}`);
  }
  {
    // 3x2: não perde a chance conduzindo contra o zagueiro
    let good = 0;
    const kinds: Record<string, number> = {};
    for (let k = 0; k < N; k++) {
      const s = blank(1);
      for (let j = 12; j < 22; j++) put(s, j, -20, (j - 16) * 5);
      for (let i = 1; i < 11; i++) put(s, i, -15, (i - 5) * 5);
      put(s, 11, 51, 0);
      put(s, 13, 34, -3);
      put(s, 14, 34, 4);
      s.players[9].facing = 0;
      put(s, 9, 26, 0, 4, 0);
      put(s, 10, 27, 12, 4, 0);
      put(s, 8, 27, -12, 4, 0);
      give(s, 9);
      const r = run(s, createAIMemory(k), 4);
      const t = r?.cmd.kick?.type ?? "nada";
      kinds[t] = (kinds[t] ?? 0) + 1;
      if (r && r.id === 9 && t !== "clear") good++;
    }
    check("3x2 termina em passe/enfiada/chute", good >= N * 0.85, JSON.stringify(kinds));
  }
  {
    // linha de impedimento: defensores alinhados e atacantes sem passar dela
    const s = blank(1, ["4-4-2", "4-4-2"]);
    put(s, 5, -5, -10);
    put(s, 6, 0, 0);
    give(s, 6);
    s.players[6].facing = 0;
    const m = createAIMemory(3);
    let spread = 0,
      off = 0,
      n = 0;
    run(s, m, 8, {
      frozen: [6],
      onStep: () => {
        if (s.t < 16) return; // tempo para os times se arrumarem

        const xs = [13, 14].map((i) => s.players[i].pos.x),
          all = [12, 13, 14, 15].map((i) => s.players[i].pos.x);
        spread += Math.abs(xs[0] - xs[1]);
        n++;
        if (Math.max(...[9, 10].map((i) => s.players[i].pos.x)) > Math.max(...all) + 0.6) off++;
      },
    });
    check(
      "zagueiros em linha (<2,5 m)",
      n > 0 && spread / n < 2.5,
      `média ${(spread / n).toFixed(2)} m`,
    );
    check(
      "atacantes seguram na linha",
      off / n < 0.1,
      `${((100 * off) / n).toFixed(0)}% do tempo além`,
    );
  }
  {
    // pressão: um chega, um cobre, sem enxame, sem falta pelas costas na área
    const s = blank(1);
    put(s, 17, 5, 0);
    s.players[17].facing = Math.PI;
    give(s, 17);
    const m = createAIMemory(4);
    let near = 0,
      n = 0,
      tackle = 0,
      minD = 99;
    run(s, m, 5, {
      frozen: [17],
      onStep: (c) => {
        const d = s.players
          .slice(1, 11)
          .map((p) => hyp(p.pos.x - s.ball.pos.x, p.pos.z - s.ball.pos.z));
        minD = Math.min(minD, ...d);
        if (s.t > 12.5) {
          n++;
          near += d.filter((x) => x < 5).length;
        }
        if (c.slice(1, 11).some((x) => x.tackle === "stand")) tackle++;
      },
    });
    check(
      "pressão chega e dá o bote",
      minD < 1.4 && tackle > 0,
      `mín ${minD.toFixed(2)} m, botes ${tackle}`,
    );
    check("sem enxame na pressão (<=2,5 a 5 m)", near / n <= 2.5, (near / n).toFixed(2));
  }
  {
    // companheiros do humano: não roubam a bola nem a pressão
    const s = blank(1);
    s.controlled[0] = 6;
    put(s, 6, 0, 0);
    s.ball.pos.x = 2;
    let who = 0;
    const m = createAIMemory(5);
    run(s, m, 1.2, {
      frozen: [6],
      onStep: () => {
        if (
          s.players
            .slice(1, 11)
            .some((p) => p.id !== 6 && hyp(p.pos.x - s.ball.pos.x, p.pos.z - s.ball.pos.z) < 1.5)
        )
          who++;
      },
    });
    check("companheiro não disputa bola do humano", who === 0);
  }
  {
    // cruzamento: ponta na linha de fundo com gente na área
    let ok = 0;
    for (let k = 0; k < N; k++) {
      const s = blank(1, ["4-3-3", "4-4-2"]);
      for (let j = 12; j < 22; j++) put(s, j, 38 + (j % 4) * 2, (j - 16) * 2.6);
      put(s, 10, 45, 27);
      put(s, 9, 42, 0);
      put(s, 8, 42, -7);
      put(s, 7, 33, 6);
      put(s, 11, 51.5, 1);
      put(s, 15, 43, 24);
      give(s, 10);
      const m = createAIMemory(k);
      const r = run(s, m, 3);
      if (r && ["cross", "short", "long"].includes(r.cmd.kick!.type)) ok++;
    }
    check("ponta serve a área", ok >= N * 0.8, `${ok}/${N}`);
    const s = blank(1, ["4-3-3", "4-4-2"]);
    put(s, 10, 40, 26);
    give(s, 10);
    s.players[10].facing = 0;
    put(s, 9, 30, 0);
    put(s, 8, 28, -20);
    for (let j = 12; j < 22; j++) put(s, j, 44, (j - 16) * 3);
    run(s, createAIMemory(1), 3, { frozen: [10] });
    const box = s.players
      .slice(1, 11)
      .filter((p) => p.id !== 10 && p.pos.x > 35 && Math.abs(p.pos.z) < 20).length;
    check("entrada na área no cruzamento (>=2)", box >= 2, `${box}`);
  }
  // bolas paradas
  const sp = (phase: Phase, t: TeamId, x: number, z: number, taker: number) => {
    const s = blank(1);
    s.phase = phase;
    s.phaseTime = 0;
    s.ball.pos.x = x;
    s.ball.pos.z = z;
    put(s, taker, x, z);
    s.setPiece = { phase, team: t, pos: { x, y: 0.11, z }, taker, wait: 4 };
    return s;
  };
  {
    const s = sp("corner", 0, 52.3, 33.8, 5);
    s.setPiece!.wait = 12;
    const m = createAIMemory(1);
    run(s, m, 11.9);
    const a = s.players.slice(1, 11).filter((p) => p.pos.x > 36 && Math.abs(p.pos.z) < 20).length;
    const d = s.players.slice(12, 22).filter((p) => p.pos.x > 34 && Math.abs(p.pos.z) < 20).length;
    const viol = s.players
      .slice(12)
      .filter((p) => hyp(p.pos.x - 52.3, p.pos.z - 33.8) < 9.15).length;
    const back = s.players.slice(1, 11).filter((p) => p.pos.x < 25).length;
    check(
      "escanteio: área cheia, sobra atrás, 9,15 m",
      a >= 4 && d >= 6 && viol === 0 && back >= 2,
      `ataque ${a}, defesa ${d}, atrás ${back}, invasões ${viol}`,
    );
    const r = run(s, m, 3);
    check("escanteio cobrado", r?.id === 5 && !!r.cmd.kick, r?.cmd.kick?.type);
  }
  {
    const s = sp("freeKick", 0, 30, 6, 7);
    s.setPiece!.wait = 8;
    const m = createAIMemory(2);
    run(s, m, 7.9);
    const w = s.players.slice(12).filter((p) => {
      const d = hyp(p.pos.x - 30, p.pos.z - 6);
      return d > 9.1 && d < 10.6;
    }).length;
    const viol = s.players.slice(12).filter((p) => hyp(p.pos.x - 30, p.pos.z - 6) < 9.1).length;
    check(
      "falta: barreira de 3+ a 9,15 m",
      w >= 3 && viol === 0,
      `barreira ${w}, invasões ${viol}`,
    );
    const r = run(s, m, 3);
    check("falta cobrada", r?.id === 7, r?.cmd.kick?.type);
  }
  {
    const s = sp("penalty", 0, HL - 11, 0, 9);
    const m = createAIMemory(2);
    run(s, m, 3.95);
    const bad = s.players.filter(
      (p) =>
        p.id !== 9 &&
        p.index !== 0 &&
        ((p.pos.x > HL - 16.5 && Math.abs(p.pos.z) < 20.16) || hyp(p.pos.x - 41.5, p.pos.z) < 9.15),
    ).length;
    const r = run(s, m, 3);
    check(
      "pênalti: área livre e chute no gol",
      bad === 0 && r?.cmd.kick?.type === "shot" && Math.abs(r.cmd.kick.aim!.z) < 3.66,
      `invasores ${bad}`,
    );
  }
  for (const [ph, x, z] of [
    ["throwIn", 10, 33.9],
    ["kickoff", 0, 0],
    ["goalKick", -47, 5],
  ] as [Phase, number, number][]) {
    const s = sp(ph, 0, x, z, ph === "kickoff" ? 9 : 4);
    const m = createAIMemory(2);
    s.setPiece!.wait = 6;
    run(s, m, 5.95);
    const half =
      ph !== "kickoff" || s.players.every((p) => p.id === 9 || p.pos.x * s.attackDir[p.team] < 0.2);
    const r = run(s, m, 3);
    check(
      `${ph} cobrado`,
      !!r?.cmd.kick && half,
      `${r?.cmd.kick?.type}${half ? "" : ", campo errado"}`,
    );
  }
  {
    // adaptação limitada
    const s = blank(0.5);
    s.score = [4, 0];
    s.stats[0].shots = 12;
    for (let k = 0; k < 500; k++) s.aiLevel[1] = adaptLevel(s, 1, 0.5);
    const up = s.aiLevel[1];
    s.score = [0, 4];
    s.stats[0].shots = 0;
    s.stats[1].shots = 12;
    const st = adaptLevel(s, 1, 0.5);
    for (let k = 0; k < 500; k++) s.aiLevel[1] = adaptLevel(s, 1, 0.5);
    check(
      "adaptLevel em ±0,2 e suave",
      up > 0.6 &&
        up <= 0.7001 &&
        s.aiLevel[1] >= 0.2999 &&
        s.aiLevel[1] < 0.4 &&
        Math.abs(st - up) <= 0.0021,
      `${up.toFixed(2)} / ${s.aiLevel[1].toFixed(2)}`,
    );
  }
}

// ------------------------------------------------------------------ partidas
interface Job {
  seed: number;
  levels: [number, number];
  f: [FormationId, FormationId];
  styles: [TeamStyle, TeamStyle];
}
interface Result {
  job: Job;
  score: [number, number];
  stats: [TeamStats, TeamStats];
  swarm: number;
  aiUs: number;
  steps: number;
  wall: number;
  stuck: number;
  events: Record<string, number>;
  perTeam: number;
  kicks: Record<string, number>;
  third: number[];
  fin: number;
}
const MATCH = new URL("../../src/futebol/sim/match.ts", import.meta.url);

async function play(job: Job): Promise<Result> {
  const { createMatch, stepMatch, drainEvents } = await import(MATCH.href);
  const cfg = config(job.seed, job.f, job.styles);
  const s: MatchState = createMatch(cfg);
  s.aiLevel = [...job.levels];
  const t0 = performance.now();
  let steps = 0,
    swarm = 0,
    n = 0,
    team = 0,
    stuck = 0,
    worst = 0,
    lx = 0,
    lz = 0,
    own = 0,
    fin = 0;
  const events: Record<string, number> = {},
    kicks: Record<string, number> = {},
    third = [0, 0, 0];
  while (s.phase !== "fullTime" && steps < 60 * 60 * 12) {
    s.aiLevel = [...job.levels]; // garante o nível pedido por time
    stepMatch(s, [null, null]);
    steps++;
    for (const e of drainEvents(s)) events[e.type] = (events[e.type] ?? 0) + 1;
    if (s.phase === "play") {
      let a = 0,
        b = 0;
      for (const p of s.players)
        if (hyp(p.pos.x - s.ball.pos.x, p.pos.z - s.ball.pos.z) < 5) {
          if (p.team === 0) a++;
          else b++;
        }
      swarm += a + b;
      team += Math.max(a, b);
      n++;
      const o = s.ball.owner;
      if (o !== null && o % 11) {
        own++;
        if (s.ball.pos.x * s.attackDir[o < 11 ? 0 : 1] > 17.5) fin++;
      }
      third[s.ball.pos.x < -17.5 ? 0 : s.ball.pos.x > 17.5 ? 2 : 1]++;
    }
    if (hyp(s.ball.pos.x - lx, s.ball.pos.z - lz) > 1.5) {
      stuck = 0;
      lx = s.ball.pos.x;
      lz = s.ball.pos.z;
    } else worst = Math.max(worst, ++stuck);
  }
  return {
    job,
    score: s.score,
    stats: s.stats,
    swarm: swarm / n,
    perTeam: team / n,
    aiUs: 0,
    steps,
    wall: performance.now() - t0,
    stuck: worst * DT,
    events,
    kicks,
    third,
    fin: fin / own,
  };
}

async function cost(): Promise<void> {
  // custo isolado: 20 decisões por passo com o jogo andando de verdade, se houver match.ts
  let s = blank(1),
    step: ((s: MatchState) => void) | null = null;
  if (existsSync(MATCH)) {
    const M = await import(MATCH.href);
    s = M.createMatch(config(99));
    s.aiLevel = [1, 1];
    step = (x) => {
      M.stepMatch(x, [null, null]);
      M.drainEvents(x);
    };
  } else give(s, 6);
  const m = createAIMemory(9);
  let sum = 0,
    max = 0;
  const all: number[] = [];
  for (let k = 0; k < 7200; k++) {
    const a = performance.now();
    for (let i = 0; i < 22; i++) if (i % 11) decide(s, i, m);
    const d = performance.now() - a;
    if (k > 600) {
      sum += d;
      all.push(d);
      if (d > max) max = d;
    }
    if (step) step(s);
    else {
      s.t += DT;
      s.ball.pos.x = Math.sin(s.t) * 30;
    }
  }
  all.sort((a, b) => a - b);
  const avg = sum / all.length;
  check(
    "custo da IA < 0,5 ms por passo",
    avg < 0.5,
    `média ${avg.toFixed(3)} ms, p99 ${all[Math.floor(all.length * 0.99)].toFixed(3)} ms, máx ${max.toFixed(2)} ms`,
  );
}

async function pool(jobs: Job[], size: number): Promise<Result[]> {
  const out: Result[] = [];
  let next = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(size, jobs.length) },
      () =>
        new Promise<void>((res, rej) => {
          const w = new Worker(new URL(import.meta.url), { workerData: { ia: true } });
          const feed = () => {
            if (next < jobs.length) w.postMessage(jobs[next++]);
            else {
              void w.terminate();
              res();
            }
          };
          w.on("message", (r: Result) => {
            out.push(r);
            feed();
          });
          w.on("error", rej);
          feed();
        }),
    ),
  );
  return out;
}

function report(
  name: string,
  rs: Result[],
): {
  w: number;
  d: number;
  l: number;
  pass: number;
  swarm: number;
  goals: number;
  shots: number;
  corners: number;
  fin: number;
} {
  let w = 0,
    d = 0,
    l = 0,
    p = 0,
    ok = 0,
    swarm = 0,
    goals = 0,
    shots = 0,
    on = 0,
    fouls = 0,
    off = 0,
    cor = 0,
    tac = 0,
    per = 0,
    stuck = 0,
    wall = 0,
    steps = 0,
    gA = 0,
    sv = 0;
  let poss = 0,
    fin = 0;
  const third = [0, 0, 0];
  for (const r of rs) {
    if (r.score[0] > r.score[1]) w++;
    else if (r.score[0] < r.score[1]) l++;
    else d++;
    for (const t of r.stats) {
      p += t.passes;
      ok += t.passesOk;
      shots += t.shots;
      on += t.shotsOnTarget;
      fouls += t.fouls;
      off += t.offsides;
      cor += t.corners;
      tac += t.tackles;
      sv += t.saves;
    }
    poss += r.stats[0].possession / (r.stats[0].possession + r.stats[1].possession || 1);
    fin += r.fin;
    goals += r.score[0] + r.score[1];
    gA += r.score[0];
    swarm += r.swarm;
    per += r.perTeam;
    stuck = Math.max(stuck, r.stuck);
    wall += r.wall;
    steps += r.steps;
    r.third.forEach((v, i) => {
      third[i] += v;
    });
  }
  const n = rs.length,
    f = (x: number) => (x / n).toFixed(1),
    tt = third[0] + third[1] + third[2];
  console.log(
    `--- ${name}: ${n} partidas | A ${w}V ${d}E ${l}D | gols ${f(gA)} x ${f(goals - gA)}`,
  );
  console.log(
    `    por jogo: passes ${f(p)} (${((100 * ok) / p).toFixed(0)}% certos), chutes ${f(shots)} (no gol ${f(on)}, defesas ${f(sv)}), desarmes ${f(tac)}, faltas ${f(fouls)}, impedimentos ${f(off)}, escanteios ${f(cor)}`,
  );
  console.log(
    `    posse A ${((100 * poss) / n).toFixed(0)}%, posse no terço final ${((100 * fin) / n).toFixed(0)}%, a menos de 5 m da bola ${(swarm / n).toFixed(2)} (maior time ${(per / n).toFixed(2)}), terços ${third.map((x) => ((100 * x) / tt).toFixed(0)).join("/")}, bola parada no máx ${stuck.toFixed(0)} s, ${(wall / steps).toFixed(3)} ms/passo da simulação inteira`,
  );
  return {
    w,
    d,
    l,
    pass: ok / p,
    swarm: swarm / n,
    goals: goals / n,
    shots: shots / n,
    corners: cor / n,
    fin: fin / n,
  };
}

async function main(): Promise<void> {
  const t0 = performance.now();
  scenarios();
  await cost();
  if (!existsSync(MATCH)) {
    console.log("match.ts ainda não existe: partidas não rodadas");
  } else if (!process.argv.includes("--rapido")) {
    const k = process.argv.indexOf("--seeds"),
      n = k > 0 ? Number(process.argv[k + 1]) : 16;
    const forms: FormationId[] = ["4-4-2", "4-3-3", "3-5-2", "4-2-3-1"];
    const sty = (i: number): TeamStyle =>
      [
        MID,
        { pressao: 0.9, linha: 0.8, verticalidade: 0.5 },
        { pressao: 0.2, linha: 0.2, verticalidade: 0.9 },
        { pressao: 0.5, linha: 0.6, verticalidade: 0.15 },
      ][i % 4];
    const L = DIFFICULTY_LEVEL.lenda,
      F = DIFFICULTY_LEVEL.facil,
      N = DIFFICULTY_LEVEL.normal;
    const even: Job[] = [],
      gap: Job[] = [];
    for (let i = 0; i < n; i++) {
      even.push({
        seed: 100 + i,
        levels: [N, N],
        f: [forms[i % 4], forms[(i >> 1) % 4]],
        styles: [sty(i), sty(i + 1)],
      });
      gap.push({
        seed: 500 + i,
        levels: i % 2 ? [F, L] : [L, F],
        f: [forms[i % 4], forms[i % 4]],
        styles: [MID, MID],
      });
    }
    const rs = await pool([...even, ...gap], 3);
    const a = report(
      "normal x normal",
      rs.filter((r) => r.job.seed < 500),
    );
    // normaliza: A = lenda
    const g = rs
      .filter((r) => r.job.seed >= 500)
      .map((r) =>
        r.job.levels[0] === L
          ? r
          : {
              ...r,
              score: [r.score[1], r.score[0]] as [number, number],
              stats: [r.stats[1], r.stats[0]] as [TeamStats, TeamStats],
            },
      );
    const b = report("lenda (A) x fácil", g);
    check("70% ou mais dos passes certos", a.pass >= 0.7, `${(a.pass * 100).toFixed(0)}%`);
    check("sem enxame (<5 a 5 m)", a.swarm < 5 && b.swarm < 5, a.swarm.toFixed(2));
    check(
      "lenda vence bem mais que fácil",
      b.w >= b.l * 2 + 1 && b.w >= g.length * 0.5,
      `${b.w}V ${b.d}E ${b.l}D`,
    );
    check("2 a 4 gols por partida", a.goals >= 2 && a.goals <= 4, a.goals.toFixed(1));
    check("12 a 20 chutes por partida", a.shots >= 12 && a.shots <= 20, a.shots.toFixed(1));
    check("2 a 5 escanteios por partida", a.corners >= 2 && a.corners <= 5, a.corners.toFixed(1));
    check("mais de 20% da posse no terço final", a.fin > 0.2, `${(a.fin * 100).toFixed(0)}%`);
  }
  console.log(
    `${fails ? `${fails} FALHA(S)` : "TUDO OK"} em ${((performance.now() - t0) / 1000).toFixed(1)} s`,
  );
  process.exitCode = fails ? 1 : 0;
}

if (!isMainThread && workerData?.ia)
  parentPort!.on("message", (j: Job) => {
    void play(j).then((r) => parentPort!.postMessage(r));
  });
else void main();
