// Animação procedural: transforma o que a simulação diz em 14 matrizes de osso por personagem.
import { BONE, BONE_COUNT, JOINT } from "./character-geometry.ts";
import { ACTIONS } from "./snapshot.ts";

const PARENT = [-1, 0, 1, 1, 3, 1, 5, 0, 7, 8, 0, 10, 11, 0];
const A = Object.fromEntries(ACTIONS.map((a, i) => [a, i])) as Record<
  (typeof ACTIONS)[number],
  number
>;

export interface CharInput {
  x: number;
  y: number;
  z: number;
  facing: number;
  vx: number;
  vz: number;
  action: number;
  time: number;
  dur: number;
  dx: number;
  dy: number;
  dz: number;
  keeper: boolean;
  ballX: number;
  ballY: number;
  ballZ: number;
  /** mãos vão até a bola (segurando/arremessando). */ holding: boolean;
  /** a bola ainda está no pé: preparar o chute. */ windup: boolean;
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Índices do vetor de pose: 3 rotações por osso (x, y, z) + altura extra.
const X = (b: number) => b * 3,
  Y = (b: number) => b * 3 + 1,
  Z = (b: number) => b * 3 + 2;
const LIFT = BONE_COUNT * 3;
const POSE_SIZE = LIFT + 1;

export class CharacterAnimator {
  private pose = new Float32Array(POSE_SIZE);
  private tgt = new Float32Array(POSE_SIZE);
  /** 3x4 por osso, no mundo. */
  private m = new Float32Array(BONE_COUNT * 12);
  private phase: number;
  private facing = 0;
  private leanF = 0;
  private leanS = 0;
  private pvx = 0;
  private pvz = 0;
  private aim = 0;
  private seen = false;

  constructor(private seed: number) {
    this.phase = seed * 1.7;
  }

