// Confere times e narração. Uso: node --experimental-strip-types scripts/futebol/som-check.ts
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { FORMATIONS } from "../../src/futebol/sim/formations.ts";
import { createCommentary, MAX_LINE } from "../../src/futebol/audio/commentary.ts";
import { cpuTeam } from "../../src/futebol/integration/club-team.ts";
import type {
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
function check(line: string | null) {
  if (line === null) return;
  assert.ok(line.length <= MAX_LINE, `longa (${line.length}): ${line}`);
  assert.ok(!/[{}]|undefined|NaN| {2}/.test(line), line);
  assert.notEqual(line, said.at(-1), "repetiu a frase anterior");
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
    "yellow",
    "red",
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
