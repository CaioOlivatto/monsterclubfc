// Prova da luta: node --experimental-strip-types scripts/futebol/luta-check.ts [--rapido]
// 1) cada arte; 2) regras; 3) chamado, duelo, fuga, nocaute, lesão; 4) humanos; 5) equilíbrio e partidas em 3 workers.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { DT } from "../../src/futebol/sim/constants.ts";
import { getCtx } from "../../src/futebol/sim/ctx.ts";
import { call, startDuel } from "../../src/futebol/sim/duel.ts";
import { FIGHT_STYLE_IDS, FIGHT_STYLES, TECHNIQUES } from "../../src/futebol/sim/fight-styles.ts";
import {
  directKoChance,
  fightGap,
  SUPERIOR_GAP,
  knockOut,
  MIN_PLAYERS,
  startStrike,
} from "../../src/futebol/sim/fight.ts";
import { canReach, performKick } from "../../src/futebol/sim/kick.ts";
import { bodySummary, noWounds, WOUND_FLOOR, ZONES } from "../../src/futebol/sim/wounds.ts";
import { createMatch, drainEvents, EMPTY_INPUT, stepMatch } from "../../src/futebol/sim/match.ts";
import { PITCH } from "../../src/futebol/sim/constants.ts";
import { openCard } from "../../src/futebol/sim/card.ts";
import { commitFoul } from "../../src/futebol/sim/rules.ts";
import { gainBall, startTackle } from "../../src/futebol/sim/players.ts";
import type {
  BodyZone,
  FightStyle,
  HumanInput,
  MatchConfig,
  MatchEvent,
  MatchState,
  StrikeLevel,
} from "../../src/futebol/sim/types.ts";
import { invariants, play } from "./sim-play.ts";
import type { Result } from "./sim-play.ts";

let ok = 0;
const fails: string[] = [];
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) ok++;
  else fails.push(name + (detail ? ` (${detail})` : ""));
  console.log(`${cond ? "ok   " : "FALHA"} ${name}${detail ? ` [${detail}]` : ""}`);
}
const pct = (n: number, d: number) => `${Math.round((n / d) * 100)}%`;
const has = (e: MatchEvent[], t: string) => e.some((x) => x.type === t);
type Fighters = Record<number, [number, number, FightStyle?]>;
const base = (seed: number, extra: Partial<MatchConfig> = {}): MatchConfig => ({
  teams: [TEAMS[0], TEAMS[1]],
  formations: ["4-4-2", "4-3-3"],
  difficulty: "normal",
  adaptive: false,
  halfMinutes: 4,
  human: [false, false],
  seed,
  ...extra,
});
/** só os jogadores pedidos em campo, atributos de luta iguais, ninguém bate sozinho. */
function scene(who: Fighters, seed = 1, extra: Partial<MatchConfig> = {}): MatchState {
  const s = createMatch(base(seed, extra));
  s.phase = "play";
  s.setPiece = null;
  const all: Fighters = { 0: [-51, 0], 11: [51, 0], ...who };
  for (const p of s.players) {
    const w = all[p.id];
    p.strikeCooldown = 999;
    if (!w) {
      p.sentOff = true;
      continue;
    }
    p.pos = { x: w[0], y: 0, z: w[1] };
    p.facing = p.team === 0 ? 0 : Math.PI;
    p.def = {
      ...p.def,
      fight: w[2] ?? p.def.fight,
      fightAttrs: { golpe: 60, resistencia: 60, tecnica: 60 },
    };
  }
  s.ball.pos = { x: 30, y: 0.11, z: 25 };
  // juiz longe e de costas: cada teste que precisa dele o coloca no lugar
  s.referee!.pos = { x: -50, y: 0, z: -32 };
  s.referee!.facing = Math.PI;
  drainEvents(s);
  return s;
}
function run(
  s: MatchState,
  sec: number,
  stop: (e: MatchEvent[]) => boolean = () => false,
  a: (n: number) => HumanInput | null = () => null,
  b: (n: number) => HumanInput | null = () => null,
): MatchEvent[] {
  const all: MatchEvent[] = [];
  for (let i = 0; i < sec / DT; i++) {
    stepMatch(s, [a(i), b(i)]);
    const bad = invariants(s);
    if (bad) {
      fails.push(bad);
      break;
    }
    all.push(...drainEvents(s));
    if (stop(all)) break;
  }
  return all;
}
function hit(s: MatchState, id: number, level: StrikeLevel = 2): void {
  s.players[id].strikeCooldown = 0;
  startStrike(s, getCtx(s), s.players[id], level);
  s.players[id].strikeCooldown = 999;
}
const IN = (o: Partial<HumanInput>): HumanInput => ({ ...EMPTY_INPUT, ...o });

function arts(): void {
  console.log("\n== As onze artes em campo");
  const N = 80;
  const row: Record<string, Record<string, number>> = {};
  for (const st of FIGHT_STYLE_IDS) {
    const r = {
      dano: 0,
      cai: 0,
      preso: 0,
      lento: 0,
      empurra: 0,
      toques: 0,
      parado: 0,
      alcance: 0,
      varios: 0,
    };
    for (let i = 1; i <= N; i++) {
      const s = scene({ 5: [0, 0, st], 16: [0.95, 0, "boxe"] }, i);
      const v = s.players[16];
      hit(s, 5);
      let grabbed = false,
        down = false,
        x = v.pos.x,
        still = 0;
      const e = run(s, 1.6, () => {
        grabbed ||= v.action === "grabbed";
        down ||= v.action === "down";
        if (["hit", "grabbed", "down", "getup"].includes(v.action)) still += DT;
        x = Math.max(x, Math.hypot(v.pos.x, v.pos.z));
        return false;
      });
      r.dano += (1 - v.health) / N;
      r.cai += +down / N;
      r.preso += +grabbed / N;
      r.lento += +(v.slow > 0) / N;
      r.empurra += (x - 0.95) / N;
      r.toques += e.filter((q) => q.type === "hit").length / N;
      r.parado += still / N;
    }
    for (let d = 0.8; d < 3; d += 0.05) {
      const s = scene({ 5: [0, 0, st], 16: [d, 0, "boxe"] }, 3);
      hit(s, 5);
      s.players[16].vel.x = 0;
      if (has(run(s, 0.5), "hit")) r.alcance = d;
    }
    const s = scene(
      { 5: [0, 0, st], 16: [0.9, 0, "boxe"], 17: [-0.9, 0.3, "boxe"], 18: [0, 1, "boxe"] },
      2,
    );
    hit(s, 5);
    r.varios = new Set(
      run(s, 0.6)
        .filter((q) => q.type === "hit")
        .map((q) => q.target),
    ).size;
    row[st] = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(2)]));
  }
  console.table(row);
  const top = (k: string) => Object.entries(row).sort((a, b) => b[1][k] - a[1][k])[0][0];
  check(
    "jiu-jitsu prende",
    row.jiujitsu.preso > 0.9 &&
      FIGHT_STYLE_IDS.every((f) => f === "jiujitsu" || row[f].preso === 0),
  );
  check("wrestling é quem mais derruba", top("cai") === "wrestling", pct(row.wrestling.cai, 1));
  check(
    "kung fu acerta em sequência",
    row.kungfu.toques > 1.8 && top("toques") === "kungfu",
    `${row.kungfu.toques} toques`,
  );
  check("muay thai deixa lento", row.muaythai.lento > 0.9 && row.boxe.lento === 0);
  check("sumô é quem mais joga longe", top("empurra") === "sumo", `${row.sumo.empurra} m`);
  check(
    "boxe atordoa sem derrubar",
    row.boxe.parado > row.karate.parado && row.boxe.cai < 0.5,
    `${row.boxe.parado} s parado`,
  );
  check(
    "capoeira acerta todos em volta",
    row.capoeira.varios === 3 &&
      FIGHT_STYLE_IDS.every((f) => f === "capoeira" || row[f].varios <= 1),
  );
  check(
    "taekwondo tem o maior alcance sem avançar o corpo",
    row.taekwondo.alcance > row.boxe.alcance + 0.6,
    `${row.taekwondo.alcance} m x boxe ${row.boxe.alcance} m`,
  );
  let crit = 0,
    back = 0,
    none = 0,
    sumoFall = 0,
    tkdFall = 0;
  for (let i = 1; i <= N; i++) {
    let s = scene({ 5: [0, 0, "karate"], 16: [0.95, 0, "boxe"] }, i);
    hit(s, 5);
    if (run(s, 0.5).some((e) => e.type === "hit" && e.heavy)) crit++;
    s = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "judo"] }, i);
    hit(s, 16); // judoca preparando
    hit(s, 5); // boxeador é mais rápido e bate primeiro
    run(s, 0.4);
    if (s.players[5].action === "down" && s.players[16].health === 1) back++;
    s = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "karate"] }, i);
    hit(s, 16);
    hit(s, 5);
    run(s, 0.12);
    if (s.players[16].health < 1) none++;
    for (const f of ["sumo", "taekwondo"] as const) {
      s = scene({ 5: [0, 0, "judo"], 16: [0.95, 0, f] }, i);
      hit(s, 5);
      if (has(run(s, 0.5), "down")) f === "sumo" ? sumoFall++ : tkdFall++;
    }
  }
  check("karatê às vezes sai perfeito", crit > N * 0.12 && crit < N * 0.5, pct(crit, N));
  check(
    "judô devolve o golpe recebido na preparação",
    back > N * 0.9 && none > N * 0.9,
    `${pct(back, N)} projetam; outra arte leva em ${pct(none, N)}`,
  );
  check("sumô quase não cai", sumoFall < tkdFall * 0.6, `${pct(sumoFall, N)} x ${pct(tkdFall, N)}`);

  let s = scene({ 5: [0, 0, "taekwondo"], 16: [2.6, 0, "boxe"] }, 1);
  hit(s, 5);
  const miss = run(s, 0.5);
  check(
    "golpe no vazio erra e deixa exposto",
    !has(miss, "hit") &&
      s.players[5].actionDur >
        FIGHT_STYLES.taekwondo.windup + FIGHT_STYLES.taekwondo.recovery + 0.2,
  );
  s = scene({ 5: [0, 0, "boxe"], 6: [0.9, 0, "boxe"] }, 1);
  hit(s, 5);
  check("companheiro nunca leva golpe", !has(run(s, 0.6), "hit") && s.players[6].health === 1);
  s = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "boxe"] }, 1);
  gainBall(s, getCtx(s), s.players[16], false);
  hit(s, 5);
  run(s, 0.25);
  check("quem leva larga a bola", s.ball.owner !== 16 && s.players[16].health < 1);
  s = scene({ 0: [-45, 0, "boxe"], 20: [-44.1, 0, "boxe"] }, 1);
  hit(s, 0);
  check("goleiro também luta", has(run(s, 0.4), "hit"));
  const fast = (h: number) => {
    const q = scene({ 9: [-20, 0] }, 1, { human: [true, false] });
    q.players[9].health = h;
    run(
      q,
      3,
      () => false,
      () => IN({ moveX: 1, sprint: true }),
    );
    return q.players[9].vel.x;
  };
  const v1 = fast(1),
    v0 = fast(0.05);
  check(
    "machucado corre até 25% menos",
    v0 < v1 * 0.82 && v0 > v1 * 0.74,
    `${v1.toFixed(1)} x ${v0.toFixed(1)} m/s`,
  );
  const teams = structuredClone(TEAMS);
  teams[0].players[9].injured = true;
  const inj = createMatch(base(1, { teams: [teams[0], teams[1]] })),
    name = teams[0].players[9].name;
  const jp = inj.players.find((p) => p.def.name === name)!;
  check(
    "lesionado escalado joga a 50%",
    jp.def.attrs.chute === Math.round(TEAMS[0].players[9].attrs.chute / 2),
  );
}