  /** Atualiza e grava as matrizes de pele em out[offset...] (3 linhas x 4 por osso). */
  update(c: CharInput, dt: number, now: number, out: Float32Array, offset: number) {
    if (!this.seen) {
      this.facing = c.facing;
      this.pvx = c.vx;
      this.pvz = c.vz;
    }
    const p = this.tgt;
    p.fill(0);
    const speed = Math.hypot(c.vx, c.vz);
    let df = c.facing - this.facing;
    df = Math.atan2(Math.sin(df), Math.cos(df));
    this.facing += df * (1 - Math.exp(-dt / 0.055));
    const cf = Math.cos(this.facing),
      sf = Math.sin(this.facing);
    const fwd = c.vx * cf + c.vz * sf,
      side = -c.vx * sf + c.vz * cf;

    // Inclinação do corpo pela aceleração
    if (dt > 0) {
      const ax = clamp((c.vx - this.pvx) / dt, -25, 25),
        az = clamp((c.vz - this.pvz) / dt, -25, 25);
      this.pvx = c.vx;
      this.pvz = c.vz;
      const k = 1 - Math.exp(-dt / 0.16);
      this.leanF += ((ax * cf + az * sf) * 0.018 - this.leanF) * k;
      this.leanS += ((-ax * sf + az * cf) * 0.022 - this.leanS) * k;
    }

    // --- Locomoção ---
    const w = smooth((speed - 0.15) / 1.3),
      run = smooth((speed - 1.5) / 6);
    const stride = lerp(1.25, 3.7, clamp(speed / 8.5));
    const dirSign = fwd < -0.3 * speed ? -1 : 1;
    const sideways = clamp(side / Math.max(speed, 1), -1, 1);
    this.phase += dirSign * dt * (speed / stride) * Math.PI * 2;
    const ph = this.phase,
      s = Math.sin(ph),
      co = Math.cos(ph);
    const amp = lerp(0.36, 1.0, run) * w * (1 - Math.abs(sideways) * 0.45);
    const breathe = Math.sin(now * 2.1 + this.seed) * 0.02;
    const legs = (
      thigh: number,
      shin: number,
      foot: number,
      sn: number,
      cs: number,
      out1: number,
    ) => {
      const swing = Math.max(0, cs * dirSign);
      p[Z(thigh)] = amp * sn + 0.16 * run * w + 0.1 * (1 - w);
      p[X(thigh)] = -out1 * (0.05 + 0.06 * (1 - w)) - sideways * sn * 0.4 * w;
      p[Z(shin)] = -(0.16 + 0.12 * run + lerp(0.6, 1.85, run) * w * swing ** 1.3);
      // pé plano no apoio, ponta para baixo na passada
      const flat = -(p[Z(thigh)] + p[Z(shin)]);
      p[Z(foot)] = lerp(flat, -0.55, swing * w) - 0.35 * run * w * Math.max(0, -sn) * (1 - swing);
    };
    legs(BONE.thighL, BONE.shinL, BONE.footL, s, co, -1);
    legs(BONE.thighR, BONE.shinR, BONE.footR, -s, -co, 1);
    const armAmp = lerp(0.35, 1.05, run) * w;
    p[Z(BONE.armL)] = -armAmp * s - 0.1 * run;
    p[Z(BONE.armR)] = armAmp * s - 0.1 * run;
    p[X(BONE.armL)] = 0.16 + breathe + 0.12 * run;
    p[X(BONE.armR)] = -0.16 - breathe - 0.12 * run;
    p[Z(BONE.foreL)] = 0.3 + 1.25 * run * w - 0.3 * run * s;
    p[Z(BONE.foreR)] = 0.3 + 1.25 * run * w + 0.3 * run * s;
    p[Y(BONE.chest)] = (0.12 + 0.2 * run) * w * s;
    p[Y(BONE.pelvis)] = -0.1 * w * s;
    p[Z(BONE.pelvis)] = -0.05 * w - 0.13 * run - this.leanF * 0.6;
    p[X(BONE.pelvis)] = this.leanS * 0.7;
    p[Z(BONE.chest)] = -0.05 - 0.1 * run + breathe;
    p[Z(BONE.head)] = 0.1 + 0.18 * run;
    p[X(BONE.chest)] = Math.sin(ph) * 0.04 * w;
    p[Z(BONE.tail)] = 0.15 * Math.sin(ph * 2) * w + 0.25 * run;
    p[Y(BONE.tail)] = Math.sin(now * 1.9 + this.seed) * 0.35 + 0.35 * s * w;
    p[LIFT] = 0.075 * run * Math.abs(co) ** 1.5 * w;

    // Olhar na bola
    let look = Math.atan2(c.ballZ - c.z, c.ballX - c.x) - this.facing;
    look = Math.atan2(Math.sin(look), Math.cos(look));
    p[Y(BONE.head)] = -clamp(look, -1.1, 1.1) * (Math.abs(look) > 2.4 ? 0.3 : 0.75);

    if (c.keeper && (c.action === A.idle || c.action === A.run))
      this.keeperReady(p, 1 - 0.75 * run);

    // --- Ações por cima, com entrada e saída suaves ---
    const dur = c.dur > 0 ? c.dur : 0;
    const t = dur ? clamp(c.time / dur) : c.time;
    const env =
      smooth(c.time / 0.09) * (dur ? smooth((dur - c.time) / Math.min(0.2, dur * 0.4)) : 1);
    const set = (i: number, v: number, k = env) => {
      p[i] = lerp(p[i], v, k);
    };
    let hop = 0,
      holdArms = c.holding ? 1 : 0;
    const localSide = -c.dx * sf + c.dz * cf,
      sgn = localSide >= 0 ? 1 : -1;

    switch (c.action) {
      case A.kick:
      case A.pass: {
        // a bola sai no começo da ação: aqui é impacto + acompanhamento
        const big = c.action === A.kick ? 1 : 0.62;
        if (c.windup) {
          const u = smooth(c.time / 0.1);
          set(Z(BONE.thighR), -0.75 * big, u);
          set(Z(BONE.shinR), -1.5 * big, u);
          set(Z(BONE.footR), -0.4, u);
          set(Z(BONE.thighL), 0.2, u);
          set(Z(BONE.shinL), -0.35, u);
          set(Z(BONE.footL), 0.15, u);
          set(Z(BONE.chest), 0.05, u);
          set(Y(BONE.chest), -0.35 * big, u);
          set(Z(BONE.armL), 0.6 * big, u);
          set(X(BONE.armL), 0.9 * big, u);
          set(Z(BONE.armR), -0.5 * big, u);
          set(X(BONE.armR), -0.7 * big, u);
          p[LIFT] *= 1 - u;
          break;
        }
        const time = dur ? c.time / Math.max(dur, 0.3) : c.time / 0.45;
        const k = dur ? smooth((1 - t) / 0.45) : smooth((0.5 - c.time) / 0.2);
        const swing = lerp(-0.15, 1.35 * big, smooth(time / 0.42));
        set(Z(BONE.thighR), swing, k);
        set(Z(BONE.shinR), lerp(-0.75, -0.12, smooth(time / 0.25)), k);
        set(Z(BONE.footR), -0.45 * big, k);
        set(Y(BONE.thighR), c.action === A.pass ? -0.7 : -0.15, k);
        set(Z(BONE.thighL), -0.12, k);
        set(Z(BONE.shinL), -0.28, k);
        set(Z(BONE.footL), 0.25, k);
        set(Z(BONE.chest), -0.2 * big, k);
        set(Y(BONE.chest), 0.45 * big, k);
        set(Z(BONE.pelvis), 0.16 * big, k);
        set(Z(BONE.armL), 0.9 * big, k);
        set(X(BONE.armL), 0.95 * big, k);
        set(Z(BONE.foreL), 0.5, k);
        set(Z(BONE.armR), -0.95 * big, k);
        set(X(BONE.armR), -0.6 * big, k);
        set(Z(BONE.foreR), 0.5, k);
        p[LIFT] *= 1 - k;
        if (big === 1) hop = 0.07 * Math.sin(Math.PI * clamp(time * 1.2)) * k;
        break;
      }
      case A.tackle:
        set(Z(BONE.pelvis), 0.2);
        set(Z(BONE.chest), -0.35);
        set(Z(BONE.thighR), 1.05);
        set(Z(BONE.shinR), -0.25);
        set(Z(BONE.footR), 0.15);
        set(Y(BONE.thighR), -0.45);
        set(Z(BONE.thighL), -0.35);
        set(Z(BONE.shinL), -1.0);
        set(Z(BONE.footL), 0.6);
        set(X(BONE.armL), 0.95);
        set(X(BONE.armR), -0.95);
        set(Z(BONE.armL), -0.3);
        set(Z(BONE.armR), 0.3);
        p[LIFT] *= 1 - env;
        break;
      case A.slide: {
        const k = smooth(c.time / 0.14) * (dur ? smooth((dur - c.time) / 0.28) : 1);
        set(Z(BONE.pelvis), 1.12, k);
        set(X(BONE.pelvis), 0.35, k);
        set(Y(BONE.pelvis), 0, k);
        set(Z(BONE.chest), -0.42, k);
        set(Z(BONE.head), -0.3, k);
        set(Y(BONE.chest), 0.3, k);
        set(Z(BONE.thighR), 0.42, k);
        set(Z(BONE.shinR), -0.1, k);
        set(Z(BONE.footR), 0.1, k);
        set(Z(BONE.thighL), 0.85, k);
        set(Z(BONE.shinL), -1.75, k);
        set(Z(BONE.footL), -0.3, k);
        set(X(BONE.thighL), 0.3, k);
        set(Z(BONE.armR), -1.15, k);
        set(X(BONE.armR), -0.5, k);
        set(Z(BONE.foreR), 0.35, k);
        set(X(BONE.armL), 1.5, k);
        set(Z(BONE.armL), 0.2, k);
        set(Z(BONE.foreL), 0.4, k);
        p[LIFT] *= 1 - k;
        break;
      }
      case A.stumble: {
        const k = Math.sin(Math.PI * clamp(dur ? t : c.time / 0.9)) ** 0.7;
        set(Z(BONE.pelvis), -1.15, k);
        set(Z(BONE.chest), -0.25, k);
        set(Z(BONE.head), 0.7, k);
        set(Z(BONE.armL), 1.9, k);
        set(Z(BONE.armR), 1.7, k);
        set(X(BONE.armL), 0.5, k);
        set(X(BONE.armR), -0.5, k);
        set(Z(BONE.foreL), 0.6, k);
        set(Z(BONE.foreR), 0.7, k);
        set(Z(BONE.thighL), 0.5, k);
        set(Z(BONE.shinL), -1.1, k);
        set(Z(BONE.thighR), -0.1, k);
        set(Z(BONE.shinR), -0.7, k);
        p[LIFT] *= 1 - k;
        break;
      }
      case A.header: {
        const q = dur ? t : clamp(c.time / 0.6);
        const snap = smooth((q - 0.05) / 0.3);
        set(Z(BONE.chest), lerp(0.35, -0.5, snap));
        set(Z(BONE.head), lerp(0.4, -0.25, snap));
        set(Z(BONE.pelvis), lerp(0.12, -0.1, snap));
        set(Z(BONE.thighL), -0.15);
        set(Z(BONE.shinL), -0.95);
        set(Z(BONE.thighR), 0.25);
        set(Z(BONE.shinR), -0.8);
        set(Z(BONE.footL), -0.4);
        set(Z(BONE.footR), -0.4);
        set(X(BONE.armL), 0.95);
        set(X(BONE.armR), -0.95);
        set(Z(BONE.armL), 0.35);
        set(Z(BONE.armR), 0.35);
        set(Z(BONE.foreL), 0.9);
        set(Z(BONE.foreR), 0.9);
        hop = c.y > 0.05 ? 0 : 0.42 * Math.sin(Math.PI * q);
        break;
      }
      case A.dive: {
        const q = dur ? t : clamp(c.time / 1.1);
        const k = smooth(c.time / 0.16) * (dur ? smooth((dur - c.time) / 0.35) : 1);
        const up = clamp(c.dy / 2.2);
        const wide = clamp(Math.abs(localSide) / Math.max(0.6, Math.hypot(c.dx, c.dz)), 0.25, 1);
        set(X(BONE.pelvis), sgn * lerp(1.42, 0.95, up) * wide, k);
        set(Z(BONE.pelvis), -0.12, k);
        set(Y(BONE.pelvis), 0, k);
        set(X(BONE.chest), sgn * 0.12, k);
        set(Z(BONE.head), 0.1, k);
        // os dois braços acima da cabeça, na direção do voo
        set(Z(BONE.armL), 2.75, k);
        set(Z(BONE.armR), 2.75, k);
        set(X(BONE.armL), 0.12, k);
        set(X(BONE.armR), -0.12, k);
        set(Z(BONE.foreL), 0.2, k);
        set(Z(BONE.foreR), 0.2, k);
        const near =
          sgn > 0
            ? [BONE.thighR, BONE.shinR, BONE.thighL, BONE.shinL]
            : [BONE.thighL, BONE.shinL, BONE.thighR, BONE.shinR];
        set(Z(near[0]), 0.15, k);
        set(Z(near[1]), -0.35, k);
        set(Z(near[2]), 0.75, k);
        set(Z(near[3]), -1.15, k);
        set(X(near[2]), sgn * 0.25, k);
        set(Z(BONE.footL), -0.5, k);
        set(Z(BONE.footR), -0.5, k);
        p[LIFT] *= 1 - k;
        hop = Math.sin(Math.PI * clamp(q * 1.7)) * (0.18 + up * 0.85) * (c.y > 0.05 ? 0.35 : 1);
        break;
      }
      case A.catch:
        this.keeperReady(p, env);
        holdArms = Math.max(holdArms, env * 0.95);
        if (c.ballY > 1.7) hop = 0.35 * env;
        break;
      case A.hold:
        holdArms = 1;
        set(Z(BONE.chest), -0.08);
        break;
      case A.throw: {
        const q = dur ? t : clamp(c.time / 0.6),
          rel = c.holding ? 0 : smooth(q / 0.4);
        set(Z(BONE.chest), lerp(0.32, -0.5, rel));
        set(Z(BONE.pelvis), lerp(0.08, -0.12, rel));
        const arm = lerp(3.2, 1.35, rel);
        set(Z(BONE.armL), arm);
        set(Z(BONE.armR), arm);
        set(X(BONE.armL), -0.08);
        set(X(BONE.armR), 0.08);
        set(Z(BONE.foreL), lerp(0.9, 0.1, rel));
        set(Z(BONE.foreR), lerp(0.9, 0.1, rel));
        break;
      }
      case A.celebrate: {
        const kind = Math.floor(this.seed) % 3,
          k = smooth(c.time / 0.25);
        const beat = now * 7 + this.seed;
        if (kind === 0) {
          // aviãozinho
          set(X(BONE.armL), 1.45 + 0.15 * Math.sin(beat * 0.5), k);
          set(X(BONE.armR), -1.45 + 0.15 * Math.sin(beat * 0.5), k);
          set(Z(BONE.foreL), 0.05, k);
          set(Z(BONE.foreR), 0.05, k);
          set(Z(BONE.armL), 0, k);
          set(Z(BONE.armR), 0, k);
          p[X(BONE.pelvis)] += 0.16 * Math.sin(beat * 0.5) * k;
        } else if (kind === 1) {
          // punho para o alto
          set(Z(BONE.armR), 2.7 + 0.35 * Math.sin(beat), k);
          set(Z(BONE.foreR), 0.5, k);
          set(Z(BONE.foreL), 1.6, k);
        } else {
          // dois braços erguidos
          set(Z(BONE.armL), 2.75, k);
          set(Z(BONE.armR), 2.75, k);
          set(X(BONE.armL), 0.45 + 0.12 * Math.sin(beat), k);
          set(X(BONE.armR), -0.45 - 0.12 * Math.sin(beat), k);
          set(Z(BONE.foreL), 0.25, k);
          set(Z(BONE.foreR), 0.25, k);
        }
        if (speed < 1.2) {
          hop = Math.abs(Math.sin(beat * 0.75)) * 0.32 * k;
          set(Z(BONE.head), 0.35, k);
        }
        break;
      }
    }

    // Filtro curto: nenhuma troca de estado dá "pulo"
    const q = this.seen ? 1 - Math.exp(-dt / 0.03) : 1;
    for (let i = 0; i < POSE_SIZE; i++) this.pose[i] += (p[i] - this.pose[i]) * q;
    this.aim += (holdArms - this.aim) * (this.seen ? 1 - Math.exp(-dt / 0.06) : 1);
    this.seen = true;

    this.solve(c, hop);
    if (this.aim > 0.02) this.reach(c);
    // matriz de pele = osso * T(-articulação)
    const m = this.m;
    for (let b = 0; b < BONE_COUNT; b++) {
      const i = b * 12,
        o = offset + i,
        j = JOINT[b];
      for (let r = 0; r < 3; r++) {
        const a = m[i + r * 4],
          bb = m[i + r * 4 + 1],
          cc = m[i + r * 4 + 2];
        out[o + r * 4] = a;
        out[o + r * 4 + 1] = bb;
        out[o + r * 4 + 2] = cc;
        out[o + r * 4 + 3] = m[i + r * 4 + 3] - (a * j[0] + bb * j[1] + cc * j[2]);
      }
    }
  }

