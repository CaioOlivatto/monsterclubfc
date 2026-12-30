// Movimento, corpo a corpo, condução, domínio, drible, desarme e carrinho.
import { ROLL } from "./ball.ts";
import { BALL, DT, GOAL, PITCH, PLAYER, SPEED } from "./constants.ts";
import { emit, LOCKED, setAction } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import { bodyHeight, handsAllowed } from "./kick.ts";
import { offsideCall } from "./rules.ts";
import type { MatchState, PlayerCommand, PlayerState, Vec3 } from "./types.ts";
import {
  angDiff,
  clamp,
  distXZ,
  gone,
  hyp,
  inGoalMouth,
  lerp,
  nearestOpponent,
  ownGoalX,
  speedOf,
} from "./util.ts";
import { armOf, breathOf, paceOf, springOf } from "./wounds.ts";
import { predictCross } from "./ball.ts";

export const topSpeed = (p: PlayerState) =>
  lerp(SPEED.sprintMin, SPEED.sprintMax, p.def.attrs.velocidade / 99) *
  (0.85 + 0.15 * clamp(p.stamina, 0, 1)) *
  paceOf(p);

export function movePlayer(s: MatchState, c: Ctx, p: PlayerState, cmd: PlayerCommand): void {
  const at = p.def.attrs,
    b = s.ball,
    owns = b.owner === p.id && !b.held;
  let mx = Number.isFinite(cmd.moveX) ? cmd.moveX : 0,
    mz = Number.isFinite(cmd.moveZ) ? cmd.moveZ : 0;
  let m = hyp(mx, mz);
  if (m > 1) {
    mx /= m;
    mz /= m;
    m = 1;
  }
  const sp = speedOf(p);
  if (LOCKED(p)) {
    // escorregando/caído/mergulhando: só inércia
    const dec =
      p.action === "dive"
        ? p.actionTime < 0.42
          ? 0.5
          : 9
        : p.action === "slide"
          ? p.actionTime < 0.4
            ? 3
            : 12
          : 9;
    const k = sp > 0 ? Math.max(0, sp - dec * DT) / sp : 0;
    p.vel.x *= k;
    p.vel.z *= k;
  } else {
    let top = cmd.sprint && m > 0.1 ? topSpeed(p) : SPEED.jog;
    if (owns) top *= cmd.sprint ? lerp(0.86, 0.94, at.drible / 99) : cmd.shield ? 0.55 : 0.94;
    if (c.pending[p.id]) top *= 0.75;
    if (!cmd.sprint || m <= 0.1) top *= paceOf(p);
    if (p.slow > 0) top *= 0.62;
    if (p.action === "strike") top *= 0.4;
    if (p.action === "tackle" || p.action === "catch") top *= 0.55;
    if (b.held && b.owner === p.id) top = Math.min(top, 4);
    const tx = mx * top,
      tz = mz * top;
    let dx = tx - p.vel.x,
      dz = tz - p.vel.z;
    const dv = hyp(dx, dz);
    if (dv > 1e-6) {
      const speeding = tx * p.vel.x + tz * p.vel.z >= 0 && hyp(tx, tz) > sp;
      const acc = lerp(6.8, 9.6, at.aceleracao / 99);
      const a = speeding
        ? acc * (1 - 0.62 * clamp(sp / top, 0, 1)) + 1.4
        : lerp(11, 15, at.aceleracao / 99) * (sp > 6.5 ? 0.8 : 1);
      const k = Math.min(1, (a * DT) / dv);
      dx *= k;
      dz *= k;
      p.vel.x += dx;
      p.vel.z += dz;
    }
    // rosto: para onde corre; devagar e sem bola, olha para a bola
    let want = p.facing;
    if (m > 0.1 && (owns || sp > 3.2 || cmd.sprint)) want = Math.atan2(mz, mx);
    else if (!owns) want = Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x);
    if (p.action === "strike") want = p.facing; // o golpe sai para onde foi mirado
    const pend = c.pending[p.id];
    let rate = lerp(13, 7.5, clamp(sp / 8, 0, 1)) + at.drible * 0.02;
    if (pend && hyp(pend.cmd.dirX, pend.cmd.dirZ) > 0.05) {
      want = Math.atan2(pend.cmd.dirZ, pend.cmd.dirX);
      rate = 17;
    }
    p.facing += clamp(angDiff(p.facing, want), -rate * DT, rate * DT);
    p.facing = angDiff(0, p.facing);
  }
  // fôlego
  const now = speedOf(p),
    hard = now > SPEED.jog + 0.5;
  const tired = 1 - 0.28 * clamp(s.clock / 5400, 0, 1) * lerp(1.3, 0.7, at.fisico / 99);
  p.stamina = hard
    ? p.stamina - DT * lerp(0.075, 0.045, at.fisico / 99)
    : p.stamina + DT * (now < 2.5 ? 0.06 : 0.035) * breathOf(p);
  p.stamina = clamp(p.stamina, 0, tired);
}