function rules(): void {
  console.log("\n== Faltas certas e golpe leve");
  let s = scene({ 0: [-45, 0, "boxe"], 20: [-44, 0, "boxe"] }, 1);
  gainBall(s, getCtx(s), s.players[0], true);
  hit(s, 20);
  let e = run(s, 0.4, (x) => has(x, "foul"));
  check(
    "bater no goleiro com a bola nas mãos é falta",
    has(e, "foul") && s.phase === "freeKick" && s.setPiece?.team === 0,
  );
  s = scene({ 5: [-45, 5, "boxe"], 20: [-44.1, 5, "boxe"], 3: [-30, 0] }, 1);
  s.players[20].action = "down";
  s.players[20].actionTime = 0;
  s.players[20].actionDur = 2;
  hit(s, 5);
  e = run(s, 0.4, (x) => has(x, "foul"));
  check(
    "bater em caído na própria área é pênalti",
    has(e, "foul") && s.phase === "penalty" && s.setPiece?.team === 1,
  );
  let fouls = 0;
  for (const st of FIGHT_STYLE_IDS)
    for (let i = 1; i <= 10; i++) {
      const q = scene({ 5: [0, 0, st], 16: [0.95, 0, "boxe"] }, i);
      q.referee!.pos = { x: 0.5, y: 0, z: 6 };
      q.referee!.facing = -Math.PI / 2;
      hit(q, 5, 1);
      if (has(run(q, 0.8), "foul")) fouls++;
    }
  check("golpe leve em rival de pé nunca é falta, nem na cara do juiz", fouls === 0);
}

/** abre um duelo direto; ai = quem é dirigido pela IA mesmo com humano na partida. */
function duel(s: MatchState, a = 5, b = 16, ai: [boolean, boolean] = [false, true]): void {
  const c = getCtx(s);
  startDuel(s, c, s.players[a], s.players[b]);
  if (c.duel) for (const t of [0, 1] as const) if (ai[t]) c.duel.d.sides[t].human = false;
}
const H = { human: [true, false] as [boolean, boolean] };

function duels(): void {
  console.log("\n== Raiva, chamado, duelo");
  let s = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "boxe"] }, 1);
  getCtx(s).duelCd = 0;
  let called = 0,
    n = 0;
  for (; n < 6 && !called; n++) {
    s.players[5].pos = { x: 0, y: 0, z: 0 };
    s.players[16].pos = { x: 0.95, y: 0, z: 0 };
    s.players[5].action = s.players[16].action = "idle";
    s.players[5].facing = 0;
    s.players[16].health = 1;
    hit(s, 5);
    if (
      has(
        run(s, 0.8, (x) => has(x, "challenge")),
        "challenge",
      )
    )
      called = n + 1;
  }
  check("três acertos seguidos abrem um chamado", called === 3, `no ${called}º`);

  const callScene = (seed: number, extra: Partial<MatchConfig> = H) => {
    const q = scene({ 5: [0, 0, "boxe"], 16: [3, 0, "boxe"] }, seed, extra);
    getCtx(q).duelCd = 0;
    return q;
  };
  s = callScene(1);
  gainBall(s, getCtx(s), s.players[5], false);
  call(s, getCtx(s), s.players[16], s.players[5]);
  let moved = 0;
  const x0 = s.clock;
  let e = run(
    s,
    4,
    (x) => {
      moved = s.clock - x0;
      return has(x, "challengeRefuse");
    },
    () => EMPTY_INPUT,
  );
  check(
    "chamado corre 3 s com o jogo andando; sem resposta foge",
    has(e, "challengeRefuse") && Math.abs(moved / 11.25 - 3) < 0.1 && !has(e, "duelStart"),
    `${(moved / 11.25).toFixed(2)} s, cd ${getCtx(s).duelCd.toFixed(1)}, ${e.map((x) => x.type).join()}`,
  );
  check(
    "fugir do chamado: solta a bola, sem dano nem lesão",
    s.ball.owner !== 5 && s.players[5].health === 1 && !s.players[5].injury,
  );
  check(
    "intervalo mínimo entre chamados",
    !call(s, getCtx(s), s.players[16], s.players[5]) && getCtx(s).duelCd > 10,
  );
  s = callScene(1);
  call(s, getCtx(s), s.players[16], s.players[5]);
  e = run(
    s,
    2,
    (x) => has(x, "duelStart"),
    (i) => IN({ accept: i === 10 }),
  );
  check(
    "aceitar abre o duelo e para o jogo",
    s.phase === "duel" && s.duel !== null && has(e, "challengeAccept") && s.controlled[0] === 5,
  );
  s = callScene(1);
  call(s, getCtx(s), s.players[16], s.players[5]);
  e = run(
    s,
    2,
    (x) => has(x, "challengeRefuse"),
    (i) => IN({ flee: i === 10 }),
  );
  check("botão de fugir recusa o chamado", has(e, "challengeRefuse") && s.challenge === null);
  let yes = 0,
    no = 0;
  for (let i = 1; i <= 40; i++) {
    const q = callScene(i);
    q.players[16].health = i % 2 ? 1 : 0.15;
    q.players[5].health = i % 2 ? 0.6 : 1;
    call(q, getCtx(q), q.players[5], q.players[16]);
    if (
      has(
        run(
          q,
          4,
          (x) => has(x, "duelStart") || has(x, "challengeRefuse"),
          () => EMPTY_INPUT,
        ),
        "duelStart",
      )
    )
      i % 2 ? yes++ : no++;
  }
  check(
    "rival da IA aceita quando está bem e foge quando vai apanhar",
    yes > no + 4,
    `inteiro aceita ${yes}/20, machucado ${no}/20`,
  );

  // roda e relógio
  s = createMatch(base(4, H));
  run(
    s,
    8,
    () => s.phase === "play" && s.t > 5,
    () => EMPTY_INPUT,
  );
  s.phase = "play";
  s.setPiece = null;
  s.players[5].pos = { x: 0, y: 0, z: 0 };
  s.players[16].pos = { x: 1.5, y: 0, z: 0 };
  duel(s, 5, 16);
  const clock = s.clock;
  let jump = 0,
    prev = s.players.map((p) => ({ ...p.pos })),
    pb = { ...s.ball.pos },
    bj = 0;
  e = run(
    s,
    30,
    () => {
      for (const p of s.players)
        jump = Math.max(jump, Math.hypot(p.pos.x - prev[p.id].x, p.pos.z - prev[p.id].z));
      bj = Math.max(bj, Math.hypot(s.ball.pos.x - pb.x, s.ball.pos.z - pb.z));
      prev = s.players.map((p) => ({ ...p.pos }));
      pb = { ...s.ball.pos };
      return s.phase !== "duel" || (s.duel?.stage === "fight" && s.duel.t > 2);
    },
    () => EMPTY_INPUT,
  );
  const c0 = s.duel!.center;
  const ring = Math.min(
    ...s.players
      .filter((p) => p.id !== 5 && p.id !== 16)
      .map((p) => Math.hypot(p.pos.x - c0.x, p.pos.z - c0.z)),
  );
  check(
    "relógio parado e roda aberta sem teleporte",
    s.clock === clock && ring > 4 && jump < 0.4,
    `roda ${ring.toFixed(1)} m, maior passo ${jump.toFixed(2)} m`,
  );
  e = run(
    s,
    80,
    () => s.phase !== "duel",
    () => EMPTY_INPUT,
  );
  check(
    "duelo sempre termina e o jogo volta",
    (s.phase as string) === "play" && has(e, "duelEnd") && bj < 0.6,
  );

  console.log("\n== Pedra, papel e tesoura");
  // roteiros fixos dos dois lados, dois humanos
  const two = { human: [true, true] as [boolean, boolean] };
  const tap = (k: "passDown" | "shootDown", every: number) => (i: number) =>
    IN({ [k]: i % every < 3 });
  const guard = () => IN({ sprint: true });
  const versus = (a: (i: number) => HumanInput, b: (i: number) => HumanInput) => {
    let da = 0,
      db = 0;
    for (let i = 1; i <= 12; i++) {
      const q = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, i, two);
      duel(q, 5, 16, [false, false]);
      run(q, 9, () => q.phase !== "duel" || q.duel?.stage === "outro", a, b);
      da += (1 - q.players[5].health) / 12;
      db += (1 - q.players[16].health) / 12;
    }
    return [da, db];
  };
  const qh = versus(tap("passDown", 30), tap("shootDown", 62)),
    hb = versus(tap("shootDown", 70), guard),
    qb = versus(tap("passDown", 30), guard);
  check(
    "rápido ganha do forte",
    qh[1] > qh[0] * 1.5,
    `leva ${qh[0].toFixed(2)}, dá ${qh[1].toFixed(2)}`,
  );
  check("forte quebra a defesa", hb[1] > 0.3, `dano ${hb[1].toFixed(2)}`);
  check("defesa segura o rápido", qb[1] < 0.12, `dano ${qb[1].toFixed(2)}`);
  s = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, 1, two);
  duel(s, 5, 16, [false, false]);
  let low = 1;
  run(
    s,
    7,
    () => {
      if (s.duel) low = Math.min(low, s.duel.sides[0].wind);
      return s.phase !== "duel";
    },
    tap("passDown", 6),
    guard,
  );
  check("apertar sem parar acaba com o fôlego", low < 0.12, `mínimo ${low.toFixed(2)}`);

  console.log("\n== Fuga, nocaute, lesão");
  s = scene({ 5: [0, 0], 16: [1.3, 0] }, 1, H);
  duel(s);
  s.players[16].health = 0.9;
  e = run(
    s,
    15,
    (x) => has(x, "duelEnd"),
    (i) => IN({ flee: i > 95 }),
  );
  const ending = s.duel?.ending;
  run(
    s,
    5,
    () => s.phase !== "duel",
    () => EMPTY_INPUT,
  );
  check(
    "humano que foge: sem lesão e a bola fica com o rival",
    ending === "flee" &&
      has(e, "flee") &&
      !s.players[5].injury &&
      s.players[5].outTime === 0 &&
      getCtx(s).poss === 1,
  );
  let inj = { leve: 0, moderada: 0, grave: 0 },
    kos = 0,
    amb = 0,
    back = 0,
    quitInj = 0;
  for (let i = 1; i <= 150; i++) {
    const q = createMatch(base(i, H));
    q.phase = "play";
    q.setPiece = null;
    q.players[5].pos = { x: 0, y: 0, z: 0 };
    q.players[16].pos = { x: 1.3, y: 0, z: 0 };
    duel(q);
    q.players[5].health = 0.45;
    const ev = run(
      q,
      70,
      (x) => has(x, "duelEnd"),
      (k) => IN({ flee: i > 120 && k > 95 }),
    );
    const g = ev.find((x) => x.type === "injury");
    if (has(ev, "ko")) {
      kos++;
      if (g?.injury) inj = { ...inj, [g.injury]: inj[g.injury] + 1 };
      if (has(ev, "ambulance")) amb++;
    } else if (g) quitInj++;
    if (g?.injury === "grave" && back < 1) {
      let maca = false;
      run(
        q,
        22,
        () => {
          maca ||= q.players[5].action === "stretcher";
          return q.players[5].sentOff;
        },
        () => EMPTY_INPUT,
      );
      if (maca && q.players[5].sentOff && q.players[5].outTime === Infinity) back++;
    }
  }
  check(
    "nocaute no duelo pode lesionar, em três graus",
    inj.leve > 5 &&
      inj.moderada > 2 &&
      inj.grave > 0 &&
      inj.leve + inj.moderada + inj.grave < kos * 0.8,
    `${kos} nocautes: ${JSON.stringify(inj)}`,
  );
  check("lesão grave chama ambulância, sai de maca e não volta", amb === inj.grave && back === 1);
  check("sem nocaute não há lesão", quitInj === 0);

  s = createMatch(base(7));
  run(s, 6);
  const c = getCtx(s),
    p = s.players[7];
  knockOut(s, c, p, 1);
  const first = p.outTime;
  let onFloor = 0;
  run(s, 40, () => {
    if (p.outTime > 0) onFloor += DT;
    return p.outTime === 0;
  });
  check(
    "nocaute: maca, fora 20 s ou mais, volta pela lateral com 35%",
    first === 20 &&
      onFloor >= 19.5 &&
      Math.abs(p.health - 0.35) < 0.06 &&
      Math.abs(p.pos.z) > PITCH.halfWidth,
    `${onFloor.toFixed(1)} s`,
  );
  const slots = s.players
    .filter((q) => q.team === 0 && q.index > 0)
    .map((q) => q.slot.x)
    .sort((a, b) => a - b);
  const back4 = slots.slice(0, 4).join();
  const def = s.players.find((q) => q.team === 0 && q.role === "ZAG")!;
  def.knockouts = 1;
  knockOut(s, c, def, 1);
  const left = s.players
    .filter((q) => q.team === 0 && q.index > 0 && q.outTime !== Infinity)
    .map((q) => q.slot.x)
    .sort((a, b) => a - b);
  check(
    "segundo nocaute não volta e o time cobre a vaga",
    def.outTime === Infinity && left.slice(0, 4).join() === back4,
  );
  run(s, 25);
  check("quem não volta sai do campo", def.sentOff);
  for (const q of s.players)
    if (q.team === 0 && q.index > 0 && q.id !== def.id) {
      q.knockouts = 1;
      q.outTime = 0;
      knockOut(s, c, q, 1, "grave");
    }
  const stay = s.players.filter((q) => q.team === 0 && !q.sentOff && q.outTime !== Infinity).length;
  check("nunca menos de 7 por time", stay === MIN_PLAYERS, `${stay}`);
  run(s, 25);
  check(
    "com o time quase todo no chão o jogo não trava",
    s.t > 20 &&
      s.players.filter((q) => q.team === 0 && !q.sentOff && q.outTime === 0).length === MIN_PLAYERS,
  );
  const gk = s.players[11];
  gk.knockouts = 3;
  knockOut(s, c, gk, 0, "grave");
  const bola = gk.outTime;
  run(s, 14);
  check("goleiro nocauteado sempre volta", bola < 15 && gk.outTime === 0 && !gk.sentOff);
}