  private keeperReady(p: Float32Array, k: number) {
    const set = (i: number, v: number) => {
      p[i] = lerp(p[i], v, k);
    };
    set(Z(BONE.pelvis), -0.3);
    set(Z(BONE.chest), -0.2);
    set(Z(BONE.head), 0.42);
    set(Z(BONE.armL), 0.55);
    set(Z(BONE.armR), 0.55);
    set(X(BONE.armL), 0.5);
    set(X(BONE.armR), -0.5);
    set(Z(BONE.foreL), 0.75);
    set(Z(BONE.foreR), 0.75);
    p[Z(BONE.thighL)] += 0.6 * k;
    p[Z(BONE.thighR)] += 0.6 * k;
    p[Z(BONE.shinL)] -= 0.65 * k;
    p[Z(BONE.shinR)] -= 0.65 * k;
    p[Z(BONE.footL)] += 0.33 * k;
    p[Z(BONE.footR)] += 0.33 * k;
    p[X(BONE.thighL)] += 0.16 * k;
    p[X(BONE.thighR)] -= 0.16 * k;
  }

  /** Cinemática direta e ajuste ao chão: o ponto mais baixo do corpo sempre encosta na grama. */
  private solve(c: CharInput, hop: number) {
    const m = this.m,
      p = this.pose;
    const cf = Math.cos(this.facing),
      sf = Math.sin(this.facing);
    for (let b = 0; b < BONE_COUNT; b++) {
      const i = b * 12;
      const rx = p[X(b)],
        ry = p[Y(b)],
        rz = p[Z(b)];
      const cx = Math.cos(rx),
        sx = Math.sin(rx),
        cy = Math.cos(ry),
        sy = Math.sin(ry),
        cz = Math.cos(rz),
        sz = Math.sin(rz);
      // R = Ry * Rx * Rz
      const r00 = cy * cz + sy * sx * sz,
        r01 = -cy * sz + sy * sx * cz,
        r02 = sy * cx;
      const r10 = cx * sz,
        r11 = cx * cz,
        r12 = -sx;
      const r20 = -sy * cz + cy * sx * sz,
        r21 = sy * sz + cy * sx * cz,
        r22 = cy * cx;
      const par = PARENT[b];
      let a00: number,
        a01: number,
        a02: number,
        a10: number,
        a11: number,
        a12: number,
        a20: number,
        a21: number,
        a22: number,
        tx: number,
        ty: number,
        tz: number;
      if (par < 0) {
        a00 = cf;
        a01 = 0;
        a02 = -sf;
        a10 = 0;
        a11 = 1;
        a12 = 0;
        a20 = sf;
        a21 = 0;
        a22 = cf;
        tx = c.x;
        ty = JOINT[0][1];
        tz = c.z;
      } else {
        const k = par * 12,
          j = JOINT[b],
          pj = JOINT[par];
        const ox = j[0] - pj[0],
          oy = j[1] - pj[1],
          oz = j[2] - pj[2];
        a00 = m[k];
        a01 = m[k + 1];
        a02 = m[k + 2];
        a10 = m[k + 4];
        a11 = m[k + 5];
        a12 = m[k + 6];
        a20 = m[k + 8];
        a21 = m[k + 9];
        a22 = m[k + 10];
        tx = a00 * ox + a01 * oy + a02 * oz + m[k + 3];
        ty = a10 * ox + a11 * oy + a12 * oz + m[k + 7];
        tz = a20 * ox + a21 * oy + a22 * oz + m[k + 11];
      }
      m[i] = a00 * r00 + a01 * r10 + a02 * r20;
      m[i + 1] = a00 * r01 + a01 * r11 + a02 * r21;
      m[i + 2] = a00 * r02 + a01 * r12 + a02 * r22;
      m[i + 3] = tx;
      m[i + 4] = a10 * r00 + a11 * r10 + a12 * r20;
      m[i + 5] = a10 * r01 + a11 * r11 + a12 * r21;
      m[i + 6] = a10 * r02 + a11 * r12 + a12 * r22;
      m[i + 7] = ty;
      m[i + 8] = a20 * r00 + a21 * r10 + a22 * r20;
      m[i + 9] = a20 * r01 + a21 * r11 + a22 * r21;
      m[i + 10] = a20 * r02 + a21 * r12 + a22 * r22;
      m[i + 11] = tz;
    }
    let low = 9;
    const probe = (b: number, x: number, y: number, r: number) => {
      const i = b * 12;
      const v = m[i + 4] * x + m[i + 5] * y + m[i + 7] - r;
      if (v < low) low = v;
    };
    probe(BONE.footL, 0.17, -0.06, 0.02);
    probe(BONE.footL, -0.07, -0.06, 0.02);
    probe(BONE.footR, 0.17, -0.06, 0.02);
    probe(BONE.footR, -0.07, -0.06, 0.02);
    probe(BONE.shinL, 0, 0, 0.07);
    probe(BONE.shinR, 0, 0, 0.07);
    probe(BONE.pelvis, 0, 0, 0.15);
    probe(BONE.chest, 0, 0.3, 0.17);
    probe(BONE.head, 0, 0.2, 0.15);
    const dy = -low + p[LIFT] + hop + c.y;
    for (let b = 0; b < BONE_COUNT; b++) m[b * 12 + 7] += dy;
  }

