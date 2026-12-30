// Passes, cruzamentos e chutes: escolhe alvo, antecipa a corrida e converte em velocidade + efeito.
import { DRAG, integrate, ROLL } from "./ball.ts";
import { BALL, GOAL, PITCH, PLAYER } from "./constants.ts";
import { emit, setAction } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import type { KickCommand, KickType, MatchState, PlayerState, Vec3 } from "./types.ts";
import {
  gone,
  fitness,
  angDiff,
  clamp,
  distXZ,
  gauss,
  hyp,
  inOwnBox,
  lerp,
  nearestOpponent,
  speedOf,
} from "./util.ts";
import { aimOf, springOf } from "./wounds.ts";

const HL = PITCH.halfLength,
  HW = PITCH.halfWidth;

/** velocidade inicial para um passe rasteiro chegar a `d` metros com velocidade `va`. */
export function groundSpeed(d: number, va: number): number {
  const q = ROLL / DRAG;
  return Math.sqrt((va * va + q) * Math.exp(2 * DRAG * d) - q);
}
const groundTime = (d: number, v0: number, va: number) => (2 * d) / Math.max(2, v0 + va);

/** velocidade de lançamento para um ângulo passar por (d, dropY) descendo; inclui arrasto. */
export function lobSpeed(
  d: number,
  angle: number,
  y0: number,
  dropY: number,
): { v: number; t: number } {
  let lo = 4,
    hi = 36,
    t = 0;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  for (let i = 0; i < 13; i++) {
    const v = (lo + hi) / 2;
    let x = 0,
      y = y0,
      vx = v * cos,
      vy = v * sin;
    t = 0;
    while ((vy > 0 || y > dropY) && t < 6) {
      const s = Math.sqrt(vx * vx + vy * vy);
      vx -= DRAG * s * vx * 0.025;
      vy -= (DRAG * s * vy + 9.81) * 0.025;
      x += vx * 0.025;
      y += vy * 0.025;
      t += 0.025;
    }
    if (x < d) lo = v;
    else hi = v;
  }
  return { v: (lo + hi) / 2, t };
}

/** acha a velocidade (módulo fixo) que faz a bola com efeito passar por `tgt`. */
function solveTo(from: Vec3, tgt: Vec3, speed: number, spinY: number): Vec3 {
  const dx = tgt.x - from.x,
    dz = tgt.z - from.z,
    d = Math.max(0.5, hyp(dx, dz));
  const ux = dx / d,
    uz = dz / d;
  let ay = tgt.y + 0.5,
    side = 0;
  let v: Vec3 = { x: ux * speed, y: 0, z: uz * speed };
  for (let it = 0; it < 7; it++) {
    const ex = dx - uz * side,
      ez = dz + ux * side,
      ey = ay - from.y;
    const l = Math.sqrt(ex * ex + ez * ez + ey * ey);
    v = { x: (ex / l) * speed, y: (ey / l) * speed, z: (ez / l) * speed };
    const b = { pos: { ...from }, vel: { ...v }, spin: { x: 0, y: spinY, z: 0 } };
    let along = 0,
      t = 0;
    while (along < d && t < 3) {
      integrate(b, 1 / 60);
      t += 1 / 60;
      along = (b.pos.x - from.x) * ux + (b.pos.z - from.z) * uz;
    }
    const lat = -(b.pos.x - from.x) * uz + (b.pos.z - from.z) * ux;
    side -= lat;
    ay = clamp(ay + (tgt.y - b.pos.y) * 0.9, 0, tgt.y + d * 0.7);
  }
  return v;
}

