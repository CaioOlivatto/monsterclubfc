// Prova da simulação: node --experimental-strip-types scripts/futebol/sim-check.ts [--rapido] [--partidas N]
// 1) física e regras em cenas isoladas; 2) humano roteirizado; 3) partidas IA x IA completas em 3 workers.
import { Worker } from "node:worker_threads";
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { integrate, stepBall } from "../../src/futebol/sim/ball.ts";
import { BALL, DT, GOAL, PITCH, PLAYER, SPEED } from "../../src/futebol/sim/constants.ts";
import { getCtx, setAction } from "../../src/futebol/sim/ctx.ts";
import { performKick } from "../../src/futebol/sim/kick.ts";
import { createMatch, drainEvents, EMPTY_INPUT, stepMatch } from "../../src/futebol/sim/match.ts";
import { commitFoul, giveYellow, startRestart } from "../../src/futebol/sim/rules.ts";
import { gainBall, startTackle } from "../../src/futebol/sim/players.ts";
import type {
  BallState,
  HumanInput,
  KickCommand,
  MatchConfig,
  MatchEvent,
  MatchState,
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
const L = PITCH.halfLength,
  W = PITCH.halfWidth,
  R = BALL.radius;
const cfg = (
  seed = 1,
  human: [boolean, boolean] = [false, false],
  halfMinutes = 4,
): MatchConfig => ({
  teams: [TEAMS[0], TEAMS[1]],
  formations: ["4-4-2", "4-3-3"],
  difficulty: "normal",
  adaptive: false,
  halfMinutes,
  human,
  seed,
});
/** cena em jogo só com os jogadores pedidos (os outros ficam fora); time 0 ataca +x. */
function scene(
  who: Record<number, [number, number]>,
  ball: [number, number, number],
  vel: [number, number, number] = [0, 0, 0],
  seed = 1,
  human: [boolean, boolean] = [false, false],
): MatchState {
  const s = createMatch(cfg(seed, human));
  s.phase = "play";
  s.setPiece = null;
  s.phaseTime = 0;
  for (const p of s.players) {
    const at = who[p.id];
    if (at) {
      p.pos = { x: at[0], y: 0, z: at[1] };
      p.facing = p.team === 0 ? 0 : Math.PI;
    } else {
      p.sentOff = true;
      p.pos = { x: 0, y: 0, z: -39 };
    }
  }
  s.ball.pos = { x: ball[0], y: ball[1], z: ball[2] };
  s.ball.vel = { x: vel[0], y: vel[1], z: vel[2] };
  drainEvents(s);
  return s;
}
function run(
  s: MatchState,
  sec: number,
  stop: (e: MatchEvent[]) => boolean = () => false,
  input: (n: number) => HumanInput | null = () => null,
): MatchEvent[] {
  const all: MatchEvent[] = [];
  for (let i = 0; i < sec / DT; i++) {
    stepMatch(s, [input(i), null]);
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
const away = (s: MatchState) => {
  s.players[11].pos = { x: -10, y: 0, z: 30 };
}; // gol vazio
const has = (e: MatchEvent[], t: string) => e.some((x) => x.type === t);
const mk = (
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  sy = 0,
): BallState => ({
  pos: { x, y, z },
  vel: { x: vx, y: vy, z: vz },
  spin: { x: 0, y: sy, z: 0 },
  owner: null,
  held: false,
  lastTouch: null,
});
const fly = (b: BallState, sec: number, f?: () => void, h = {}) => {
  for (let i = 0; i < sec / DT; i++) {
    stepBall(b, DT, h);
    f?.();
  }
};

function physics(): void {
  console.log("\n== Física da bola");
  let b = mk(0, 5, 0, 0, 0, 0),
    top = 0,
    t = 0;
  fly(b, 3, () => {
    t += DT;
    if (t > 1.03) top = Math.max(top, b.pos.y);
  });
  check(
    "quique perde energia mas sobe",
    top > 1.2 && top < 3,
    `queda de 5 m volta a ${top.toFixed(2)} m`,
  );
  b = mk(0, R, 0, 12, 0, 0);
  fly(b, 15);
  check(
    "bola rolando para sozinha",
    Math.hypot(b.vel.x, b.vel.z) === 0 && b.pos.x > 15 && b.pos.x < 50,
    `12 m/s anda ${b.pos.x.toFixed(1)} m`,
  );
  const c1 = mk(-20, 1, 0, 25, 4, 0, 30),
    c0 = mk(-20, 1, 0, 25, 4, 0, 0);
  fly(c1, 0.8);
  fly(c0, 0.8);
  check(
    "efeito faz curva (Magnus)",
    Math.abs(c1.pos.z) > 0.8 && Math.abs(c0.pos.z) < 1e-9,
    `${c1.pos.z.toFixed(2)} m em 0,8 s`,
  );
  const e0 = mk(0, 30, 0, 30, 0, 0);
  for (let i = 0; i < 60; i++) integrate(e0, DT);
  check(
    "arrasto reduz a velocidade",
    e0.vel.x < 27 && e0.vel.x > 15,
    `${e0.vel.x.toFixed(1)} m/s após 1 s`,
  );

  // varredura densa: nenhum ponto de partida atravessa trave, travessão ou rede a 40 m/s
  let bad = 0,
    posts = 0;
  for (const side of [1, -1])
    for (let i = 0; i <= 40; i++) {
      const z = 3.72 + (i / 40 - 0.5) * 0.2,
        q = mk(side * (L - 4 - i * 0.013), 1, z, side * 40, 0, 0);
      let hit = false;
      fly(q, 0.3, undefined, {
        onPost: () => {
          hit = true;
        },
      });
      if (hit) posts++;
      else bad++;
      if (
        Math.abs(q.pos.x) > L &&
        Math.abs(q.pos.z) < 3.8 &&
        Math.abs(q.pos.z) > 3.66 &&
        q.pos.y < 2.5 &&
        Math.abs(q.pos.x) < L + 0.1
      )
        bad++;
    }
  check("trave sólida a 40 m/s", bad === 0, `${posts} batidas de 82`);
  bad = 0;
  for (let i = 0; i <= 40; i++) {
    const q = mk(L - 3 - i * 0.017, 2.5 + (i / 40 - 0.5) * 0.18, (i - 20) * 0.15, 40, 0.3, 0);
    let hit = false;
    fly(q, 0.15, undefined, {
      onPost: () => {
        hit = true;
      },
    });
    if (!hit) bad++;
  }
  check("travessão sólido a 40 m/s", bad === 0, `${41 - bad} de 41`);
  bad = 0;
  for (let i = 0; i < 200; i++) {
    // por dentro, qualquer ângulo
    const a = ((i % 20) / 19 - 0.5) * 1.5,
      y = 0.3 + (i % 9) * 0.22,
      z = ((i % 7) / 6 - 0.5) * 6.4;
    const q = mk(L + 0.2, y, z, 40 * Math.cos(a), ((i % 5) - 1) * 6, 40 * Math.sin(a));
    fly(q, 1.5);
    const out = q.pos.x > L + GOAL.depth || Math.abs(q.pos.z) > 3.72 || q.pos.y > 2.5;
    if (out && q.pos.x > L) bad++;
  }
  check("rede segura por dentro a 40 m/s", bad === 0, `${bad} escapes em 200`);
  bad = 0;
  for (let i = 0; i < 120; i++) {
    // por fora: lado, fundo e teto
    const k = i % 3,
      off = 0.3 + (i % 11) * 0.15;
    const q =
      k === 0
        ? mk(L + off, 0.8, 8, 0, 0, -40)
        : k === 1
          ? mk(L + 5, 1, off * 2 - 2, -40, 0, 0)
          : mk(L + off, 6, off * 2 - 2, 0, -40, 0);
    let inside = false;
    fly(q, 0.6, () => {
      if (q.pos.x > L && q.pos.x < L + GOAL.depth && Math.abs(q.pos.z) < 3.7 && q.pos.y < 2.45)
        inside = true;
    });
    if (inside) bad++;
  }
  check("rede não é atravessada por fora a 40 m/s", bad === 0, `${bad} em 120`);

  bad = 0;
  let touched = 0;
  for (let i = 0; i < 80; i++) {
    // jogador no caminho
    const off = ((i % 9) / 8 - 0.5) * 0.7,
      s = scene({ 5: [10, 0] }, [4 - (i % 13) * 0.05, 0.4 + (i % 5) * 0.3, off], [40, 0, 0], i + 1);
    s.ball.lastTouch = 16;
    let through = false;
    for (let n = 0; n < 24; n++) {
      stepMatch(s, [null, null]);
      const p = s.players[5],
        d = Math.hypot(s.ball.pos.x - p.pos.x, s.ball.pos.z - p.pos.z);
      if (d < PLAYER.radius - 0.01 && s.ball.pos.y < 1.7) through = true;
      if (
        s.ball.pos.x > p.pos.x + 0.5 &&
        Math.abs(s.ball.pos.z - p.pos.z) < 0.3 &&
        s.ball.vel.x > 34
      )
        through = true;
    }
    if (s.ball.lastTouch === 5) touched++;
    if (through) bad++;
  }
  check(
    "bola a 40 m/s não atravessa jogador",
    bad === 0 && touched === 80,
    `${touched} contatos de 80, ${bad} atravessadas`,
  );
}

function shoot(s: MatchState, id: number, k: Partial<KickCommand> = {}): void {
  gainBall(s, getCtx(s), s.players[id], false);
  performKick(
    s,
    getCtx(s),
    s.players[id],
    { type: "shot", dirX: 1, dirZ: 0, power: 0.7, ...k },
    null,
  );
}

function rules(): void {
  console.log("\n== Regras");
  let s = createMatch(cfg(3)),
    e: MatchEvent[] = [];
  check(
    "começa na saída com todos no próprio campo",
    s.phase === "kickoff" && s.players.every((p) => p.pos.x * s.attackDir[p.team] <= 0.01),
  );
  e = run(s, 8, () => s.phase === "play");
  check(
    "saída é cobrada",
    s.phase === "play" && (has(e, "pass") || has(e, "kick")),
    `${s.t.toFixed(1)} s`,
  );

  s = scene({ 9: [L - 12, 0], 11: [L - 1, 3] }, [L - 11.4, R, 0]);
  away(s);
  shoot(s, 9, { aim: { z: 1, y: 1 } });
  e = run(s, 2, () => s.phase === "goal");
  const g = e.find((x) => x.type === "goal");
  check(
    "gol conta para quem chutou",
    s.score[0] === 1 && g?.team === 0 && g.player === 9 && !g.ownGoal && s.scorers.length === 1,
  );
  const t0 = s.t;
  e = run(s, 8, () => s.phase === "kickoff");
  check(
    "comemoração ~4,5 s e saída do time que sofreu",
    s.phase === "kickoff" && Math.abs(s.t - t0 - 4.5) < 0.2 && s.setPiece?.team === 1,
  );

  s = scene({ 14: [L - 8, 0], 11: [L - 1, -3] }, [L - 7, 0.6, 1.5], [18, 0, 0]);
  s.ball.lastTouch = 14;
  e = run(s, 1, () => s.phase !== "play");
  check(
    "gol contra",
    s.score[0] === 1 && s.scorers[0]?.ownGoal === true && s.scorers[0].player === 14,
  );

  for (const [name, last, z, want, team] of [
    ["tiro de meta", 9, 9, "goalKick", 1],
    ["escanteio", 14, 9, "corner", 0],
  ] as const) {
    s = scene({ 9: [0, 0], 14: [0, 5], 0: [-50, 0], 11: [L - 1, 0] }, [L - 2, 1, z], [20, 0, 0]);
    s.ball.lastTouch = last;
    e = run(s, 1, () => s.phase !== "play");
    check(name, s.phase === want && s.setPiece?.team === team && has(e, want), s.phase);
    run(s, 12, () => s.phase === "play");
    check(`${name} é cobrado e volta ao jogo`, s.phase === "play", `${s.phaseTime.toFixed(1)} s`);
  }
  s = scene({ 9: [0, 20], 14: [5, 25], 0: [-50, 0], 11: [50, 0] }, [2, 1, W - 1], [0, 0, 15]);
  s.ball.lastTouch = 9;
  e = run(s, 1, () => s.phase !== "play");
  check("lateral para o outro time", s.phase === "throwIn" && s.setPiece?.team === 1);
  let held = false;
  e = run(s, 10, () => {
    held ||= s.ball.held;
    return s.phase === "play";
  });
  check(
    "lateral cobrado com as mãos",
    s.phase === "play" && held && s.players[14].action === "throw",
  );

  // linha: bola inteira precisa sair
  s = scene({ 9: [0, 0] }, [0, R, W + R - 0.02]);
  stepMatch(s, [null, null]);
  check("bola em cima da linha ainda está em jogo", s.phase === "play");

  console.log("\n== Impedimento");
  const off = (
    mate: [number, number],
    def: [number, number],
    restart: string | null,
    passer: [number, number] = [10, 0],
  ) => {
    const q = scene({ 6: passer, 9: mate, 11: [51, 0], 13: def }, [passer[0] + 0.5, R, passer[1]]);
    const c = getCtx(q);
    gainBall(q, c, q.players[6], false);
    performKick(
      q,
      c,
      q.players[6],
      { type: "short", dirX: 1, dirZ: 0, power: 0.5, targetId: 9 },
      restart,
    );
    c.offside && c.flight; // foto já tirada
    q.players[13].sentOff = false;
    q.players[13].pos.z = -30; // sai da disputa sem mudar a foto
    return run(q, 4, () => q.phase !== "play" || q.ball.owner === 9);
  };
  check("à frente do penúltimo: marca", has(off([30, 6], [25, 10], null), "offside"));
  check("atrás da linha: segue", !has(off([24, 6], [27, 10], null), "offside"));
  check("no próprio campo: segue", !has(off([-3, 6], [-20, 10], null, [-20, 0]), "offside"));
  check("atrás da bola: segue", !has(off([28, 8], [20, 14], null, [32, 0]), "offside"));
  for (const r of ["throwIn", "corner", "goalKick"])
    check(`sem impedimento em ${r}`, !has(off([30, 6], [25, 10], r), "offside"));
  {
    // posição no passe, não na recepção
    const q = scene({ 6: [10, 0], 9: [24, 8], 11: [51, 0], 13: [26, -20] }, [10.5, R, 0]);
    const c = getCtx(q);
    gainBall(q, c, q.players[6], false);
    q.players[9].vel.x = 7;
    performKick(
      q,
      c,
      q.players[6],
      { type: "through", dirX: 1, dirZ: 0.4, power: 0.5, targetId: 9 },
      null,
    );
    const ev = run(q, 5, () => q.phase !== "play" || q.ball.owner === 9);
    check(
      "sai de trás e recebe na frente: legal",
      !has(ev, "offside") && q.ball.owner === 9 && q.players[9].pos.x > 26,
      `dominou em x=${q.players[9].pos.x.toFixed(1)}`,
    );
  }
  {
    // impedido que não participa
    const q = scene({ 6: [10, 0], 9: [40, 25], 8: [20, 2], 11: [51, 0], 13: [25, -25] }, [
      10.5,
      R,
      0,
    ]);
    const c = getCtx(q);
    gainBall(q, c, q.players[6], false);
    performKick(
      q,
      c,
      q.players[6],
      { type: "short", dirX: 1, dirZ: 0, power: 0.4, targetId: 8 },
      null,
    );
    const ev = run(q, 3, () => q.ball.owner === 8);
    check("impedido que não toca na bola não pune", !has(ev, "offside") && q.ball.owner === 8);
  }

  console.log("\n== Faltas, cartões e pênalti");
  s = scene({ 5: [0, 0], 16: [1, 0], 17: [3, 2], 9: [10, 0], 11: [51, 0], 0: [-51, 0] }, [
    1.4,
    R,
    0,
  ]);
  commitFoul(s, getCtx(s), s.players[5], s.players[16], false, false);
  check(
    "falta dá tiro livre à vítima",
    s.phase === "freeKick" && s.setPiece?.team === 1 && s.stats[0].fouls === 1,
  );
  let min = 99;
  run(s, 12, () => {
    if (s.phase !== "play" && s.setPiece!.wait <= 0)
      for (const p of s.players)
        if (p.team === 0 && !p.sentOff)
          min = Math.min(min, Math.hypot(p.pos.x - s.setPiece!.pos.x, p.pos.z - s.setPiece!.pos.z));
    return s.phase === "play";
  });
  check(
    "adversários a 9,15 m na cobrança",
    s.phase === "play" && min >= 9.14,
    `mínimo ${min.toFixed(2)} m`,
  );
  s = scene({ 5: [-45, 5], 20: [-44, 5], 0: [-51, 0], 11: [51, 0], 3: [-40, 0], 17: [-38, 4] }, [
    -43.6,
    R,
    5,
  ]);
  commitFoul(s, getCtx(s), s.players[5], s.players[20], false, false);
  check(
    "falta na área é pênalti",
    s.phase === "penalty" && s.setPiece?.team === 1 && Math.abs(s.setPiece.pos.x + L - 11) < 0.01,
  );
  let clean = true;
  e = run(s, 12, () => {
    if (s.phase === "penalty" && s.setPiece!.wait <= 0)
      for (const p of s.players)
        if (!p.sentOff && p.index !== 0 && p.id !== s.setPiece!.taker && p.pos.x < -L + 16.5)
          clean = false;
    return s.phase !== "penalty";
  });
  check("só cobrador e goleiro na área; vira chute", clean && has(e, "shot"));
  s = scene({ 5: [0, 0], 16: [1, 0], 0: [-50, 0], 11: [50, 0] }, [1, R, 0]);
  giveYellow(s, getCtx(s), s.players[5]);
  const y1 = s.players[5].sentOff;
  giveYellow(s, getCtx(s), s.players[5]);
  check("segundo amarelo expulsa", !y1 && s.players[5].sentOff && s.stats[0].reds === 1);
  let fouls = 0,
    cards = 0,
    wins = 0,
    down = 0;
  for (let i = 1; i <= 120; i++) {
    // carrinho por trás
    const q = scene(
      { 5: [1.9, 0.1], 16: [0, 0], 0: [-50, 0], 11: [50, 0] },
      [-0.5, R, 0],
      [0, 0, 0],
      i,
    );
    const c = getCtx(q);
    gainBall(q, c, q.players[16], false);
    q.players[16].vel.x = -3;
    startTackle(q, c, q.players[5], "slide");
    const ev = run(q, 0.6, (a) => has(a, "foul"));
    if (has(ev, "foul")) fouls++;
    if (has(ev, "yellow") || has(ev, "red")) cards++;
    if (has(ev, "tackle")) wins++;
    if (q.players[16].action === "stumble") down++;
  }
  check(
    "carrinho por trás derruba, dá falta e cartão",
    fouls > 40 && cards > 15 && down > 50,
    `${fouls} faltas, ${cards} cartões, ${wins} limpos, ${down} quedas em 120`,
  );
  wins = 0;
  fouls = 0;
  for (let i = 1; i <= 120; i++) {
    // em pé, de frente
    const q = scene(
      { 14: [1.7, 0], 9: [0, 0], 0: [-50, 0], 11: [50, 0] },
      [0.6, R, 0],
      [0, 0, 0],
      i,
    );
    const c = getCtx(q);
    gainBall(q, c, q.players[9], false);
    startTackle(q, c, q.players[14], "stand");
    const ev = run(q, 0.4, () => q.phase !== "play");
    if (has(ev, "tackle")) wins++;
    if (has(ev, "foul")) fouls++;
  }
  check(
    "desarme em pé de frente funciona e raramente é falta",
    wins > 45 && fouls < 20,
    `${wins} ganhos, ${fouls} faltas em 120`,
  );

  console.log("\n== Bola parada nunca trava");
  for (const ph of ["kickoff", "throwIn", "corner", "goalKick", "freeKick", "penalty"] as const) {
    const q = createMatch(cfg(5, [true, false])); // humano que não aperta nada
    const pos = {
      kickoff: [0, 0],
      throwIn: [10, W],
      corner: [L - 0.3, W - 0.3],
      goalKick: [-L + 5.5, 6],
      freeKick: [20, 5],
      penalty: [L - 11, 0],
    }[ph];
    startRestart(q, getCtx(q), ph, 0, { x: pos[0], y: R, z: pos[1] });
    run(
      q,
      20,
      () => q.phase === "play",
      () => EMPTY_INPUT,
    );
    check(`${ph} com humano parado cobra sozinho`, q.phase === "play", `${q.t.toFixed(1)} s`);
  }

  console.log("\n== Relógio");
  s = createMatch(cfg(9, [false, false], 1));
  const dir1 = s.attackDir[0];
  let half = false,
    sw = false,
    stop1 = 0,
    ends: MatchEvent[] = [];
  ends = run(s, 260, () => {
    if (s.phase === "halfTime") {
      half = true;
      stop1 = Math.max(stop1, s.clock);
    }
    if (s.half === 2 && s.attackDir[0] === -dir1) sw = true;
    return s.phase === "fullTime";
  });
  check(
    "dois tempos com troca de lado e fim",
    half && sw && s.phase === "fullTime" && has(ends, "halfTime") && has(ends, "fullTime"),
  );
  check(
    "acréscimo depois dos 45",
    stop1 >= 2700 + 60 && s.clock >= 5400 + 60,
    `1º tempo até ${(stop1 / 60).toFixed(1)}, fim em ${(s.clock / 60).toFixed(1)}`,
  );
  check(
    "apito final longo",
    ends.some((x) => x.whistle === "final"),
  );
  {
    // ataque claro no fim: espera, mas encerra
    const q = scene({ 9: [30, 0], 11: [51, 0] }, [30.5, R, 0]);
    q.half = 2;
    q.clock = 5400 + 59;
    q.stoppage = 1;
    gainBall(q, getCtx(q), q.players[9], false);
    const from = q.t;
    let seen = 0;
    for (let i = 0; i < 40 / DT && q.phase !== "fullTime"; i++) {
      stepMatch(q, [null, null]);
      if (q.clock > 5460) seen++;
      if (q.ball.owner !== 9 && q.phase === "play" && getCtx(q).shot === null) {
        q.players[9].pos = { x: 30, y: 0, z: 0 };
        gainBall(q, getCtx(q), q.players[9], false);
      }
      if (q.phase !== "play" && q.phase !== "fullTime") {
        q.phase = "play";
        q.setPiece = null;
        gainBall(q, getCtx(q), q.players[9], false);
      }
    }
    check(
      "juiz espera o ataque claro, mas sempre encerra",
      q.phase === "fullTime" && seen * DT > 0.5 && q.t - from < 30,
      `${(seen * DT).toFixed(1)} s além`,
    );
  }
}

function keeper(): void {
  console.log("\n== Goleiro");
  const series = (d: number, z: number, aimZ: number, lvl: number, n = 150, pw = 0.72) => {
    let goals = 0,
      saves = 0,
      dives = 0,
      caught = 0;
    for (let i = 1; i <= n; i++) {
      const s = scene(
        { 9: [L - d, z], 11: [L - 1, z * 0.12] },
        [L - d + 0.5, R, z],
        [0, 0, 0],
        i * 7,
      );
      s.aiLevel = [lvl, lvl];
      run(s, 0.3);
      if (s.ball.owner !== 9 || s.phase !== "play") {
        s.players[9].pos.x = L - d;
        s.ball.pos = { x: L - d + 0.5, y: R, z };
      }
      shoot(s, 9, { power: pw, aim: { z: aimZ, y: 0.7 } });
      let dv = false;
      const e = run(s, 1.6, () => {
        dv ||= s.players[11].action === "dive";
        return s.phase === "goal";
      });
      if (s.score[0]) goals++;
      if (has(e, "save")) saves++;
      if (has(e, "catch")) caught++;
      if (dv) dives++;
    }
    return { goals: goals / n, saves: saves / n, dives: dives / n, caught: caught / n };
  };
  const f = (r: { goals: number; saves: number; dives: number; caught: number }) =>
    `gol ${(r.goals * 100).toFixed(0)}%, defesa ${(r.saves * 100).toFixed(0)}%, mergulho ${(r.dives * 100).toFixed(0)}%, encaixe ${(r.caught * 100).toFixed(0)}%`;
  const far = series(25, 3, 0.5, 0.5),
    mid = series(16, 0, 2.7, 0.5),
    close = series(8, 1, -2.9, 0.5),
    easy = series(16, 0, 2.7, 0.1),
    hard = series(16, 0, 2.7, 1);
  check("chute de longe no meio é defendido", far.goals < 0.15, f(far));
  check(
    "chute de 16 m no canto: mergulha e disputa",
    mid.dives > 0.5 && mid.goals > 0.2 && mid.goals < 0.8,
    f(mid),
  );
  check("chute de 8 m no canto é perigoso", close.goals > 0.45, f(close));
  check(
    "nível muda a defesa",
    easy.goals > hard.goals + 0.05,
    `fácil ${f(easy)} | lenda ${f(hard)}`,
  );
  let par = 0,
    bad = 0;
  for (let i = 1; i <= 60; i++) {
    const s = scene(
      { 0: [-51.5, 0], 20: [-30, 0], 3: [-35, 14], 13: [40, 0] },
      [-40, 1.1, 0],
      [-27, 1.5, 2 * (i % 2 ? 1 : -1)],
      i,
    );
    s.ball.lastTouch = 20;
    getCtx(s).shot = { by: 20, team: 1, t: 0, counted: false, danger: 0 };
    let was = false,
      h = 0;
    run(s, 9, () => {
      if (s.ball.held && s.ball.owner === 0) {
        was = true;
        h += DT;
      }
      return was && !s.ball.held;
    });
    if (was) {
      par++;
      if (s.ball.held || h > 5.5) bad++;
    }
  }
  check("goleiro encaixa e repõe", par > 5 && bad === 0, `${par} encaixes`);
  const s = scene(
    { 0: [-51, 0], 3: [-35, 12], 20: [20, 0], 11: [51, 0] },
    [-46, R, 0],
    [0, 0, 0],
    4,
    [true, false],
  );
  gainBall(s, getCtx(s), s.players[0], true);
  let steps = 0;
  run(
    s,
    8,
    () => {
      steps++;
      return !s.ball.held;
    },
    () => EMPTY_INPUT,
  );
  check(
    "goleiro humano parado repõe em ~5 s",
    !s.ball.held && steps * DT > 4 && steps * DT < 6.2,
    `${(steps * DT).toFixed(1)} s`,
  );
  const q = scene(
    { 0: [-51, 0], 3: [-35, 12], 20: [20, 0], 11: [51, 0] },
    [-46, R, 0],
    [0, 0, 0],
    4,
    [true, false],
  );
  gainBall(q, getCtx(q), q.players[0], true);
  run(
    q,
    0.6,
    () => false,
    (n) => ({ ...EMPTY_INPUT, moveX: 0.8, moveZ: 0.6, passDown: n < 5, passUp: n === 5 }),
  );
  check("goleiro humano repõe por passe", !q.ball.held && q.controlled[0] === 3);
}

function movement(): void {
  console.log("\n== Jogadores");
  const s = scene({ 9: [-20, 0] }, [40, R, 20], [0, 0, 0], 1, [true, false]);
  stepMatch(s, [{ ...EMPTY_INPUT, moveX: 1, sprint: true }, null]);
  check("responde ao comando no mesmo passo", s.players[9].vel.x > 0.1);
  let top = 0,
    t90 = 0;
  run(
    s,
    5,
    () => {
      top = Math.max(top, s.players[9].vel.x);
      if (!t90 && s.players[9].vel.x > 7) t90 = s.t;
      return false;
    },
    () => ({ ...EMPTY_INPUT, moveX: 1, sprint: true }),
  );
  check(
    "acelera com inércia até o teto",
    top > 7.3 && top <= SPEED.sprintMax && t90 > 0.7,
    `7 m/s em ${t90.toFixed(2)} s, máx ${top.toFixed(2)}`,
  );
  const x0 = s.players[9].pos.x;
  let back = 0;
  run(
    s,
    2,
    () => {
      back++;
      return s.players[9].vel.x < 0;
    },
    () => ({ ...EMPTY_INPUT, moveX: -1 }),
  );
  check(
    "inverter a corrida custa tempo e espaço",
    back * DT > 0.3 && s.players[9].pos.x - x0 > 0.8,
    `${(back * DT).toFixed(2)} s, ${(s.players[9].pos.x - x0).toFixed(1)} m`,
  );
  check("fôlego cai no pique", s.players[9].stamina < 0.85);

  const d = scene({ 9: [-30, 0] }, [-29.5, R, 0], [0, 0, 0], 1, [true, false]);
  gainBall(d, getCtx(d), d.players[9], false);
  let far = 0,
    near = 9,
    lost = 0;
  run(
    d,
    6,
    () => {
      const p = d.players[9],
        q = Math.hypot(d.ball.pos.x - p.pos.x, d.ball.pos.z - p.pos.z);
      far = Math.max(far, q);
      near = Math.min(near, q);
      if (d.ball.owner !== 9) lost++;
      return false;
    },
    (n) => {
      const a = Math.floor(n / 50) * 1.3;
      return { ...EMPTY_INPUT, moveX: Math.cos(a), moveZ: Math.sin(a), sprint: n % 120 > 60 };
    },
  );
  check(
    "conduz por toques com curvas fechadas",
    lost < 12 && far < 1.95 && far > 0.8,
    `bola entre ${near.toFixed(2)} e ${far.toFixed(2)} m, ${lost} quadros sem posse`,
  );
  const c = scene({ 5: [0, 0], 16: [0.9, 0] }, [30, R, 20]);
  let mn = 9;
  for (let i = 0; i < 60; i++) {
    c.players[5].vel.x = 4;
    c.players[16].vel.x = -4;
    stepMatch(c, [null, null]);
    mn = Math.min(
      mn,
      Math.hypot(
        c.players[5].pos.x - c.players[16].pos.x,
        c.players[5].pos.z - c.players[16].pos.z,
      ),
    );
  }
  check("corpos não se atravessam", mn > 0.55, `mínimo ${mn.toFixed(2)} m`);
}

function human(): void {
  console.log("\n== Humano roteirizado");
  // passe, recepção com troca, enfiada, lançamento, cruzamento, primeira, chute
  const tap =
    (k: "pass" | "lob" | "through" | "shoot", hold: number, mx: number, mz: number, at = 5) =>
    (n: number): HumanInput => ({
      ...EMPTY_INPUT,
      moveX: mx,
      moveZ: mz,
      [`${k}Down`]: n >= at && n < at + hold,
      [`${k}Up`]: n === at + hold,
    });
  const base = (
    seed: number,
    extra: Record<number, [number, number]> = {},
    at: [number, number] = [0, 0],
  ) => {
    const s = scene(
      { 6: at, 11: [51, 0], 0: [-51, 0], 15: [49, -31], 16: [49, 31], ...extra },
      [at[0] + 0.5, R, at[1]],
      [0, 0, 0],
      seed,
      [true, false],
    );
    gainBall(s, getCtx(s), s.players[6], false);
    return s;
  };
  let good = 0;
  for (let i = 1; i <= 30; i++) {
    const s = base(i, { 9: [14, 6], 10: [14, -10] });
    run(s, 3, () => s.ball.owner === 9, tap("pass", 6, 0.9, 0.38));
    if (s.ball.owner === 9 && s.controlled[0] === 9) good++;
  }
  check("passe curto vai ao companheiro mirado e troca o controle", good >= 27, `${good}/30`);
  good = 0;
  for (let i = 1; i <= 30; i++) {
    const s = base(i, { 9: [40, 18], 13: [44, -20], 14: [46, 25] });
    let hi = 0;
    run(
      s,
      5,
      () => {
        hi = Math.max(hi, s.ball.pos.y);
        return s.ball.owner === 9;
      },
      tap("lob", 30, 0.91, 0.41),
    );
    if (s.ball.owner === 9 && hi > 3) good++;
  }
  check("lançamento por cima chega", good >= 18, `${good}/30`);
  good = 0;
  for (let i = 1; i <= 30; i++) {
    const s = base(i, { 9: [12, 5], 13: [20, -14] });
    s.players[9].vel.x = 5;
    let px = 0;
    run(
      s,
      5,
      () => {
        if (!px && getCtx(s).pass) px = s.players[9].pos.x;
        return s.ball.owner === 9;
      },
      tap("through", 20, 1, 0.2),
    );
    if (s.ball.owner === 9 && s.players[9].pos.x > px + 4) good++;
  }
  check("enfiada cai no espaço à frente", good >= 22, `${good}/30`);
  good = 0;
  let heads = 0;
  for (let i = 1; i <= 40; i++) {
    const s = base(i, { 9: [44, -1], 13: [40, 10] }, [43, 26]);
    const e = run(
      s,
      4,
      (a) => has(a, "shot") || s.phase !== "play",
      (n) => ({ ...tap("lob", 25, 0.2, -1)(n), shootDown: n > 45 && n < 60, shootUp: n === 60 }),
    );
    if (e.some((x) => x.type === "pass") && getCtx(s)) good++;
    if (e.some((x) => x.type === "shot" && x.player === 9 && (x.pos?.y ?? 0) > 0.5)) heads++;
  }
  check(
    "cruzamento da ponta + finalização de primeira com buffer",
    good >= 38 && heads >= 12,
    `${heads}/40 finalizados no ar`,
  );
  {
    let low = 0,
      over = 0;
    for (let i = 1; i <= 40; i++)
      for (const h of [20, 60]) {
        const s = base(i, {}, [L - 20, 0]);
        away(s);
        let y = 0;
        run(
          s,
          3,
          () => {
            if (!y && s.ball.pos.x > L) y = s.ball.pos.y;
            return s.phase !== "play";
          },
          tap("shoot", h, 1, 0),
        );
        if (h === 20 && s.phase === "goal") low++;
        if (h === 60 && s.phase !== "goal") over++;
      }
    check(
      "chute na medida entra, força demais vai por cima",
      low >= 32 && over >= 20,
      `${low}/40 entram, ${over}/40 por cima`,
    );
  }
  {
    let l = 0,
      r = 0;
    for (let i = 1; i <= 30; i++)
      for (const sd of [-1, 1]) {
        const s = base(i, {}, [L - 16, 0]);
        away(s);
        run(s, 3, () => s.phase !== "play", tap("shoot", 25, 0.6, 0.8 * sd));
        if (s.phase === "goal" && Math.sign(s.ball.pos.z) === sd) sd < 0 ? l++ : r++;
      }
    check("direcional escolhe o canto", l >= 20 && r >= 20, `${l}/30 e ${r}/30`);
  }
  {
    let beat = 0,
      lostNo = 0;
    for (let i = 1; i <= 60; i++)
      for (const use of [true, false]) {
        const s = base(i, { 13: [6, 0] });
        s.aiLevel[1] = 0.5;
        let done = false;
        run(
          s,
          3.5,
          () => s.players[6].pos.x > s.players[13].pos.x + 1.5 || s.ball.owner === 13,
          () => {
            const d = Math.hypot(
              s.players[6].pos.x - s.players[13].pos.x,
              s.players[6].pos.z - s.players[13].pos.z,
            );
            const sk = use && !done && d < 1.9;
            if (sk) done = true;
            return {
              ...EMPTY_INPUT,
              moveX: done ? 0.75 : 1,
              moveZ: done ? 0.65 : 0,
              sprint: true,
              skill: sk,
            };
          },
        );
        if (s.ball.owner === 6 && s.players[6].pos.x > s.players[13].pos.x + 1)
          use ? beat++ : lostNo++;
      }
    check(
      "drible na hora certa passa mais que correr reto",
      beat > lostNo + 8 && beat > 25,
      `com drible ${beat}/60, sem ${lostNo}/60`,
    );
  }
  {
    const s = scene(
      { 5: [-10, 0], 3: [-14, 8], 20: [0, 0], 11: [51, 0], 0: [-51, 0] },
      [-0.5, R, 0],
      [0, 0, 0],
      3,
      [true, false],
    );
    gainBall(s, getCtx(s), s.players[20], false);
    const d0 = 10;
    run(
      s,
      1.2,
      () => false,
      () => ({ ...EMPTY_INPUT, passDown: true, throughDown: true }),
    );
    const h = getCtx(s).human[0].helper;
    check(
      "pressão aproxima e chama o 2º marcador",
      Math.hypot(
        s.players[s.controlled[0]!].pos.x - s.ball.pos.x,
        s.players[s.controlled[0]!].pos.z - s.ball.pos.z,
      ) <
        d0 - 3 &&
        (h !== null || s.ball.owner !== 20),
    );
  }
  {
    const s = createMatch(cfg(2, [true, false]));
    run(
      s,
      6,
      () => s.phase === "play",
      () => EMPTY_INPUT,
    );
    const before = s.controlled[0];
    const ids = new Set<number | null>([before]);
    gainBall(s, getCtx(s), s.players[20], false);
    run(
      s,
      1,
      () => false,
      () => EMPTY_INPUT,
    );
    for (let k = 0; k < 3; k++) {
      stepMatch(s, [{ ...EMPTY_INPUT, switchPlayer: true }, null]);
      ids.add(s.controlled[0]);
    }
    check("troca manual muda o jogador", ids.size >= 2);
  }

  // robô humano jogando partida inteira só com HumanInput
  let goals = 0,
    against = 0,
    shots = 0,
    passes = 0,
    okp = 0,
    skills = 0;
  const out: string[] = [];
  for (const seed of [11, 12, 13]) {
    const s = createMatch({ ...cfg(seed, [true, false], 3), difficulty: "facil" });
    const ev = bot(s);
    goals += s.score[0];
    against += s.score[1];
    shots += s.stats[0].shots;
    passes += s.stats[0].passes;
    okp += s.stats[0].passesOk;
    skills += ev.filter((e) => e.type === "skill" && e.team === 0).length;
    out.push(s.score.join("x"));
    if (s.phase !== "fullTime") fails.push("partida do robô não terminou");
  }
  check(
    "humano roteirizado dribla, passa, chuta e marca",
    goals > 0 && shots > 5 && okp > 20 && skills > 0,
    `${out.join(", ")}; ${shots} chutes, ${okp}/${passes} passes, ${skills} dribles`,
  );
}
/** dois humanos apertando tudo ao acaso: nada pode travar nem quebrar. */
function fuzz(): void {
  console.log("\n== Dois humanos com comandos aleatórios");
  let done = 0,
    stuck = 0,
    jumps = 0,
    reds = 0,
    fouls = 0;
  const N = 6;
  for (let seed = 1; seed <= N; seed++) {
    const s = createMatch({ ...cfg(seed, [true, true], 2), adaptive: true });
    let r = seed * 7919;
    const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
    const mkI = (): HumanInput => ({ ...EMPTY_INPUT }),
      cur = [mkI(), mkI()];
    let prev = s.players.map((p) => ({ ...p.pos }));
    for (let i = 0; i < 420 / DT && s.phase !== "fullTime"; i++) {
      for (const c of cur) {
        c.skill = rnd() < 0.01;
        c.switchPlayer = rnd() < 0.01;
        if (rnd() < 0.03) {
          const a = rnd() * 6.283;
          c.moveX = Math.cos(a);
          c.moveZ = Math.sin(a);
          c.sprint = rnd() < 0.5;
        }
        for (const k of ["pass", "lob", "through", "shoot"] as const) {
          const was = c[`${k}Down`],
            now = was ? rnd() > 0.05 : rnd() < 0.008;
          c[`${k}Down`] = now;
          c[`${k}Up`] = was && !now;
        }
      }
      stepMatch(s, [cur[0], cur[1]]);
      const bad = invariants(s);
      if (bad) {
        fails.push(`aleatório ${seed}: ${bad}`);
        break;
      }
      if (s.phase !== "play" && s.phaseTime > 16) stuck++;
      for (const p of s.players) {
        if (
          !p.sentOff &&
          s.phase !== "kickoff" &&
          Math.hypot(p.pos.x - prev[p.id].x, p.pos.z - prev[p.id].z) > 0.6
        )
          jumps++;
      }
      prev = s.players.map((p) => ({ ...p.pos }));
      drainEvents(s);
    }
    if (s.phase === "fullTime") done++;
    reds += s.stats[0].reds + s.stats[1].reds;
    fouls += s.stats[0].fouls + s.stats[1].fouls;
  }
  check(
    "partidas terminam sem travar",
    done === N && stuck === 0,
    `${done}/${N}, ${fouls} faltas, ${reds} vermelhos`,
  );
  check("ninguém dá salto de posição com a bola rolando", jumps <= N, `${jumps} saltos`);
}
function bot(s: MatchState): MatchEvent[] {
  const all: MatchEvent[] = [];
  let hold = 0,
    key: "pass" | "shoot" | null = null,
    next = 0,
    sk = 0;
  for (let i = 0; i < 700 / DT && s.phase !== "fullTime"; i++) {
    const inp: HumanInput = { ...EMPTY_INPUT },
      id = s.controlled[0],
      p = id === null ? null : s.players[id],
      dir = s.attackDir[0];
    if (p) {
      const mine = s.ball.owner === p.id,
        dg = Math.hypot(dir * L - p.pos.x, p.pos.z);
      let nd = 99,
        nz = 0;
      for (const o of s.players)
        if (o.team === 1 && !o.sentOff && (o.pos.x - p.pos.x) * dir > -0.5) {
          const d = Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z);
          if (d < nd) {
            nd = d;
            nz = o.pos.z - p.pos.z;
          }
        }
      if (mine) {
        const gx = dir * L - p.pos.x,
          gz = -p.pos.z,
          l = Math.hypot(gx, gz) || 1;
        inp.moveX = gx / l;
        inp.moveZ = gz / l - (nd < 5 ? Math.sign(nz || 1) * 0.5 : 0);
        inp.sprint = nd > 4;
        if (dg < 20) inp.moveZ = p.pos.z > 0 ? -0.8 : 0.8;
        if (!key && s.t > next) {
          if (dg < 20 || s.phase === "penalty") {
            key = "shoot";
            hold = 26;
          } else if (nd < 4 || s.phase !== "play") {
            if (nd < 2 && s.t > sk) {
              inp.skill = true;
              sk = s.t + 2;
            } else {
              key = "pass";
              hold = 8;
            }
          }
        }
      } else if (s.ball.owner !== null && s.players[s.ball.owner].team === 1) {
        inp.passDown = true;
        inp.throughDown = true;
        key = null;
      }
      if (key) {
        hold--;
        if (hold > 0) inp[`${key}Down`] = true;
        else {
          inp[`${key}Up`] = true;
          key = null;
          next = s.t + 0.5;
        }
      }
    }
    stepMatch(s, [inp, null]);
    const bad = invariants(s);
    if (bad) {
      fails.push(bad);
      break;
    }
    all.push(...drainEvents(s));
  }
  return all;
}

async function matches(n: number): Promise<void> {
  console.log(`\n== ${n} partidas IA x IA, 4 min por tempo`);
  const a = play(101, 0.5),
    b = play(101, 0.5);
  check("mesma semente, mesma partida", a.hash === b.hash);
  const w = 3,
    lists: number[][] = Array.from({ length: w }, () => []);
  for (let i = 0; i < n; i++) lists[i % w].push(i + 1);
  const res: Result[] = [];
  await Promise.all(
    lists
      .filter((l) => l.length)
      .map(
        (seeds) =>
          new Promise<void>((done, fail) => {
            const k = new Worker(new URL("./sim-play.ts", import.meta.url), {
              workerData: { seeds, halfMinutes: 4 },
            });
            k.on("message", (r: Result) => res.push(r));
            k.on("error", fail);
            k.on("exit", () => done());
          }),
      ),
  );
  check("todas as partidas rodaram", res.length === n);
  const probs = res.flatMap((r) => r.problems.map((p) => `semente ${r.seed}: ${p}`));
  check(
    "sem NaN, sem fuga da bola, teto de velocidade, sem travar, todas terminam",
    probs.length === 0,
    probs.slice(0, 4).join("; "),
  );
  const goals = res.map((r) => r.score[0] + r.score[1]);
  const avg = (f: (r: Result) => number) =>
    (res.reduce((x, r) => x + f(r), 0) / res.length).toFixed(1);
  const sum = (k: keyof Result["stats"][0]) => avg((r) => r.stats[0][k] + r.stats[1][k]);
  const p = res.reduce((x, r) => x + r.stats[0].passes + r.stats[1].passes, 0),
    po = res.reduce((x, r) => x + r.stats[0].passesOk + r.stats[1].passesOk, 0);
  console.log("médias por partida (dois times somados)");
  console.table({
    gols: avg((r) => r.score[0] + r.score[1]),
    chutes: sum("shots"),
    "no alvo": sum("shotsOnTarget"),
    defesas: sum("saves"),
    passes: sum("passes"),
    "passes certos %": ((po / p) * 100).toFixed(0),
    desarmes: sum("tackles"),
    faltas: sum("fouls"),
    amarelos: sum("yellows"),
    vermelhos: sum("reds"),
    escanteios: sum("corners"),
    impedimentos: sum("offsides"),
    laterais: avg((r) => r.events.throwIn ?? 0),
    "tiros de meta": avg((r) => r.events.goalKick ?? 0),
    "penaltis (total)": res.reduce((x, r) => x + (r.events.penalty ?? 0), 0),
    "gols contra (total)": res.reduce((x, r) => x + r.ownGoals, 0),
    "ms por partida": avg((r) => r.ms),
  });
  console.log(
    "placares:",
    res
      .sort((x, y) => x.seed - y.seed)
      .map((r) => r.score.join("x"))
      .join(" "),
  );
  const typical = goals.filter((g) => g <= 6).length / goals.length;
  check(
    "placar plausível",
    typical >= 0.85 && Math.max(...goals) <= 10 && goals.some((g) => g > 0),
    `${(typical * 100).toFixed(0)}% com 0 a 6 gols, máximo ${Math.max(...goals)}`,
  );
}

const t0 = performance.now(),
  arg = process.argv.indexOf("--partidas");
physics();
rules();
keeper();
movement();
human();
fuzz();
await matches(arg > 0 ? Number(process.argv[arg + 1]) : process.argv.includes("--rapido") ? 6 : 30);
console.log(
  `\n${ok} verificações passaram, ${fails.length} falharam, ${((performance.now() - t0) / 1000).toFixed(0)} s`,
);
for (const f of fails) console.log("  FALHA:", f);
process.exitCode = fails.length ? 1 : 0;