  /** Mãos na bola por cinemática inversa de dois ossos. */
  private reach(c: CharInput) {
    const m = this.m,
      L1 = 0.275,
      L2 = 0.285;
    const cf = Math.cos(this.facing),
      sf = Math.sin(this.facing);
    for (const s of [-1, 1]) {
      const arm = (s < 0 ? BONE.armL : BONE.armR) * 12,
        fore = (s < 0 ? BONE.foreL : BONE.foreR) * 12;
      const sx = m[arm + 3],
        sy = m[arm + 7],
        sz = m[arm + 11];
      // mão atual (cinemática direta) e alvo ao lado da bola
      const hx = m[fore + 3] - m[fore + 1] * L2,
        hy = m[fore + 7] - m[fore + 5] * L2,
        hz = m[fore + 11] - m[fore + 9] * L2;
      const bx = c.ballX - sf * s * 0.12,
        by = c.ballY - 0.02,
        bz = c.ballZ + cf * s * 0.12;
      const near = clamp(1.7 - Math.hypot(c.ballX - sx, c.ballY - sy, c.ballZ - sz));
      const w = this.aim * near;
      let dx = lerp(hx, bx, w) - sx,
        dy = lerp(hy, by, w) - sy,
        dz = lerp(hz, bz, w) - sz;
      let d = Math.hypot(dx, dy, dz) || 1e-4;
      dx /= d;
      dy /= d;
      dz /= d;
      d = clamp(d, 0.12, L1 + L2 - 0.004);
      const ca = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1),
        sa = Math.sqrt(1 - ca * ca);
      // cotovelo para fora e para baixo
      let px = -sf * s * 0.8 - cf * 0.25,
        py = -0.8,
        pz = cf * s * 0.8 - sf * 0.25;
      const pd = px * dx + py * dy + pz * dz;
      px -= pd * dx;
      py -= pd * dy;
      pz -= pd * dz;
      const pl = Math.hypot(px, py, pz) || 1;
      px /= pl;
      py /= pl;
      pz /= pl;
      const ux = dx * ca + px * sa,
        uy = dy * ca + py * sa,
        uz = dz * ca + pz * sa;
      const ex = sx + ux * L1,
        ey = sy + uy * L1,
        ez = sz + uz * L1;
      this.orient(arm, sx, sy, sz, ux, uy, uz, cf, sf);
      const fx = sx + dx * d - ex,
        fy = sy + dy * d - ey,
        fz = sz + dz * d - ez,
        fl = Math.hypot(fx, fy, fz) || 1;
      this.orient(fore, ex, ey, ez, fx / fl, fy / fl, fz / fl, cf, sf);
    }
  }