/** quem está de pé contorna o nocauteado ou a maca, sem mexer nele. */
function goAround(p: PlayerState, body: PlayerState): void {
  if (gone(p) && p.action !== "celebrate") return; // em luta, quem manda na posição é o duelo
  const dx = p.pos.x - body.pos.x,
    dz = p.pos.z - body.pos.z,
    d = hyp(dx, dz),
    min = PLAYER.radius * 2;
  if (d >= min) return;
  const nx = d > 1e-4 ? dx / d : 1,
    nz = d > 1e-4 ? dz / d : 0,
    vn = p.vel.x * nx + p.vel.z * nz,
    side = p.vel.z * nx - p.vel.x * nz >= 0 ? 1 : -1,
    out = Math.min(0.12, (min - d) * 0.8),
    slip = vn < -0.5 ? side * 0.02 : 0;
  p.pos.x += nx * out - nz * slip;
  p.pos.z += nz * out + nx * slip;
  if (vn < 0) {
    p.vel.x -= nx * vn * 0.8;
    p.vel.z -= nz * vn * 0.8;
  }
}

/** posição + limites do campo, gol sólido por fora e teto de velocidade. */
export function integratePlayers(s: MatchState): void {
  for (const p of s.players) {
    if (p.sentOff) continue;
    let sp = speedOf(p);
    if (sp > SPEED.sprintMax) {
      p.vel.x *= SPEED.sprintMax / sp;
      p.vel.z *= SPEED.sprintMax / sp;
      sp = SPEED.sprintMax;
    }
    p.pos.x += p.vel.x * DT;
    p.pos.z += p.vel.z * DT;
  }
  const ps = s.players;
  for (let i = 0; i < 22; i++) {
    const a = ps[i];
    if (a.sentOff) continue;
    for (let j = i + 1; j < 22; j++) {
      const b = ps[j];
      if (b.sentOff) continue;
      if (a.outTime > 0 || b.outTime > 0) {
        // nocauteado ou na maca: não é empurrado, quem está de pé contorna
        if (a.outTime > 0 !== b.outTime > 0 && s.phase !== "duel")
          a.outTime > 0 ? goAround(b, a) : goAround(a, b);
        continue;
      }
      const dx = b.pos.x - a.pos.x,
        dz = b.pos.z - a.pos.z,
        d2 = dx * dx + dz * dz,
        min = PLAYER.radius * 2;
      if (d2 >= min * min) continue;
      const low = (p: PlayerState) => p.action === "slide" || p.action === "down";
      const slide = a.action === "slide" || b.action === "slide";
      const d = Math.sqrt(d2) || 0.01,
        nx = d2 > 1e-8 ? dx / d : 1,
        nz = d2 > 1e-8 ? dz / d : 0;
      const wa = 40 + a.def.attrs.fisico + (s.ball.owner === a.id ? 25 : 0),
        wb = 40 + b.def.attrs.fisico + (s.ball.owner === b.id ? 25 : 0);
      const ov = (min - d) * (slide ? 0.25 : 0.8);
      const ka = wb / (wa + wb),
        kb = wa / (wa + wb);
      a.pos.x -= nx * ov * ka;
      a.pos.z -= nz * ov * ka;
      b.pos.x += nx * ov * kb;
      b.pos.z += nz * ov * kb;
      const rv = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
      if (rv < 0 && !(low(a) || low(b))) {
        a.vel.x += nx * rv * ka * 0.8;
        a.vel.z += nz * rv * ka * 0.8;
        b.vel.x -= nx * rv * kb * 0.8;
        b.vel.z -= nz * rv * kb * 0.8;
      }
    }
  }
  const L = PITCH.halfLength,
    PZ = GOAL.halfWidth + GOAL.postRadius,
    CR = PLAYER.radius + GOAL.postRadius;
  for (const p of ps) {
    if (p.sentOff || p.outTime > 0) continue;
    p.pos.x = clamp(p.pos.x, -L - 3, L + 3);
    p.pos.z = clamp(p.pos.z, -PITCH.halfWidth - 3, PITCH.halfWidth + 3);
    const sx = Math.sign(p.pos.x) || 1,
      sz = Math.sign(p.pos.z) || 1,
      ax = Math.abs(p.pos.x) - L,
      az = Math.abs(p.pos.z);
    if (ax > -CR && az < PZ + CR) {
      if (ax > 0 && ax < GOAL.depth + CR && Math.abs(az - PZ) < CR)
        p.pos.z = sz * (az < PZ ? PZ - CR : PZ + CR); // rede lateral
      else if (ax > GOAL.depth - CR && ax < GOAL.depth + CR && az < PZ)
        p.pos.x = sx * (L + (ax < GOAL.depth ? GOAL.depth - CR : GOAL.depth + CR)); // fundo
      const dx = p.pos.x - sx * L,
        dz = p.pos.z - sz * PZ,
        d = hyp(dx, dz);
      if (d < CR && d > 1e-6) {
        // poste
        p.pos.x = sx * L + (dx / d) * CR;
        p.pos.z = sz * PZ + (dz / d) * CR;
      }
    }
    const sp = speedOf(p);
    if (sp > SPEED.sprintMax) {
      p.vel.x *= SPEED.sprintMax / sp;
      p.vel.z *= SPEED.sprintMax / sp;
    }
  }
}

