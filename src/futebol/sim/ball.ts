// Física da bola: gravidade, arrasto, Magnus, quique, rolamento, traves e rede, com subpassos
// menores que o raio (varredura), então nada fino é atravessado em nenhuma velocidade usada.
import { BALL, GOAL, PITCH } from "./constants.ts";
import type { BallState, Vec3 } from "./types.ts";

export const G = 9.81;
export const DRAG = 0.0125;
export const ROLL = 1.55;
export const MAGNUS = 0.0062;
const R = BALL.radius;
const SUB = 0.07;
export const WORLD = { x: PITCH.halfLength + 7, z: PITCH.halfWidth + 6 } as const;
const PZ = GOAL.halfWidth + GOAL.postRadius;
const PY = GOAL.height + GOAL.postRadius;

export interface BallHooks {
  onPost?: (v: number) => void;
  onNet?: (v: number) => void;
  onBounce?: (v: number) => void;
  /** depois de cada subpasso; true interrompe o resto do passo. */
  onSub?: () => boolean;
}

/** Integra só as forças (sem colisões com traves/rede). Devolve a velocidade do quique, se houve. */
export function integrate(b: { pos: Vec3; vel: Vec3; spin: Vec3 }, h: number): number {
  const v = b.vel,
    s = b.spin,
    p = b.pos;
  const grounded = p.y <= R + 0.003 && Math.abs(v.y) < 0.05;
  const sp = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  let ax = -DRAG * sp * v.x,
    ay = -DRAG * sp * v.y,
    az = -DRAG * sp * v.z;
  ax += MAGNUS * (s.y * v.z - s.z * v.y);
  az += MAGNUS * (s.x * v.y - s.y * v.x);
  if (!grounded) ay += -G + MAGNUS * (s.z * v.x - s.x * v.z);
  v.x += ax * h;
  v.z += az * h;
  if (grounded) {
    v.y = 0;
    p.y = R;
    const hs = Math.sqrt(v.x * v.x + v.z * v.z);
    if (hs > 0) {
      const k = Math.max(0, hs - ROLL * h) / hs;
      v.x *= k;
      v.z *= k;
    }
    s.y *= 1 - 1.6 * h;
  } else v.y += ay * h;
  s.x *= 1 - 0.25 * h;
  s.y *= 1 - 0.25 * h;
  s.z *= 1 - 0.25 * h;
  p.x += v.x * h;
  p.y += v.y * h;
  p.z += v.z * h;
  if (p.y < R) {
    p.y = R;
    if (v.y < -0.7) {
      const hit = -v.y;
      v.y = hit * 0.6;
      v.x *= 0.84;
      v.z *= 0.84;
      s.x *= 0.5;
      s.y *= 0.7;
      s.z *= 0.5;
      return hit;
    }
    v.y = 0;
  }
  return 0;
}

/** Colisão da esfera com um ponto fixo já afastado por `rad`. Devolve velocidade de aproximação. */
function bounceOff(
  b: BallState,
  cx: number,
  cy: number,
  cz: number,
  rad: number,
  e: number,
  keep: number,
): number {
  let nx = b.pos.x - cx,
    ny = b.pos.y - cy,
    nz = b.pos.z - cz;
  const d = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (d >= rad || d < 1e-9) return 0;
  nx /= d;
  ny /= d;
  nz /= d;
  b.pos.x = cx + nx * rad;
  b.pos.y = Math.max(R, cy + ny * rad);
  b.pos.z = cz + nz * rad;
  const vn = b.vel.x * nx + b.vel.y * ny + b.vel.z * nz;
  if (vn >= 0) return 0;
  b.vel.x = (b.vel.x - vn * nx) * keep - vn * e * nx;
  b.vel.y = (b.vel.y - vn * ny) * keep - vn * e * ny;
  b.vel.z = (b.vel.z - vn * nz) * keep - vn * e * nz;
  return -vn;
}
const cl = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function goalFrame(b: BallState, h: BallHooks) {
  const p = b.pos,
    L = PITCH.halfLength,
    sx = p.x > 0 ? 1 : -1,
    ax = Math.abs(p.x);
  if (ax < L - 0.4 || ax > L + GOAL.depth + 0.4 || Math.abs(p.z) > PZ + 0.4 || p.y > PY + 0.4)
    return;
  const rr = R + GOAL.postRadius;
  let hit = 0;
  for (const s of [-1, 1])
    hit = Math.max(hit, bounceOff(b, sx * L, Math.min(p.y, PY), s * PZ, rr, 0.62, 0.96));
  hit = Math.max(hit, bounceOff(b, sx * L, PY, cl(p.z, -PZ, PZ), rr, 0.62, 0.96));
  if (hit > 0.5) h.onPost?.(hit);
  let net = 0;
  const x0 = L,
    x1 = L + GOAL.depth;
  const cx = sx * cl(ax, x0, x1),
    cy = cl(p.y, 0, PY),
    cz = cl(p.z, -PZ, PZ);
  net = Math.max(net, bounceOff(b, sx * x1, cy, cz, R, 0.1, 0.72)); // fundo
  for (const s of [-1, 1]) net = Math.max(net, bounceOff(b, cx, cy, s * PZ, R, 0.1, 0.72)); // lados
  net = Math.max(net, bounceOff(b, cx, PY, cz, R, 0.1, 0.72)); // teto
  if (net > 0.8) h.onNet?.(net);
}

export function stepBall(b: BallState, dt: number, hooks: BallHooks = {}): void {
  const sp = Math.sqrt(b.vel.x ** 2 + b.vel.y ** 2 + b.vel.z ** 2);
  const n = Math.max(1, Math.ceil((sp * dt + 0.5 * G * dt * dt) / SUB));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const hit = integrate(b, h);
    if (hit > 0) hooks.onBounce?.(hit);
    goalFrame(b, hooks);
    // placas de publicidade: limite do mundo
    if (Math.abs(b.pos.x) > WORLD.x) {
      b.pos.x = Math.sign(b.pos.x) * WORLD.x;
      b.vel.x *= -0.3;
    }
    if (Math.abs(b.pos.z) > WORLD.z) {
      b.pos.z = Math.sign(b.pos.z) * WORLD.z;
      b.vel.z *= -0.3;
    }
    if (hooks.onSub?.()) return;
  }
}

export interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
}
/** Trajetória futura sem jogadores nem traves. */
export function predictPath(b: BallState, maxT: number, h = 1 / 30): Sample[] {
  const c = { pos: { ...b.pos }, vel: { ...b.vel }, spin: { ...b.spin } };
  const out: Sample[] = [{ t: 0, ...c.pos }];
  const n = Math.max(1, Math.round(h * 60)),
    dt = h / n;
  for (let t = h; t <= maxT; t += h) {
    for (let i = 0; i < n; i++) integrate(c, dt);
    out.push({ t, x: c.pos.x, y: c.pos.y, z: c.pos.z });
  }
  return out;
}
/** Onde e quando a bola cruza o plano x = planeX (ou null). */
export function predictCross(b: BallState, planeX: number, maxT: number): Sample | null {
  if ((planeX - b.pos.x) * b.vel.x <= 0) return null;
  const c = { pos: { ...b.pos }, vel: { ...b.vel }, spin: { ...b.spin } };
  const h = 1 / 60,
    side = Math.sign(planeX - b.pos.x);
  for (let t = h; t <= maxT; t += h) {
    integrate(c, h);
    if ((planeX - c.pos.x) * side <= 0) return { t, x: c.pos.x, y: c.pos.y, z: c.pos.z };
    if (Math.abs(c.vel.x) < 0.2) return null;
  }
  return null;
}