/** luta razoável: defende quando o rival prepara, forte contra guarda, rápido no resto. */
function smart(s: MatchState): HumanInput {
  const d = s.duel,
    i = { ...EMPTY_INPUT };
  if (!d || d.stage !== "fight") return i;
  const me = d.sides[0],
    op = d.sides[1],
    a = s.players[me.player],
    b = s.players[op.player];
  const dx = b.pos.x - a.pos.x,
    dz = b.pos.z - a.pos.z,
    l = Math.hypot(dx, dz) || 1;
  if (l > 1.2) {
    i.moveX = dx / l;
    i.moveZ = dz / l;
  }
  const pulse = Math.floor(s.t / DT) % 8 < 4;
  if (me.move === "quick" || me.move === "heavy" || me.move === "special") return i; // não cancela o próprio golpe
  if (me.special >= 1) i.throughDown = pulse;
  else if (op.move === "quick" && op.moveTime < 0.2) i.sprint = true;
  else if (op.move === "block" || (me.wind > 0.5 && Math.floor(s.t) % 3 === 0)) i.shootDown = pulse;
  else if (me.wind > 0.25) i.passDown = pulse;
  else i.sprint = true;
  return i;
}

function humans(): void {
  console.log("\n== Humanos");
  let won = 0,
    fled = 0;
  for (let i = 1; i <= 20; i++) {
    const s = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, i, H);
    duel(s);
    let w: number | null = null;
    for (let k = 0; k < 70 / DT && s.phase === "duel"; k++) {
      stepMatch(s, [smart(s), null]);
      if (s.duel?.stage === "outro") w = s.duel.winner;
    }
    if (w === 0) won++;
    const q = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, i, H);
    duel(q);
    run(
      q,
      24,
      () => q.duel?.stage === "outro",
      () => IN({ flee: true }),
    );
    if (q.duel?.ending === "flee" && q.duel.winner === 1 && !q.players[5].injury) fled++;
  }
  check("humano roteirizado que luta bem vence a maioria", won >= 11, `${won}/20 no normal`);
  check("humano roteirizado que foge consegue fugir", fled >= 14, `${fled}/20`);

  // modo luta: comandos sem conduzir ninguém
  const F = { ...H, humanMode: "fight" as const };
  let hits = 0,
    calls = 0;
  for (let i = 1; i <= 20; i++) {
    const s = createMatch(base(i, F));
    run(
      s,
      14,
      () => s.phase === "play" && s.t > 9,
      () => EMPTY_INPUT,
    );
    getCtx(s).duelCd = 0;
    const me = s.controlled[0]!;
    const e = run(
      s,
      5,
      (x) => x.some((q) => q.type === "strike" && q.player === me),
      (k) => IN({ strike: k % 60 === 0 }),
    );
    if (e.some((q) => q.type === "strike" && q.player === me)) hits++;
    const e2 = run(
      s,
      6,
      (x) => x.some((q) => q.type === "challenge" && q.team === 0),
      (k) => IN({ challenge: k % 60 === 0 }),
    );
    if (e2.some((q) => q.type === "challenge" && q.team === 0)) calls++;
  }
  check("modo luta: bater leva o lutador até o rival e golpeia", hits >= 15, `${hits}/20 em 5 s`);
  check("modo luta: chamar abre o chamado", calls >= 14, `${calls}/20 em 6 s`);
  {
    const s = createMatch(base(3, F));
    run(
      s,
      12,
      () => false,
      () => EMPTY_INPUT,
    );
    const ids = new Set<number | null>([s.controlled[0]]);
    let own = 0,
      tgt = 0;
    for (let k = 0; k < 4; k++) {
      stepMatch(s, [IN({ switchPlayer: true }), null]);
      ids.add(s.controlled[0]);
      if (s.ball.owner !== s.controlled[0]) own++;
      if (s.fightTarget?.[0] != null && s.players[s.fightTarget[0]].team === 1) tgt++;
    }
    check(
      "modo luta: troca de lutador e marca rival sem precisar da bola",
      ids.size >= 4 && tgt === 4 && own > 0,
      `${ids.size} lutadores`,
    );
  }
  const same: string[] = [];
  let pas = 0,
    duelsN = 0,
    accepts = 0;
  for (const seed of [1, 2, 3]) {
    const s = createMatch(base(seed, F));
    const e = run(
      s,
      700,
      () => s.phase === "fullTime",
      () => EMPTY_INPUT,
    );
    if (s.phase !== "fullTime") fails.push("partida em modo luta sem entrada não terminou");
    pas += s.stats[0].passesOk;
    accepts += e.filter((x) => x.type === "challengeAccept" && x.team === 0).length;
    duelsN += e.filter((x) => x.type === "duelStart").length;
    same.push(s.score.join("x"));
  }
  check(
    "modo luta sem nenhuma entrada: a IA joga o time até o fim",
    pas > 120 && accepts === 0,
    `${same.join(", ")}; ${pas} passes certos, ${duelsN} duelos`,
  );
  {
    // dois humanos apertando ao acaso, nos dois modos
    let end = 0,
      d = 0;
    for (const mode of ["fight", "full"] as const)
      for (const seed of [1, 2, 3]) {
        const s = createMatch(base(seed, { human: [true, true], humanMode: mode, halfMinutes: 2 }));
        let r = seed * 7919;
        const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
        const cur = [IN({}), IN({})];
        for (let k = 0; k < 700 / DT && s.phase !== "fullTime"; k++) {
          for (const q of cur) {
            q.skill = rnd() < 0.01;
            q.switchPlayer = rnd() < 0.01;
            q.strike = rnd() < 0.02;
            q.challenge = rnd() < 0.01;
            q.accept = rnd() < 0.01;
            if (rnd() < 0.01) q.flee = rnd() < 0.2;
            if (rnd() < 0.03) {
              const a = rnd() * 6.283;
              q.moveX = Math.cos(a);
              q.moveZ = Math.sin(a);
              q.sprint = rnd() < 0.4;
            }
            for (const b of ["pass", "lob", "through", "shoot"] as const) {
              const was = q[`${b}Down`],
                now = was ? rnd() > 0.06 : rnd() < 0.02;
              q[`${b}Down`] = now;
              q[`${b}Up`] = was && !now;
            }
          }
          stepMatch(s, [cur[0], cur[1]]);
          const bad = invariants(s);
          if (bad) {
            fails.push(`dois humanos ${mode} ${seed}: ${bad}`);
            break;
          }
          d += drainEvents(s).filter((x) => x.type === "duelStart").length;
        }
        if (s.phase === "fullTime") end++;
      }
    check(
      "dois humanos ao acaso, nos dois modos, até o fim",
      end === 6 && d > 2,
      `${end}/6, ${d} duelos`,
    );
  }
}

const wounded = (z: Partial<Record<BodyZone, number>>) => ({ ...noWounds(), ...z });
const LEGS = { legL: 1, legR: 1 },
  ARMS = { armL: 1, armR: 1 };