/** Domina a bola. Devolve false se era impedimento (já apitado). */
export function gainBall(s: MatchState, c: Ctx, p: PlayerState, held: boolean): boolean {
  if (c.offside && c.offside[p.id]) {
    offsideCall(s, c, p);
    return false;
  }
  const b = s.ball;
  if (c.pass) {
    if (c.pass.team === p.team && c.pass.by !== p.id) {
      if (c.pass.type !== "clear") {
        s.stats[p.team].passesOk++;
        s.players[c.pass.by].xpFootball += 1;
      }
      c.assist = { by: c.pass.by, to: p.id };
    }
  }
  if (c.assist && (c.assist.to !== p.id || s.players[c.assist.by].team !== p.team)) c.assist = null;
  c.pass = null;
  c.offside = null;
  c.shot = null;
  c.noTouch = null;
  b.owner = p.id;
  b.held = held;
  b.lastTouch = p.id;
  c.poss = p.team;
  c.touchT = 0;
  c.flight++;
  c.flightT = s.t;
  b.spin = { x: 0, y: 0, z: 0 };
  if (held) {
    b.vel = { x: 0, y: 0, z: 0 };
    c.keeper[p.team].holdT = 0;
  } else {
    b.vel.x = b.vel.x * 0.15 + p.vel.x * 0.85;
    b.vel.z = b.vel.z * 0.15 + p.vel.z * 0.85;
    b.vel.y = Math.min(b.vel.y, 0) * 0.3;
  }
  return true;
}
/** Bola espirrada: ninguém conduz. */
export function loosen(s: MatchState, c: Ctx, by: PlayerState, vx: number, vy: number, vz: number) {
  const b = s.ball,
    was = b.owner;
  if (was !== null) s.players[was].touchCooldown = Math.max(s.players[was].touchCooldown, 0.4);
  b.owner = null;
  b.held = false;
  b.lastTouch = by.id;
  b.vel = { x: vx, y: vy, z: vz };
  b.spin = { x: 0, y: 0, z: 0 };
  c.flight++;
  c.flightT = s.t;
  c.pass = null;
  c.assist = null;
  c.offside = null;
  c.shot = null;
}

/** a bola teria de passar pelo corpo de p para sair nessa direção? */
export function crossesBody(b: Vec3, p: PlayerState, dx: number, dz: number): boolean {
  const l = hyp(dx, dz);
  if (l < 0.05 || b.y > PLAYER.height) return false;
  const rx = b.x - p.pos.x,
    rz = b.z - p.pos.z;
  return (
    (rx * dx + rz * dz) / l < 0 && Math.abs(rx * dz - rz * dx) / l < PLAYER.radius + BALL.radius
  );
}