/** companheiro mais coerente com a direção e a força pedidas. */
export function pickTarget(
  s: MatchState,
  p: PlayerState,
  dirX: number,
  dirZ: number,
  type: KickType,
  power: number,
): number | null {
  const base = hyp(dirX, dirZ) > 0.05 ? Math.atan2(dirZ, dirX) : p.facing;
  const dir = s.attackDir[p.team];
  const pref =
    type === "short" ? 9 + power * 24 : type === "through" ? 16 + power * 18 : 26 + power * 26;
  const maxD = type === "short" ? 42 : 62,
    minD = type === "long" ? 12 : 2;
  let best: number | null = null,
    bs = Infinity;
  for (const cone of [0.65, 1.15]) {
    for (const q of s.players) {
      if (q.team !== p.team || q.id === p.id || gone(q) || (q.index === 0 && type !== "short"))
        continue;
      const fx = q.pos.x + q.vel.x * 0.4,
        fz = q.pos.z + q.vel.z * 0.4;
      const dx = fx - p.pos.x,
        dz = fz - p.pos.z,
        d = hyp(dx, dz);
      if (d < minD || d > maxD) continue;
      const a = Math.abs(angDiff(base, Math.atan2(dz, dx)));
      if (a > cone) continue;
      let sc = a * 2.6 + Math.abs(d - pref) / (type === "short" ? 26 : 34);
      if (type === "through") sc -= clamp((dx * dir) / 60, -0.4, 0.4);
      if (q.index === 0) sc += 0.6;
      for (const o of s.players) {
        // linha de passe tapada
        if (o.team === p.team || gone(o)) continue;
        const ox = o.pos.x - p.pos.x,
          oz = o.pos.z - p.pos.z,
          al = (ox * dx + oz * dz) / d;
        if (al > 1 && al < d && type !== "long" && Math.abs((ox * dz - oz * dx) / d) < 1) sc += 0.3;
      }
      if (sc < bs) {
        bs = sc;
        best = q.id;
      }
    }
    if (best !== null) return best;
  }
  return best;
}

export const canReach = (s: MatchState, p: PlayerState): boolean => {
  const b = s.ball;
  if (b.held || gone(p) || p.touchCooldown > 0) return false;
  return (
    b.pos.y < 1.82 + 0.73 * springOf(p) && distXZ(b.pos, p.pos) < (b.owner === p.id ? 1.7 : 1.05)
  );
};

export function isWide(s: MatchState, p: PlayerState): boolean {
  return p.pos.x * s.attackDir[p.team] > HL - 27 && Math.abs(p.pos.z) > 13;
}