function bodies(): void {
  console.log("\n== Machucados por parte do corpo");
  // distribuição real: golpes em campo e pancadas de duelo
  const field: Record<string, Record<string, string>> = {},
    inDuel: Record<string, Record<string, string>> = {};
  const share: Record<string, Record<string, number>> = {};
  let noZone = 0,
    badBlock = 0,
    blocks = 0;
  const grp = (z: string) =>
    z.startsWith("arm")
      ? "braço"
      : z.startsWith("leg")
        ? "perna"
        : z === "face"
          ? "cara"
          : "tronco";
  const show = (n: Record<string, number>) => {
    const sum = Object.values(n).reduce((a, b) => a + b, 0) || 1;
    return Object.fromEntries(
      ["cara", "braço", "tronco", "perna"].map((k) => [k, pct(n[k] ?? 0, sum)]),
    );
  };
  for (const st of FIGHT_STYLE_IDS) {
    const n: Record<string, number> = {},
      d: Record<string, number> = {};
    for (let i = 1; i <= 150; i++) {
      const s = scene({ 5: [0, 0, st], 16: [0.95, 0, "boxe"] }, i);
      hit(s, 5);
      for (const e of run(s, 0.5))
        if (e.type === "hit") {
          if (!e.zone) noZone++;
          else n[grp(e.zone)] = (n[grp(e.zone)] ?? 0) + 1;
        }
    }
    for (let i = 1; i <= 25; i++) {
      const s = scene({ 5: [0, 0, st], 16: [1.4, 0, "boxe"] }, i, H);
      duel(s, 5, 16, [true, true]);
      for (const e of run(s, 70, () => s.duel?.stage === "outro")) {
        if (["hit", "block", "ko", "injury"].includes(e.type) && !e.zone) noZone++;
        if (e.type === "hit" && e.player === 5) d[grp(e.zone!)] = (d[grp(e.zone!)] ?? 0) + 1;
        if (e.type === "block") {
          blocks++;
          if (!e.zone?.startsWith("arm")) badBlock++;
        }
      }
    }
    field[st] = show(n);
    inDuel[st] = show(d);
    share[st] = Object.fromEntries(
      Object.entries(n).map(([k, v]) => [k, v / Object.values(n).reduce((a, b) => a + b, 0)]),
    );
  }
  console.log("em campo:");
  console.table(field);
  console.log("no duelo:");
  console.table(inDuel);
  check(
    "muay thai pega perna, boxe pega cara, jiu-jitsu pega braço",
    share.muaythai.perna > 0.8 && share.boxe.cara > 0.65 && share.jiujitsu["braço"] > 0.55,
  );
  check("defender com o braço machuca o braço", blocks > 50 && badBlock === 0, `${blocks} defesas`);
  check("toda pancada, defesa, nocaute e lesão diz a parte", noZone === 0);

  // cada parte e só ela, medido no jogo
  const sprint = (w: Partial<Record<BodyZone, number>>, h = 1) => {
    const s = scene({ 9: [-20, 0] }, 1, { human: [true, false] });
    s.players[9].wounds = wounded(w);
    s.players[9].health = h;
    run(
      s,
      3,
      () => false,
      () => IN({ moveX: 1, sprint: true }),
    );
    return s.players[9].vel.x;
  };
  const v0 = sprint({}),
    vl = sprint(LEGS),
    v1 = sprint({ legL: 1 }),
    vmin = sprint(LEGS, 0.001),
    vf = sprint({ face: 1, ...ARMS });
  check(
    "perna: corre menos, e uma só já faz mancar",
    vl < v0 * 0.75 && v1 < v0 * 0.85 && v1 > vl && Math.abs(vf - v0) < 1e-9,
    `${v0.toFixed(1)}; uma ${v1.toFixed(1)}; duas ${vl.toFixed(1)} m/s`,
  );
  check(
    "teto de 35% somado à vida",
    vmin >= v0 * WOUND_FLOOR * 0.99 && vmin < v0 * 0.68,
    `pior caso ${pct(vmin, v0)} da corrida`,
  );
  const spread = (w: Partial<Record<BodyZone, number>>, type: "short" | "shot", h = 1) => {
    let sum = 0;
    const N = 200;
    for (let i = 1; i <= N; i++) {
      const s = scene({ 9: [20, 0] }, i);
      s.players[9].wounds = wounded(w);
      s.players[9].health = h;
      s.ball.pos = { x: 20.5, y: 0.11, z: 0 };
      gainBall(s, getCtx(s), s.players[9], false);
      performKick(s, getCtx(s), s.players[9], { type, dirX: 1, dirZ: 0, power: 0.5 }, null);
      sum += Math.atan2(s.ball.vel.z, s.ball.vel.x) ** 2;
    }
    return Math.sqrt(sum / N);
  };
  const p0 = spread({}, "short"),
    p1 = spread({ face: 1 }, "short"),
    s0 = spread({}, "shot"),
    s1 = spread({ face: 1 }, "shot"),
    sw = spread({ face: 1 }, "shot", 0.001),
    sl = spread(LEGS, "shot");
  check(
    "cara: passe e chute menos precisos",
    p1 > p0 * 1.2 && s1 > s0 * 1.1 && Math.abs(sl - s0) < 1e-9,
    `erro do passe x${(p1 / p0).toFixed(2)}, do chute x${(s1 / s0).toFixed(2)}`,
  );
  check(
    "cara: teto na pontaria",
    sw <= s0 / WOUND_FLOOR + 1e-6,
    `pior caso x${(sw / s0).toFixed(2)}, limite x${(1 / WOUND_FLOOR).toFixed(2)}`,
  );
  const punch = (w: Partial<Record<BodyZone, number>>) => {
    const s = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "boxe"] }, 3);
    s.players[5].wounds = wounded(w);
    hit(s, 5);
    run(s, 0.3);
    return 1 - s.players[16].health;
  };
  const wins = (w: Partial<Record<BodyZone, number>>) => {
    let n = 0;
    for (let i = 1; i <= 500; i++) {
      const s = scene({ 14: [1.7, 0], 9: [0, 0] }, i);
      s.ball.pos = { x: 0.6, y: 0.11, z: 0 };
      s.players[14].wounds = wounded(w);
      gainBall(s, getCtx(s), s.players[9], false);
      startTackle(s, getCtx(s), s.players[14], "stand");
      if (has(run(s, 0.4), "tackle")) n++;
    }
    return n;
  };
  const b0 = punch({}),
    b1 = punch(ARMS),
    w0 = wins({}),
    w1 = wins(ARMS);
  check("braço: golpe mais fraco", Math.abs(b1 / b0 - WOUND_FLOOR) < 0.02, pct(b1, b0));
  check("braço: defende pior", w1 < w0 * 0.8 && w1 > w0 * 0.5, `desarmes ${w0} -> ${w1} em 500`);
  const guarded = (w: Partial<Record<BodyZone, number>>) => {
    const s = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, 1, { human: [true, true] });
    duel(s, 5, 16, [false, false]);
    s.players[16].wounds = wounded(w);
    run(
      s,
      6,
      (e) => has(e, "block"),
      (i) => IN({ shootDown: i % 70 < 3 }),
      () => IN({ sprint: true }),
    );
    return 1 - s.players[16].health;
  };
  const g0 = guarded({}),
    g1 = guarded(ARMS);
  check("braço: a guarda segura menos", g0 > 0 && g1 > g0 * 1.3, `passa x${(g1 / g0).toFixed(2)}`);
  const breath = (w: Partial<Record<BodyZone, number>>) => {
    const s = scene({ 9: [0, 0] }, 1, { human: [true, false] });
    s.players[9].wounds = wounded(w);
    s.players[9].stamina = 0.2;
    run(
      s,
      4,
      () => false,
      () => EMPTY_INPUT,
    );
    return s.players[9].stamina - 0.2;
  };
  const r0 = breath({}),
    r1 = breath({ body: 1 });
  check(
    "tronco: fôlego recupera mais devagar",
    Math.abs(r1 / r0 - WOUND_FLOOR) < 0.03,
    pct(r1, r0),
  );
  const jump = (w: Partial<Record<BodyZone, number>>) => {
    const s = scene({ 9: [0, 0] }, 1);
    s.players[9].wounds = wounded(w);
    let top = 0;
    for (let y = 1; y < 3; y += 0.01) {
      s.ball.pos = { x: 0.3, y, z: 0 };
      if (canReach(s, s.players[9])) top = y;
    }
    return top;
  };
  check(
    "perna: pula menos",
    jump(LEGS) < jump({}) - 0.2 && jump(LEGS) > 1.82,
    `alcança ${jump({}).toFixed(2)} -> ${jump(LEGS).toFixed(2)} m`,
  );

  const team = structuredClone(TEAMS[0]);
  team.players[9].injured = true;
  const mk = (seed: number) =>
    createMatch(base(seed, { teams: [team, TEAMS[1]] })).players.filter((p) =>
      ZONES.some((z) => p.wounds![z] > 0),
    );
  const starts = Array.from({ length: 40 }, (_, i) => mk(i + 1));
  const zs = new Set(starts.map((q) => ZONES.find((z) => q[0].wounds![z] > 0)));
  team.players[9].injuredZone = "legR";
  check(
    "quem entra lesionado já começa com uma parte machucada",
    starts.every((q) => q.length === 1 && q[0].def.injured) &&
      zs.size >= 5 &&
      mk(1)[0].wounds!.legR >= 0.35 &&
      JSON.stringify(mk(7)) === JSON.stringify(mk(7)),
  );
}

/** par com níveis de luta a e b, atributos iguais entre si. */
function gapDuel(seed: number, a: number, b: number, cfg: Partial<MatchConfig> = H): MatchState {
  const s = scene({ 5: [0, 0, "boxe"], 16: [1.4, 0, "boxe"] }, seed, cfg);
  const lv = (n: number) => ({ golpe: n, resistencia: n, tecnica: n });
  s.players[5].def.fightAttrs = lv(a);
  s.players[16].def.fightAttrs = lv(b);
  for (const p of s.players)
    if (p.id !== 5 && p.id !== 16) {
      p.sentOff = false;
      p.pos.x = p.team ? 30 : -30;
      p.pos.z = (p.index - 5) * 4;
    }
  duel(s, 5, 16, [true, true]);
  return s;
}
function superior(): void {
  console.log("\n== K.O. de quem é muito superior");
  const s0 = gapDuel(1, 80, 60),
    a = s0.players[5],
    b = s0.players[16];
  check(
    "fightGap é a diferença das médias",
    Math.abs(fightGap(a, b) - 20) < 1e-9 && Math.abs(fightGap(b, a) + 20) < 1e-9,
  );
  const lv = (n: number) => {
    a.def.fightAttrs = { golpe: 60 + n, resistencia: 60 + n, tecnica: 60 + n };
    return directKoChance(a, b, false);
  };
  const clean = [0, SUPERIOR_GAP - 0.5, SUPERIOR_GAP, 25, 35].map(lv);
  b.wounds = wounded({ face: 1 });
  const hurt = lv(25);
  lv(39);
  const cap = directKoChance(a, b, true);
  check(
    "chance zero abaixo de 15, cresce com a diferença e os machucados, com teto",
    clean[0] === 0 &&
      clean[1] === 0 &&
      clean[2] > 0 &&
      clean[3] > clean[2] &&
      clean[4] > clean[3] &&
      hurt > clean[3] &&
      cap <= 0.35,
    clean.map((x) => x.toFixed(2)).join(" ") +
      `; ferido ${hurt.toFixed(2)}; teto ${cap.toFixed(2)}`,
  );
  const table: Record<string, Record<string, string>> = {};
  let early = 0,
    wrong = 0,
    back = 0,
    kosSup = 0,
    notGrave = 0,
    quickKo = 0;
  const direct: number[] = [];
  for (const g of [0, 10, 14, 15, 20, 30]) {
    let ko = 0,
      dir = 0,
      win = 0,
      out = 0;
    const N = 80;
    for (let i = 1; i <= N; i++) {
      const up = i % 2 === 0; // o superior ora é de um time, ora do outro
      const s = gapDuel(i * 31 + g, up ? 55 + g : 55, up ? 55 : 55 + g);
      const loser = s.players[up ? 16 : 5];
      let isDirect = false;
      const all: MatchEvent[] = [];
      for (let k = 0; k < 70 / DT && s.duel?.stage !== "outro"; k++) {
        const h = loser.health;
        stepMatch(s, [null, null]);
        const ev = drainEvents(s);
        all.push(...ev);
        if (loser.health <= 0 && h > 0.5) {
          // nenhum golpe normal destes níveis tira meia vida de uma vez
          isDirect = true;
          if (!ev.some((x) => x.type === "hit" && x.target === loser.id && x.heavy)) quickKo++;
        }
      }
      if (s.duel?.winner === (up ? 0 : 1)) win++;
      if (loser.outTime > 0) {
        ko++;
        if (isDirect) dir++;
        if (loser.outTime === Infinity) out++;
        if (g >= SUPERIOR_GAP) {
          kosSup++;
          if (loser.injury !== "grave" || loser.outTime !== Infinity || !has(all, "ambulance"))
            notGrave++;
          if (kosSup <= 10) {
            let maca = false;
            run(s, 25, () => {
              maca ||= loser.action === "stretcher";
              return loser.sentOff;
            });
            if (!maca || !loser.sentOff) back++;
          }
        }
      }
    }
    if (g < SUPERIOR_GAP) {
      early += dir;
      if (out > ko * 0.35) wrong++;
    }
    direct.push(dir);
    table[`diferença ${g}`] = {
      "superior vence": pct(win, N),
      nocauteia: pct(ko, N),
      "com mais de meia vida": pct(dir, N),
      "sai de vez": pct(out, N),
    };
  }
  console.table(table);
  check(
    "K.O. direto só com grande diferença, e mais comum quanto maior ela é",
    early === 0 && direct[5] > direct[3] && direct[5] > 0,
    direct.join(" "),
  );
  check("golpe rápido ou defendido nunca dá K.O. direto", quickKo === 0);
  check(
    "perder por K.O. para muito superior é sempre maca, sem volta",
    kosSup > 40 && notGrave === 0 && back === 0,
    `${kosSup} nocautes`,
  );
  check("luta equilibrada mantém a regra de antes", wrong === 0);
  // exceções: goleiro e mínimo de 7
  const s = gapDuel(3, 90, 40),
    c = getCtx(s);
  let left = 0;
  for (const p of s.players)
    if (p.team === 1 && p.index > 0 && p.id !== 16 && left++ < 4) p.outTime = Infinity;
  for (let i = 0; i < 25 / DT && s.duel?.stage !== "outro"; i++) {
    s.players[16].health = Math.min(s.players[16].health, 0.05);
    stepMatch(s, [null, null]);
  }
  const kept = s.players[16];
  const n7 = s.players.filter((p) => p.team === 1 && !p.sentOff && p.outTime !== Infinity).length;
  const q = gapDuel(3, 90, 40);
  knockOut(q, getCtx(q), q.players[11], 0, "grave");
  check(
    "mínimo de 7 e goleiro continuam valendo",
    n7 === MIN_PLAYERS &&
      kept.outTime > 0 &&
      kept.outTime < Infinity &&
      q.players[11].outTime < Infinity &&
      !!c,
    `${n7} em campo`,
  );
}

interface BodyGame {
  out: number;
  amb: number;
  visible: number;
  grave: number;
  bad: string[];
  min: number;
  goals: number;
  shots: number;
  duels: number;
  hash: string;
  early: number;
}
/** partida inteira acompanhando os corpos; boost = quanto o time 0 é superior na luta. */
function bodyGame(seed: number, boost: number): BodyGame {
  const teams = structuredClone([TEAMS[0], TEAMS[1]]) as [(typeof TEAMS)[0], (typeof TEAMS)[0]];
  for (const p of teams[0].players)
    for (const k of ["golpe", "resistencia", "tecnica"] as const)
      p.fightAttrs[k] = Math.min(99, p.fightAttrs[k] + boost);
  const s = createMatch(base(seed, { teams }));
  const r: BodyGame = {
    out: 0,
    amb: 0,
    visible: 0,
    grave: 0,
    bad: [],
    min: 11,
    goals: 0,
    shots: 0,
    duels: 0,
    hash: "",
    early: 0,
  };
  const prev = s.players.map((p) => ({ ...p.wounds! }));
  for (let k = 0; k < 720 / DT && s.phase !== "fullTime"; k++) {
    stepMatch(s, [null, null]);
    const inv = invariants(s);
    if (inv) {
      r.bad.push(inv);
      break;
    }
    for (const p of s.players)
      for (const z of ZONES) {
        const v = p.wounds![z];
        if (!(v >= prev[p.id][z] && v <= 1))
          r.bad.push(`machucado ${z} de ${p.id} caiu ou passou de 1`);
        prev[p.id][z] = v;
      }
    for (const t of [0, 1])
      r.min = Math.min(
        r.min,
        s.players.filter((p) => p.team === t && !p.sentOff && p.outTime !== Infinity).length,
      );
    for (const e of drainEvents(s)) {
      if (["hit", "block", "ko", "injury"].includes(e.type) && !e.zone)
        r.bad.push(`${e.type} sem parte`);
      if (e.type === "ambulance") r.amb++;
      if (e.type === "duelStart") r.duels++;
      if (e.type === "injury" && bodySummary(s.players[e.player!]).injuryZone !== e.zone)
        r.bad.push("parte da lesão diferente no resumo");
    }
  }
  if (s.phase !== "fullTime") r.bad.push("não terminou");
  const w = s.players.map((p) => Math.max(...ZONES.map((z) => p.wounds![z])));
  r.out = s.players.filter((p) => p.outTime === Infinity).length;
  r.visible = w.filter((x) => x >= 0.35).length;
  r.grave = w.filter((x) => x >= 0.7).length;
  r.goals = s.score[0] + s.score[1];
  r.shots = s.stats[0].shots + s.stats[1].shots;
  r.hash = JSON.stringify(s.players.map((p) => p.wounds));
  return r;
}

