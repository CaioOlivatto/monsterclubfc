// Juiz: humano que só corre em linha reta para o gol (Shift + direção), com e sem chute. Mede se a IA defende.
import { TEAMS } from "../../src/futebol/data/teams.ts"; import { createMatch, drainEvents, stepMatch, EMPTY_INPUT } from "../../src/futebol/sim/match.ts";
// "teclado": direção só em 8 rumos e decisão a cada 0,1 s com 0,2 s de atraso, como uma pessoa.
const q8 = (i) => { const a = Math.round(Math.atan2(i.moveZ, i.moveX) / (Math.PI / 4)) * Math.PI / 4; if (i.moveX || i.moveZ) { i.moveX = Math.cos(a); i.moveZ = Math.sin(a); } };
const HUM = process.argv[2] === "teclado";
for (const diff of ["normal", "dificil", "lenda"]) for (const shoot of [false, true]) { const N = 20, T = { pro: 0, contra: 0, v: 0, e: 0, d: 0, posseAteArea: 0, posses: 0 }; const ex = [];
  for (let m = 0; m < N; m++) { const s = createMatch({ teams: [TEAMS[0], TEAMS[1]], formations: ["4-4-2", "4-3-3"], difficulty: diff, adaptive: true, halfMinutes: 4, human: [true, false], seed: 700 + m }); const fila = []; let cd = 0, had = false, box = false;
    while (s.phase !== "fullTime") { const i = { ...EMPTY_INPUT }, id = s.controlled[0]; cd--; if (id !== null) { const p = s.players[id], b = s.ball, d = s.attackDir[0]; const has = b.owner === id && s.phase === "play"; if (has && !had) { T.posses++; box = false; } had = has;
        if (s.setPiece?.team === 0) { if (s.setPiece.wait <= 0 && cd < 0) { i.moveX = d; i.passDown = true; cd = 20; } else if (cd === 19) i.passUp = true; }
        else if (has) { const gx = d * 52.5 - p.pos.x, l = Math.hypot(gx, p.pos.z); i.moveX = gx / l; i.moveZ = -p.pos.z / l; i.sprint = true; if (l < 17 && !box) { box = true; T.posseAteArea++; } if (shoot && l < 17) { if (cd < 0) cd = 26; i.shootDown = cd > 8; i.shootUp = cd === 8; i.moveZ = s.players[11].pos.z > 0 ? -1 : 1; } }
        else i.passDown = s.phase === "play"; }
      let u = i; if (HUM) { q8(i); fila.push(i); const k = fila.length - 13; const m = fila[Math.max(0, k - (k % 6))]; const now = fila[Math.max(0, k)]; u = { ...now, moveX: m.moveX, moveZ: m.moveZ, sprint: m.sprint }; } stepMatch(s, [u, null]); for (const e of drainEvents(s)) if (e.type === "goal" && e.team === 0 && ex.length < 3) ex.push(`${700 + m}@${s.t.toFixed(0)}s`); }
    T.pro += s.score[0]; T.contra += s.score[1]; s.score[0] > s.score[1] ? T.v++ : s.score[0] < s.score[1] ? T.d++ : T.e++; }
  console.log(diff, shoot ? "corre e chuta" : "só corre, sem apertar chute", `${N} jogos`, JSON.stringify(T), ex.join(" ")); }