/** Executa o toque AGORA. `restart` = fase de bola parada que originou, ou null. */
export function performKick(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  cmd: KickCommand,
  restart: string | null,
): void {
  const b = s.ball,
    dir = s.attackDir[p.team],
    at = p.def.attrs,
    rng = c.rng;
  let dx = cmd.dirX,
    dz = cmd.dirZ;
  const dl = hyp(dx, dz);
  if (!(dl > 0.05)) {
    dx = Math.cos(p.facing);
    dz = Math.sin(p.facing);
  } else {
    dx /= dl;
    dz /= dl;
  }
  const power = clamp(Number.isFinite(cmd.power) ? cmd.power : 0.5, 0, 1);
  const hands = b.held,
    first = !hands && !restart && b.owner !== p.id;
  const header = !hands && b.pos.y > 1.25;
  let type: KickType = cmd.type;
  if (hands && type === "shot") type = "clear";
  const near = restart ? 99 : nearestOpponent(s, p).d;
  let err = 1;
  if (near < 2) err += (2 - near) * 0.45;
  if (first) err += header ? 0.7 : b.pos.y > 0.45 ? 0.8 : 0.3;
  if (p.stamina < 0.35) err += 0.25;
  err += speedOf(p) > 6 ? 0.25 : 0;
  const off = Math.abs(angDiff(p.facing, Math.atan2(dz, dx)));
  if (off > 0.8) err += (off - 0.8) * 0.35;
  const sPass = (lerp(0.075, 0.016, at.passe / 99) * err) / aimOf(p);
  const sShot = (lerp(0.075, 0.02, at.chute / 99) * err) / aimOf(p);

  if (hands) {
    // solta à frente das mãos
    const throwIn = restart === "throwIn";
    if (throwIn) b.pos.x = clamp(p.pos.x + dx * 0.55, -HL + 0.2, HL - 0.2);
    if (throwIn) b.pos.z = clamp(p.pos.z + dz * 0.55, -HW + 0.05, HW - 0.05);
    if (throwIn) b.pos.y = 2.05;
  }
  const from: Vec3 = { ...b.pos };
  let vel: Vec3 = { x: 0, y: 0, z: 0 },
    spinY = 0,
    targetId: number | null = null,
    aim: { x: number; z: number } | null = null;
  const valid = (id: number | undefined) => {
    if (id === undefined) return null;
    const q = s.players[id];
    return q && q.team === p.team && !gone(q) && q.id !== p.id ? id : null;
  };
  const maxGround = header ? 13 : 25;
  const flat = (tx: number, tz: number, va: number) => {
    const d = Math.max(0.6, hyp(tx - from.x, tz - from.z));
    const v = clamp(groundSpeed(d, va), 4, maxGround) * (1 + gauss(rng) * sPass * 0.6);
    const a = Math.atan2(tz - from.z, tx - from.x) + gauss(rng) * sPass;
    vel = { x: Math.cos(a) * v, y: b.pos.y > 0.6 ? -1.5 : v > 15 ? 0.7 : 0, z: Math.sin(a) * v };
    return v;
  };
  const lob = (tx: number, tz: number, angle: number, dropY: number, vMax: number) => {
    const d = Math.max(1, hyp(tx - from.x, tz - from.z));
    const v = Math.min(vMax, lobSpeed(d, angle, from.y, dropY).v) * (1 + gauss(rng) * sPass * 0.4);
    const a = Math.atan2(tz - from.z, tx - from.x) + gauss(rng) * sPass;
    vel = {
      x: Math.cos(a) * v * Math.cos(angle),
      y: v * Math.sin(angle),
      z: Math.sin(a) * v * Math.cos(angle),
    };
  };
  const inField = (v: number, m: number) => clamp(v, -m, m);
  const throwIn = restart === "throwIn";
  // no controle manual quem recebe passa a obedecer à tecla, apontada para a frente do passe:
  // não conta com ele continuar recuando
  const recv = (q: PlayerState) => {
    const back =
      s.config.human[p.team] && s.config.humanMode !== "fight"
        ? Math.min(0, q.vel.x * dx + q.vel.z * dz)
        : 0;
    return { x: q.vel.x - back * dx, z: q.vel.z - back * dz };
  };

  if (type === "short" || (type === "through" && hands)) {
    targetId = valid(cmd.targetId) ?? pickTarget(s, p, dx, dz, "short", power);
    let tx = from.x + dx * (8 + power * 20),
      tz = from.z + dz * (8 + power * 20);
    const va = 6.5 + power * 4.5;
    if (targetId !== null) {
      const q = s.players[targetId],
        rv = recv(q);
      tx = q.pos.x;
      tz = q.pos.z;
      for (let i = 0; i < 3; i++) {
        const d = hyp(tx - from.x, tz - from.z),
          t = groundTime(d, Math.min(maxGround, groundSpeed(d, va)), va);
        tx = inField(q.pos.x + rv.x * t * 0.85, HL - 1);
        tz = inField(q.pos.z + rv.z * t * 0.85, HW - 1);
      }
    }
    if (throwIn) lob(tx, tz, 0.3, 0.9, 13.5);
    else flat(tx, tz, va);
  } else if (type === "through") {
    targetId = valid(cmd.targetId) ?? pickTarget(s, p, dx, dz, "through", power);
    if (targetId === null)
      flat(from.x + dx * (14 + 18 * power), from.z + dz * (14 + 18 * power), 4);
    else {
      const q = s.players[targetId],
        qs = speedOf(q);
      let lx = dir * 1.1 + (qs > 2 ? q.vel.x / qs : 0) * 0.7 + dx * 0.4,
        lz = (qs > 2 ? q.vel.z / qs : 0) * 0.6 + dz * 0.25;
      const ll = hyp(lx, lz) || 1;
      lx /= ll;
      lz /= ll;
      const L = 5 + power * 10;
      const tx = inField(q.pos.x + lx * L, HL - 5),
        tz = inField(q.pos.z + lz * L, HW - 2.5);
      const run = Math.max(0.5, (hyp(tx - q.pos.x, tz - q.pos.z) - qs * 0.15) / 7);
      const d = hyp(tx - from.x, tz - from.z);
      let va = 2.5;
      while (va < 13 && groundTime(d, groundSpeed(d, va), va) > run * 0.97) va += 0.5;
      flat(tx, tz, va);
      aim = { x: tx, z: tz };
    }
  } else if (type === "long" || type === "cross") {
    const cross = type === "cross";
    targetId = valid(cmd.targetId);
    const gx = dir * HL;
    if (cross && targetId === null) {
      // melhor companheiro na área
      let bs = -Infinity;
      for (const q of s.players) {
        if (q.team !== p.team || q.id === p.id || gone(q) || q.index === 0) continue;
        const dg = hyp(gx - q.pos.x, q.pos.z);
        if (dg > 21 || distXZ(q.pos, p.pos) < 7) continue;
        const sc = nearestOpponent(s, q).d - dg * 0.35 + (q.pos.z * dz - 0) * 0.02;
        if (sc > bs) {
          bs = sc;
          targetId = q.id;
        }
      }
    }
    if (!cross && targetId === null) targetId = pickTarget(s, p, dx, dz, "long", power);
    let tx = from.x + dx * (20 + 32 * power),
      tz = from.z + dz * (20 + 32 * power);
    if (cross) {
      tx = gx - dir * lerp(11, 6, power);
      tz = -Math.sign(from.z || 1) * lerp(-2, 5, power);
    }
    const angle = throwIn ? 0.45 : header ? 0.5 : cross ? 0.45 : 0.6,
      dropY = cross ? 1.55 : 0.4;
    const vMax = throwIn ? 17 : header ? 15 : 33;
    if (targetId !== null) {
      const q = s.players[targetId],
        rv = recv(q);
      tx = q.pos.x;
      tz = q.pos.z;
      for (let i = 0; i < 2; i++) {
        const t = lobSpeed(hyp(tx - from.x, tz - from.z), angle, from.y, dropY).t;
        const k = cross ? 0.55 : 0.8;
        tx = inField(q.pos.x + rv.x * t * k, HL - (cross ? 3.5 : 2));
        tz = inField(q.pos.z + rv.z * t * k, HW - 1.5);
      }
    }
    lob(tx, tz, angle, dropY, vMax);
    if (targetId !== null) {
      // ponto real de queda, já com o erro do passe
      const v = Math.sqrt(vel.x ** 2 + vel.y ** 2 + vel.z ** 2),
        h = hyp(vel.x, vel.z) || 1,
        d = hyp(tx - from.x, tz - from.z),
        k = (v / (lobSpeed(d, angle, from.y, dropY).v || 1)) ** 2 * d;
      aim = {
        x: inField(from.x + (vel.x / h) * k, HL - 0.5),
        z: inField(from.z + (vel.z / h) * k, HW - 0.5),
      };
    }
    if (cross && !header && !hands) {
      spinY = (cmd.curve ?? 0) * 26;
      if (spinY) {
        const v = Math.sqrt(vel.x ** 2 + vel.y ** 2 + vel.z ** 2);
        vel = solveTo(from, { x: tx, y: dropY, z: tz }, v * 1.03, spinY);
      }
    }
  } else if (type === "clear") {
    const a = Math.atan2(dz, dx) + gauss(rng) * sPass * 1.5,
      v = header ? 13 : lerp(19, 28, power),
      an = header ? 0.55 : 0.62;
    vel = {
      x: Math.cos(a) * v * Math.cos(an),
      y: v * Math.sin(an),
      z: Math.sin(a) * v * Math.cos(an),
    };
  } else {
    // chute
    const gx = dir * HL;
    let az: number,
      ay: number,
      onGoal = true;
    if (cmd.aim) {
      az = cmd.aim.z;
      ay = cmd.aim.y;
    } else {
      const k = dx * dir > 0.08 ? (gx - from.x) / dx : -1;
      const hit = from.z + dz * k;
      if (k > 0 && Math.abs(hit) < GOAL.halfWidth * 3) az = clamp(hit, -3.1, 3.1);
      else if (k > 0) az = hit;
      else {
        az = 0;
        onGoal = false;
      }
      ay = 0.4 + power * 1.3;
    }
    const d = Math.max(1, hyp(gx - from.x, az - from.z));
    let v = lerp(14, 31.5, Math.pow(power, 0.8)) * lerp(0.86, 1.04, at.chute / 99) * fitness(p);
    if (header) v = Math.min(v, lerp(11, 16, at.fisico / 99));
    // força demais manda por cima, e pesa mais de longe
    const over = Math.max(0, power - 0.86) / 0.14;
    ay += over * (0.35 + d * 0.055) * lerp(1.35, 0.7, at.chute / 99) * (0.5 + rng());
    az += gauss(rng) * sShot * d;
    ay += gauss(rng) * sShot * d * 0.6 + (first && !header && from.y > 0.45 ? rng() * d * 0.04 : 0);
    spinY = clamp(cmd.curve ?? 0, -1, 1) * 38;
    if (onGoal) vel = solveTo(from, { x: gx, y: Math.max(BALL.radius, ay), z: az }, v, spinY);
    else vel = { x: dx * v * 0.97, y: v * 0.2, z: dz * v * 0.97 };
  }

  b.vel = vel;
  b.spin = { x: 0, y: spinY, z: 0 };
  b.owner = null;
  b.held = false;
  b.lastTouch = p.id;
  p.touchCooldown = 0.4;
  c.kicker = p.id;
  c.kickerUntil = s.t + 0.35;
  c.flight++;
  c.flightT = s.t;
  c.pass = type === "shot" ? null : { by: p.id, team: p.team, target: targetId, t: s.t, type, aim };
  c.shot = type === "shot" ? { by: p.id, team: p.team, t: s.t, counted: false, danger: 0 } : null;
  if (restart) {
    c.noTouch = p.id;
    c.noTouchUntil = s.t + 5;
  } else c.noTouch = null;
  markOffside(s, c, p, restart);

  const dv = Math.sqrt(vel.x ** 2 + vel.y ** 2 + vel.z ** 2);
  setAction(
    p,
    hands
      ? "throw"
      : header
        ? "header"
        : type === "shot" || type === "clear" || type === "long" || type === "cross"
          ? "kick"
          : "pass",
    0.34,
    { x: vel.x / (dv || 1), y: header ? from.y : 0, z: vel.z / (dv || 1) },
  );
  if (hands && (type === "long" || type === "clear") && !throwIn) p.action = "kick";
  const pw = clamp(dv / 30, 0.1, 1);
  if (type === "shot") {
    s.stats[p.team].shots++;
    emit(s, c, { type: "shot", team: p.team, player: p.id, power: pw, pos: { ...from } });
  } else {
    if (type !== "clear") s.stats[p.team].passes++;
    emit(s, c, {
      type: type === "clear" ? "kick" : "pass",
      team: p.team,
      player: p.id,
      power: pw,
      pos: { ...from },
    });
  }
}

