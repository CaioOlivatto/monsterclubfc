// Varredura física independente do juiz. Uso: node scripts/futebol/qa-fisica.mjs [partidas] [minPorTempo] [human]
import { TEAMS } from "../../src/futebol/data/teams.ts";
import { createMatch, drainEvents, stepMatch } from "../../src/futebol/sim/match.ts";
const N = +(process.argv[2] ?? 20), MIN = +(process.argv[3] ?? 4);
const DT = 1 / 60, R = 0.11, PR = 0.35, H = 1.82, L = 52.5, PZ = 3.72, PY = 2.5, D = 2.2, POST = 0.06;
const forms = ["4-4-2", "4-3-3", "3-5-2", "4-2-3-1", "5-3-2"], diffs = ["facil", "normal", "dificil", "lenda"];
const tot = {}, ex = {}, ev = {}; const goals = [];
const hit = (k, s, seed, d) => { tot[k] = (tot[k] ?? 0) + 1; (ex[k] ??= []); if (ex[k].length < 6) ex[k].push(`seed ${seed} t=${s.t.toFixed(2)} ${s.phase} ${d}`); };
const f = (v) => v.toFixed(2);
for (let n = 0; n < N; n++) {
  const seed = 9000 + n;
  const s = createMatch({ teams: n % 2 ? [TEAMS[0], TEAMS[1]] : [TEAMS[1], TEAMS[0]], formations: [forms[n % 5], forms[(n + 2) % 5]], difficulty: diffs[n % 4], adaptive: false, halfMinutes: MIN, human: [false, false], seed });
  let still = 0, inRun = {}, steps = 0;
  while (s.phase !== "fullTime" && steps++ < 60 * 60 * MIN * 4) {
    const b = s.ball, pb = { ...b.pos }, pv = { ...b.vel }, ph = s.phase, held = b.held, ow = b.owner, lt = b.lastTouch;
    const pp = s.players.map((p) => ({ x: p.pos.x, z: p.pos.z, o: p.sentOff }));
    stepMatch(s, [null, null]);
    for (const e of drainEvents(s)) ev[e.type] = (ev[e.type] ?? 0) + 1;
    const nums = [b.pos.x, b.pos.y, b.pos.z, b.vel.x, b.vel.y, b.vel.z, b.spin.x, b.spin.y, b.spin.z];
    if (!nums.every(Number.isFinite) || s.players.some((p) => ![p.pos.x, p.pos.z, p.vel.x, p.vel.z, p.facing, p.stamina].every(Number.isFinite))) { hit("NaN", s, seed, ""); break; }
    const jump = Math.hypot(b.pos.x - pb.x, b.pos.y - pb.y, b.pos.z - pb.z), vmax = Math.max(Math.hypot(b.vel.x, b.vel.y, b.vel.z), Math.hypot(pv.x, pv.y, pv.z));
    if (ph === "play" && s.phase === "play" && jump > vmax * DT + 0.25) hit(b.held || held ? "salto da bola (mãos)" : "salto da bola", s, seed, `${f(jump)} m v=${f(vmax)} dono ${ow}->${b.owner} held ${held}->${b.held}`);
    if (vmax > 42) hit("bola rápida demais", s, seed, f(vmax));
    if (ph === s.phase && ph !== "kickoff") s.players.forEach((p, i) => { const j = Math.hypot(p.pos.x - pp[i].x, p.pos.z - pp[i].z); if (!p.sentOff && j > 8.9 * DT + 0.12) hit("salto de jogador", s, seed, `j${i} ${f(j)} m acao ${p.action}`); });
    if (s.phase === "play" && !b.held) for (const p of s.players) {
      if (p.sentOff || b.pos.y > H) continue;
      const d = Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z), k = p.id, low = p.action === "slide" || p.action === "dive" || p.action === "stumble";
      const own = b.owner === k;
      // de quem é o corpo atravessado
      const who = b.lastTouch === k ? "quem acabou de tocar" : b.owner !== null && s.players[b.owner].team === p.team ? "companheiro do dono" : b.owner !== null ? "rival do dono" : s.players[b.lastTouch ?? 0].team === p.team ? "companheiro de quem tocou" : "rival (bola solta)";
      const inside = d < (own ? 0.2 : PR + R - 0.12);
      inRun[k] = inside ? (inRun[k] ?? 0) + 1 : 0;
      if (inRun[k] === 1) hit(own ? "bola dentro do dono" : low ? `bola dentro de caído: ${who}` : `bola dentro de jogador: ${who}`, s, seed, `j${k} d=${f(d)} y=${f(b.pos.y)} acao ${p.action}`);
      if (inRun[k] === 12) hit(`bola dentro por >0,2s: ${own ? "dono" : who}`, s, seed, `j${k} own=${own} d=${f(d)} ${p.action}`);
      // atravessou: trecho relativo passa no miolo sem ninguém tocar nem desviar
      const ax = pb.x - pp[k].x, az = pb.z - pp[k].z, dx = b.pos.x - p.pos.x - ax, dz = b.pos.z - p.pos.z - az, l2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, -(ax * dx + az * dz) / l2));
      if (!own && ow !== k && u > 0 && u < 1 && Math.hypot(ax + dx * u, az + dz * u) < 0.25 && lt === b.lastTouch && Math.hypot(b.vel.x - pv.x, b.vel.z - pv.z) < 1) hit(`atravessou jogador: ${who}`, s, seed, `j${k} y=${f(b.pos.y)} ${p.action}`);
    }
    // traves e travessão
    const sx = Math.sign(b.pos.x) || 1;
    if (!b.held) {
      for (const z of [-PZ, PZ]) if (b.pos.y < PY && Math.hypot(b.pos.x - sx * L, b.pos.z - z) < R + POST - 0.02) hit("bola dentro da trave", s, seed, `d=${f(Math.hypot(b.pos.x - sx * L, b.pos.z - z))} dono ${b.owner}`);
      if (Math.abs(b.pos.z) < PZ && Math.hypot(b.pos.x - sx * L, b.pos.y - PY) < R + POST - 0.02) hit("bola dentro do travessão", s, seed, "");
      const psx = Math.sign(pb.x) || 1;
      if (sx === psx) {
        const a0 = Math.abs(pb.x) - L, a1 = Math.abs(b.pos.x) - L;
        const ins = (x, y, z) => x > 0 && x < D && Math.abs(z) < PZ && y < PY;
        const i0 = ins(a0, pb.y, pb.z), i1 = ins(a1, b.pos.y, b.pos.z);
        if (i0 !== i1 && ph === s.phase | 1) {
          const viaMouth = (a0 <= 0) !== (a1 <= 0) && Math.abs((pb.z + b.pos.z) / 2) < PZ && (pb.y + b.pos.y) / 2 < PY;
          if (!viaMouth && jump < 1.5) hit("atravessou a rede", s, seed, `${f(a0)},${f(pb.y)},${f(pb.z)} -> ${f(a1)},${f(b.pos.y)},${f(b.pos.z)}`);
        }
      }
    }
    for (const p of s.players) if (!p.sentOff && s.phase === "play") {
      const a = Math.abs(p.pos.x) - L;
      if (Math.abs(a) < 0.3 && Math.abs(Math.abs(p.pos.z) - PZ) < 0.3) hit("jogador dentro da trave (passos)", s, seed, `j${p.id}`);
      if (a > 0.3 && Math.abs(Math.abs(p.pos.z) - PZ) < 0.25 && a < D) hit("jogador na rede lateral (passos)", s, seed, `j${p.id}`);
    }
    for (let i = 0; i < 22; i++) for (let j = i + 1; j < 22; j++) { const a = s.players[i], c = s.players[j]; if (!a.sentOff && !c.sentOff && s.phase === "play" && Math.hypot(a.pos.x - c.pos.x, a.pos.z - c.pos.z) < 0.45) hit("jogadores sobrepostos (passos)", s, seed, `${i}/${j} ${a.action}/${c.action}`); }
    still = s.phase === "play" && jump < 0.005 && !b.held ? still + 1 : 0;
    if (still === 240) hit("bola parada em jogo 4 s", s, seed, `${f(b.pos.x)},${f(b.pos.z)} dono ${b.owner}`);
    if (s.setPiece && s.phaseTime > 15 && Math.abs(s.phaseTime - 15) < 0.01) hit("cobrança travada 15 s", s, seed, "");
  }
  if (s.phase !== "fullTime") hit("não terminou", s, seed, "");
  goals.push(s.score.join("x"));
}
console.log(`${N} partidas de ${MIN} min/tempo`); console.log("placares", goals.join(" ")); console.log("eventos", JSON.stringify(ev)); console.log("achados", JSON.stringify(tot, null, 1)); console.log("exemplos", JSON.stringify(ex, null, 1));
