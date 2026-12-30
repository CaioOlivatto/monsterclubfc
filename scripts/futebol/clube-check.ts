import { FIGHT_STYLES } from "../../src/futebol/sim/fight-styles.ts";
import assert from "node:assert/strict";
import {
  clubToTeam,
  cpuTeam,
  creatureFightStyle,
  injuredStarters,
  type ClubCreature,
} from "../../src/futebol/integration/club-team.ts";
import { FORMATIONS, FORMATION_IDS } from "../../src/futebol/sim/formations.ts";

const POS = [
  "Goleiro",
  "Goleiro",
  "Goleiro",
  ...Array(8).fill("Zagueiro"),
  ...Array(8).fill("Meio-campo"),
  ...Array(7).fill("Atacante"),
];
const roster: ClubCreature[] = POS.map((p, i) => ({
  id: `c${i}`,
  name: `Bicho${i} do Norte`,
  overall: 40 + i,
  suggested_position: p,
  attr_defender: 40,
  attr_passar: 41,
  attr_atacar: 42,
  attr_tecnica: 43,
  attr_forca: 44,
  attr_pique: 45,
  attr_maos: 60,
  attr_concentracao: 60,
  attr_elasticidade: 60,
  injury_matches_remaining: 0,
  retired: false,
}));
const club = { id: "t", name: "Titãs de Pedra", starterKey: "titas_pedra", strategy: "defensiva" };

for (const f of FORMATION_IDS) {
  const s = FORMATIONS[f];
  assert.equal(s.length, 11, f);
  assert.equal(s.filter((x) => x.role === "GOL").length, 1, f);
  assert.ok(
    s.every((x) => Math.abs(x.x) <= 1 && Math.abs(x.z) <= 1 && Number.isFinite(x.x)),
    f,
  );
  assert.equal(
    new Set(s.map((x) => `${x.x.toFixed(2)},${x.z.toFixed(2)}`)).size,
    11,
    `${f}: vagas sobrepostas`,
  );
  const starters = s.map((_, i) => ({ slot: i, role: "", creature_id: `c${i === 0 ? 0 : i + 2}` }));
  const r = clubToTeam(club, f, starters, roster);
  assert.equal(r.formation, f);
  assert.equal(r.replaced, 0);
  assert.equal(r.team.players.length, 11);
}
const lineup = FORMATIONS["4-4-2"].map((_, i) => ({
  slot: i,
  role: "",
  creature_id: `c${i === 0 ? 0 : i + 2}`,
}));
const hurt = roster.map((c) => (c.id === "c3" ? { ...c, injury_matches_remaining: 2 } : c));
const r = clubToTeam(club, "4-4-2", lineup, hurt);
assert.equal(r.replaced, 1, "lesionado é substituído");
assert.equal(new Set(r.team.players.map((p) => p.name)).size, 11, "sem repetidos");
assert.equal(r.team.crest, "/assets/crest-titas.webp");
assert.equal(clubToTeam(club, "formação-inválida", [], roster).formation, "4-4-2");
assert.throws(() => clubToTeam(club, "4-4-2", [], roster.slice(0, 9)));
assert.equal(cpuTeam({ id: "x", name: "Rival", element: "gelo" }, 53).players.length, 11);
const played = clubToTeam(club, "4-4-2", lineup, hurt, new Set(["c3"]));
assert.equal(played.replaced, 0, "lesionado escolhido entra");
assert.equal(played.team.players.filter((p) => p.injured).length, 1, "e entra marcado a 50%");
assert.deepEqual(
  injuredStarters(lineup, hurt).map((c) => c.id),
  ["c3"],
);
for (const p of [
  ...r.team.players,
  ...cpuTeam({ id: "y", name: "Rival", element: "ar" }, 60).players,
]) {
  assert.ok(FIGHT_STYLES[p.fight], "arte válida");
  assert.ok(Object.values(p.fightAttrs).every((v) => v >= 1 && v <= 99));
}
const arts = new Set(
  Array.from({ length: 200 }, (_, n) => creatureFightStyle("id-" + n, null, false)),
);
assert.equal(arts.size, 11, "todas as artes aparecem");
assert.equal(creatureFightStyle("abc", "fogo", false), creatureFightStyle("abc", "fogo", false));
console.log("PASS arte fixa por criatura, lesionado poupado ou a 50%");
console.log(
  "PASS clube real: 16 formações, escalação, lesão, vaga vazia, elenco curto, rival da CPU",
);