export function dribble(s: MatchState, c: Ctx, p: PlayerState, cmd: PlayerCommand): void {
  const b = s.ball,
    d = distXZ(b.pos, p.pos),
    sp = speedOf(p);
  if (d > 1.9 || p.action === "stumble" || p.action === "slide") {
    b.owner = null;
    c.flight++;
    c.flightT = s.t;
    return;
  }
  c.touchT -= DT;
  if (d < 0.34 && d > 1e-3 && b.pos.y < 1.4) {
    // a bola fica à frente do pé, nunca dentro do corpo
    const k = Math.min(5, (0.36 - d) / DT) / d;
    b.vel.x = p.vel.x + (b.pos.x - p.pos.x) * k;
    b.vel.z = p.vel.z + (b.pos.z - p.pos.z) * k;
    return;
  }
  if (c.skillUntil[p.id] > s.t && c.touchT > 0) return;
  const pend = c.pending[p.id];
  if (pend && crossesBody(b.pos, p, pend.cmd.dirX, pend.cmd.dirZ)) {
    // preparando o chute: a bola contorna o corpo em vez de passar por ele
    const from = Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x),
      to = Math.atan2(pend.cmd.dirZ, pend.cmd.dirX),
      a = from + clamp(angDiff(from, to), -13 * DT, 13 * DT),
      r = Math.max(0.5, d - 2 * DT);
    b.vel.x = clamp((p.pos.x + p.vel.x * DT + Math.cos(a) * r - b.pos.x) / DT, -11, 11);
    b.vel.z = clamp((p.pos.z + p.vel.z * DT + Math.sin(a) * r - b.pos.z) / DT, -11, 11);
    c.touchT = 0;
    return;
  }
  const fast = sp > SPEED.jog + 0.4;
  let ahead = fast ? 0.95 - p.def.attrs.drible * 0.0025 : 0.5 + sp * 0.03,
    want = p.facing;
  if (cmd.shield) {
    const o = nearestOpponent(s, p);
    if (o.p && o.d < 3.5) {
      want = Math.atan2(p.pos.z - o.p.pos.z, p.pos.x - o.p.pos.x);
      ahead = 0.55;
    }
  }
  const ang = d > 0.12 ? Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x) : p.facing;
  const delta = angDiff(ang, want);
  const T = fast ? 0.34 : sp > 1 ? 0.2 : 0.15;
  const turn = Math.abs(delta) > 0.35 && c.touchT < T - 0.09;
  if ((c.touchT > 0 && !turn) || d > 1.35 || b.pos.y > 0.9) return;
  const a = ang + clamp(delta, -1.25, 1.25);
  const tx = p.pos.x + p.vel.x * T + Math.cos(a) * ahead,
    tz = p.pos.z + p.vel.z * T + Math.sin(a) * ahead;
  let vx = (tx - b.pos.x) / T,
    vz = (tz - b.pos.z) / T;
  const v = hyp(vx, vz);
  const k = v > 0.05 ? Math.min(11.5, v + 0.5 * ROLL * T) / v : 0;
  vx *= k;
  vz *= k;
  b.vel.x = vx;
  b.vel.z = vz;
  if (b.pos.y > 0.3) b.vel.y = Math.min(b.vel.y, -1.5);
  b.lastTouch = p.id;
  c.touchT = T;
}

const canTouch = (s: MatchState, c: Ctx, p: PlayerState) =>
  p.touchCooldown <= 0 && !LOCKED(p) && !(c.noTouch === p.id && s.t < c.noTouchUntil);

/** Domínio por alcance do pé (uma vez por passo), o mais próximo primeiro. */
export function tryControl(s: MatchState, c: Ctx): void {
  const b = s.ball;
  if (b.owner !== null || b.held || b.pos.y > 1.35) return;
  let best: PlayerState | null = null,
    bd = Infinity;
  for (const p of s.players) {
    if (gone(p) || !canTouch(s, c, p)) continue;
    const target = c.pass?.target === p.id;
    const reach = target ? 1.0 : 0.82,
      d = distXZ(b.pos, p.pos);
    if (d > reach || d >= bd) continue;
    if (p.index === 0 && handsAllowed(s, c, p)) continue; // goleiro usa as mãos em keeperTouch
    const rv = Math.sqrt((b.vel.x - p.vel.x) ** 2 + b.vel.y ** 2 * 0.5 + (b.vel.z - p.vel.z) ** 2);
    const skill = (p.def.attrs.passe + p.def.attrs.drible) / 198;
    const lim = target
      ? 17 + skill * 7
      : c.pass && c.pass.team === p.team
        ? 15 + skill * 6
        : 11 + skill * 5;
    if (rv > lim) continue;
    if (c.pass && c.pass.team !== p.team && s.t - c.flightT < 1.2) {
      // interceptação: um teste por passe
      if (c.triedFlight[p.id] === c.flight) continue;
      c.triedFlight[p.id] = c.flight;
      if (c.rng() > 0.5 + p.def.attrs.defesa / 260 - Math.max(0, rv - 8) * 0.045) continue;
    }
    bd = d;
    best = p;
  }
  if (best) gainBall(s, c, best, false);
}

/** presa entre dois corpos: fica no meio e escapa pelo lado, sem entrar em nenhum. */
function squeeze(b: MatchState["ball"], p: PlayerState, q: PlayerState): void {
  const rad = PLAYER.radius + BALL.radius,
    dx = q.pos.x - p.pos.x,
    dz = q.pos.z - p.pos.z,
    d = hyp(dx, dz);
  if (d >= rad * 2 || d < 1e-4 || distXZ(b.pos, p.pos) >= rad) return;
  const mx = (p.pos.x + q.pos.x) / 2,
    mz = (p.pos.z + q.pos.z) / 2;
  let tx = -dz / d,
    tz = dx / d,
    off = (b.pos.x - mx) * tx + (b.pos.z - mz) * tz;
  if (off < 0) {
    tx = -tx;
    tz = -tz;
    off = -off;
  }
  off = Math.min(Math.sqrt(rad * rad - (d * d) / 4), off + 0.05);
  b.pos.x = mx + tx * off;
  b.pos.z = mz + tz * off;
}

