// Confere times e narração. Uso: node --experimental-strip-types scripts/futebol/som-check.ts
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { ART_TECHNIQUES } from "../../src/futebol/audio/techniques.ts";
import { FORMATIONS } from "../../src/futebol/sim/formations.ts";
import { createCommentary, MAX_LINE } from "../../src/futebol/audio/commentary.ts";
import { cpuTeam } from "../../src/futebol/integration/club-team.ts";
import type {
  BodyZone,
  MatchEvent,
  MatchEventType,
  MatchState,
  Role,
  TeamDef,
  TeamId,
} from "../../src/futebol/sim/types.ts";

// ---------- times ----------
const ROLES: Role[] = ["GOL", "ZAG", "LAT", "VOL", "MEI", "PON", "ATA"];
// Troca de papel aceitável quando a formação pede alguém que o elenco não tem.
const NEAR: Record<Role, Role[]> = {
  GOL: [],
  ZAG: ["VOL", "LAT"],
  LAT: ["ZAG", "PON", "VOL"],
  VOL: ["ZAG", "MEI"],
  MEI: ["VOL", "PON"],
  PON: ["MEI", "ATA", "LAT"],
  ATA: ["PON", "MEI"],
};
const MAIN = new Set(["4-4-2", "4-3-3", "3-5-2", "4-2-3-1"]);
const improvised: string[] = [];
const names = new Set<string>();
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const distance = (a: string, b: string) =>
  Math.hypot(
    ...[1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)),
  );

