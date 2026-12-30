// Prova da IA: node --experimental-strip-types scripts/futebol/ia-check.ts [--rapido] [--seeds N]
// 1) cenários isolados com asserções; 2) custo por passo; 3) duelos; 4) partidas em até 3 workers:
//    IA x IA, modo luta (humano só briga) e o robô que só corre para o gol, com 0,2 s de atraso.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { existsSync } from "node:fs";
import { adaptLevel, createAIMemory, decide } from "../../src/futebol/sim/ai.ts";
import type { AIMemory } from "../../src/futebol/sim/ai.ts";
import { acceptChance, answerChallenge, pickChallenge, pickLevel, reactBeating, wantFire, wantsRefFight, temper, winChance, wantStrike } from "../../src/futebol/sim/ai-duel.ts";
import { FIGHT_STYLE_IDS } from "../../src/futebol/sim/fight-styles.ts";
import { DIFFICULTY_LEVEL, DT, PITCH, SPEED } from "../../src/futebol/sim/constants.ts";
import { FORMATIONS } from "../../src/futebol/sim/formations.ts";
import type {
  FormationId,
  HumanInput,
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
function team(id: string, formation: FormationId, style: TeamStyle, attr = 70, seed = 1): TeamDef {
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
      // artes e força de luta variadas, mas com a mesma distribuição nos dois times
      fight: FIGHT_STYLE_IDS[(i * 3 + seed) % FIGHT_STYLE_IDS.length],
      fightAttrs: { golpe: 55 + ((i * 7 + seed * 5) % 31), resistencia: 55 + ((i * 11 + seed * 3) % 31), tecnica: 55 + ((i * 13 + seed) % 31) },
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
  strikes: 0,
  strikesHit: 0,
  duelsWon: 0,
  knockouts: 0,
});
function config(
  seed: number,
  f: [FormationId, FormationId] = ["4-4-2", "4-3-3"],
  styles: [TeamStyle, TeamStyle] = [MID, MID],
): MatchConfig {
  return {
    teams: [team("alfa", f[0], styles[0], 70, seed), team("beta", f[1], styles[1], 70, seed + 4)],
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
        health: 1,
        strikeCooldown: 0,
        slow: 0,
        outTime: 0,
        knockouts: 0,
        injury: null,
        xpFootball: 0,
        xpFight: 0,
      }),
    );
  }
  return {
    duel: null,
    challenge: null,
    anger: {},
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

// ------------------------------------------------------------------ luta
function fightScenarios(): void {
  const s = blank(0.75);
  const at = (h: number, foe: number) => {
    let yes = 0, n = 0, win = 0, tMin = 9;
    for (let sd = 0; sd < 40; sd++) for (let id = 12; id < 22; id++) {
      s.config.seed = sd; s.t = 100;
      s.players[id].health = h; s.players[5].health = foe;
      s.challenge = { from: 5, to: id, t: 0, limit: 3 };
      const m = createAIMemory(sd * 31 + id);
      win += winChance(s.players[id], s.players[5]);
      for (let k = 0; k < 180; k++) {
        const a = answerChallenge(s, m, id);
        if (a) { n++; if (a === "accept") yes++; tMin = Math.min(tMin, k * DT); break; }
        s.t += DT;
      }
    }
    s.players[5].health = 1; s.challenge = null;
    return { rate: yes / 400, win: win / 400, n, tMin };
  };
  const rows = [[0.25, 1], [0.55, 1], [0.8, 1], [1, 1], [1, 0.8], [1, 0.55], [1, 0.25]].map(([a, b]) => at(a, b));
  const up = rows.every((r, i) => i === 0 || r.rate >= rows[i - 1].rate - 0.02);
  check("aceite sobe com a chance de vencer", up && rows[0].rate < 0.2 && rows[6].rate > 0.8, rows.map((r) => `${(r.win * 100).toFixed(0)}%→${(r.rate * 100).toFixed(0)}%`).join("  "));
  check("sempre responde, em tempo humano", rows.every((r) => r.n === 400 && r.tMin >= 0.55), `mais rápido ${Math.min(...rows.map((r) => r.tMin)).toFixed(2)} s`);
  const same = [...Array(400).keys()].filter((i) => { s.config.seed = i; const p = acceptChance(s, s.players[14], s.players[5], 0.5); return p > 0.05 && p < 0.95; }).length;
  check("em luta parelha não é previsível", same > 380 && temper(s, 3) !== temper(s, 4), `${same}/400`);
  { // faixa de diferença de nível: chamado = 65 fixo, quem responde varia
    const set = (p: PlayerState, v: number) => { p.def = { ...p.def, fight: "boxe", fightAttrs: { golpe: v, resistencia: v, tecnica: v } }; };
    const ask = (gap: number, prep?: (p: PlayerState) => void, caio = false) => {
      const q = blank(0.75);
      if (caio) { q.config.human = [true, false]; q.config.humanMode = "fight"; q.controlled[0] = 5; } let yes = 0, bold = 0, nb = 0;
      set(q.players[5], 65);
      for (let sd = 0; sd < 40; sd++) for (let id = 12; id < 22; id++) {
        q.config.seed = sd; q.t = 100; set(q.players[id], 65 + gap); prep?.(q.players[id]);
        q.challenge = { from: 5, to: id, t: 0, limit: 3 };
        const m = createAIMemory(sd * 31 + id), brave = temper(q, id) > 0.6; if (brave) nb++;
        for (let k = 0; k < 180; k++) { const a = answerChallenge(q, m, id); if (a) { if (a === "accept") { yes++; if (brave) bold++; } break; } q.t += DT; }
      }
      return { r: yes / 400, b: bold / nb };
    };
    const gaps = [-25, -18, -12, -6, 0, 6, 12, 18, 25], R = gaps.map((g) => ask(g));
    check("aceite por diferença de nível: muito inferior encara perto de 1 em 3", R[0].r >= 0.2 && R[0].r <= 0.42 && R[1].r >= 0.2 && R[1].r <= 0.42 && R.every((r, i) => !i || r.r >= R[i - 1].r - 0.03) && R[1].b > R[1].r, gaps.map((g, i) => `${g > 0 ? "+" : ""}${g}: ${(R[i].r * 100).toFixed(0)}%`).join("  ") + ` | brigões em -18: ${(R[1].b * 100).toFixed(0)}%`);
    const cq = [-15, -20, -25].map((g) => ask(g, undefined, true).r);
    check("lutador muito forte do Caio encontra quem aceite", cq.every((r) => r >= 0.2), `ele +15: ${(cq[0] * 100).toFixed(0)}%, +20: ${(cq[1] * 100).toFixed(0)}%, +25: ${(cq[2] * 100).toFixed(0)}%`);
    const W = (z: Partial<Record<"armR" | "legL" | "face", number>>) => (p: PlayerState) => { p.wounds = { face: 0, armL: 0, armR: 0, body: 0, legL: 0, legR: 0, ...z }; };
    const w0 = R[4].r, wa = ask(0, W({ armR: 0.8 })).r, wl = ask(0, W({ legL: 0.8 })).r;
    check("braço e perna machucados derrubam o aceite", wa < w0 - 0.12 && wl < w0 - 0.08, `ileso ${(w0 * 100).toFixed(0)}%, braço ${(wa * 100).toFixed(0)}%, perna ${(wl * 100).toFixed(0)}%`);
    // quem chama: 60 s ao lado do mesmo rival
    const calls = (gap: number, prep?: (p: PlayerState) => void) => {
      let n = 0;
      for (let sd = 0; sd < 150; sd++) {
        const q = blank(0.75); q.config.seed = sd; q.t = 100; set(q.players[5], 65 + gap); set(q.players[16], 65); prep?.(q.players[5]);
        put(q, 5, 0, 0); put(q, 16, 1.5, 0); const m = createAIMemory(sd);
        for (let k = 0; k < 1200; k++) { if (pickChallenge(q, m, q.players[5]) !== undefined) { n++; break; } q.t += DT; }
      }
      return n / 150;
    };
    const c0 = calls(6), cs = calls(20), ci = calls(-20), cl = calls(6, W({ legL: 0.8 }));
    check("superior não caça fracos; inferior raramente chama; manco evita", cs < c0 && ci < c0 * 0.5 && cl < c0 * 0.5, `chance de chamar em 20 s lado a lado: +6 ${(c0 * 100).toFixed(0)}%, +20 ${(cs * 100).toFixed(0)}%, -20 ${(ci * 100).toFixed(0)}%, manco ${(cl * 100).toFixed(0)}%`);
  }
  { // três recusas seguidas ao humano, em times iguais
    let worst = 0;
    for (let sd = 0; sd < 200; sd++) {
      const q = blank(0.5); q.config.seed = sd; q.config.human = [true, false]; q.config.humanMode = "fight"; q.controlled[0] = 5;
      const m = createAIMemory(sd); let run = 0;
      for (let n = 0; n < 8; n++) {
        q.t += 30; q.challenge = { from: 5, to: 12 + ((sd + n * 3) % 10), t: 0, limit: 3 };
        for (let k = 0; k < 180; k++) { const a = answerChallenge(q, m, q.challenge.to); if (a) { run = a === "flee" ? run + 1 : 0; worst = Math.max(worst, run); break; } q.t += DT; }
      }
    }
    check("times iguais: nunca três recusas seguidas ao humano", worst <= 2, `pior sequência ${worst} em 1600 chamados`);
  }
  { // juiz: força do golpe pelo risco
    const mix = (facing: number, d: number, yellow = 0, prep?: (q: MatchState) => void, foe = -1) => {
      const q = blank(0.5), c = [0, 0, 0]; put(q, 5, 0, 0); q.players[5].yellows = yellow;
      q.referee = { pos: { x: -d, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, facing, sight: [0, 0], heat: Array(22).fill(0), warned: Array(22).fill(false), sentOff: [0, 0], look: "calm" };
      prep?.(q);
      const m = createAIMemory(3); for (let k = 0; k < 1000; k++) c[pickLevel(q, m, q.players[5], foe) - 1]++;
      return c.map((x) => Math.round(x / 10));
    };
    const eye = mix(0, 6), back = mix(Math.PI, 6), carded = mix(Math.PI, 6, 1), marked = mix(Math.PI, 6, 0, (q) => { q.referee!.marked = Array(22).fill(true); }), free = mix(0, 6, 1, (q) => { q.referee!.provoked = { [16 * 22 + 5]: 3 }; }, 16);
    check("juiz olhando: golpe leve; de costas: médio ou forte; amarelado e marcado se cuidam; quem revida bate sem medo", eye[0] >= 60 && back[1] + back[2] >= 70 && carded[2] < back[2] && marked[2] < back[2] && free[0] < 40, `leve/médio/forte %: olhando ${eye.join("/")}, de costas ${back.join("/")}, de costas com amarelo ${carded.join("/")}, de costas e marcado ${marked.join("/")}, revide com o juiz olhando ${free.join("/")}`);
  }
  { // apanhou duas vezes do mesmo rival: o que faz nos 3 s seguintes
    const react = (win: number, free: boolean) => {
      const c = { away: 0, hit: 0, call: 0, nada: 0 };
      for (let sd = 0; sd < 300; sd++) {
        const q = blank(0.5); q.config.seed = sd; q.config.human = [true, false]; q.config.humanMode = "fight"; q.controlled[0] = 5;
        put(q, 5, 0, 0); put(q, 16, 1.2, 0); q.players[16].health = win;
        q.referee = { pos: { x: 0, y: 0, z: 20 }, vel: { x: 0, y: 0, z: 0 }, facing: 0, sight: [0, 0], heat: Array(22).fill(0), warned: Array(22).fill(false), sentOff: [0, 0], look: "calm", provoked: free ? { [5 * 22 + 16]: 4 } : {} };
        q.anger[5 * 22 + 16] = 0.48; const m = createAIMemory(sd), p = q.players[16];
        const cmd: PlayerCommand = { moveX: 0, moveZ: 0, sprint: false };
        reactBeating(q, m, p, cmd); c[m.p[16].beat.mode ?? "nada"]++;
      }
      return c;
    };
    const a = react(1, true), b = react(0.3, true), n = react(1, false), f = (c: typeof a) => `revida ${Math.round(c.hit / 3)}%, chama ${Math.round(c.call / 3)}%, afasta ${Math.round(c.away / 3)}%`;
    check("quem apanha repetido reage: inteiro revida mais, fraco se afasta", a.nada + b.nada === 0 && a.hit > n.hit && a.hit > b.hit && b.away > a.away, `inteiro e provocado: ${f(a)} | sem provocação: ${f(n)} | fraco: ${f(b)}`);
  }
  { // briga com o juiz
    const go = (left: number, human = false) => {
      let n = 0;
      for (let sd = 0; sd < 200; sd++) for (let id = 12; id < 22; id++) {
        const q = blank(1); q.config.seed = sd; if (human) q.config.human = [false, true];
        q.card = { player: id, card: "red", second: false, stage: "react", t: 0, human: false, hits: 0 }; q.players[id].sentOff = true;
        for (let j = 11, out = 10 - left; j < 22 && out > 0; j++) if (j !== id) { q.players[j].sentOff = true; out--; }
        if (wantsRefFight(q, id)) n++;
      }
      return n / 2000;
    };
    const full = go(10);
    check("briga com o juiz: rara, nunca com menos de 8 nem pelo time do humano", full > 0 && full < 0.12 && go(8) > 0 && go(7) === 0 && go(10, true) === 0, `${(full * 100).toFixed(1)}% dos vermelhos`);
  }
  { // chute de fogo
    const q = blank(1); put(q, 9, 36, 2); give(q, 9); for (let j = 12; j < 22; j++) put(q, j, 0, 30); q.fury = { bar: [1, 0], used: [false, false], shooter: [9, null], active: null };
    const m = createAIMemory(4); let shot = false, own = false;
    for (let k = 0; k < 60 && !shot; k++) { shot = decide(q, 9, m).fireShot === true; q.t += DT; }
    q.config.human = [true, false]; q.config.humanMode = "fight"; const m2 = createAIMemory(4);
    for (let k = 0; k < 120; k++) { if (decide(q, 9, m2).fireShot || wantFire(q, m2, q.players[9])) own = true; q.t += DT; }
    check("chute de fogo: a IA solta quando vale; o do humano só com pedido dele", shot && !own);
    // muro na frente não impede (a onda abre o caminho); com a barra cheia a IA segura mais a mão perto do juiz
    q.config.human = [false, false]; for (let j = 12; j < 15; j++) put(q, j, 39, j - 13); const m3 = createAIMemory(5); let wall = false;
    for (let k = 0; k < 60 && !wall; k++) { wall = decide(q, 9, m3).fireShot === true; q.t += DT; }
    const heavy = (bar: number) => { q.fury!.bar[0] = bar; put(q, 5, 0, 0); q.referee = { pos: { x: 6, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, facing: 0, sight: [0, 0], heat: Array(22).fill(0), warned: Array(22).fill(false), sentOff: [0, 0], look: "calm" }; let c = 0; for (let k = 0; k < 2000; k++) if (pickLevel(q, m3, q.players[5]) > 1) c++; return c / 20; };
    const full = heavy(1), empty = heavy(0.5);
    check("barra cheia: solta mesmo com gente na frente e evita cartão", wall && full < empty, `golpe médio ou forte de costas para o juiz: ${full.toFixed(0)}% com a barra cheia, ${empty.toFixed(0)}% sem`);
  }
  { // bola morta entre dois rivais que querem bater de primeira: alguém tem de ir até ela
    const go = (id: number, foe: number, x: number) => {
      const q = blank(1); put(q, id, x, 6); put(q, foe, x, 8.4); q.ball.pos = { x, y: 0.11, z: 7.2 }; q.ball.vel = { x: 0, y: 0, z: 0 }; q.ball.owner = null; q.ball.lastTouch = 21;
      const m = createAIMemory(6), c = decide(q, id, m); return c.moveZ > 0.5 && Math.abs(c.moveX) < 0.3;
    };
    check("bola solta e parada: vai até ela em vez de esperar para bater de primeira", go(3, 19, -42) && go(19, 3, -42), `zagueiro ${go(3, 19, -42)}, atacante ${go(19, 3, -42)}`);
  }
  { // o lutador do humano responde sozinho
    const q = blank(1); q.config.human = [true, false]; q.config.humanMode = "fight"; q.controlled[0] = 5; q.challenge = { from: 15, to: 5, t: 0, limit: 3 };
    const m = createAIMemory(1); let any = false;
    for (let k = 0; k < 180; k++) { const c = decide(q, 5, m); if (c.answer || c.challenge !== undefined || c.strike) any = true; q.t += DT; }
    check("IA não responde nem bate pelo lutador do humano", !any);
  }
  { // caído e goleiro com a bola na mão nunca são alvo; portador perto da área é
    let bad = 0, good = 0;
    for (let sd = 0; sd < 60; sd++) {
      const q = blank(1); put(q, 3, -38, 0); put(q, 20, -36.9, 0); give(q, 20); const m = createAIMemory(sd);
      for (let k = 0; k < 60; k++) { decide(q, 1, m); if (wantStrike(q, m, q.players[3])) { good++; break; } q.t += DT; }
      const w = blank(1); put(w, 3, -38, 0); put(w, 20, -36.9, 0); w.players[20].action = "down"; w.players[20].actionDur = 1; const m2 = createAIMemory(sd);
      const g = blank(1); put(g, 9, 47, 0); put(g, 11, 48, 0); give(g, 11); g.ball.held = true; const m3 = createAIMemory(sd);
      for (let k = 0; k < 60; k++) { if (wantStrike(w, m2, w.players[3]) || wantStrike(g, m3, g.players[9])) bad++; w.t += DT; g.t += DT; }
    }
    check("golpeia portador perto da área; nunca caído nem goleiro com a bola", bad === 0 && good > 40, `${good}/60 e ${bad} indevidos`);
  }
}

/** Arena: duelos completos pela simulação real. `bot` = humano que aperta os três botões ao acaso, 2 a 5 vezes por segundo. */
async function duels(): Promise<void> {
  const M = await import(MATCH.href);
  const { startDuel } = await import(new URL("../../src/futebol/sim/duel.ts", import.meta.url).href);
  const { getCtx } = await import(new URL("../../src/futebol/sim/ctx.ts", import.meta.url).href);
  const arena = (la: number, lb: number, bot: boolean | "bom", h: [number, number] = [1, 1], N = 60) => {
    const r = { ptA: 0, ha: 0, hb: 0, a: 0, b: 0, t: 0, ko: 0, flee: 0, fleeB: 0, dur: 0 };
    for (let sd = 0; sd < N; sd++) {
      const cfg = config(sd); cfg.human = [true, false]; cfg.humanMode = "fight";
      cfg.teams[1] = { ...cfg.teams[0], id: "x" }; // mesmos lutadores dos dois lados
      const s: MatchState = M.createMatch(cfg);
      for (let k = 0; k < 200; k++) M.stepMatch(s, [M.EMPTY_INPUT, null]);
      if (s.phase !== "play") continue;
      const i = 1 + (sd % 10); // mesma vaga, mesma arte e mesmos atributos
      const j = 11 + s.players.slice(11).findIndex((q) => q.def.number === s.players[i].def.number);
      const [a, b] = [s.players[i], s.players[j]];
      a.health = h[0]; b.health = h[1]; a.stamina = b.stamina = 1;
      startDuel(s, getCtx(s), a, b); const d = s.duel!; if (!bot) d.sides[0].human = false;
      let k = 0;
      const line: HumanInput[] = [];
      let next = 0, up = 0, btn = 0, rs = sd * 7919 + 7;
      const rnd = () => (rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0) / 4294967296;
      while (s.phase === "duel" && k++ < 3000) {
        s.aiLevel = [la, lb];
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, l = hyp(dx, dz) || 1;
        const inp: HumanInput = { ...M.EMPTY_INPUT, moveX: dx / l, moveZ: dz / l, };
        if (s.t > next) { btn = Math.floor(rnd() * 3); up = s.t + 0.08; next = s.t + 0.2 + rnd() * 0.3; }
        if (s.t < up) inp[(["passDown", "shootDown", "throughDown"] as const)[btn]] = true;
        // lutador bom: defende o forte, varia rápido e forte, especial cheio; enxerga tudo com 0,2 s de atraso
        if (bot === "bom" && s.duel) {
          const me = s.duel.sides[0], op = s.duel.sides[1], g = { ...M.EMPTY_INPUT, moveX: l > 1.2 ? dx / l : 0, moveZ: l > 1.2 ? dz / l : 0 }, pulse = k % 8 < 4;
          if (s.duel.hold) g.passDown = pulse;
          else if (me.special >= 1) g.throughDown = pulse;
          else if (op.move === "heavy" && op.moveTime < 0.4) g.sprint = true;
          else if (me.wind > 0.3 && k % 70 < 20) g.shootDown = k % 70 < 5;
          else if (me.wind > 0.2) g.passDown = k % 35 < 5;
          line.push(g);
        }
        M.stepMatch(s, [bot === "bom" ? (line[line.length - 13] ?? M.EMPTY_INPUT) : bot ? inp : null, null]);
      }
      r.ha += a.health / N; r.hb += b.health / N;
      if (d.winner === 0 || (d.winner === null && a.health > b.health)) r.ptA++; // na frente: venceu ou acabou o tempo com mais vida
      r.dur += d.t; if (d.winner === 0) r.a++; else if (d.winner === 1) r.b++; else r.t++;
      if (d.ending === "ko") r.ko++; if (d.ending === "flee") { r.flee++; if (d.winner === 0) r.fleeB++; }
    }
    return r;
  };
  const show = (n: string, r: ReturnType<typeof arena>) => { const N = r.a + r.b + r.t; return `${n} ${r.a}V ${r.t}E ${r.b}D, ${r.ko} nocautes, ${r.flee} fugas, ${(r.dur / N).toFixed(1)} s, na frente ${r.ptA}, vida ${r.ha.toFixed(2)} x ${r.hb.toFixed(2)}`; };
  const lf = arena(1, 0.25, false), nn = arena(0.5, 0.5, false), hurt = arena(0.5, 0.5, false, [1, 0.35]);
  const [b1, b2, bh, b3] = [0.25, 0.5, 0.75, 1].map((l) => arena(0.5, l, true));
  const g = [0.25, 0.5, 0.75, 1].map((l) => arena(0.5, l, "bom"));
  const wr = g.map((r) => r.ptA / 60);
  check("duelo: humano bom ganha cada vez menos por dificuldade, com vantagem no normal", wr[0] >= wr[1] && wr[1] > wr[2] && wr[2] >= wr[3] && wr[1] >= 0.55 && wr[3] <= 0.35, g.map((r, i) => show(["fácil", "normal", "difícil", "lenda"][i], r)).join(" | "));
  check("duelo: lenda bate fácil com atributos iguais", lf.a > lf.b * 2, show("", lf));
  check("duelo: iguais ficam equilibrados", Math.abs(nn.a - nn.b) <= 20, show("", nn));
  check("duelo: muito machucado ainda briga (foge em até metade)", hurt.fleeB <= 30, show("", hurt));
  const pc = (r: typeof b1) => r.a / 60;
  check("duelo: apertando ao acaso vence quase sempre no fácil, a maioria no normal, e sofre depois", pc(b1) >= 0.75 && pc(b2) >= 0.5 && pc(b2) <= 0.85 && pc(bh) <= 0.5 && pc(b3) <= 0.25, `${show("fácil", b1)} | ${show("normal", b2)} | ${show("difícil", bh)} | ${show("lenda", b3)}`);
}

// ------------------------------------------------------------------ partidas
interface Job {
  /** ia = IA x IA; luta = humano só briga; robo = humano que só corre para o gol. */
  kind?: "ia" | "luta" | "robo" | "forte";
  difficulty?: "normal" | "dificil" | "lenda";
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
  ended: boolean;
  duelT: number;
  off: [number, number];
  backs: number;
  streak: number;
}
const MATCH = new URL("../../src/futebol/sim/match.ts", import.meta.url);

/** Robô do juiz: segura J sem a bola; com ela, Shift reto ao gol e chute na área. 8 rumos e 0,2 s de atraso. */
function robot(empty: HumanInput): (s: MatchState) => HumanInput {
  const line: HumanInput[] = [];
  let cd = 0;
  return (s) => {
    const i = { ...empty }, id = s.controlled[0], d = s.attackDir[0];
    cd--;
    if (id !== null) {
      const p = s.players[id];
      if (s.setPiece?.team === 0) {
        if (s.setPiece.wait <= 0 && cd < 0) { i.moveX = d; i.passDown = true; cd = 20; } else if (cd === 19) i.passUp = true;
      } else if (s.ball.owner === id && s.phase === "play") {
        const gx = d * HL - p.pos.x, l = hyp(gx, p.pos.z);
        i.moveX = gx / l; i.moveZ = -p.pos.z / l; i.sprint = true;
        if (l < 17) { if (cd < 0) cd = 26; i.shootDown = cd > 8; i.shootUp = cd === 8; i.moveZ = s.players[11].pos.z > 0 ? -1 : 1; }
      } else i.passDown = s.phase === "play";
    }
    if (i.moveX || i.moveZ) { const a = (Math.round(Math.atan2(i.moveZ, i.moveX) / (Math.PI / 4)) * Math.PI) / 4; i.moveX = Math.cos(a); i.moveZ = Math.sin(a); }
    line.push(i);
    const k = line.length - 13, m = line[Math.max(0, k - (k % 6))];
    return { ...line[Math.max(0, k)], moveX: m.moveX, moveZ: m.moveZ, sprint: m.sprint };
  };
}

async function play(job: Job): Promise<Result> {
  const { createMatch, stepMatch, drainEvents, EMPTY_INPUT } = await import(MATCH.href);
  const cfg = config(job.seed, job.f, job.styles);
  if (job.kind === "luta" || job.kind === "robo") cfg.human = [true, false];
  if (job.kind === "luta") cfg.humanMode = "fight";
  if (job.kind === "forte") // time A 20 pontos acima na luta
    cfg.teams.forEach((t, k) => t.players.forEach((p) => { for (const a of ["golpe", "resistencia", "tecnica"] as const) p.fightAttrs[a] = 55 + (p.fightAttrs[a] - 70) * 0.4 + (k ? 0 : 20); }));
  if (job.kind === "robo") {
    const { TEAMS } = await import(new URL("../../src/futebol/data/teams.ts", import.meta.url).href);
    Object.assign(cfg, { teams: [TEAMS[0], TEAMS[1]], formations: ["4-4-2", "4-3-3"], difficulty: job.difficulty, adaptive: true, humanMode: "full" });
  }
  const bot = job.kind === "robo" ? robot(EMPTY_INPUT) : null;
  // no modo luta: aceita metade dos chamados e aperta o golpe rápido
  const brawler = (s: MatchState, k: number): HumanInput => {
    const c = s.challenge, i = { ...EMPTY_INPUT };
    if (c && s.players[c.to].team === 0 && c.t > 1) { if ((job.seed + Math.floor(s.t)) % 2) i.accept = true; else i.flee = true; }
    if (s.phase === "duel" && s.duel) { const d = s.duel, a = s.players[d.sides[0].player], b = s.players[d.sides[1].player], l = hyp(b.pos.x - a.pos.x, b.pos.z - a.pos.z) || 1; i.moveX = (b.pos.x - a.pos.x) / l; i.moveZ = (b.pos.z - a.pos.z) / l; i.passDown = k % 40 < 4; }
    return i;
  };
  const s: MatchState = createMatch(cfg);
  s.aiLevel = [...job.levels];
  const t0 = performance.now();
  let duelT = 0, backs = 0, streak = 0;
  const last: Record<number, number> = {}, row: Record<number, number> = {};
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
    if (!bot) s.aiLevel = [...job.levels]; // garante o nível pedido por time
    stepMatch(s, [bot ? bot(s) : job.kind === "luta" ? brawler(s, steps) : null, null]);
    steps++;
    for (const e of drainEvents(s)) {
      events[e.type] = (events[e.type] ?? 0) + 1;
      if (e.type === "hit" && s.phase !== "duel" && e.level) {
        // revide = acertou quem o tinha acertado há até 6 s; sequência = pancadas seguidas sem resposta, em 20 s
        const k = e.player! * 22 + e.target!, r = e.target! * 22 + e.player!;
        if (s.t - (last[r] ?? -99) < 6) backs++;
        row[k] = s.t - (last[k] ?? -99) < 20 ? (row[k] ?? 0) + 1 : 1;
        row[r] = 0;
        last[k] = s.t;
        if (e.fight !== "kungfu") streak = Math.max(streak, row[k]);
      }
    }
    if (s.phase === "duel") duelT += DT;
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
    if (hyp(s.ball.pos.x - lx, s.ball.pos.z - lz) > 1.5 || s.phase === "duel") {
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
    ended: s.phase === "fullTime",
    duelT,
    backs,
    streak,
    off: [...(s.referee?.sentOff ?? [0, 0])] as [number, number],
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
  strikes: number;
  calls: number;
  duels: number;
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
  const ev = (k: string) => rs.reduce((x, r) => x + (r.events[k] ?? 0), 0) / rs.length;
  const st = rs.reduce((x, r) => x + r.stats[0].strikes + r.stats[1].strikes, 0) / n, hit = rs.reduce((x, r) => x + r.stats[0].strikesHit + r.stats[1].strikesHit, 0) / n;
  console.log(
    `    luta por jogo: golpes ${st.toFixed(1)} (${hit.toFixed(1)} certos), chamados ${ev("challenge").toFixed(1)}, aceites ${ev("challengeAccept").toFixed(1)}, recusas ${ev("challengeRefuse").toFixed(1)}, duelos ${ev("duelStart").toFixed(1)}, fugas no duelo ${ev("flee").toFixed(1)}, nocautes ${ev("ko").toFixed(1)}, lesões ${ev("injury").toFixed(2)}, ambulâncias ${ev("ambulance").toFixed(2)}, expulsos ${ev("refSendOff").toFixed(2)} (pior time ${Math.max(...rs.map((r) => Math.max(...r.off)))}), amarelos ${ev("yellow").toFixed(1)}, revides ${(rs.reduce((x, r) => x + r.backs, 0) / n).toFixed(1)}, maior surra seguida ${Math.max(...rs.map((r) => r.streak))}, brigas com o juiz ${ev("refAttack").toFixed(2)}, juiz ignorou ${ev("refIgnore").toFixed(1)}, chutes de fogo ${ev("fireShot").toFixed(2)}, tempo em duelo ${(rs.reduce((x, r) => x + r.duelT, 0) / n).toFixed(0)} s, terminaram ${rs.filter((r) => r.ended).length}/${n}`,
  );
  return {
    strikes: st,
    calls: ev("challenge"),
    duels: ev("duelStart"),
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
  fightScenarios();
  await cost();
  if (!existsSync(MATCH)) {
    console.log("match.ts ainda não existe: partidas não rodadas");
    return;
  }
  await duels();
  if (!process.argv.includes("--rapido")) {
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
    // mais jogos no caso principal: com 16, só o acaso já muda a média em 1 chute
    for (let i = n; i < n * 2; i++)
      even.push({ seed: 100 + i, levels: [N, N], f: [forms[i % 4], forms[(i >> 1) % 4]], styles: [sty(i), sty(i + 1)] });
    const luta: Job[] = even.slice(0, Math.ceil(n * 0.75)).map((x) => ({ ...x, kind: "luta", seed: x.seed + 1000 }));
    const robo: Job[] = [];
    for (const difficulty of ["normal", "dificil", "lenda"] as const)
      for (let i = 0; i < (difficulty === "normal" ? n * 2 : n); i++) robo.push({ ...even[0], kind: "robo", difficulty, seed: 700 + i });
    const forte: Job[] = even.slice(0, Math.ceil(n * 0.75)).map((x) => ({ ...x, kind: "forte", seed: x.seed + 2000 }));
    const rs = await pool([...even, ...gap, ...luta, ...forte, ...robo], 3);
    const max = Math.max(...rs.filter((r) => r.job.kind !== "robo").map((r) => Math.abs(r.score[0] - r.score[1])));
    const a = report("IA x IA, normal x normal", rs.filter((r) => !r.job.kind && r.job.seed < 500));
    // normaliza: A = lenda
    const g = rs
      .filter((r) => !r.job.kind && r.job.seed >= 500)
      .map((r) =>
        r.job.levels[0] === L
          ? r
          : { ...r, score: [r.score[1], r.score[0]] as [number, number], stats: [r.stats[1], r.stats[0]] as [TeamStats, TeamStats] },
      );
    const b = report("IA x IA, lenda (A) x fácil", g);
    const c = report("modo luta: time A pela IA, humano só briga", rs.filter((r) => r.job.kind === "luta"));
    const h = report("IA x IA, time A +20 na luta", rs.filter((r) => r.job.kind === "forte"));
    check("time muito superior na luta: 1 duelo ou mais por partida", h.duels >= 1, h.duels.toFixed(1));
    check("sem goleada absurda (até 7 de diferença)", max <= 7, `maior diferença ${max}`);
    // a fuga se mede em partida: na arena os dois lados IA lutam com a regra da briga paralela, que é bem mais curta
    const flees = rs.filter((r) => !r.job.kind), nd = flees.reduce((x, r) => x + (r.events.duelStart ?? 0), 0), nf = flees.reduce((x, r) => x + (r.events.flee ?? 0), 0);
    check("fuga no duelo é exceção nas partidas (até 30%)", nf / nd <= 0.3, `${nf} de ${nd}`);
    const reds = rs.filter((r) => !r.job.kind && r.job.seed < 500);
    const avgOff = reds.reduce((x, r) => x + r.off[0] + r.off[1], 0) / reds.length;
    check("até 1 expulso por partida em média e no máximo 2 por time", avgOff <= 1 && rs.every((r) => Math.max(...r.off) <= 2), avgOff.toFixed(2));
    const yel = reds.reduce((x, r) => x + (r.events.yellow ?? 0), 0) / reds.length;
    check("perto de 1 amarelo por partida (0,6 a 1,6)", yel >= 0.6 && yel <= 1.6, yel.toFixed(2));
    check("há revide e ninguém bate 5 vezes seguidas no mesmo", reds.reduce((x, r) => x + r.backs, 0) > 0 && Math.max(...reds.map((r) => r.streak)) < 5, `${(reds.reduce((x, r) => x + r.backs, 0) / reds.length).toFixed(1)} revides, maior sequência ${Math.max(...reds.map((r) => r.streak))}`);
    check("todas as partidas terminam, sem travar", rs.every((r) => r.ended && r.stuck < 15));
    check("68% ou mais dos passes certos", a.pass >= 0.68, `${(a.pass * 100).toFixed(0)}%`);
    check("sem enxame (<5 a 5 m)", a.swarm < 5 && b.swarm < 5, a.swarm.toFixed(2));
    check("lenda vence bem mais que fácil", b.w >= b.l * 2 + 1 && b.w >= g.length * 0.5, `${b.w}V ${b.d}E ${b.l}D`);
    check("2 a 6 gols por partida", a.goals >= 2 && a.goals <= 6 && c.goals >= 2 && c.goals <= 6, `${a.goals.toFixed(1)} e ${c.goals.toFixed(1)} no modo luta`);
    check("10 ou mais chutes por partida", a.shots >= 10, a.shots.toFixed(1));
    check("10 a 25 golpes por partida", a.strikes >= 10 && a.strikes <= 25, a.strikes.toFixed(1));
    check("1 a 4 duelos por partida", a.duels >= 1 && a.duels <= 4 && c.duels >= 1 && c.duels <= 4, `${a.duels.toFixed(1)} e ${c.duels.toFixed(1)} no modo luta`);
    for (const [d, lo, hi] of [["normal", 0.4, 0.6], ["dificil", 0, 0.3], ["lenda", 0, 0.15]] as const) {
      const q = rs.filter((r) => r.job.difficulty === d), v = q.filter((r) => r.score[0] > r.score[1]).length, e = q.filter((r) => r.score[0] === r.score[1]).length;
      const go = (t: 0 | 1) => (q.reduce((x, r) => x + r.score[t], 0) / q.length).toFixed(1);
      check(`robô que só corre, ${d}: vence ${lo * 100} a ${hi * 100}%`, v / q.length >= lo && v / q.length <= hi, `${v}V ${e}E ${q.length - v - e}D, gols ${go(0)} x ${go(1)}`);
    }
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