/** Fotografia do impedimento no instante do toque. */
export function markOffside(s: MatchState, c: Ctx, p: PlayerState, restart: string | null) {
  c.offside = null;
  if (restart === "throwIn" || restart === "corner" || restart === "goalKick") return;
  const dir = s.attackDir[p.team];
  let a = -Infinity,
    b = -Infinity;
  for (const o of s.players) {
    if (o.team === p.team || gone(o)) continue;
    const x = o.pos.x * dir;
    if (x > a) {
      b = a;
      a = x;
    } else if (x > b) b = x;
  }
  const line = Math.max(0, b, s.ball.pos.x * dir) + 0.12;
  const f = new Array<boolean>(22).fill(false);
  let any = false;
  for (const q of s.players) {
    if (q.team !== p.team || q.id === p.id || gone(q)) continue;
    if (q.pos.x * dir > line) {
      f[q.id] = true;
      any = true;
    }
  }
  if (any) {
    c.offside = f;
    c.offsidePos = s.players.map((q) => ({ ...q.pos }));
  }
}

/** goleiro pode usar as mãos? (dentro da área e sem ser recuo com o pé) */
export function handsAllowed(s: MatchState, c: Ctx, gk: PlayerState): boolean {
  if (gk.index !== 0 || !inOwnBox(s, gk.team, s.ball.pos.x, s.ball.pos.z)) return false;
  return !(
    c.pass &&
    c.pass.team === gk.team &&
    c.pass.by !== gk.id &&
    c.pass.type !== "clear" &&
    s.ball.lastTouch === c.pass.by
  );
}
export const bodyHeight = (p: PlayerState) =>
  p.action === "slide" || p.action === "down"
    ? 0.55
    : p.action === "ko" || p.action === "stretcher"
      ? 0.4
      : PLAYER.height;