// ---------------------------------------------------------------- workers
interface DuelRow {
  a: FightStyle;
  b: FightStyle;
  w: number | null;
  end: string;
  t: number;
}
function duelBatch(jobs: [FightStyle, FightStyle, number][]): DuelRow[] {
  return jobs.map(([a, b, seed]) => {
    const s = scene({ 5: [0, 0, a], 16: [1.4, 0, b] }, seed, H);
    duel(s, 5, 16, [true, true]);
    for (let k = 0; k < 90 / DT && s.duel?.stage !== "outro"; k++) stepMatch(s, [null, null]);
    return { a, b, w: s.duel?.winner ?? null, end: s.duel?.ending ?? "?", t: s.duel?.t ?? 0 };
  });
}
interface Load {
  seeds: number[];
  jobs: [FightStyle, FightStyle, number][];
  bodies: [number, number][];
}
if (!isMainThread) {
  const d = (workerData as { luta: Load }).luta;
  parentPort!.postMessage({
    duels: duelBatch(d.jobs),
    games: d.seeds.map((q) => play(q, 4)),
    bodies: d.bodies.map(([seed, boost]) => ({ boost, seed, r: bodyGame(seed, boost) })),
  });
}

async function bulk(games: number, reps: number): Promise<void> {
  console.log(`\n== Equilíbrio das artes e ${games} partidas IA x IA`);
  const jobs: [FightStyle, FightStyle, number][] = [];
  FIGHT_STYLE_IDS.forEach((a, i) =>
    FIGHT_STYLE_IDS.forEach((b, j) => {
      if (i !== j)
        for (let r = 0; r < reps; r++) jobs.push([a, b, 1000 + i * 100 + j * 10 + r * 977]);
    }),
  );
  const rows: DuelRow[] = [],
    res: Result[] = [],
    crowd: { boost: number; seed: number; r: BodyGame }[] = [];
  const bodyJobs: [number, number][] = [];
  for (let i = 1; i <= (games > 10 ? 8 : 3); i++) bodyJobs.push([i, 0], [i, 20]);
  bodyJobs.push([1, 0]);
  await Promise.all(
    [0, 1, 2].map(
      (w) =>
        new Promise<void>((done, fail) => {
          const k = new Worker(new URL(import.meta.url), {
            workerData: {
              luta: {
                jobs: jobs.filter((_, i) => i % 3 === w),
                bodies: bodyJobs.filter((_, i) => i % 3 === w),
                seeds: Array.from({ length: games }, (_, i) => i + 1).filter((i) => i % 3 === w),
              },
            },
          });
          k.on("message", (m: { duels: DuelRow[]; games: Result[]; bodies: typeof crowd }) => {
            rows.push(...m.duels);
            res.push(...m.games);
            crowd.push(...m.bodies);
          });
          k.on("error", fail);
          k.on("exit", () => done());
        }),
    ),
  );
  const again = crowd.filter((x) => x.seed === 1 && x.boost === 0);
  check("mesma seed, mesmos machucados", again.length === 2 && again[0].r.hash === again[1].r.hash);
  const sum: Record<string, Record<string, string>> = {};
  for (const boost of [0, 20]) {
    const g = crowd.filter((x) => x.boost === boost).map((x) => x.r),
      m = (f: (r: BodyGame) => number) => (g.reduce((a, r) => a + f(r), 0) / g.length).toFixed(1);
    sum[boost ? "time 0 com +20 de luta" : "times iguais"] = {
      "saem de vez": m((r) => r.out),
      "de ambulância": m((r) => r.amb),
      "máximo numa partida": String(Math.max(...g.map((r) => r.out))),
      "marca visível": m((r) => r.visible),
      "marca grave": m((r) => r.grave),
      gols: m((r) => r.goals),
      chutes: m((r) => r.shots),
      duelos: m((r) => r.duels),
    };
  }
  console.table(sum);
  const badBody = crowd.flatMap((x) => x.r.bad);
  check(
    "machucado nunca some, toda pancada tem parte e a partida termina",
    badBody.length === 0,
    badBody.slice(0, 3).join("; "),
  );
  check(
    "nunca menos de 7, mesmo com um time muito superior",
    Math.min(...crowd.map((x) => x.r.min)) >= MIN_PLAYERS,
  );
  const rate: Record<string, number> = {};
  for (const st of FIGHT_STYLE_IDS) {
    let w = 0,
      n = 0;
    for (const r of rows)
      if (r.w !== null && (r.a === st || r.b === st)) {
        n++;
        if ((r.w === 0 ? r.a : r.b) === st) w++;
      }
    rate[st] = Math.round((w / (n || 1)) * 100);
  }
  console.log("vitórias em duelos decididos (%):", JSON.stringify(rate));
  const by = (e: string) => pct(rows.filter((r) => r.end === e).length, rows.length);
  console.log(
    `fins: nocaute ${by("ko")}, fuga ${by("flee")}, apagou ${by("submission")}, sem fim ${by("?")}; duração média ${(rows.reduce((a, r) => a + r.t, 0) / rows.length).toFixed(1)} s; lado 0 vence ${pct(rows.filter((r) => r.w === 0).length, rows.filter((r) => r.w !== null).length)}`,
  );
  check(
    "toda briga aceita acaba em nocaute ou fuga, sem limite de tempo",
    rows.every((r) => ["ko", "flee", "submission"].includes(r.end)),
    `mais longa ${Math.max(...rows.map((r) => r.t)).toFixed(0)} s`,
  );
  const vals = Object.values(rate);
  check(
    "nenhuma arte passa de 60% com atributos iguais",
    Math.max(...vals) <= 60 && Math.min(...vals) >= 38,
    `${Math.min(...vals)}% a ${Math.max(...vals)}%`,
  );
  const n = res.length,
    avg = (f: (r: Result) => number) => res.reduce((a, r) => a + f(r), 0) / n;
  const both = (k: keyof Result["stats"][0]) => avg((r) => r.stats[0][k] + r.stats[1][k]),
    ev = (k: string) => avg((r) => r.events[k] ?? 0);
  const m = {
    gols: both("goals"),
    chutes: both("shots"),
    "no alvo": both("shotsOnTarget"),
    "passes certos %": (both("passesOk") / both("passes")) * 100,
    golpes: both("strikes"),
    "golpes certos": both("strikesHit"),
    chamados: ev("challenge"),
    recusados: ev("challengeRefuse"),
    duelos: ev("duelStart"),
    nocautes: ev("ko"),
    lesoes: ev("injury"),
    faltas: both("fouls"),
    amarelos: both("yellows"),
    vermelhos: both("reds"),
    "juiz fingiu": ev("refIgnore"),
    "chutes de fogo": ev("fireShot"),
    escanteios: both("corners"),
    impedimentos: both("offsides"),
    "ms por partida": avg((r) => r.ms),
  };
  console.table(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.toFixed(1)])));
  console.log(
    "placares:",
    res.map((r) => r.score.join("x")).join(" "),
    "| duelos:",
    res.map((r) => r.events.duelStart ?? 0).join(" "),
  );
  const probs = res.flatMap((r) => r.problems.map((p) => `semente ${r.seed}: ${p}`));
  check(
    "todas terminam, sem NaN, sem travar",
    n === games && probs.length === 0,
    probs.slice(0, 4).join("; "),
  );
  check("média de 2 a 6 gols", m.gols >= 2 && m.gols <= 6, m.gols.toFixed(1));
  check("10 chutes ou mais em média", m.chutes >= 10, m.chutes.toFixed(1));
  check(
    "até 1 expulso por partida em média e no máximo 2 por time",
    m.vermelhos <= 1 && res.every((r) => r.stats[0].reds <= 2 && r.stats[1].reds <= 2),
    m.vermelhos.toFixed(2),
  );
  const in14 = res.filter(
    (r) => (r.events.duelStart ?? 0) >= 1 && (r.events.duelStart ?? 0) <= 4,
  ).length;
  check(
    "1 a 4 duelos por partida",
    in14 >= n * 0.9,
    `${in14}/${n} partidas, média ${m.duelos.toFixed(1)}`,
  );
}

function xp(): void {
  console.log("\n== Experiência");
  const s = createMatch(base(5));
  run(s, 700, () => s.phase === "fullTime");
  const f = s.players.map((p) => p.xpFootball),
    l = s.players.map((p) => p.xpFight);
  const best = s.scorers
    .filter((g) => !g.ownGoal)
    .every((g) => s.players[g.player].xpFootball >= 12);
  check(
    "partida soma experiência nos dois caminhos",
    f.filter((x) => x > 0).length >= 14 && l.some((x) => x > 0) && best,
    `futebol máx ${Math.max(...f)}, luta máx ${Math.max(...l)}`,
  );
  const w = scene({ 5: [0, 0], 16: [1.3, 0] }, 1, H);
  duel(w);
  w.players[16].health = 0.03;
  run(
    w,
    20,
    () => w.duel?.stage === "outro",
    () => smart(w),
  );
  const q = scene({ 5: [0, 0], 16: [1.3, 0] }, 1, H);
  duel(q);
  run(
    q,
    20,
    () => q.duel?.stage === "outro",
    () => IN({ flee: true }),
  );
  check(
    "vencer o duelo rende muito mais que fugir",
    w.duel?.winner === 0 && w.players[5].xpFight >= 15 && q.players[5].xpFight <= 3,
    `${w.players[5].xpFight} x ${q.players[5].xpFight}`,
  );
}