  /** Orienta o osso para que -y aponte para (dx,dy,dz). */
  private orient(
    i: number,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    cf: number,
    sf: number,
  ) {
    const m = this.m;
    const yx = -dx,
      yy = -dy,
      yz = -dz;
    // eixo z do osso = lateral do corpo, ortogonalizado
    let zx = -sf,
      zy = 0,
      zz = cf;
    let k = zx * yx + zy * yy + zz * yz;
    zx -= k * yx;
    zy -= k * yy;
    zz -= k * yz;
    let l = Math.hypot(zx, zy, zz);
    if (l < 0.15) {
      zx = cf;
      zy = 0;
      zz = sf;
      k = zx * yx + zz * yz;
      zx -= k * yx;
      zy = -k * yy;
      zz -= k * yz;
      l = Math.hypot(zx, zy, zz) || 1;
    }
    zx /= l;
    zy /= l;
    zz /= l;
    const xx = yy * zz - yz * zy,
      xy = yz * zx - yx * zz,
      xz = yx * zy - yy * zx;
    m[i] = xx;
    m[i + 1] = yx;
    m[i + 2] = zx;
    m[i + 3] = x;
    m[i + 4] = xy;
    m[i + 5] = yy;
    m[i + 6] = zy;
    m[i + 7] = y;
    m[i + 8] = xz;
    m[i + 9] = yz;
    m[i + 10] = zz;
    m[i + 11] = z;
  }
}