/** a bola do dono contorna o corpo dele (drible, empurrão de um rival) em vez de atravessar. */
function clearOwner(b: MatchState["ball"], o: PlayerState, rival: PlayerState | null): void {
  const dx = b.pos.x - o.pos.x,
    dz = b.pos.z - o.pos.z,
    d = hyp(dx, dz);
  if (d >= 0.3 || b.pos.y > 1.4) return;
  if (rival) {
    squeeze(b, o, rival);
    return;
  }
  const cross = dx * (b.vel.z - o.vel.z) - dz * (b.vel.x - o.vel.x),
    a = Math.atan2(dz, dx) + (cross >= 0 ? 0.12 : -0.12);
  b.pos.x = o.pos.x + Math.cos(a) * 0.3;
  b.pos.z = o.pos.z + Math.sin(a) * 0.3;
}

/** Contato da bola com corpos sólidos, chamado a cada subpasso. */
export function bodyContact(s: MatchState, c: Ctx): boolean {
  const b = s.ball;
  if (b.held) return false;
  let first: PlayerState | null = null;
  for (const p of s.players) {
    if (p.sentOff || b.owner === p.id) continue;
    const dx = b.pos.x - p.pos.x,
      dz = b.pos.z - p.pos.z,
      rad = PLAYER.radius + BALL.radius;
    if (dx > 2.2 || dx < -2.2 || dz > 2.2 || dz < -2.2) continue;
    if (p.index === 0 && s.phase === "play" && !gone(p) && keeperTouch(s, c, p)) return true;
    if (s.phase !== "play") continue;
    const d2 = dx * dx + dz * dz;
    if (d2 >= rad * rad || b.pos.y > bodyHeight(p) + BALL.radius) continue;
    const d = Math.sqrt(d2) || 1e-3,
      nx = d2 > 1e-8 ? dx / d : 1,
      nz = d2 > 1e-8 ? dz / d : 0;
    const rvx = b.vel.x - p.vel.x,
      rvz = b.vel.z - p.vel.z,
      vn = rvx * nx + rvz * nz;
    const rs = Math.sqrt(rvx * rvx + rvz * rvz + b.vel.y * b.vel.y);
    // quem acabou de tocar só não reage enquanto a bola se afasta dele; voltando, o corpo é sólido
    if (c.kicker === p.id && s.t < c.kickerUntil && vn >= 0) continue;
    if (b.owner !== null) {
      // condução batendo no marcador
      const o = s.players[b.owner];
      if (o.team !== p.team && !gone(p) && canTouch(s, c, p) && c.triedUntil[p.id] <= s.t) {
        c.triedUntil[p.id] = s.t + 0.5;
        const safe = c.skillUntil[o.id] > s.t ? 0.45 : 0;
        if (c.rng() < 0.5 + (p.def.attrs.defesa - o.def.attrs.drible) / 150 - safe) {
          o.touchCooldown = 0.45;
          s.stats[p.team].tackles++;
          p.xpFootball += 2;
          gainBall(s, c, p, false);
          return true;
        }
      }
    } else if (
      !gone(p) &&
      canTouch(s, c, p) &&
      b.pos.y < 1.45 &&
      rs < 10 + p.def.attrs.passe * 0.06
    ) {
      gainBall(s, c, p, false);
      return true;
    }
    // caiu por cima (cabeça, ou corpo no chão): quica nele em vez de ser jogada para o lado
    const top = bodyHeight(p) + BALL.radius,
      above = top - b.pos.y < rad - d;
    if (above) b.pos.y = top;
    else {
      b.pos.x = p.pos.x + nx * rad;
      b.pos.z = p.pos.z + nz * rad;
      if (first) squeeze(b, first, p);
      first = p;
    }
    if (above ? b.vel.y < 0 : vn < 0) {
      if (c.offside && c.offside[p.id] && !gone(p)) {
        offsideCall(s, c, p);
        return true;
      }
      const e = 0.28;
      if (above) {
        const out = Math.max(0, 1.5 - vn);
        b.vel.x = p.vel.x + rvx * 0.75 + nx * out;
        b.vel.z = p.vel.z + rvz * 0.75 + nz * out;
        b.vel.y *= -e;
      } else {
        b.vel.x = p.vel.x * 0.5 + (rvx - vn * nx) * 0.75 - vn * e * nx;
        b.vel.z = p.vel.z * 0.5 + (rvz - vn * nz) * 0.75 - vn * e * nz;
        b.vel.y = b.vel.y * 0.5 + (rs > 12 ? (c.rng() - 0.2) * rs * 0.16 : 0);
      }
      if (b.owner === null && !gone(p)) {
        b.lastTouch = p.id;
        c.noTouch = null;
        c.flight++;
        c.flightT = s.t;
      }
      if (rs > 8) emit(s, c, { type: "bounce", power: clamp(rs / 30, 0, 1), pos: { ...b.pos } });
    }
  }
  if (b.owner !== null && s.phase === "play") clearOwner(b, s.players[b.owner], first);
  return false;
}