function round2(): void {
  console.log("\n== Três golpes, juiz, moral, agarrões, chute de fogo");
  check(
    "três golpes com nome próprio em cada uma das onze artes",
    FIGHT_STYLE_IDS.length === 11 &&
      new Set(FIGHT_STYLE_IDS.flatMap((f) => TECHNIQUES[f].map((x) => x.id))).size === 33,
  );
  // golpe em campo por força, com o juiz em três situações
  const look = (level: StrikeLevel, where: "perto" | "costas" | "longe", yellows = 0) => {
    const r = {
      dano: 0,
      cai: 0,
      falta: 0,
      amarelo: 0,
      vermelho: 0,
      aviso: 0,
      chamado: 0,
      barra: 0,
    };
    const N = 150;
    for (let i = 1; i <= N; i++) {
      const s = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "boxe"] }, i);
      for (const p of s.players) p.sentOff = false;
      for (const p of s.players)
        if (p.id !== 5 && p.id !== 16) p.pos = { x: -30 + p.id * 2, y: 0, z: 25 };
      s.players[5].yellows = yellows;
      getCtx(s).duelCd = 0;
      getCtx(s).lookUntil = 99;
      const R = s.referee!;
      R.look = "watch";
      R.pos = where === "longe" ? { x: -45, y: 0, z: 0 } : { x: 0.5, y: 0, z: 8 };
      R.facing = where === "costas" ? Math.PI / 2 : where === "perto" ? -Math.PI / 2 : 0;
      hit(s, 5, level);
      const e = run(s, 0.45);
      if ((s.phase as string) === "card") e.push(...run(s, 1));
      r.dano += (1 - s.players[16].health) / N;
      r.cai += +has(e, "down") / N;
      r.falta += +has(e, "foul") / N;
      r.amarelo += +has(e, "yellow") / N;
      r.vermelho += +has(e, "red") / N;
      r.aviso += +has(e, "refWarn") / N;
      r.chamado += +has(e, "challenge") / N;
      r.barra += s.fury!.bar[0] / N;
      if (e.some((x) => ["strike", "hit"].includes(x.type) && x.player === 5 && x.level !== level))
        fails.push("evento sem a força do golpe");
    }
    return r;
  };
  const T: Record<string, ReturnType<typeof look>> = {};
  for (const l of [1, 2, 3] as const)
    for (const w of ["perto", "costas", "longe"] as const) T[`${l} ${w}`] = look(l, w);
  console.table(
    Object.fromEntries(
      Object.entries(T).map(([k, v]) => [
        k,
        Object.fromEntries(Object.entries(v).map(([a, b]) => [a, b.toFixed(2)])),
      ]),
    ),
  );
  check(
    "leve machuca pouco, forte machuca mais",
    T["1 longe"].dano < T["2 longe"].dano * 0.6 && T["3 longe"].dano > T["2 longe"].dano * 1.4,
  );
  check("forte sempre derruba ou abre o chamado", T["3 longe"].cai + T["3 longe"].chamado > 0.97);
  check(
    "leve no máximo adverte",
    T["1 perto"].falta === 0 &&
      T["1 perto"].amarelo === 0 &&
      T["1 perto"].aviso > 0 &&
      T["1 perto"].aviso < 0.25,
  );
  check(
    "médio visto é falta, às vezes amarelo, nunca vermelho direto",
    T["2 perto"].falta > 0.3 &&
      T["2 perto"].amarelo > 0.03 &&
      T["2 perto"].amarelo < T["2 perto"].falta &&
      T["2 perto"].vermelho === 0,
  );
  check(
    "forte visto é amarelo ou vermelho",
    T["3 perto"].amarelo + T["3 perto"].vermelho > 0.7 && T["3 perto"].vermelho > 0.03,
  );
  check(
    "juiz de costas ou longe não vê",
    [1, 2, 3].every((l) =>
      ["costas", "longe"].every(
        (w) => T[`${l} ${w}`].falta + T[`${l} ${w}`].amarelo + T[`${l} ${w}`].vermelho === 0,
      ),
    ),
  );
  check("às vezes finge que não viu", T["3 perto"].falta < 1 && T["3 perto"].barra > 0.005);
  const second = look(3, "perto", 1);
  check(
    "segundo amarelo expulsa",
    second.vermelho > T["3 perto"].vermelho * 2,
    pct(second.vermelho, 1),
  );
  {
    // cor do sinal
    const s = scene({ 5: [0, 0], 16: [3, 0] }, 1);
    const sig = (z: number, f: number) => {
      s.referee!.pos = { x: 0, y: 0, z };
      s.referee!.vel = { x: 0, y: 0, z: 0 };
      s.referee!.facing = f;
      s.referee!.look = "watch";
      getCtx(s).lookUntil = 999;
      s.ball.pos = { x: 0, y: 0.11, z: 0 };
      s.controlled = [5, 16];
      stepMatch(s, [null, null]);
      return s.referee!.sight[0];
    };
    check(
      "sinal: olhando, perto e não vê",
      sig(8, -Math.PI / 2) === 2 && sig(29, -Math.PI / 2) === 1 && sig(8, Math.PI / 2) === 0,
    );
  }
  {
    // quem abusa do golpe forte: limite de expulsos e mínimo de jogadores
    let max = 0,
      min = 11,
      inFight = 0;
    for (const seed of [1, 2, 3]) {
      const s = createMatch(base(seed, { ...H, humanMode: "fight" }));
      run(
        s,
        700,
        (e) => {
          for (const x of e.slice(-3))
            if (
              s.phase === "duel" &&
              ["yellow", "red", "refStop", "refSendOff"].includes(x.type) &&
              s.t === x.t
            )
              inFight++;
          return s.phase === "fullTime";
        },
        (k) =>
          IN({ strike: k % 70 === 0, strikeLevel: 3, switchPlayer: k % 500 === 0, accept: true }),
      );
      max = Math.max(max, s.referee!.sentOff[0], s.stats[0].reds);
      for (const tm of [0, 1])
        min = Math.min(
          min,
          s.players.filter((p) => p.team === tm && !p.sentOff && p.outTime !== Infinity).length,
        );
    }
    check(
      "só pancada forte o jogo todo: 1 ou 2 expulsos, nunca menos de 7",
      max >= 1 && max <= 2 && min >= MIN_PLAYERS,
      `${max} expulsos, mínimo ${min}`,
    );
    check("nenhum cartão durante a briga aceita", inFight === 0);
  }

  // moral
  {
    const s = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, 1, H);
    s.fury!.bar = [0.6, 0.1];
    duel(s);
    run(
      s,
      20,
      () => s.duel?.stage === "outro",
      () => IN({ flee: true }),
    );
    const [a, b] = [s.players[5], s.players[16]];
    check(
      "fugir derruba a moral e zera a barra; o outro cresce",
      s.duel?.ending === "flee" &&
        a.morale! <= -0.4 &&
        b.morale! > 0.1 &&
        s.fury!.bar[0] === 0 &&
        s.fury!.bar[1] > 0.3,
      `${a.morale} e ${b.morale}`,
    );
    const f = (m: number) => {
      const q = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "boxe"] }, 3);
      q.players[5].morale = m;
      hit(q, 5);
      run(q, 0.3);
      return 1 - q.players[16].health;
    };
    const g = (m: number) => {
      const q = scene({ 5: [0, 0, "boxe"], 16: [0.95, 0, "boxe"] }, 3);
      q.players[16].morale = m;
      hit(q, 5);
      run(q, 0.3);
      return 1 - q.players[16].health;
    };
    check(
      "moral mexe pouco no golpe e na resistência",
      f(-1) > f(0) * 0.85 &&
        f(-1) < f(0) * 0.95 &&
        f(1) < f(0) * 1.1 &&
        f(1) > f(0) &&
        g(-1) > g(0) * 1.05 &&
        g(-1) < g(0) * 1.2,
    );
  }

  // agarrões: cada um prende, um ritmo comum solta, parado sofre
  const two = { human: [true, true] as [boolean, boolean] };
  const grab = (st: FightStyle, key: "shootDown" | "throughDown", tap: number, seed = 1) => {
    const s = scene({ 5: [0, 0, st], 16: [1.2, 0, "boxe"] }, seed, two);
    duel(s, 5, 16, [false, false]);
    let kind = "",
      free = -1,
      t0 = 0,
      ring = 0,
      seen = false,
      low = 1;
    const e = run(
      s,
      16,
      () => {
        const d = s.duel;
        if (d?.stage === "fight" && !seen) d.sides[0].special = 1;
        if (d?.hold) {
          if (!seen) t0 = d.t;
          seen = true;
          kind = d.hold.kind;
          low = Math.min(low, s.players[16].health);
        } else if (seen && free < 0) free = d!.t - t0;
        ring = Math.max(
          ring,
          Math.hypot(
            s.players[16].pos.x - (d?.center.x ?? 0),
            s.players[16].pos.z - (d?.center.z ?? 0),
          ),
        );
        return d?.stage === "outro" || (seen && free >= 0);
      },
      (i) => (seen ? EMPTY_INPUT : IN({ [key]: i % 40 < 2 })),
      (i) => (seen && tap > 0 ? IN({ passDown: i % Math.round(60 / tap) < 3 }) : EMPTY_INPUT),
    );
    return {
      kind,
      free,
      end: s.duel?.ending ?? null,
      ring,
      h: s.players[16].health,
      down: has(e, "down"),
      alive: s.duel?.stage === "fight",
    };
  };
  const choke = grab("jiujitsu", "throughDown", 0),
    slip = grab("jiujitsu", "throughDown", 4);
  check(
    "mata-leão apaga quem não reage e conta como nocaute",
    choke.kind === "choke" && choke.end === "submission",
  );
  check(
    "4 apertos por segundo bastam para escapar do mata-leão",
    slip.kind === "choke" && slip.end === null && slip.free > 1 && slip.free < 4,
    `${slip.free.toFixed(1)} s`,
  );
  const kinds = [
    grab("jiujitsu", "shootDown", 0).kind,
    grab("wrestling", "shootDown", 0).kind,
    grab("muaythai", "throughDown", 0).kind,
  ];
  check(
    "jiu-jitsu e wrestling levam ao chão, muay thai prende no clinch",
    kinds.join() === "ground,ground,clinch",
    kinds.join(),
  );
  const push = grab("sumo", "throughDown", 0);
  check(
    "sumô: fora da roda é queda com dano grande, e a briga continua",
    push.kind === "push" && push.ring > 2.8 && push.h < 0.8 && push.down && push.alive,
    `vida ${push.h.toFixed(2)}`,
  );
  {
    let blind = 0,
      sleep = 0;
    for (let i = 1; i <= 60; i++) {
      const s = scene({ 5: [0, 0, "kravmaga"], 16: [1.2, 0, "boxe"] }, i, two);
      duel(s, 5, 16, [false, false]);
      run(
        s,
        3.2,
        () => (s.duel?.sides[1].blind ?? 0) > 0,
        (k) => IN({ shootDown: k % 60 < 2 }),
        () => EMPTY_INPUT,
      );
      if ((s.duel?.sides[1].blind ?? 0) > 0) blind++;
      const q = scene({ 5: [0, 0, "kravmaga"], 16: [1.2, 0, "boxe"] }, i, two);
      duel(q, 5, 16, [false, false]);
      q.duel!.sides[0].special = 1;
      q.players[16].health = 0.5;
      run(
        q,
        3.2,
        () => q.duel?.stage === "outro",
        (k) => IN({ throughDown: k > 95 && k % 60 < 2 }),
        () => EMPTY_INPUT,
      );
      if (q.duel?.ending === "ko") sleep++;
    }
    check(
      "krav maga: dedo no olho atrapalha a visão, garganta às vezes apaga",
      blind > 50 && sleep > 3 && sleep < 35,
      `${blind}/60 e ${sleep}/60`,
    );
  }
  {
    // defender cancela; pedido cedo sai sozinho, com o passo
    const s = scene({ 5: [0, 0, "boxe"], 16: [2.4, 0, "boxe"] }, 1, two);
    duel(s, 5, 16, [false, false]);
    run(
      s,
      1.6,
      () => s.duel?.stage === "fight",
      () => EMPTY_INPUT,
      () => EMPTY_INPUT,
    );
    s.players[16].pos.x = s.players[5].pos.x + 2.4;
    const e = run(
      s,
      1.4,
      (x) => has(x, "hit"),
      (k) => IN({ passDown: k < 2 }),
      () => EMPTY_INPUT,
    );
    check("um toque de longe: dá o passo e bate sozinho", has(e, "hit"));
    const q = scene({ 5: [0, 0, "boxe"], 16: [1.2, 0, "boxe"] }, 1, two);
    duel(q, 5, 16, [false, false]);
    run(
      q,
      1.6,
      () => q.duel?.stage === "fight",
      () => EMPTY_INPUT,
      () => EMPTY_INPUT,
    );
    const e2 = run(
      q,
      1.2,
      () => false,
      (k) => IN({ shootDown: k < 2, sprint: k > 10 }),
      () => EMPTY_INPUT,
    );
    check(
      "defender cancela o golpe em preparo",
      !has(e2, "hit") && q.duel?.sides[0].move === "block",
    );
  }
  {
    // iniciante: botão ao acaso, sem defender
    const res: Record<string, number> = {};
    for (const diff of ["facil", "normal"] as const) {
      let w = 0,
        n = 0;
      FIGHT_STYLE_IDS.forEach((a, i) => {
        for (let q = 0; q < 6; q++) {
          const s = scene(
            { 5: [0, 0, a], 16: [1.4, 0, FIGHT_STYLE_IDS[(i * 3 + q) % 11]] },
            i * 50 + q,
            { ...H, difficulty: diff },
          );
          duel(s);
          let r = i * 991 + q * 77 + 1,
            next = 0;
          const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
          for (let k = 0; k < 90 / DT && s.duel?.stage !== "outro"; k++) {
            const inp = { ...EMPTY_INPUT };
            if (k >= next) {
              next = k + 14 + rnd() * 20;
              const z = rnd();
              if (z < 0.5) inp.passDown = true;
              else if (z < 0.8) inp.shootDown = true;
              else inp.throughDown = true;
            }
            stepMatch(s, [inp, null]);
          }
          n++;
          if (s.duel?.winner === 0) w++;
        }
      });
      res[diff] = w / n;
    }
    check(
      "iniciante apertando sem saber vence boa parte no fácil e no normal",
      res.facil >= 0.6 && res.normal >= 0.35,
      `fácil ${pct(res.facil, 1)}, normal ${pct(res.normal, 1)}`,
    );
  }

  // chute de fogo
  const fire = (
    gk: number,
    seed: number,
    o: { chute?: number; x?: number; z?: number; gx?: number; gz?: number; bar?: number } = {},
  ) => {
    const s = scene(
      { 9: [o.x ?? 30, o.z ?? 4], 11: [o.gx ?? 50.5, o.gz ?? 0], 15: [40, 2.5] },
      seed,
      {
        ...H,
        humanMode: "fight",
      },
    );
    for (const p of s.players)
      if (p.team === 0 && p.id !== 9) p.def = { ...p.def, attrs: { ...p.def.attrs, chute: 70 } };
    s.players[9].def = {
      ...s.players[9].def,
      attrs: { ...s.players[9].def.attrs, chute: o.chute ?? 85 },
    };
    s.players[11].def = {
      ...s.players[11].def,
      attrs: { ...s.players[11].def.attrs, goleiro: gk },
    };
    s.fury!.bar[0] = o.bar ?? 1;
    s.ball.pos = { x: s.players[9].pos.x + 0.6, y: 0.11, z: o.z ?? 4 };
    gainBall(s, getCtx(s), s.players[9], false);
    let inside = false,
      cross = 0;
    const e = run(
      s,
      3,
      (x) => has(x, "fireSaved") || (has(x, "fireGoal") && s.phaseTime > 0.8),
      (k) => {
        if (s.phase === "goal") inside ||= Math.abs(s.players[11].pos.x) > 52.6;
        for (const p of s.players)
          if (
            !p.sentOff &&
            p.id !== 9 &&
            p.id !== 11 &&
            s.fury!.active?.stage === "flight" &&
            Math.hypot(p.pos.x - s.ball.pos.x, p.pos.z - s.ball.pos.z) < 0.3
          )
            cross++;
        return IN({ fire: k < 3 });
      },
    );
    return { s, e, inside, cross };
  };
  let goals = 0,
    sunk = 0,
    cross = 0,
    saved = 0,
    weakSaved = 0;
  for (let i = 1; i <= 40; i++) {
    const r = fire(70, i);
    if (has(r.e, "fireGoal") && r.s.score[0] === 1) goals++;
    if (has(r.e, "fireSaved")) weakSaved++;
    if (r.inside) sunk++;
    cross += r.cross;
    if (has(fire(99, i).e, "fireSaved")) saved++;
  }
  check(
    "chute de fogo afunda o goleiro dentro do gol",
    goals === 40 && sunk === 40,
    `${goals} gols, ${sunk} afundados`,
  );
  check("ninguém é atravessado pela bola de fogo", cross === 0);
  check(
    "só goleiro muito forte segura, e pouco",
    weakSaved === 0 && saved > 2 && saved < 20,
    `${saved}/40`,
  );
  let met = 0,
    tries = 0,
    net = 0;
  for (const z of [-14, -8, 0, 8, 14])
    for (const gx of [51.5, 48, 44])
      for (const gz of [-3, 0, 3]) {
        const q = fire(70, 7, { z, gx, gz });
        if (!has(q.e, "fireShot")) continue;
        tries++;
        if (q.e.some((x) => x.type === "hit" && x.target === 11)) met++;
        if (q.inside && q.s.score[0] === 1) net++;
      }
  check(
    "goleiro adiantado e chute em diagonal: a bola encontra o goleiro e os dois entram",
    tries >= 40 && met === tries && net === tries,
    `${met} encontros, ${net} no gol, de ${tries}`,
  );
  const one = fire(70, 3).s;
  one.fury!.bar[0] = 1;
  check(
    "uma vez por time por partida; exige barra cheia, chute forte e distância",
    one.fury!.used[0] &&
      !has(fire(70, 1, { bar: 0.95 }).e, "fireShot") &&
      !has(fire(70, 1, { chute: 40 }).e, "fireShot") &&
      !has(fire(70, 1, { x: 5 }).e, "fireShot"),
  );
  {
    // tempo para apertar, no modo luta e sem ninguém apertar
    const w: number[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const s = createMatch(base(seed, { ...H, humanMode: "fight" }));
      let n = 0;
      run(
        s,
        400,
        () => {
          s.fury!.bar[0] = 1;
          if (s.fury!.shooter[0] !== null) n++;
          else if (n) {
            w.push(n * DT);
            n = 0;
          }
          return s.phase === "fullTime";
        },
        () => EMPTY_INPUT,
      );
    }
    w.sort((x, y) => x - y);
    const mid = w[w.length >> 1];
    check(
      "chute de fogo: dá tempo de apertar",
      mid >= 1.2,
      `mediana ${mid?.toFixed(2)} s em ${w.length} janelas`,
    );
    const s = scene({ 9: [15, 4], 11: [50.5, 0] }, 3, { ...H, humanMode: "fight" });
    s.fury!.bar[0] = 1;
    s.players[9].def = { ...s.players[9].def, attrs: { ...s.players[9].def.attrs, chute: 90 } };
    const early = run(
      s,
      1,
      () => false,
      (k) => IN({ fire: k === 0 }),
    );
    s.players[9].pos = { x: 32, y: 0, z: 4 };
    s.ball.pos = { x: 32.6, y: 0.11, z: 4 };
    gainBall(s, getCtx(s), s.players[9], false);
    const late = run(
      s,
      1,
      (x) => has(x, "fireShot"),
      () => EMPTY_INPUT,
    );
    check("pedido antecipado fica armado", !has(early, "fireShot") && has(late, "fireShot"));
  }
  const start = createMatch(base(1, { furyStart: [0.5, 0] }));
  check("furyStart começa com meia barra", start.fury!.bar[0] === 0.5 && start.fury!.bar[1] === 0);
  const twice = [1, 2].map(() => {
    const s = createMatch(base(9, { ...H, humanMode: "fight", furyStart: [1, 1] }));
    const e = run(
      s,
      200,
      () => false,
      (k) =>
        IN({
          strike: k % 80 === 0,
          strikeLevel: (((k / 80) % 3) + 1) as StrikeLevel,
          fire: k % 20 === 0,
          accept: k % 7 === 0,
          passDown: k % 24 === 0,
          shootDown: k % 50 === 0,
        }),
    );
    return JSON.stringify([s.players.map((p) => p.pos), s.referee, s.fury, e.length]);
  });
  check(
    "mesma seed e mesmos botões: mesmo juiz, mesma barra, mesma partida",
    twice[0] === twice[1],
  );
}