for (const t of TEAMS) {
  assert.equal(t.players.length, 11, `${t.name}: 11 titulares`);
  assert.equal(t.short.length, 3);
  assert.ok(existsSync(`public${t.crest}`), `${t.name}: escudo existe`);
  for (const c of Object.values(t.colors)) assert.match(c, /^#[0-9A-F]{6}$/i);
  for (const s of Object.values(t.style)) assert.ok(s >= 0 && s <= 1);
  assert.equal(t.players[0].role, "GOL");
  assert.equal(new Set(t.players.map((p) => p.number)).size, 11, `${t.name}: números únicos`);
  for (const [i, p] of t.players.entries()) {
    assert.ok(ROLES.includes(p.role));
    assert.equal(p.role === "GOL", i === 0);
    assert.ok(p.name.length >= 4 && p.name.length <= 10, `${p.name}: nome curto`);
    assert.ok(!names.has(p.name), `${p.name}: nome repetido`);
    names.add(p.name);
    for (const [k, v] of Object.entries(p.attrs))
      assert.ok(Number.isInteger(v) && v >= 1 && v <= 99, `${p.name}.${k}`);
    assert.ok(p.fight in ART_TECHNIQUES, `${p.name}: arte ${p.fight}`);
    for (const k of ["golpe", "resistencia", "tecnica"] as const) {
      const v = p.fightAttrs[k];
      assert.ok(Number.isInteger(v) && v >= 1 && v <= 99, `${p.name}.${k}`);
    }
    assert.ok(i === 0 ? p.attrs.goleiro >= 60 : p.attrs.goleiro < 20);
  }
  for (const [id, slots] of Object.entries(FORMATIONS)) {
    // Melhor encaixe possível: exato = 0, próximo = 1, improvisado = 10.
    const memo = new Map<string, number>();
    const best = (slot: number, used: number): number => {
      if (slot === 11) return 0;
      const key = `${slot},${used}`,
        hit = memo.get(key);
      if (hit !== undefined) return hit;
      let m = Infinity;
      for (let i = 1; i < 11; i++) {
        if (used & (1 << i)) continue;
        const want = slots[slot].role,
          has = t.players[i].role;
        const cost = want === has ? 0 : NEAR[want].includes(has) ? 1 : 10;
        m = Math.min(m, cost + best(slot + 1, used | (1 << i)));
      }
      memo.set(key, m);
      return m;
    };
    const cost = best(1, 0);
    // Só as quatro principais são exigidas; 11 titulares não cobrem as 16 sem improviso.
    if (MAIN.has(id)) assert.ok(cost <= 3, `${t.name} em ${id}: ${cost} adaptações`);
    if (cost >= 10) improvised.push(`${t.short} ${id}`);
    else if (MAIN.has(id))
      console.log(`${t.short} ${id}: ${10 - cost} no papel exato, ${cost} em papel vizinho`);
  }
}
console.log(`formações com alguém improvisado: ${improvised.join(", ") || "nenhuma"}`);
const overall = (i: number) => {
  const vals = TEAMS[i].players.slice(1).flatMap((p) => {
    const { goleiro: _, ...rest } = p.attrs;
    return Object.values(rest);
  });
  return vals.reduce((a, b) => a + b, 0) / vals.length;
};
console.log(
  `força média de linha: ${TEAMS.map((t, i) => `${t.short} ${overall(i).toFixed(1)}`).join(", ")}`,
);
assert.ok(Math.abs(overall(0) - overall(1)) < 1.5, "forças equilibradas");
// Luta: médias próximas, variedade em cada time e as onze artes presentes na partida.
const fightAvg = TEAMS.map((t) =>
  (["golpe", "resistencia", "tecnica"] as const).map(
    (k) => t.players.slice(1).reduce((sum, p) => sum + p.fightAttrs[k], 0) / 10,
  ),
);
for (const k of [0, 1, 2])
  assert.ok(Math.abs(fightAvg[0][k] - fightAvg[1][k]) < 2, "luta equilibrada");
for (const t of TEAMS)
  assert.ok(new Set(t.players.map((p) => p.fight)).size >= 7, `${t.name}: artes variadas`);
assert.equal(
  new Set(TEAMS.flatMap((t) => t.players.map((p) => p.fight))).size,
  Object.keys(ART_TECHNIQUES).length,
);
console.log(
  `luta (golpe/resistência/técnica): ${TEAMS.map((t, i) => `${t.short} ${fightAvg[i].map((v) => v.toFixed(1)).join("/")}`).join(", ")}`,
);
const kits = TEAMS.flatMap((t) => [t.colors.shirt, t.colors.keeper]);
for (let i = 0; i < kits.length; i++) {
  assert.ok(distance(kits[i], "#2F7D32") > 110, `${kits[i]} se confunde com o gramado`);
  for (let j = i + 1; j < kits.length; j++)
    assert.ok(distance(kits[i], kits[j]) > 110, `${kits[i]} x ${kits[j]}`);
}
console.log(
  `luminância das camisas: ${TEAMS.map((t) => luminance(t.colors.shirt).toFixed(2)).join(" x ")}`,
);

// ---------- narração ----------
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function fakeState(teams: TeamDef[] = TEAMS): MatchState {
  previous = "";
  const players = teams.slice(0, 2).flatMap((t, team) =>
    t.players.map((def, index) => ({
      id: team * 11 + index,
      team: team as TeamId,
      index,
      def,
      role: def.role,
    })),
  );
  return {
    config: { teams: [teams[0], teams[1]] },
    t: 0,
    half: 1,
    clock: 0,
    phase: "play",
    score: [0, 0],
    players,
    ball: { lastTouch: 9, owner: null, pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } },
  } as unknown as MatchState;
}
const said: string[] = [];
/** Última fala do narrador em teste; cada partida nova começa sem memória. */
let previous = "";
function check(line: string | null) {
  if (line === null) return;
  assert.ok(line.length <= MAX_LINE, `longa (${line.length}): ${line}`);
  assert.ok(!/[{}]|undefined|NaN| {2}/.test(line), line);
  assert.notEqual(line, previous, "repetiu a frase anterior");
  previous = line;
  said.push(line);
}
const goal = (team: TeamId, player: number, extra: Partial<MatchEvent> = {}): MatchEvent => ({
  type: "goal",
  t: 0,
  team,
  player,
  ...extra,
});

