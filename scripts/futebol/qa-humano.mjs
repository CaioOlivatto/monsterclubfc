// Robô que joga uma partida inteira só com eventos reais de teclado. Uso: node qa-humano.mjs [semente] [prefixo] [min] [corre]
// corre = estilo 'só corre para o gol e chuta', para testar se a IA defende.
import { open, start, sleep } from "./qa-lib.mjs";
const CORRE = process.argv[5] === 'corre'; const seed = process.argv[2] ?? "11", pre = process.argv[3] ?? "h", min = process.argv[4] ?? "2";
const { browser, page, errors, shot } = await open(`?qa=1&min=${min}&seed=${seed}`);
const kb = page.keyboard, held = new Set();
const set = async (want) => { for (const k of [...held]) if (!want.has(k)) { held.delete(k); await kb.up(k); } for (const k of want) if (!held.has(k)) { held.add(k); await kb.down(k); } };
await start(page); console.log("partida aberta pelo menu; renderer", await page.evaluate(() => JSON.stringify(window.__futebol.renderInfo)));
// medição dentro da página: latência tecla->velocidade, obediência e escolha do controlado
await page.evaluate(() => {
  const M = (window.__m = { lat: [], frames: 0, nulo: 0, longe: 0, longeMax: 0, defFrames: 0, desob: {}, dirFrames: 0, trocas: 0, ex: [] }); const keys = new Set(); let since = 0, lastC = null, run = 0, bad = 0, pend = null;
  const D = { KeyD: [1, 0], KeyA: [-1, 0], KeyW: [0, -1], KeyS: [0, 1] };
  addEventListener("keydown", (e) => { if (e.repeat) return; keys.add(e.code); if (D[e.code]) { const s = window.__futebol.state, p = s.players[s.controlled[0]]; since = s.t; if (p && s.phase === "play" && !pend) pend = { d: D[e.code], t: s.t, id: p.id, v: [p.vel.x, p.vel.z], w: performance.now() }; } }, true);
  addEventListener("keyup", (e) => { keys.delete(e.code); if (D[e.code]) since = window.__futebol?.state.t ?? 0; }, true);
  const f = () => { requestAnimationFrame(f); const g = window.__futebol; if (!g || g.stage !== "playing") return; const s = g.state, id = s.controlled[0]; if (s.phase !== "play") { pend = null; return; }
    M.frames++; if (id === null) { M.nulo++; return; } const p = s.players[id]; if (id !== lastC) { M.trocas++; lastC = id; since = s.t; bad = 0; }
    if (pend) { const dv = (p.vel.x - pend.v[0]) * pend.d[0] + (p.vel.z - pend.v[1]) * pend.d[1]; if (p.id !== pend.id || s.t - pend.t > 0.6) pend = null; else if (dv > 0.15) { M.lat.push([Math.round((s.t - pend.t) * 60), Math.round(performance.now() - pend.w)]); pend = null; } }
    const b = s.ball, ds = s.players.filter((q) => q.team === 0 && q.index && !q.sentOff).map((q) => [q.id, Math.hypot(q.pos.x - b.pos.x, q.pos.z - b.pos.z)]).sort((a, c) => a[1] - c[1]);
    if (b.owner !== null && s.players[b.owner].team === 1) { M.defFrames++; const rk = ds.findIndex((q) => q[0] === id); if (rk > 2) { M.longe++; run++; M.longeMax = Math.max(M.longeMax, run); } else run = 0; } else run = 0;
    let x = 0, z = 0; for (const k of keys) if (D[k]) { x += D[k][0]; z += D[k][1]; } const l = Math.hypot(x, z);
    if (l && s.t - since > 0.6) { M.dirFrames++; const v = Math.hypot(p.vel.x, p.vel.z), dot = v > 0.3 ? (p.vel.x * x + p.vel.z * z) / l / v : 0; if (dot < 0.5) { bad++; const why = p.action === "stumble" || p.action === "slide" ? "caído/carrinho" : b.owner === id ? "com a bola" : keys.has("KeyJ") ? "segurando J (pressão)" : b.owner === null ? "bola solta (assistência)" : "sem a bola"; M.desob[why] = (M.desob[why] ?? 0) + 1; if (bad === 30 && M.ex.length < 8) M.ex.push(`t=${s.t.toFixed(1)} j${id} ${p.action} ${why} v=${v.toFixed(1)} dot=${dot.toFixed(2)}`); } else bad = 0; } else bad = 0;
  }; f();
});
const DIR = (x, z) => { const o = [], l = Math.hypot(x, z); if (l < 0.01) return o; if (x / l > 0.38) o.push("d"); if (x / l < -0.38) o.push("a"); if (z / l > 0.38) o.push("s"); if (z / l < -0.38) o.push("w"); return o; };
const read = () => page.evaluate(() => { const g = window.__futebol, s = g.state; return { st: g.stage, t: s.t, phase: s.phase, half: s.half, clock: s.clock, sp: s.setPiece && { ...s.setPiece }, c: s.controlled[0], b: { ...s.ball.pos, vx: s.ball.vel.x, vz: s.ball.vel.z, o: s.ball.owner }, dir: s.attackDir[0], score: s.score, P: s.players.map((p) => ({ id: p.id, t: p.team, i: p.index, x: p.pos.x, z: p.pos.z, vx: p.vel.x, vz: p.vel.z, off: p.sentOff })) }; });
let press = null, cool = 0, lastPhase = "", lastStage = "", lastScore = "0,0", acts = {}, seen = new Set(), lastLog = 0; const T0 = Date.now();
const act = (k, ms, dirs, name) => { press = { k, until: Date.now() + ms, dirs }; cool = Date.now() + ms + 450; acts[name] = (acts[name] ?? 0) + 1; };
while (Date.now() - T0 < 1000 * 60 * 13) {
  const s = await read(); const now = Date.now();
  if (s.st !== lastStage) { console.log(`[${((now - T0) / 1000).toFixed(0)}s] tela: ${s.st}`); lastStage = s.st; if (s.st === "half" || s.st === "full" || s.st === "replay") { await set(new Set()); await sleep(700); await shot(`${pre}-${s.st}`); } }
  if (s.st === "full") break;
  if (s.st === "half") { await sleep(800); await kb.press("Enter"); await sleep(600); if ((await read()).st === "half") { console.log("Enter no intervalo NÃO começa o 2º tempo; foco em:", await page.evaluate(() => document.activeElement.textContent)); await page.keyboard.press("Tab"); for (let k = 0; k < 6 && !(await page.evaluate(() => document.activeElement.textContent.includes("2º tempo"))); k++) await kb.press("Tab"); await kb.press("Enter"); await sleep(500); } continue; }
  if (s.st === "replay") { await sleep(2500); continue; }
  if (s.st === "paused") { console.log("PAUSOU SOZINHO"); await kb.press("Escape"); continue; }
  if (s.phase !== lastPhase) { lastPhase = s.phase; if (s.phase !== "play" && !seen.has(s.phase + s.sp?.team)) { seen.add(s.phase + s.sp?.team); setTimeout(() => shot(`${pre}-${s.phase}-${s.sp?.team ?? ""}`).catch(() => {}), 700); } }
  if (String(s.score) !== lastScore) { lastScore = String(s.score); console.log(`GOL ${lastScore} aos ${(s.clock / 60).toFixed(0)}'`); }
  if (now - lastLog > 30000) { lastLog = now; console.log(`[${((now - T0) / 1000).toFixed(0)}s] ${(s.clock / 60).toFixed(0)}' ${s.score} ${s.phase}`); }
  if (press) { if (now < press.until) { await set(new Set([...press.dirs, press.k])); await sleep(25); continue; } await set(new Set(press.dirs)); press = null; await sleep(25); continue; }
  const me = s.P[s.c]; if (!me) { await sleep(40); continue; }
  const want = new Set(), go = (x, z, run = true) => { for (const k of DIR(x, z)) want.add(k); if (run) want.add("Shift"); };
  const foes = s.P.filter((p) => p.t === 1 && !p.off), mates = s.P.filter((p) => p.t === 0 && !p.off && p.id !== s.c && p.i);
  if (s.sp) { if (s.sp.team === 0 && s.sp.wait <= 0 && now > cool) { const g = DIR(s.dir, 0);
      if (s.phase === "penalty") act(" ", 420, [Math.random() < 0.5 ? "w" : "s"], "penalti"); else if (s.phase === "corner") act("l", 420, DIR(0, -s.sp.pos.z), "escanteio"); else if (s.phase === "goalKick") act("l", 500, g, "tiro de meta"); else if (s.phase === "throwIn") act("j", 90, DIR(s.dir * 0.8, -Math.sign(s.sp.pos.z)), "lateral"); else if (s.phase === "freeKick" && Math.hypot(s.dir * 52.5 - s.sp.pos.x, s.sp.pos.z) < 27) act(" ", 480, [Math.random() < 0.5 ? "w" : "s"], "falta direta"); else act("j", 100, s.phase === "kickoff" ? DIR(-s.dir, 0.5) : g, "saida/falta"); } await set(want); await sleep(35); continue; }
  if (s.phase !== "play") { await set(want); await sleep(50); continue; }
  if (s.b.o === s.c) {
    const gx = s.dir * 52.5 - me.x, gd = Math.hypot(gx, me.z), near = foes.map((f) => ({ d: Math.hypot(f.x - me.x, f.z - me.z), a: (f.x - me.x) * s.dir, f })).filter((q) => q.a > -1).sort((a, b) => a.d - b.d)[0];
    const opt = mates.map((m) => { const dx = m.x - me.x, dz = m.z - me.z, d = Math.hypot(dx, dz); let free = 9; for (const f of foes) { const u = Math.max(0, Math.min(1, ((f.x - me.x) * dx + (f.z - me.z) * dz) / (d * d || 1))); free = Math.min(free, Math.hypot(me.x + dx * u - f.x, me.z + dz * u - f.z)); } return { m, dx, dz, d, v: dx * s.dir * 0.12 + Math.min(free, 4) - Math.abs(d - 14) * 0.08 }; }).filter((o) => o.d > 5 && o.d < 32).sort((a, b) => b.v - a.v)[0];
    if (CORRE) { if (now > cool && gd < 17) act(' ', 300, foes[0].z > 0 ? ['w'] : ['s'], 'chute'); else go(gx, Math.abs(me.z) > 4 ? -me.z : 0); }
    else if (now > cool && gd < 21 && Math.abs(me.z) < 14) act(" ", 330 + gd * 6, foes[0].z > 0 ? ["w"] : ["s"], "chute");
    else if (now > cool && Math.abs(me.z) > 20 && Math.abs(gx) < 17) act("l", 380, DIR(0, -me.z), "cruzamento");
    else if (now > cool && near && near.d < 3.4 && opt) { const r = Math.random(); if (r < 0.2) act("e", 40, DIR(s.dir, me.z > 0 ? -1 : 1), "drible"); else if (r < 0.4 && opt.dx * s.dir > 4) act("i", 220, DIR(opt.dx, opt.dz), "enfiada"); else if (opt.d > 24) act("l", 300, DIR(opt.dx, opt.dz), "lancamento"); else act("j", 100, DIR(opt.dx, opt.dz), "passe"); }
    else go(gx, gd < 35 ? -me.z : -me.z * 0.3);
  } else if (s.b.o !== null && s.P[s.b.o].t === 1) {
    const o = s.P[s.b.o], d = Math.hypot(o.x - me.x, o.z - me.z), best = mates.filter((m) => Math.hypot(m.x - o.x, m.z - o.z) < d - 6)[0];
    if (best && now > cool) { act("q", 50, [], "troca"); }
    else if (d < 1.5 && now > cool) act(" ", 60, DIR(o.x - me.x, o.z - me.z), "desarme"); else if (d < 2.2 && now > cool && Math.random() < 0.06) act("l", 60, DIR(o.x - me.x, o.z - me.z), "carrinho");
    else { go(s.b.x + o.vx * 0.4 - s.dir * 0.8 - me.x, s.b.z + o.vz * 0.4 - me.z, d > 3); if (d < 7) want.add("j"); }
  } else if (s.b.o === null) go(s.b.x + s.b.vx * 0.4 - me.x, s.b.z + s.b.vz * 0.4 - me.z); else go(s.dir, 0, false);
  await set(want); await sleep(30);
}
await set(new Set()); const r = await page.evaluate(() => { const s = window.__futebol.state, m = window.__m; const L = m.lat.map((x) => x[0]).sort((a, b) => a - b), W = m.lat.map((x) => x[1]).sort((a, b) => a - b), q = (a, p) => a[Math.floor(a.length * p)]; delete m.lat; return { placar: s.score, fase: s.phase, stats: s.stats, gols: s.scorers, lat: { n: L.length, passosMediana: q(L, 0.5), passosP95: q(L, 0.95), msMediana: q(W, 0.5), msP95: q(W, 0.95) }, m, fps: window.__futebol.fps() }; });
console.log("comandos", JSON.stringify(acts)); console.log(JSON.stringify(r, null, 1)); console.log("console:", errors.length, [...new Set(errors)].slice(0, 8)); await browser.close();