function round3(): void {
  console.log("\n== Nocaute em campo, cartão, briga com o juiz, revide");
  type Eye = "vendo" | "sem ver";
  /** dois lutadores frente a frente, times completos longe do lance, juiz perto. */
  const face = (
    seed: number,
    eye: Eye,
    st: FightStyle = "muaythai",
    extra: Partial<MatchConfig> = {},
  ) => {
    const s = scene({ 5: [0, 0, st], 16: [0.95, 0, "boxe"] }, seed, extra);
    for (const p of s.players) {
      p.sentOff = false;
      if (p.id !== 5 && p.id !== 16 && p.index)
        p.pos = { x: p.team ? 30 : -30, y: 0, z: (p.index - 5) * 5 };
    }
    getCtx(s).duelCd = 999;
    look(s, eye);
    return s;
  };
  const look = (s: MatchState, eye: Eye) => {
    const R = s.referee!;
    getCtx(s).lookUntil = s.t + 99;
    getCtx(s).watch = null;
    R.look = "watch";
    R.pos = eye === "vendo" ? { x: 0.5, y: 0, z: 8 } : { x: -48, y: 0, z: 0 };
    R.facing = eye === "vendo" ? -Math.PI / 2 : Math.PI;
    if (eye === "vendo") {
      s.ball.pos = { x: 0, y: 0.11, z: -6 };
      s.ball.vel = { x: 0, y: 0, z: 0 };
    }
  };
  /** repõe os dois na distância de golpe, de pé, e bate. */
  const again = (s: MatchState, by: number, level: StrikeLevel, wait: number, eye: Eye) => {
    const o = by === 5 ? 16 : 5,
      all = run(s, wait, () => s.phase !== "play");
    if ((s.phase as string) === "card" || s.players[o].outTime > 0) return all;
    s.phase = "play"; // lateral ou tiro de meta enquanto esperava
    s.setPiece = null;
    for (const id of [5, 16]) {
      s.players[id].pos = { x: id === 5 ? 0 : 0.95, y: 0, z: 0 };
      s.players[id].vel = { x: 0, y: 0, z: 0 };
      s.players[id].facing = id === 5 ? 0 : Math.PI;
      s.players[id].action = "idle";
      s.players[id].actionDur = 0;
    }
    look(s, eye);
    hit(s, by, level);
    all.push(...run(s, 0.5, () => s.phase !== "play"));
    return all;
  };
  const cards = (e: MatchEvent[], id: number) =>
    e.filter((x) => (x.type === "yellow" || x.type === "red") && x.player === id).length;

  // o caso do Caio: cotovelada leve repetida no mesmo rival
  let ko = 0,
    noticed = 0,
    nHit = 0;
  for (let i = 1; i <= 30; i++) {
    const s = face(i, "sem ver");
    for (let k = 0; k < 40; k++) if (has(again(s, 5, 1, 1, "sem ver"), "ko")) ko++;
    const q = face(i, "vendo");
    let seen = false;
    for (let k = 0; k < 8 && !seen; k++) {
      seen = has(again(q, 5, 1, 1, "vendo"), "foul");
      nHit++;
    }
    if (seen) noticed++;
  }
  check("40 golpes leves seguidos nunca nocauteiam em campo (antes: 21 golpes, 49 s)", ko === 0);
  check(
    "insistir no leve na frente do juiz vira falta",
    noticed >= 27,
    `${noticed}/30, em ${(nHit / 30).toFixed(1)} golpes`,
  );
  const drain = (gap: number) => {
    const s = face(3, "sem ver");
    again(s, 5, 2, 0.1, "sem ver");
    const a = 1 - s.players[16].health;
    // passa o tempo só no relógio dos golpes, sem deixar os outros jogadores chegarem
    const c = getCtx(s);
    c.beat[5 * 22 + 16].t -= gap;
    c.guard[16] -= gap;
    again(s, 5, 2, 0.05, "sem ver");
    return (1 - s.players[16].health - a) / a;
  };
  const fast = drain(0.05),
    soon = drain(3),
    late = drain(10);
  check(
    "golpe emendado rende menos; espaçado rende inteiro",
    fast < 0.25 && soon > 0.4 && soon < 0.7 && late > 0.9,
    `${pct(fast, 1)}, ${pct(soon, 1)}, ${pct(late, 1)}`,
  );

  // nocaute em campo por golpe forte: vira evento, com e sem o juiz ver
  const out = { cena: 0, cartao: 0, bronca: 0, marcado: 0, maca: 0, volta: 0, fora: 0, n: 0 };
  const unseen = { ...out };
  let nextCard = 0,
    nextN = 0;
  for (let i = 1; i <= 40; i++)
    for (const eye of ["vendo", "sem ver"] as const) {
      const s = face(i, eye),
        r = eye === "vendo" ? out : unseen,
        v = s.players[16];
      v.health = 0.12;
      if (i % 4 === 0) v.knockouts = 1; // segundo nocaute: não volta
      const e = again(s, 5, 3, 0.05, eye);
      if (!has(e, "ko")) continue;
      r.n++;
      if ((s.phase as string) === "card") r.cena++;
      let maca = false;
      const amb = has(e, "ambulance");
      e.push(...run(s, 3, () => ((maca ||= v.action === "stretcher"), s.phase !== "card" && maca)));
      if (cards(e, 5)) r.cartao++;
      if (has(e, "refWarn")) r.bronca++;
      if (s.referee!.marked![5]) r.marcado++;
      if (maca) r.maca++;
      if (eye === "sem ver" && i <= 20 && i % 4) {
        // a próxima vista é cartão
        const c = getCtx(s);
        s.phase = "play";
        s.setPiece = null;
        c.placed = true;
        s.players[16].outTime = 0;
        s.players[16].health = 1;
        nextN++;
        const e2: MatchEvent[] = [];
        for (let k = 0; k < 6 && !has(e2, "foul"); k++) e2.push(...again(s, 5, 2, 10, "vendo"));
        e2.push(...run(s, 2));
        if (cards(e2, 5)) nextCard++;
        continue;
      }
      run(s, 45, () => v.outTime === 0 || v.sentOff);
      if (v.sentOff) r.fora++;
      else if (v.outTime === 0 && Math.abs(v.pos.z) > 30) r.volta++;
      if (amb !== v.sentOff) fails.push("ambulância só para quem não volta");
    }
  console.table({ vendo: out, "sem ver": unseen });
  check(
    "nocaute em campo para a partida e a maca entra, sempre",
    out.n > 30 &&
      unseen.n > 30 &&
      out.cena === out.n &&
      unseen.cena === unseen.n &&
      out.maca === out.n &&
      unseen.maca === unseen.n,
  );
  check(
    "juiz viu: cartão; não viu: bronca; nos dois fica marcado",
    out.cartao >= out.n - 4 &&
      out.cartao + out.bronca === out.n &&
      unseen.cartao === 0 &&
      unseen.bronca === unseen.n &&
      out.marcado === out.n &&
      unseen.marcado === unseen.n,
  );
  check(
    "depois da maca uns voltam pela lateral e outros não voltam",
    out.volta > 20 && out.fora >= 8,
    `${out.volta} voltam, ${out.fora} não`,
  );
  check(
    "depois da bronca, a próxima pancada vista é cartão",
    nextN > 10 && nextCard === nextN,
    `${nextCard}/${nextN}`,
  );

  // nocaute no duelo: quem volta sai de maca e volta pela lateral; quem não volta gera uma ambulância só
  {
    const back = { n: 0, ok: 0 },
      gone = { n: 0, ok: 0 };
    for (let i = 1; i <= 16; i++) {
      const s = face(i, "sem ver", "boxe", H),
        v = s.players[16];
      s.players[5].pos = { x: 0, y: 0, z: 0 };
      v.pos = { x: 1.3, y: 0, z: 0 };
      if (i % 2) v.knockouts = 1;
      duel(s);
      v.health = 0.03;
      const e = run(
        s,
        60,
        () => v.outTime > 0,
        () => smart(s),
      );
      if (v.outTime === 0) continue;
      let maca = false;
      e.push(
        ...run(s, 60, () => ((maca ||= v.action === "stretcher"), v.outTime === 0 || v.sentOff)),
      );
      const amb = e.filter((x) => x.type === "ambulance" && x.player === 16).length;
      if (v.sentOff) {
        gone.n++;
        gone.ok += +(maca && amb === 1);
      } else {
        back.n++;
        back.ok += +(maca && amb === 0 && Math.abs(v.pos.z) > PITCH.halfWidth);
      }
    }
    check(
      "nocaute no duelo: quem volta entra pela lateral; quem não volta, uma ambulância",
      back.n >= 5 && gone.n >= 5 && back.ok === back.n && gone.ok === gone.n,
      `${back.ok}/${back.n} voltam, ${gone.ok}/${gone.n} não`,
    );
  }
  // nocaute em briga aceita: sem cartão, mas marca
  {
    const s = scene({ 5: [0, 0, "boxe"], 16: [1.3, 0, "boxe"] }, 1, H);
    duel(s);
    s.players[16].health = 0.03;
    const e = run(
      s,
      60,
      () => s.duel?.stage === "outro",
      () => smart(s),
    );
    check(
      "nocaute em briga aceita: sem cartão, mas o juiz passa a marcar",
      s.duel?.winner === 0 && !has(e, "yellow") && !has(e, "red") && s.referee!.marked![5],
    );
  }
  const chance = (marked: boolean) => {
    let n = 0;
    for (let i = 1; i <= 150; i++) {
      const s = face(i, "vendo");
      s.referee!.marked![5] = marked;
      const e = again(s, 5, 2, 0.05, "vendo");
      e.push(...run(s, 2));
      n += +(cards(e, 5) > 0);
    }
    return n / 150;
  };
  const c0 = chance(false),
    c1 = chance(true);
  check(
    "marcado leva cartão com muito mais facilidade",
    c1 > c0 * 2.5,
    `${pct(c0, 1)} -> ${pct(c1, 1)}`,
  );

  // cena do cartão e briga com o juiz
  const F = { ...H, humanMode: "fight" as const };
  const card = (
    kind: "yellow" | "red",
    input: (s: MatchState, n: number) => HumanInput,
    prep: (s: MatchState) => void = () => {},
  ) => {
    const s = face(2, "vendo", "boxe", F);
    prep(s);
    s.players[16].vel.x = 0;
    commitFoul(s, getCtx(s), s.players[5], s.players[16], 3);
    const back = s.phase;
    openCard(s, getCtx(s), 5, kind, false, 3);
    const clock = s.clock,
      stages = new Set<string>();
    const e = run(
      s,
      20,
      () => {
        if (s.card) stages.add(s.card.stage);
        return s.phase !== "card";
      },
      (n) => input(s, n),
    );
    return {
      s,
      e,
      stages,
      sec: 0,
      ok: s.phase === back && s.clock === clock && s.setPiece?.team === 1,
      p: s.players[5],
    };
  };
  const wait = card("yellow", () => EMPTY_INPUT),
    skip = card("yellow", (_, n) => IN({ accept: n % 30 === 29 }));
  const secs = (r: ReturnType<typeof card>) => r.s.t;
  check(
    "amarelo: cena completa, sem resposta aceita, e volta na cobrança",
    wait.ok &&
      wait.stages.has("choice") &&
      wait.p.yellows === 1 &&
      wait.p.outTime === 0 &&
      secs(wait) > 7 &&
      secs(wait) < 11,
    `${secs(wait).toFixed(1)} s`,
  );
  check("cena pulável", skip.ok && secs(skip) < 3.6, `${secs(skip).toFixed(1)} s`);
  const rush = card("yellow", (s) => IN({ challenge: s.card?.stage === "choice" })),
    punch = card("red", (s, n) =>
      IN({
        challenge: s.card?.stage === "choice",
        strike: s.card?.stage === "brawl" && n % 15 === 0,
      }),
    );
  check(
    "brigar com o juiz: expulso mesmo de amarelo, 4 jogos se só partiu para cima",
    rush.ok &&
      rush.p.suspension === 4 &&
      rush.p.outTime === Infinity &&
      rush.s.stats[0].reds === 1 &&
      has(rush.e, "refAttack"),
  );
  check(
    "5 jogos se acertar golpe; sai no resumo",
    punch.p.suspension === 5 &&
      bodySummary(punch.p).suspension === 5 &&
      punch.p.outTime === Infinity &&
      punch.s.stats[0].reds === 1 &&
      punch.e.some((x) => x.type === "suspension" && x.power === 1),
  );
  const seven = card(
    "yellow",
    () => IN({ challenge: true }),
    (s) => {
      for (const id of [1, 2, 3, 4]) s.players[id].sentOff = true;
    },
  );
  check(
    "com 7 em campo a briga com o juiz não é oferecida",
    !seven.stages.has("choice") && seven.p.outTime === 0 && !seven.p.suspension,
  );
  const quick = face(2, "vendo");
  commitFoul(quick, getCtx(quick), quick.players[5], quick.players[16], 3);
  openCard(quick, getCtx(quick), 5, "yellow", false, 3);
  run(quick, 5, () => quick.phase !== "card");
  check("só com IA a cena é um instante", quick.t < 1.2, `${quick.t.toFixed(2)} s`);

  // juiz do outro lado do campo: chega perto antes de mostrar, mesmo pulando a cena
  const gap = (early: boolean) => {
    const s = face(2, "sem ver", "boxe", F);
    commitFoul(s, getCtx(s), s.players[5], s.players[16], 3);
    s.referee!.pos = { x: -48, y: 0, z: 30 };
    openCard(s, getCtx(s), 5, "warning", false, 1);
    const d0 = dist(s);
    run(
      s,
      4,
      () => s.card?.stage === "show",
      (n) => IN({ accept: early && n > 25 }),
    );
    return [d0, dist(s)];
  };
  const dist = (s: MatchState) =>
    Math.hypot(s.referee!.pos.x - s.players[5].pos.x, s.referee!.pos.z - s.players[5].pos.z);
  const far = gap(false),
    early = gap(true);
  check(
    "juiz longe chega a até 1,7 m antes de mostrar, também pulando",
    far[0] < 14.1 && far[1] <= 1.75 && early[1] <= 1.75,
    `${far
      .concat(early)
      .map((v) => v.toFixed(1))
      .join(", ")} m`,
  );

  // quem começa leva a culpa, nos dois sentidos
  for (const [first, second, name] of [
    [5, 16, "eu começo"],
    [16, 5, "o rival começa"],
  ] as const) {
    let mine = 0,
      his = 0,
      told = 0;
    for (let i = 1; i <= 80; i++) {
      const s = face(i, "sem ver", "boxe", i % 2 ? H : {});
      again(s, first, 2, 0.05, "sem ver");
      const e = again(s, second, 2, 1.2, "vendo");
      e.push(...run(s, 1.5));
      mine +=
        cards(e, second) +
        +(s.referee!.heat[second] > 0) +
        +e.some((x) => x.type === "foul" && x.player === second);
      his += +(s.referee!.heat[first] > 0);
      told += +e.some((x) => x.type === "refWarn" && x.retaliation === true && x.player === second);
    }
    check(
      `${name}: revide visto pesa em quem começou`,
      mine === 0 && his > 25 && told === his,
      `${his}/80 vistos, nenhum contra quem revidou`,
    );
  }
  const blame = (prep: (s: MatchState) => void, level: StrikeLevel = 2) => {
    let n = 0;
    for (let i = 1; i <= 40; i++) {
      const s = face(i, "sem ver", "boxe");
      again(s, 16, 2, 0.05, "sem ver");
      prep(s);
      if (s.phase !== "play") continue;
      again(s, 5, level, 1.2, "vendo");
      n += +(s.referee!.heat[5] > 0);
    }
    return n;
  };
  const inTime = blame(() => {}),
    tooLate = blame((s) => run(s, 9)),
    many = blame((s) => {
      for (let k = 0; k < 3; k++) again(s, 5, 1, 1, "sem ver");
    }),
    kill = blame((s) => {
      s.players[16].health = 0.05;
    }, 3);
  check(
    "revide depois do tempo, em série ou com nocaute volta a contar",
    inTime === 0 && tooLate > 12 && many > 12 && kill > 12,
    `no tempo ${inTime}, tarde ${tooLate}, em série ${many}, nocaute ${kill} de 40`,
  );
  const third = face(4, "sem ver", "boxe");
  third.referee!.provoked![16 * 22 + 5] = 8;
  third.players[17].pos = { x: 0.95, y: 0, z: 0 };
  third.players[16].pos = { x: 20, y: 0, z: 0 };
  hit(third, 5, 2);
  const e3 = run(third, 0.5);
  check(
    "revide em outro jogador não vale",
    !e3.some((x) => x.retaliation) && third.referee!.provoked![5 * 22 + 17] > 0,
  );
}

if (isMainThread) {
  const t0 = performance.now(),
    quick = process.argv.includes("--rapido");
  // --so=nome roda só uma parte: artes, regras, rodada2, rodada3, duelos, humanos, xp, corpos, superior, lote
  const only = process.argv.find((x) => x.startsWith("--so="))?.slice(5);
  const parts: [string, () => void | Promise<void>][] = [
    ["artes", arts],
    ["regras", rules],
    ["rodada2", round2],
    ["rodada3", round3],
    ["duelos", duels],
    ["humanos", humans],
    ["xp", xp],
    ["corpos", bodies],
    ["superior", superior],
    ["lote", () => bulk(quick ? 6 : 30, quick ? 8 : 16)],
  ];
  for (const [name, go] of parts) if (!only || only === name) await go();
  console.log(
    `\n${ok} verificações passaram, ${fails.length} falharam, ${((performance.now() - t0) / 1000).toFixed(0)} s`,
  );
  for (const f of fails) console.log("  FALHA:", f);
  process.exitCode = fails.length ? 1 : 0;
}