/** mãos/corpo do goleiro contra a bola. */
function keeperTouch(s: MatchState, c: Ctx, p: PlayerState): boolean {
  const b = s.ball,
    g = p.def.attrs.goleiro / 99;
  if (
    c.noTouch === p.id ||
    c.triedUntil[p.id] > s.t ||
    (LOCKED(p) && p.action !== "dive") ||
    (c.kicker === p.id && s.t < c.kickerUntil + 0.3) ||
    !handsAllowed(s, c, p)
  )
    return false;
  let ex = 0,
    d: number;
  if (p.action === "dive") {
    if (p.actionTime > 0.85) return false;
    const reach = 1.1 * springOf(p) * clamp(p.actionTime / 0.26, 0.25, 1);
    const hx = p.pos.x + p.actionDir.x * reach,
      hz = p.pos.z + p.actionDir.z * reach,
      hy = clamp(p.actionDir.y, 0.2, 2.35);
    const by = lerp(0.95, Math.max(0.35, hy * 0.8), clamp(p.actionTime / 0.3, 0, 1));
    const vx = hx - p.pos.x,
      vy = hy - by,
      vz = hz - p.pos.z,
      l2 = vx * vx + vy * vy + vz * vz || 1;
    ex = clamp(
      ((b.pos.x - p.pos.x) * vx + (b.pos.y - by) * vy + (b.pos.z - p.pos.z) * vz) / l2,
      0,
      1,
    );
    d = Math.sqrt(
      (p.pos.x + vx * ex - b.pos.x) ** 2 +
        (by + vy * ex - b.pos.y) ** 2 +
        (p.pos.z + vz * ex - b.pos.z) ** 2,
    );
    if (d > 0.36) return false;
  } else {
    if (b.pos.y > 2.35) return false;
    d = distXZ(b.pos, p.pos);
    if (d > (b.pos.y > 1.9 ? 0.55 : 0.72)) return false;
    ex = d * 0.4;
  }
  const rs = Math.sqrt((b.vel.x - p.vel.x) ** 2 + b.vel.y ** 2 + (b.vel.z - p.vel.z) ** 2);
  if (b.owner !== null) {
    // saindo nos pés do atacante
    const o = s.players[b.owner];
    if (o.team === p.team) return false;
    c.triedUntil[p.id] = s.t + 0.6;
    if (c.rng() > 0.42 + g * 0.4 - (c.skillUntil[o.id] > s.t ? 0.35 : 0)) return false;
    o.touchCooldown = 0.5;
  }
  const own = ownGoalX(s, p.team),
    out = -Math.sign(own);
  const shot = c.shot && c.shot.team !== p.team ? c.shot : null;
  const cross = b.owner === null && Math.abs(b.vel.x) > 1 ? predictCross(b, own, 1.2) : null;
  const danger = cross !== null && inGoalMouth(cross.z, cross.y);
  if (shot && !shot.counted && danger) {
    shot.counted = true;
    s.stats[shot.team].shotsOnTarget++;
    s.stats[p.team].saves++;
    p.xpFootball += 5;
    s.players[shot.by].xpFootball += 3;
    emit(s, c, {
      type: "save",
      team: p.team,
      player: p.id,
      power: clamp(rs / 30, 0.2, 1),
      pos: { ...b.pos },
    });
  }
  const pCatch = clamp(1.32 - rs / lerp(17, 30, g) - ex * 0.42, 0.04, 0.985);
  if (c.rng() < pCatch) {
    if (!gainBall(s, c, p, true)) return true;
    emit(s, c, {
      type: "catch",
      team: p.team,
      player: p.id,
      power: clamp(rs / 30, 0, 1),
      pos: { ...b.pos },
    });
    if (p.action !== "dive") setAction(p, "catch", 0.35);
    return true;
  }
  // espalma para fora do gol, para o lado em que já ia
  c.triedUntil[p.id] = s.t + 0.35;
  p.touchCooldown = 0.3;
  const weak = clamp((rs - 19) / 26, 0, 0.6) * (1.15 - g) + ex * 0.08;
  b.lastTouch = p.id;
  b.owner = null;
  c.flight++;
  c.flightT = s.t;
  c.pass = null;
  c.offside = null;
  c.assist = null;
  if (c.rng() < weak) {
    b.vel.x *= 0.6;
    b.vel.z = b.vel.z * 0.6 + (c.rng() - 0.5) * 4;
    b.vel.y += c.rng() * 2;
    return true;
  }
  const side = Math.sign(b.pos.z - p.pos.z || b.pos.z || 1);
  b.vel = {
    x: out * (1.5 + c.rng() * 4) + b.vel.x * -0.05,
    y: b.pos.y > 1.7 ? 3.5 + c.rng() * 2 : 1 + c.rng() * 2.5,
    z: side * (5 + c.rng() * 5),
  };
  if (b.pos.y > 1.95 && c.rng() < 0.6) {
    b.vel.x = -out * 5.5; // por cima do travessão
    b.vel.y = 5.5;
  }
  b.spin = { x: 0, y: 0, z: 0 };
  return true;
}