{
  // roteiro com contexto: 0-1, 1-1, 2-1 (virada), fim
  const s = fakeState(),
    c = createCommentary(random);
  const step = (dt: number, e: MatchEvent[]) => {
    s.t += dt;
    const l = c.handle(e, s);
    check(l);
    return l;
  };
  assert.ok(step(0, [{ type: "kickoff", t: 0 }]));
  s.score = [0, 1];
  s.clock = 900;
  assert.match(step(20, [goal(1, 20)])!, /Marulho|Baiacor|Ondrico|Nadirol/);
  s.score = [1, 1];
  s.clock = 2000;
  assert.match(step(20, [goal(0, 9)])!, /igual|mpat/);
  s.score = [2, 1];
  s.half = 2;
  s.clock = 4000;
  assert.match(step(20, [goal(0, 10)])!, /vir/i);
  s.score = [2, 2];
  s.clock = 5300;
  assert.match(step(20, [goal(1, 21)])!, /FINAL|apagar|fim/);
  assert.match(step(5, [{ type: "fullTime", t: 0 }])!, /empat|igual|2 x 2/);
  assert.equal(c.handle([{ type: "bounce", t: 0 }], s), null);
}
// Milhares de eventos em ordem aleatória, com os nossos times e com clubes de nome comprido do jogo.
const long = ["Guardiões Mistos", "Colosso de Pedra"].map((name, i) => {
  const t = cpuTeam({ id: String(i), name }, 60);
  return { ...t, players: t.players.map((p) => ({ ...p, name: p.name.padEnd(14, "o") })) };
});
for (const teams of [TEAMS, long]) {
  const types: MatchEventType[] = [
    "whistle",
    "kick",
    "pass",
    "shot",
    "bounce",
    "post",
    "net",
    "goal",
    "save",
    "catch",
    "tackle",
    "foul",
    "strike",
    "hit",
    "block",
    "down",
    "ko",
    "duelStart",
    "duelEnd",
    "flee",
    "injury",
    "ambulance",
    "challenge",
    "challengeAccept",
    "challengeRefuse",
    "refIgnore",
    "refWarn",
    "refStop",
    "refSendOff",
    "refAttack",
    "suspension",
    "yellow",
    "red",
    "furyReady",
    "fireShot",
    "fireGoal",
    "fireSaved",
    "offside",
    "throwIn",
    "corner",
    "goalKick",
    "freeKick",
    "penalty",
    "halfTime",
    "fullTime",
    "kickoff",
    "nearMiss",
    "skill",
  ];
  const s = fakeState(teams),
    c = createCommentary(random);
  for (let i = 0; i < 20000; i++) {
    s.t += 0.5;
    s.clock = (i * 3) % 5400;
    s.half = s.clock < 2700 ? 1 : 2;
    const type = types[Math.floor(random() * types.length)];
    const team = (random() < 0.5 ? 0 : 1) as TeamId;
    const e: MatchEvent = { type, t: s.t, team, player: team * 11 + Math.floor(random() * 11) };
    e.target = (team === 0 ? 11 : 0) + Math.floor(random() * 11);
    e.heavy = random() < 0.3;
    if (random() < 0.7) e.level = (1 + Math.floor(random() * 3)) as 1 | 2 | 3;
    e.injury = random() < 0.5 ? "leve" : "grave";
    e.retaliation = random() < 0.3;
    if (type === "suspension") e.power = random() < 0.5 ? 0.8 : 1;
    s.referee = { look: "watch", marked: s.players.map((p) => p.id % 3 === 0) } as never;
    s.players[e.player!].action = random() < 0.2 ? "special" : "strike";
    if (type === "goal") {
      s.score[team] = (s.score[team] + 1) % 12;
      e.ownGoal = random() < 0.1;
      e.assist = team * 11 + 3;
    }
    check(c.handle([e], s));
  }
}
{
  // gol contra que vira o jogo não pode exaltar quem errou
  const s = fakeState(),
    c = createCommentary(random);
  s.score = [0, 1];
  check(c.handle([goal(1, 20)], s));
  s.score = [1, 1];
  s.t = 20;
  check(c.handle([goal(0, 9)], s));
  s.score = [2, 1];
  s.t = 40;
  const line = c.handle([goal(0, 13, { ownGoal: true })], s);
  check(line);
  assert.match(line!, /contra/i);
}
{
  // eventos comuns e frequentes: o narrador precisa calar
  const s = fakeState(),
    c = createCommentary(random);
  let lines = 0;
  for (let i = 0; i < 600; i++) {
    s.t += 0.5;
    if (c.handle([{ type: i % 2 ? "tackle" : "shot", t: s.t, player: i % 22 }], s)) lines++;
  }
  console.log(`falas em 5 min de lances comuns sem parar: ${lines}`);
  assert.ok(lines <= 80);
}
{
  // os 33 golpes têm fala que cabe na tela, no campo (nível) e no duelo (technique)
  const seen = new Set<string>();
  for (const [art, list] of Object.entries(ART_TECHNIQUES))
    list.forEach((technique, i) => {
      assert.ok(!seen.has(technique), `${technique} em duas artes`);
      seen.add(technique);
      for (const duel of [false, true]) {
        const s = fakeState(long),
          c = createCommentary(() => 0);
        s.t = 50;
        const e: MatchEvent = {
          type: "hit",
          t: 50,
          player: duel ? 4 : 3,
          target: duel ? 14 : 15,
        };
        if (duel) s.duel = { sides: [{ player: 4, technique }, { player: 14 }] } as never;
        else Object.assign(e, { fight: art, level: i + 1 });
        const line = c.handle([e], s);
        assert.ok(line, `${art} ${technique}: sem fala`);
        check(line);
      }
    });
  assert.equal(seen.size, 33);
}
{
  // juiz, cartões, fim de briga e chute de fogo: a fala certa para cada fato, uma vez só
  const name = (id: number) => TEAMS[id < 11 ? 0 : 1].players[id % 11].name;
  const scene = (events: Omit<MatchEvent, "t">[], set: (s: MatchState) => void = () => {}) => {
    const s = fakeState(),
      c = createCommentary(random);
    s.t = 100;
    set(s);
    const say = (more: Omit<MatchEvent, "t">[]) => {
      const l = c.handle(
        more.map((e) => ({ ...e, t: s.t })),
        s,
      );
      check(l);
      return l ?? "";
    };
    return { s, say, first: say(events) };
  };
  const show: string[] = [];
  const expect = (l: string, re: RegExp, who?: number) => {
    assert.match(l, re);
    if (who !== undefined) assert.ok(l.includes(name(who)), `${l} sem ${name(who)}`);
    show.push(l);
  };
  const foul = { type: "foul", player: 5, target: 14 } as const;
  for (let round = 0; round < 8; round++) {
    show.length = 0;
    const look = (v: "away" | "watch") => (s: MatchState) =>
      void (s.referee = { look: v } as MatchState["referee"]);
    expect(scene([{ type: "refIgnore", player: 5 }], look("away")).first, /juiz/i);
    expect(scene([{ type: "refIgnore", player: 5 }], look("watch")).first, /costas|Cadê/, 5);
    expect(scene([{ type: "refWarn", player: 5 }]).first, /juiz/i, 5);
    expect(scene([{ type: "refStop" }]).first, /juiz/i);
    expect(scene([foul, { type: "yellow", player: 5 }]).first, /amarelo/i, 5);
    const twice = [foul, { type: "yellow", player: 5 }, { type: "red", player: 5 }] as const;
    const second = scene([...twice, { type: "refSendOff", player: 5 }], (s) => {
      s.players[5].yellows = 2;
    });
    expect(second.first, /amarelo/i, 5);
    second.s.t = 103;
    assert.equal(second.say([{ type: "bounce" }]), "", "expulsão contada duas vezes");
    expect(scene([foul, { type: "red", player: 5 }]).first, /vermelho|expuls/i, 5);
    expect(scene([{ type: "refSendOff", player: 5 }]).first, /vermelho|expuls/i, 5);

    // fuga: primeiro a moral de quem fugiu, depois quem ficou cresce (com e sem duelo principal)
    for (const quiet of [false, true]) {
      const fled = scene(
        [
          { type: "flee", player: 14, target: 9 },
          { type: "duelEnd", player: 9, target: 14 },
        ],
        (s) => {
          if (!quiet)
            s.duel = { ending: "flee", winner: 0, sides: [{ player: 9 }, { player: 14 }] } as never;
        },
      );
      expect(fled.first, /moral|confiança|murchou/i, 14);
      fled.s.t = 102;
      expect(fled.say([{ type: "bounce" }]), /cresceu|moral|confiança|maior/i, 9);
    }
    const slept = scene([{ type: "ko", player: 14 }], (s) => {
      s.duel = {
        ending: "submission",
        winner: 0,
        sides: [{ player: 9 }, { player: 14 }],
      } as never;
    });
    expect(slept.first, /apagou|dormiu|soneca/, 14);

    // fogo: chute, gol e defesa; quem é goleiro vem do elenco, seja quem for o autor do evento
    expect(scene([{ type: "furyReady", team: 0 }]).first, /Chamas Rubras/);
    const fire = scene([{ type: "fireShot", player: 9 }]);
    expect(fire.first, /fogo/i, 9);
    fire.s.t = 101;
    expect(fire.say([{ type: "fireGoal", player: 11 }]), /./, 11);
    fire.s.t = 101.2;
    fire.s.score = [1, 0];
    expect(fire.say([{ type: "goal", team: 0, player: 9 }]), /1 a 0/, 9);
    assert.match(show.at(-1)!, /FOGO|queimou|goleiro/);
    const saved = scene([{ type: "fireShot", player: 9 }]);
    saved.s.t = 101;
    expect(saved.say([{ type: "fireSaved", player: 11 }]), /fogo|incêndio/i, 11);
  }
  console.log(show.map((l) => `  ${l}`).join("\n"));
}
{
  // cena do cartão, briga com o juiz, nocaute no gramado e revide
  const show: string[] = [];
  /** Partida parada: o narrador é chamado a cada 0,1 s, com ou sem evento. */
  const film = (teams: TeamDef[] = TEAMS) => {
    const s = fakeState(teams),
      c = createCommentary(random);
    s.t = 100;
    s.referee = { look: "watch", marked: Array(22).fill(false) } as never;
    return {
      s,
      run(seconds: number, ...events: Omit<MatchEvent, "t">[]) {
        const out: string[] = [];
        for (let i = 0; i < Math.round(seconds * 10); i++) {
          const l = c.handle(i ? [] : events.map((e) => ({ ...e, t: s.t })), s);
          check(l);
          if (l) out.push(l);
          s.t += 0.1;
        }
        return out;
      },
    };
  };
  const card = (s: MatchState, color: "yellow" | "red" | "warning", stage: string, player = 5) =>
    void (s.card = {
      player,
      card: color,
      second: false,
      stage,
      t: 0,
      human: false,
      hits: 0,
    } as never);
  let asides = 0;
  for (let round = 0; round < 40; round++) {
    const teams = round % 2 ? long : TEAMS;
    const who = (id: number) => teams[id < 11 ? 0 : 1].players[id % 11].name;
    show.length = 0;
    for (const color of ["yellow", "red"] as const) {
      const f = film(teams);
      card(f.s, color, "arrive");
      const extra = color === "red" ? [{ type: "refSendOff", player: 5 } as const] : [];
      assert.deepEqual(
        f.run(
          1.5,
          { type: "foul", player: 5 },
          { type: color, player: 5 },
          { type: "refStop", player: 5 },
          ...extra,
        ),
        [],
        "o cartão só é dito quando aparece",
      );
      card(f.s, color, "show");
      const said = f.run(1.5);
      assert.equal(said.length, 1);
      assert.match(said[0], color === "red" ? /vermelho|expuls/i : /amarelo/i);
      card(f.s, color, "react");
      said.push(...f.run(2));
      card(f.s, color, "leave");
      said.push(...f.run(2.5));
      f.s.card = null;
      said.push(...f.run(8));
      if (color === "yellow") {
        assert.ok(said.length <= 2, said.join(" | "));
        assert.ok(said.every((l) => l.includes(who(5))));
      } else {
        // expulsão: o cartão, a torcida punida revoltada e, às vezes, a saída
        assert.ok(said.length >= 2 && said.length <= 3, said.join(" | "));
        assert.ok(said[1].includes(teams[0].name), said[1]);
        assert.match(said[1], /torcida|fúria|conforma/);
      }
      asides += said.length - 1;
      show.push(...said);
    }
    {
      // pular a cena antes do cartão aparecer não apaga a notícia
      const f = film(teams);
      card(f.s, "yellow", "arrive");
      assert.equal(f.run(0.5, { type: "yellow", player: 5 }).length, 0);
      f.s.card = null;
      assert.match(f.run(1)[0], /amarelo/i);
    }
    {
      // a bronca tem cena própria, e a saída de campo não repete o vermelho
      const f = film(teams);
      f.s.referee!.marked![5] = true;
      card(f.s, "warning", "arrive");
      assert.equal(f.run(2).length, 0);
      card(f.s, "warning", "show");
      assert.match(f.run(1, { type: "refWarn", player: 5 })[0], /Que isso|Bronca feia|Eu sei/);
      card(f.s, "warning", "leave");
      assert.equal(f.run(3).length, 0);
      card(f.s, "red", "show");
      assert.equal(f.run(4, { type: "red", player: 5 }).length, 1);
      f.s.card = null;
      assert.equal(f.run(3, { type: "refSendOff", player: 5 }).length, 0);
    }
    for (const games of [4, 5]) {
      const f = film(teams);
      card(f.s, "yellow", "show");
      f.run(2, { type: "yellow", player: 5 });
      card(f.s, "yellow", "brawl");
      const said = f.run(1, { type: "refAttack", player: 5, power: 0.4 });
      for (let i = 0; i < 4; i++)
        said.push(...f.run(0.5, { type: "refAttack", player: 5, power: 1 }));
      card(f.s, "red", "leave");
      if (round % 4 < 2) f.s.players[5].suspension = games;
      said.push(
        ...f.run(
          8,
          { type: "red", player: 5 },
          { type: "refSendOff", player: 5 },
          { type: "suspension", player: 5, power: games / 5 },
        ),
      );
      assert.equal(said.length, 2, said.join(" | "));
      assert.match(said[0], /juiz/i);
      assert.match(said[1], new RegExp(`${games} jogos`));
      show.push(...said);
    }
    for (const siren of [true, false]) {
      // nocaute no gramado: nocaute, maca (ou ambulância, se não volta) e bronca, uma vez cada
      const f = film(teams);
      f.s.players[14].action = "ko";
      f.s.players[14].outTime = siren ? Infinity : 30;
      f.s.players[14].actionTime = 0;
      f.s.referee!.marked![5] = true;
      const said = f.run(
        2.6,
        { type: "ko", player: 14 },
        { type: "injury", player: 14, injury: "grave" },
        ...(siren ? [{ type: "ambulance", player: 14 } as const] : []),
        { type: "refWarn", player: 5, target: 14 },
      );
      f.s.players[14].action = "stretcher";
      said.push(...f.run(12));
      if (!siren) {
        // recuperou, voltou e caiu de novo: outra maca, antes de o resgate congelar o jogo (0,9 s)
        const g = f.s.players[14];
        g.action = "idle";
        g.outTime = 0;
        f.run(10);
        g.action = "ko";
        g.outTime = 30;
        g.actionTime = 0;
        const again = f.run(0.5, { type: "ko", player: 14 });
        g.actionTime = 0.85;
        again.push(...f.run(0.5));
        assert.equal(again.length, 2, again.join(" | "));
        assert.match(again[1], /\bmaca\b/i);
        f.s.t += 10;
      }
      const about = (re: RegExp) => said.filter((l) => re.test(l)).length;
      assert.equal(about(/\bmaca\b/i), siren ? 0 : 1, said.join(" | "));
      assert.equal(about(/ambulância/i), siren ? 1 : 0, said.join(" | "));
      assert.equal(about(/Que isso|Bronca feia|Eu sei/), 1, said.join(" | "));
      assert.ok(said.length <= 4, said.join(" | "));
      show.push(...said);
      // daí em diante está na mira
      assert.match(f.run(8, { type: "refWarn", player: 5 })[0], /mira|desgruda|atrás/);
      assert.match(f.run(8, { type: "yellow", player: 5 })[0], /amarelo/i);
    }
    {
      // revide: quem começou leva a culpa, quem devolveu não
      const f = film(teams);
      const back = { type: "hit", player: 14, target: 5, retaliation: true, level: 3 } as const;
      const said = f.run(1, back, { type: "yellow", player: 5 });
      assert.match(said[0], /começ/i);
      assert.ok(said[0].includes(who(5)));
      assert.match(f.run(8, { type: "refWarn", player: 5 })[0] ?? "Começ", /começ|juiz/i);
      // sem marca no evento, vale a conta do juiz; e a advertência ao revide culpa o outro
      const h = film(teams);
      h.s.referee!.provoked = { [5 * 22 + 14]: 4 };
      h.run(1, { type: "hit", player: 14, target: 5, level: 3 });
      assert.match(h.run(5, { type: "yellow", player: 5 }).join(), /começ/i);
      const told = film(teams).run(1, {
        type: "refWarn",
        player: 14,
        target: 5,
        retaliation: true,
      });
      assert.ok(told[0].includes(who(5)) && !told[0].includes(who(14)), told[0]);
      const g = film(teams);
      g.run(1, back);
      g.s.t += 9;
      const free = g.run(4, { type: "refIgnore", player: 14, target: 5, retaliation: true });
      assert.ok(free[0].includes(who(14)) && /troco|devolveu|começou/.test(free[0]), free[0]);
      g.s.t += 20;
      assert.doesNotMatch(g.run(1, { type: "yellow", player: 5 })[0], /começ/i);
      show.push(said[0], free[0]);
    }
    if (round === 0) console.log(show.map((l) => `  ${l}`).join("\n"));
  }
  assert.ok(asides >= 50 && asides < 110, `reações ao cartão: ${asides} em 80`);
  {
    // briga: nocaute que levanta sozinho não chama maca; lesão grave traz a ambulância
    for (const grave of [false, true]) {
      const f = film(),
        p = f.s.players[14];
      f.s.duel = { winner: 0, ending: "ko", sides: [{ player: 9 }, { player: 14 }] } as never;
      p.action = "ko";
      p.actionTime = 0;
      p.outTime = grave ? Infinity : 20;
      const said = f.run(
        1.5,
        { type: "ko", player: 14 },
        ...(grave ? [{ type: "ambulance", player: 14 } as const] : []),
      );
      f.s.duel = null;
      p.actionTime = 2;
      said.push(...f.run(6));
      const rides = said.filter((l) => /maca|ambulância/i.test(l)).length;
      assert.equal(rides, grave ? 1 : 0, said.join(" | "));
    }
  }
  // o revide não aumenta a conversa
  const talk = (retaliation: boolean) => {
    const f = film();
    let n = 0;
    for (let i = 0; i < 1500; i++)
      n += f.run(0.4, {
        type: "hit",
        player: i % 11,
        target: 11 + (i % 11),
        level: 1,
        retaliation,
      }).length;
    return n;
  };
  const plain = talk(false),
    back = talk(true);
  console.log(`10 min de golpes: ${plain} falas sem revide, ${back} com revide em todos`);
  assert.ok(back <= plain * 1.25 + 3);
}
{
  // roteiro de duelo: abre, nocaute, lesão e ambulância, cada fala com tempo de leitura
  const s = fakeState(),
    c = createCommentary(random);
  const at = (t: number, ...e: Omit<MatchEvent, "t">[]) => {
    s.t = t;
    const l = c.handle(
      e.map((x) => ({ ...x, t })),
      s,
    );
    check(l);
    return l;
  };
  const who = { player: 9, target: 14 };
  const loser = TEAMS[1].players[3].name;
  const show = [at(100, { type: "duelStart", ...who })];
  s.players[14].outTime = Infinity;
  show.push(at(110, { type: "ko", ...who }, { type: "injury", player: 14, injury: "grave" }));
  assert.ok(show[1]!.includes(loser), show[1]!);
  assert.equal(at(110.5, { type: "bounce" }), null, "segura a lesão até dar tempo de ler");
  show.push(at(112, { type: "bounce" }));
  assert.match(show[2]!, /médico|Lesão|Melhoras/);
  show.push(at(116, { type: "ambulance", player: 14 }));
  assert.ok(show[3]!.includes(loser));
  // gol logo depois da briga fala na hora
  s.score = [1, 0];
  show.push(at(116.2, goal(0, 9)));
  assert.match(show[4]!, /1 a 0/);
  console.log(show.map((l) => `  ${l}`).join("\n"));
}
{
  // chamado para a briga: chama, responde na hora, e o mesmo fato não é contado duas vezes
  const a = TEAMS[0].players[9].name,
    b = TEAMS[1].players[3].name;
  for (const reply of ["challengeAccept", "challengeRefuse"] as const)
    for (let round = 0; round < 12; round++) {
      const s = fakeState(),
        c = createCommentary(random);
      s.t = 100;
      const call = c.handle([{ type: "challenge", t: 100, player: 9, target: 14 }], s);
      check(call);
      assert.ok(call?.includes(a) && call.includes(b), String(call));
      s.t = 100.5;
      const twin = reply === "challengeAccept" ? "duelStart" : "flee";
      const line = c.handle(
        [
          { type: twin, t: s.t, player: 14, target: 9 },
          { type: reply, t: s.t, player: 14, target: 9 },
        ],
        s,
      );
      check(line);
      assert.ok(line?.includes(b), `${reply}: ${line}`);
      s.t = 103;
      assert.equal(c.handle([{ type: "bounce", t: s.t }], s), null, `${reply}: repetiu`);
      if (round === 0) console.log(`  ${call}\n  ${line}`);
    }
}
{
  // fim de duelo: quem fugiu fala primeiro; sem vencedor, a roda se desfaz
  const s = fakeState(),
    c = createCommentary(random);
  s.t = 100;
  const fled = c.handle(
    [
      { type: "flee", t: 100, player: 14, target: 9 },
      { type: "duelEnd", t: 100, player: 9, target: 14 },
    ],
    s,
  );
  check(fled);
  assert.ok(fled?.includes(TEAMS[1].players[3].name), String(fled));
  s.t = 120;
  const draw = c.handle([{ type: "duelEnd", t: 120 }], s);
  check(draw);
  assert.match(draw!, /sem vencedor|Ninguém|cansaram/);
}
{
  // machucados: cada parte de cada jogador é narrada uma vez ao aparecer e uma ao ficar grave
  const zones: BodyZone[] = ["face", "armL", "armR", "body", "legL", "legR"];
  const s = fakeState(),
    c = createCommentary(random);
  const clean = () => ({ face: 0, armL: 0, armR: 0, body: 0, legL: 0, legR: 0 });
  for (const p of s.players) p.wounds = clean();
  s.players[20].wounds!.legL = 0.8; // já entrou assim: não é notícia
  const quiet = (t: number) => {
    s.t = t;
    const l = c.handle([{ type: "bounce", t }], s);
    check(l);
    return l;
  };
  assert.equal(quiet(1), null, "machucado antigo não é novidade");
  let t = 10;
  const heard: string[] = [];
  for (const id of [9, 14])
    for (const zone of zones)
      for (const v of [0.34, 0.36, 0.5, 0.69, 0.71, 0.95]) {
        s.players[id].wounds![zone] = v;
        const l = quiet((t += 8));
        const expected = v === 0.36 || v === 0.71;
        assert.equal(l !== null, expected, `${id} ${zone} ${v}: ${l}`);
        if (!l) continue;
        assert.ok(l.includes(s.players[id].def.name), l);
        if (zone.endsWith("L")) assert.ok(!/direit/.test(l), l);
        if (zone.endsWith("R")) assert.ok(!/esquerd/.test(l), l);
        heard.push(l);
      }
  assert.equal(heard.length, 24);
  console.log([0, 1, 2, 7].map((i) => `  ${heard[i]}`).join("\n"));
  // salto direto para grave conta só o grave; gol no mesmo instante fala primeiro
  s.players[5].wounds!.face = 0.9;
  s.score = [1, 0];
  s.t = t += 8;
  const scored = c.handle([goal(0, 9)], s);
  check(scored);
  assert.match(scored!, /1 a 0/);
  assert.equal(quiet((t += 8)), null, "depois do gol, machucado velho não volta");
}
{
  // pancadaria sem fim: golpe não monopoliza e o chute ainda ganha voz
  const s = fakeState(),
    c = createCommentary(random);
  let hits = 0,
    shots = 0;
  for (let i = 0; i < 1200; i++) {
    s.t += 0.25;
    const e: MatchEvent =
      i % 20 === 0
        ? { type: "shot", t: s.t, player: 9 }
        : { type: "hit", t: s.t, player: i % 11, target: 11 + (i % 11), power: 0.1 };
    const line = c.handle([e], s);
    if (line && e.type === "shot") shots++;
    else if (line) hits++;
  }
  console.log(
    `5 min com 4 golpes por segundo: ${hits} falas de golpe, ${shots} de chute em 60 chutes`,
  );
  assert.ok(shots >= 20);
}
console.log(
  `narração: ${said.length} falas conferidas, ${new Set(said).size} diferentes, maior com ${Math.max(...said.map((l) => l.length))} caracteres`,
);
console.log(
  said
    .slice(0, 7)
    .map((l) => `  ${l}`)
    .join("\n"),
);
console.log("som-check: OK");
