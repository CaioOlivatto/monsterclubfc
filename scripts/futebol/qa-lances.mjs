// IA x IA: folhas de quadros seguidos de lances, para julgar com os olhos. Uso: node qa-lances.mjs [semente]
import { open, ready, sleep, sheet } from "./qa-lib.mjs";
const seed = process.argv[2] ?? "21"; const { browser, page, errors } = await open(`?qa=1&auto=1&min=3&seed=${seed}`); await ready(page);
const st = () => page.evaluate(() => { const s = window.__futebol.state; return { st: window.__futebol.stage, ph: s.phase, t: s.t, clk: Math.floor(s.clock / 60), bx: s.ball.pos.x * s.attackDir[0], team: s.ball.owner === null ? null : s.players[s.ball.owner].team, sc: s.score.join("x") }; });
const got = {}; const T = Date.now();
const seq = async (nome, n, gap) => { const f = []; for (let i = 0; i < n; i++) { const a = await st(); f.push({ label: `${a.clk}' t=${a.t.toFixed(1)} ${a.ph} ${a.st} ${a.sc}`, buf: await page.screenshot({ type: "jpeg", quality: 65 }) }); await sleep(gap); } await sheet(page, f, `lance-${seed}-${nome}`, 3); console.log("folha", nome, f[0].label, "->", f.at(-1).label); };
while (Date.now() - T < 420000) { const a = await st(); if (a.st === "full") break;
  if (a.st === "replay" && !got.rep) { got.rep = 1; await seq("replay", 6, 700); }
  else if (a.ph === "corner" && (got.cor ?? 0) < 2) { got.cor = (got.cor ?? 0) + 1; await sleep(900); await seq("escanteio" + got.cor, 9, 450); }
  else if (a.ph === "play" && a.team === 0 && a.bx > 8 && a.bx < 25 && !got.atk) { got.atk = 1; await seq("ataque", 9, 350); }
  else if (a.ph === "play" && a.team === 1 && a.bx < -8 && a.bx > -25 && !got.def) { got.def = 1; await seq("defesa", 9, 350); }
  else if (a.ph === "play" && a.team === 1 && Math.abs(a.bx) < 8 && a.clk > 10 && !got.meio) { got.meio = 1; await seq("meio", 9, 450); }
  if (got.rep && got.cor && got.atk && got.def && got.meio) break; await sleep(60); }
console.log("console", errors.length, [...new Set(errors)].slice(0, 5)); await browser.close();