export function startTackle(s: MatchState, c: Ctx, p: PlayerState, kind: "stand" | "slide"): void {
  if (
    s.ball.owner === p.id ||
    c.tackleCd[p.id] > 0 ||
    LOCKED(p) ||
    p.action === "tackle" ||
    s.phase !== "play"
  )
    return;
  const b = s.ball,
    d = distXZ(b.pos, p.pos);
  let dx = Math.cos(p.facing),
    dz = Math.sin(p.facing);
  if (d < 3.2 && d > 0.05) {
    // mira a bola onde ela vai estar
    const k = kind === "slide" ? 0.25 : 0.1;
    dx = b.pos.x + b.vel.x * k - p.pos.x;
    dz = b.pos.z + b.vel.z * k - p.pos.z;
    const l = hyp(dx, dz) || 1;
    dx /= l;
    dz /= l;
    p.facing = Math.atan2(dz, dx);
  }
  c.rolled[p.id] = false;
  if (kind === "slide") {
    const v = Math.min(SPEED.sprintMax, Math.max(7, speedOf(p) + 1.6));
    p.vel.x = dx * v;
    p.vel.z = dz * v;
    setAction(p, "slide", 1.05);
    c.tackleCd[p.id] = 1.7;
  } else {
    if (d < 2.2) {
      const v = clamp(speedOf(p) + 1.2, 3.5, 7.5);
      p.vel.x = dx * v;
      p.vel.z = dz * v;
    }
    setAction(p, "tackle", 0.38);
    c.tackleCd[p.id] = 0.75;
  }
}

const trip = (o: PlayerState) => {
  o.health = Math.max(0.05, o.health - 0.02);
  setAction(o, "down", 0.95);
};
export function resolveTackles(s: MatchState, c: Ctx): void {
  const b = s.ball;
  for (const p of s.players) {
    if (gone(p) || c.rolled[p.id] || (p.action !== "tackle" && p.action !== "slide")) continue;
    const slide = p.action === "slide";
    if (p.actionTime < 0.03 || p.actionTime > (slide ? 0.5 : 0.28)) continue;
    const fx = Math.cos(p.facing),
      fz = Math.sin(p.facing),
      foot = slide ? 0.7 : 0.5;
    const bd = hyp(b.pos.x - p.pos.x - fx * foot, b.pos.z - p.pos.z - fz * foot);
    const o = b.owner !== null && s.players[b.owner].team !== p.team ? s.players[b.owner] : null;
    const def = p.def.attrs.defesa;
    if (!b.held && b.pos.y < 0.8 && bd < (slide ? 0.72 : 0.62) && (o || b.owner === null)) {
      c.rolled[p.id] = true;
      if (!o) {
        if (slide) {
          loosen(s, c, p, fx * 8 + p.vel.x * 0.2, 0.6, fz * 8 + p.vel.z * 0.2);
          emit(s, c, { type: "tackle", team: p.team, player: p.id, power: 0.5, pos: { ...b.pos } });
        } else if (p.touchCooldown <= 0 && Math.sqrt(b.vel.x ** 2 + b.vel.z ** 2) < 14)
          gainBall(s, c, p, false);
        continue;
      }
      const behind =
        Math.cos(angDiff(o.facing, p.facing)) > 0.45 && distXZ(p.pos, b.pos) > distXZ(o.pos, b.pos);
      let win =
        0.6 +
        (def - o.def.attrs.drible) / 150 +
        (slide ? 0.14 : 0) -
        (behind ? (slide ? 0.42 : 0.24) : 0);
      if (c.cmds[o.id]?.shield) win -= 0.2;
      if (c.skillUntil[o.id] > s.t) win -= 0.5;
      win += (0.5 - o.stamina) * 0.1 - (o.def.attrs.fisico - p.def.attrs.fisico) / 500;
      win *= armOf(p);
      if (c.rng() < win) {
        s.stats[p.team].tackles++;
        p.xpFootball += 2;
        emit(s, c, {
          type: "tackle",
          team: p.team,
          player: p.id,
          power: slide ? 0.9 : 0.5,
          pos: { ...b.pos },
        });
        c.pending[o.id] = null;
        o.touchCooldown = 0.5;
        if (slide) {
          loosen(s, c, p, fx * 7, 0.5, fz * 7);
          if (distXZ(o.pos, p.pos) < 1.2 && c.rng() < 0.65) trip(o);
        } else if (c.rng() < 0.62) gainBall(s, c, p, false);
        else loosen(s, c, p, fx * 5 + (c.rng() - 0.5) * 4, 0.4, fz * 5 + (c.rng() - 0.5) * 4);
      } else if (!slide) setAction(p, "stumble", 0.4);
      else if (distXZ(o.pos, p.pos) < 1.3 && c.rng() < 0.45) {
        // não achou a bola limpa, mas levou o homem: vale-tudo, a bola sobra
        c.pending[o.id] = null;
        o.touchCooldown = 0.5;
        loosen(s, c, o, o.vel.x * 0.5 + fx * 3, 0.4, o.vel.z * 0.5 + fz * 3);
        trip(o);
      }
      continue;
    }
    if (slide) {
      // pega o homem sem achar a bola
      for (const q of s.players) {
        if (
          q.team === p.team ||
          gone(q) ||
          q.action === "stumble" ||
          q.action === "down" ||
          distXZ(q.pos, p.pos) > 0.8
        )
          continue;
        const played =
          distXZ(q.pos, b.pos) < 3.5 && (b.owner === q.id || b.owner === null || b.owner === p.id);
        if (!played) continue;
        c.rolled[p.id] = true;
        // vale-tudo: derrubar é jogo, mas solta a bola
        trip(q);
        if (b.owner === q.id) loosen(s, c, q, fx * 4, 0.4, fz * 4);
        break;
      }
    }
  }
}

