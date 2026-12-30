// Juiz: 1) bola disparada contra corpos, traves e rede; 2) faltas e pênaltis com entradas humanas (HumanInput) em partidas inteiras.
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { createMatch, drainEvents, stepMatch, EMPTY_INPUT } from "../../src/futebol/sim/match.ts";
import { stepBall } from "../../src/futebol/sim/ball.ts";
const cfg = (seed, human, difficulty = "normal") => ({ teams: [TEAMS[0], TEAMS[1]], formations: ["4-4-2", "4-3-3"], difficulty, adaptive: true, halfMinutes: 4, human, seed });
let r = 7; const rnd = () => ((r = (r * 48271) % 2147483647) / 2147483647);
// --- rede/trave: 20 mil tiros de todos os lados
{ let furo = 0, trave = 0, n = 20000, nan = 0; const ex = [];
  for (let i = 0; i < n; i++) {
    const inside = i % 2 === 0, tx = 52.5 + rnd() * 2.2, ty = rnd() * 2.6, tz = (rnd() * 2 - 1) * 3.9, a = rnd() * 6.283, d = 1.2 + rnd() * 6, v = 5 + rnd() * 33;
    const from = inside ? { x: 50, y: .11 + rnd() * 2, z: (rnd() * 2 - 1) * 5 } : { x: tx + Math.cos(a) * d, y: .11 + rnd() * 4, z: tz + Math.sin(a) * d };
    const ins = (p) => p.x > 52.5 && p.x < 54.7 && Math.abs(p.z) < 3.72 && p.y < 2.5;
    if (!inside && ins(from)) continue;
    const l = Math.hypot(tx - from.x, ty - from.y, tz - from.z), b = { pos: from, vel: { x: (tx - from.x) / l * v, y: (ty - from.y) / l * v, z: (tz - from.z) / l * v }, spin: { x: 0, y: (rnd() - .5) * 80, z: 0 }, owner: null, held: false, lastTouch: null };
    let p = { ...b.pos };
    for (let k = 0; k < 90; k++) { let bad = null; stepBall(b, 1 / 60, { onSub: () => { const q = b.pos; if (ins(p) !== ins(q)) { const mouth = (p.x <= 52.5) !== (q.x <= 52.5) && Math.abs((p.z + q.z) / 2) < 3.72 && (p.y + q.y) / 2 < 2.5; if (!mouth) bad = [p, { ...q }]; } if (q.y < 2.5 && Math.hypot(q.x - 52.5, Math.abs(q.z) - 3.72) < .15) trave++; p = { ...q }; return false; } }); if (bad) { furo++; if (ex.length < 3) ex.push(JSON.stringify({ i, v, bad })); break; } if (!Number.isFinite(b.pos.x)) { nan++; break; } }
  }
  console.log(`rede/trave: ${n} tiros, furos na rede ${furo}, dentro da trave ${trave}, NaN ${nan}`, ex.join("\n")); }
// --- corpos: bola disparada contra rival parado
{ let thr = 0, n = 0; for (let i = 0; i < 3000; i++) { const s = createMatch(cfg(i + 1, [false, false])); s.phase = "play"; s.setPiece = null; s.players.forEach((p, k) => { p.pos.x = -40 + k; p.pos.z = 30; }); const p = s.players[15]; p.pos.x = 0; p.pos.z = 0; const v = 8 + rnd() * 30, off = (rnd() - .5) * .5; s.ball.pos = { x: -2, y: .11 + rnd() * 1.2, z: off }; s.ball.vel = { x: v, y: 0, z: 0 }; s.ball.owner = null; s.ball.lastTouch = 5; let t = false; for (let k = 0; k < 20 && s.phase === "play"; k++) { stepMatch(s, [null, null]); if (s.ball.lastTouch !== 5) { t = true; break; } if (s.ball.pos.x > p.pos.x + .6) break; } n++; if (!t) thr++; } console.log(`corpo: ${n} boladas de 8 a 38 m/s em rival parado, atravessou ${thr}`); }
// --- faltas com humano
for (const [nome, estilo] of [["carrinho sempre que a 2 m", "slide"], ["desarme em pé a 1 m", "stand"], ["só conduz rumo ao gol", "carry"]]) {
  const T = { foulsH: 0, foulsIA: 0, penContra: 0, penFavor: 0, amar: 0, verm: 0, desarmes: 0, gols: [0, 0], ent: 0 }; const N = 16;
  for (let m = 0; m < N; m++) { const s = createMatch(cfg(300 + m, [true, false])); let guard = 0, last = {}, cd = 0;
    while (s.phase !== "fullTime" && guard++ < 60 * 1500) { const i = { ...EMPTY_INPUT }, id = s.controlled[0]; cd--;
      if (id !== null) { const p = s.players[id], b = s.ball, dir = s.attackDir[0], own = b.owner !== null ? s.players[b.owner] : null;
        if (s.setPiece?.team === 0) { if (s.setPiece.wait <= 0 && cd < 0) { i.moveX = dir; i.passDown = true; cd = 20; } else if (cd === 19) i.passUp = true; }
        else if (b.owner === id) { const gx = dir * 52.5 - p.pos.x, gz = -p.pos.z, l = Math.hypot(gx, gz); i.moveX = gx / l; i.moveZ = gz / l; i.sprint = true; if (estilo !== "carry" && l < 18) { if (cd < 0) cd = 30; i.shootDown = cd > 10; i.shootUp = cd === 10; } }
        else if (own && own.team === 1) { const dx = b.pos.x + own.vel.x * .3 - p.pos.x, dz = b.pos.z + own.vel.z * .3 - p.pos.z, l = Math.hypot(dx, dz) || 1; i.moveX = dx / l; i.moveZ = dz / l; i.sprint = true; const d = Math.hypot(own.pos.x - p.pos.x, own.pos.z - p.pos.z);
          if (estilo === "slide" && d < 2 && cd < 0) { i.lobDown = true; cd = 60; T.ent++; } if (estilo === "stand" && d < 1.3 && cd < 0) { i.shootDown = true; cd = 40; T.ent++; } }
        else if (b.owner === null) { i.passDown = false; const dx = b.pos.x - p.pos.x, dz = b.pos.z - p.pos.z, l = Math.hypot(dx, dz) || 1; i.moveX = dx / l; i.moveZ = dz / l; i.sprint = true; } }
      stepMatch(s, [i, null]);
      for (const e of drainEvents(s)) { if (e.type === "foul") e.team === 0 ? T.foulsH++ : T.foulsIA++; if (e.type === "penalty") e.team === 0 ? T.penFavor++ : T.penContra++; if (e.type === "yellow") T.amar++; if (e.type === "red") T.verm++; } }
    T.gols[0] += s.score[0]; T.gols[1] += s.score[1]; T.desarmes += s.stats[0].tackles; }
  console.log(nome, `(${N} partidas):`, JSON.stringify(T)); }