export function doSkill(s: MatchState, c: Ctx, p: PlayerState, dirX: number, dirZ: number): void {
  const b = s.ball;
  if (b.owner !== p.id || b.held || c.skillCd[p.id] > 0 || LOCKED(p) || s.phase !== "play") return;
  c.skillCd[p.id] = 1.15;
  const o = nearestOpponent(s, p);
  let l = hyp(dirX, dirZ);
  if (!(l > 0.1)) {
    // lado oposto ao marcador
    const side = o.p
      ? Math.sign(
          Math.sin(angDiff(p.facing, Math.atan2(o.p.pos.z - p.pos.z, o.p.pos.x - p.pos.x))),
        ) || 1
      : 1;
    const a = p.facing - side * 0.9;
    dirX = Math.cos(a);
    dirZ = Math.sin(a);
    l = 1;
  }
  dirX /= l;
  dirZ /= l;
  emit(s, c, { type: "skill", team: p.team, player: p.id, power: 0.5, pos: { ...b.pos } });
  if (o.p && o.d < 2.8 && o.p.index !== 0) {
    const q = o.p,
      tackling = q.action === "tackle" || q.action === "slide",
      closing = speedOf(q) > 2.5;
    const good = o.d > 0.95 && o.d < 2.3;
    const pWin =
      0.3 +
      (p.def.attrs.drible - q.def.attrs.defesa) / 120 +
      (tackling ? 0.35 : 0) +
      (good ? 0.22 : -0.1) +
      (closing ? 0.08 : 0);
    if (c.rng() < pWin) {
      if (q.action !== "slide") setAction(q, "stumble", 0.6);
      c.rolled[q.id] = true;
    } else if (o.d < 1 && c.rng() < 0.35) {
      loosen(s, c, q, dirX * 3, 0.3, dirZ * 3);
      return;
    }
  }
  c.skillUntil[p.id] = s.t + 0.34;
  const v = Math.min(topSpeed(p), Math.max(5.4, speedOf(p) + 0.6));
  p.vel.x = dirX * v;
  p.vel.z = dirZ * v;
  p.facing = Math.atan2(dirZ, dirX);
  const T = 0.3,
    tx = p.pos.x + p.vel.x * T + dirX * 0.7,
    tz = p.pos.z + p.vel.z * T + dirZ * 0.7;
  b.vel.x = (tx - b.pos.x) / T;
  b.vel.z = (tz - b.pos.z) / T;
  b.vel.y = 0;
  c.touchT = T;
  const bv = hyp(b.vel.x, b.vel.z);
  if (bv > 12) {
    b.vel.x *= 12 / bv;
    b.vel.z *= 12 / bv;
  }
}

export const handPos = (p: PlayerState, y: number): Vec3 => ({
  x: p.pos.x + Math.cos(p.facing) * 0.38,
  y,
  z: p.pos.z + Math.sin(p.facing) * 0.38,
});
