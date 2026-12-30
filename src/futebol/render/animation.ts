// Animação procedural: transforma o que a simulação diz em 14 matrizes de osso por personagem.
import { BONE, BONE_COUNT, JOINT } from "./character-geometry.ts";
import { ACTIONS } from "./snapshot.ts";
import type { FightStyle, TechniqueId } from "../sim/types.ts";
import {
  BLOCK,
  blendPose,
  FAINT,
  GRABBED,
  HIT_ARM,
  HIT_BODY,
  HIT_FACE,
  HIT_EYES,
  HIT_THROAT,
  HIT_LEG,
  HOLD_BY,
  HOLD_ON,
  type HoldKind,
  KNEEL,
  LYING,
  mirror,
  OUT_COLD,
  playClip,
  type Pose,
  PRONE,
  STANCE,
  TECH,
} from "./fight-poses.ts";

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
  style: FightStyle;
  /** 0..1; perto do fim o personagem se curva. */ health: number;
  /** machucados 0..1: cara, braço E, braço D, tronco, perna E, perna D. */ hurt: Float32Array;
  /** onde pegou o último golpe: 0 não se sabe; 1 cara, 2 braço E, 3 braço D, 4 tronco, 5 perna E, 6 perna D. */ struck: number;
  /** força da última pancada, 0..1. */ force: number;
  /** golpe em curso; null = nenhum. */ tech: TechniqueId | null;
  /** no duelo a base é a guarda da arte, não a corrida. */ bout: boolean;
  hold: HoldKind | null;
  /** quem domina o agarrado. */ lead: boolean;
  /** 0..1: aperto de quem domina e fuga de quem está preso. */ progress: number;
  escape: number;
  /** segundos de agarrado: as joelhadas e as pancadas no chão saem no ritmo da simulação. */ holdT: number;
  /** alvo de cada mão (E, D): x, y, z, peso. */ hands: Float32Array;
  /** gesto do árbitro: 0 nenhum, 1 advertir, 2 cartão, 3 separar, 4 finge que não vê, 5 reclama, 6 furioso, 7 apanha recuando, 8 segura pelos braços. */ gesture: number;
  gestureT: number;
  /** socorrista segurando a maca. */ carry: boolean;
  /** segundos até o golpe em andamento pegar. */ impact: number;
  /** quem bateu está na frente (cai de costas) ou atrás (cai de bruços). */ front: boolean;
  /** jeito de cair: 0 seco, 1 cambalhota (projeção), 2 pião (chute), 3 arremessado, 4 por cima de quem projeta, 5 levado ao chão, 6 pés para o alto, 7 desmaio. */ fall: number;
}

/** quanto o braço machucado pende em cada ação; fora da lista, o golpe manda. */
const SLACK: Record<number, number> = {
  [A.idle]: 1,
  [A.run]: 1,
  [A.kick]: 0.8,
  [A.pass]: 0.8,
  [A.stance]: 0.95,
  [A.hit]: 0.7,
  [A.block]: 0.6,
  [A.flee]: 0.9,
  [A.celebrate]: 0.9,
};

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
const GO = LIFT + 1;
const POSE_SIZE = LIFT + 2;

// Molas: quadril e pernas respondem na hora; tronco, braços e cabeça chegam depois e passam um pouco do ponto.
const STIFF = new Float32Array(POSE_SIZE).fill(46),
  DAMP = new Float32Array(POSE_SIZE).fill(0.95);
for (const [b, w, z] of [
  [BONE.chest, 40, 0.8],
  [BONE.head, 32, 0.68],
  [BONE.armL, 40, 0.74],
  [BONE.armR, 40, 0.74],
  [BONE.foreL, 38, 0.7],
  [BONE.foreR, 38, 0.7],
  [BONE.tail, 20, 0.5],
])
  for (let k = 0; k < 3; k++) {
    STIFF[b * 3 + k] = w;
    DAMP[b * 3 + k] = z;
  }
/** atraso médio das molas: os golpes são lidos um pouco à frente para o contato cair na hora certa */
const LEAD = 0.034;
const HIT: Record<number, Pose> = {
  1: HIT_FACE,
  2: mirror(HIT_ARM),
  3: HIT_ARM,
  4: HIT_BODY,
  5: mirror(HIT_LEG),
  6: HIT_LEG,
  7: HIT_EYES,
  8: HIT_THROAT,
};
const CARRIED: Pose = { ...OUT_COLD, Lx: 0.2, Rx: 0.2, lx: 0.1, rx: 0.1 };
/** ações que entram devagar, como quem retoma o fôlego */
const CALM = new Set([A.idle, A.run, A.stance, A.getup, A.celebrate, A.hold]);

export class CharacterAnimator {
  private pose = new Float32Array(POSE_SIZE);
  private tgt = new Float32Array(POSE_SIZE);
  private vel = new Float32Array(POSE_SIZE);
  private since = 1;
  private held: HoldKind | null = null;
  private heldT = 0;
  private step = 0;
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
  private lying = false;
  private hits = 0;
  private prev = -1;
  private prevTime = 0;

  constructor(private seed: number) {
    this.phase = seed * 1.7;
  }

  /** Tranco da pancada direto nas molas: a parte atingida vai primeiro e o corpo acompanha. */
  kick(zone: number, force: number, front: boolean) {
    const v = this.vel,
      d = front ? 1 : -1,
      f = 4 + 11 * force;
    if (zone === 1) {
      v[Z(BONE.head)] += d * f * 1.5;
      v[Y(BONE.head)] += (this.hits % 2 ? 1 : -1) * f;
      v[Z(BONE.chest)] += d * f * 0.5;
    } else if (zone === 5 || zone === 6) {
      v[Z(zone === 5 ? BONE.shinL : BONE.shinR)] -= f * 1.4;
      v[X(BONE.pelvis)] += (zone === 5 ? -1 : 1) * f * 0.5;
    } else if (zone === 2 || zone === 3) {
      v[Y(BONE.chest)] += (zone === 2 ? 1 : -1) * f;
      v[Z(zone === 2 ? BONE.armL : BONE.armR)] -= f;
    } else {
      v[Z(BONE.chest)] -= d * f;
      v[Z(BONE.pelvis)] -= d * f * 0.4;
      v[Z(BONE.head)] += d * f * 0.4;
    }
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
    // cada um tem o seu jeito de correr
    const own = Math.sin(this.seed * 5.3),
      armAmp = lerp(0.35, 1.05, run) * w * (1 + 0.16 * own);
    p[Z(BONE.armL)] = -armAmp * s - 0.1 * run;
    p[Z(BONE.armR)] = armAmp * s - 0.1 * run;
    p[X(BONE.armL)] = 0.16 + breathe + 0.12 * run;
    p[X(BONE.armR)] = -0.16 - breathe - 0.12 * run;
    p[Z(BONE.foreL)] = 0.3 + 1.25 * run * w - 0.3 * run * s;
    p[Z(BONE.foreR)] = 0.3 + 1.25 * run * w + 0.3 * run * s;
    p[Y(BONE.chest)] = (0.12 + 0.2 * run) * w * s;
    p[Y(BONE.pelvis)] = -(0.13 + 0.07 * run) * w * s;
    p[Z(BONE.pelvis)] = -0.05 * w - 0.13 * run - this.leanF * 0.6;
    // o peso passa para a perna de apoio; parado, troca de perna de vez em quando
    const rest = Math.sin(now * 0.55 + this.seed * 3) * (1 - w);
    p[X(BONE.pelvis)] = this.leanS * 0.7 + 0.05 * w * s + 0.045 * rest;
    p[X(BONE.thighL)] -= 0.04 * rest;
    p[X(BONE.thighR)] -= 0.04 * rest;
    p[Z(BONE.shinL)] -= 0.16 * Math.max(0, rest);
    p[Z(BONE.shinR)] -= 0.16 * Math.max(0, -rest);
    p[Z(BONE.chest)] = -0.05 - 0.1 * run + breathe;
    p[Z(BONE.head)] = 0.1 + 0.18 * run;
    p[X(BONE.chest)] = -(0.05 + 0.03 * run) * s * w - 0.05 * rest;
    p[Z(BONE.tail)] = 0.15 * Math.sin(ph * 2) * w + 0.25 * run;
    p[Y(BONE.tail)] = Math.sin(now * 1.9 + this.seed) * 0.35 + 0.35 * s * w;
    p[LIFT] = 0.075 * run * Math.abs(co) ** 1.5 * w;

    // Machucado na perna: manca do lado certo. No tronco: curvado, segurando as costelas
    const H = c.hurt;
    const limp = Math.max(smooth((H[4] - 0.3) / 0.45), smooth((H[5] - 0.3) / 0.45));
    if (limp > 0) {
      const right = H[5] >= H[4],
        thigh = right ? BONE.thighR : BONE.thighL,
        shin = right ? BONE.shinR : BONE.shinL,
        foot = right ? BONE.footR : BONE.footL,
        down = Math.max(0, right ? s : -s) * w;
      p[Z(thigh)] *= 1 - 0.55 * limp;
      p[Z(shin)] = lerp(p[Z(shin)], -0.3, 0.75 * limp);
      p[Z(foot)] = lerp(p[Z(foot)], -0.12, 0.6 * limp);
      p[X(BONE.pelvis)] += (right ? 1 : -1) * (0.05 + 0.24 * down) * limp;
      p[X(BONE.chest)] -= (right ? 1 : -1) * 0.1 * limp;
      p[LIFT] = p[LIFT] * (1 - limp) - 0.05 * down * limp;
    }
    const hunch = Math.max(smooth((H[3] - 0.3) / 0.45), 0.6 * smooth((0.25 - c.health) / 0.15));
    if (hunch > 0) {
      p[Z(BONE.pelvis)] -= 0.13 * hunch;
      p[Z(BONE.chest)] -= 0.24 * hunch;
      p[Z(BONE.head)] += 0.2 * hunch;
      p[Z(BONE.armL)] = lerp(p[Z(BONE.armL)], 0.5, hunch);
      p[Y(BONE.armL)] = -0.7 * hunch;
      p[Z(BONE.foreL)] = lerp(p[Z(BONE.foreL)], 1.75, hunch);
    }

    // Olhar na bola
    let look = Math.atan2(c.ballZ - c.z, c.ballX - c.x) - this.facing;
    look = Math.atan2(Math.sin(look), Math.cos(look));
    p[Y(BONE.head)] = -clamp(look, -1.1, 1.1) * (Math.abs(look) > 2.4 ? 0.3 : 0.75);

    if (c.keeper && (c.action === A.idle || c.action === A.run))
      this.keeperReady(p, 1 - 0.75 * run);

    // No duelo a base é a guarda, com passos curtos: nenhum golpe passa pela pose de corrida
    if (
      c.bout &&
      c.action !== A.flee &&
      c.action !== A.celebrate &&
      c.action !== A.idle &&
      c.action !== A.run
    )
      this.guard(p, c, now, speed, fwd, side, dt);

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
      case A.strike:
      case A.heavy:
      case A.special: {
        const total = Math.max(dur || 0.6, c.impact + 0.12),
          at = Math.min(total, c.time + LEAD);
        const u = at < c.impact ? at / c.impact : 1 + (at - c.impact) / (total - c.impact);
        // em campo entra e sai da corrida; no duelo começa e termina na guarda
        const k = c.bout ? 1 : smooth(at / 0.07) * smooth((total - at) / 0.16);
        if (c.tech) playClip(p, LIFT, TECH[c.tech], STANCE[c.style], u, k);
        break;
      }
      case A.stance:
        if (!c.bout) this.guard(p, c, now, speed, fwd, side, dt);
        break;
      case A.hit: {
        const len = dur || 0.55,
          k =
            Math.max(dur ? 0 : 0.35, smooth((len - c.time) / (len * 0.75))) *
            (0.55 + 0.45 * c.force);
        const pose = HIT[c.struck] ?? (this.hits % 2 ? HIT_BODY : HIT_FACE);
        blendPose(p, LIFT, pose, pose, 0, k);
        if (!c.front) p[Z(BONE.pelvis)] = lerp(p[Z(BONE.pelvis)], -0.45, k);
        // passo para trás para não cair, e a cabeça roda quando a pancada foi forte
        const back = Math.sin(Math.PI * clamp(c.time / 0.36)) * c.force;
        p[Z(BONE.thighR)] -= 0.45 * back;
        p[Z(BONE.shinR)] -= 0.35 * back;
        p[X(BONE.head)] +=
          0.28 * Math.sin(c.time * 11) * k * smooth((c.time - 0.12) / 0.2) * c.force;
        p[X(BONE.chest)] += 0.1 * Math.sin(c.time * 7 + 1) * k * c.force;
        break;
      }
      case A.down:
      case A.ko: {
        const cold = c.action === A.ko;
        const rest = cold ? OUT_COLD : c.front ? LYING : PRONE;
        const span = [0.38, 0.52, 0.52, 0.52, 0.5, 0.42, 0.42, 0.95][c.fall],
          f = clamp(c.time / span),
          k = smooth(c.time / 0.07);
        const from = c.fall === 7 ? FAINT : c.front || cold ? HIT_FACE : HIT_BODY;
        const spin = this.lying ? 1 : f;
        if (c.fall === 7 && spin < 1) {
          // apaga: primeiro os joelhos, depois o corpo escorre para o chão
          blendPose(p, LIFT, FAINT, rest, smooth((f - 0.42) / 0.58), smooth(c.time / 0.22));
          break;
        }
        blendPose(p, LIFT, from, rest, this.lying ? 1 : f * f, k);
        if (spin < 1) {
          if (c.fall === 4)
            p[Z(BONE.pelvis)] = lerp(-0.2, rest.pz! - Math.PI * 2, smooth(spin * 0.94 + 0.06));
          else if (c.fall === 6) {
            // os pés saem do chão antes do tronco descer
            const e = Math.sin(Math.PI * spin);
            p[Z(BONE.thighL)] += 0.9 * e;
            p[Z(BONE.thighR)] += 1.2 * e;
          } else if (c.fall === 1) p[Z(BONE.pelvis)] = lerp(0.2, rest.pz! + Math.PI * 2, spin);
          else if (c.fall === 2) p[Y(BONE.pelvis)] = Math.PI * 2 * smooth(spin);
          else if (c.fall === 3) p[Z(BONE.pelvis)] = lerp(0.2, rest.pz! + Math.PI * 2, spin);
          hop = Math.sin(Math.PI * spin) * [0.12, 0.75, 0.38, 0.6, 0.95, 0.4, 0.42, 0][c.fall];
        } else {
          // quica uma vez na grama
          const q = (c.time - span) / 0.2;
          if (q < 1 && !this.lying) hop = 0.07 * Math.sin(Math.PI * q);
          p[X(BONE.head)] += 0.16 * Math.sin(now * 3 + this.seed);
        }
        break;
      }
      case A.getup: {
        const len = dur || 0.8,
          q = clamp(c.time / len);
        const lie = c.front ? LYING : PRONE;
        if (q < 0.5) blendPose(p, LIFT, lie, KNEEL, smooth(q / 0.5), 1);
        else blendPose(p, LIFT, KNEEL, KNEEL, 0, 1 - smooth((q - 0.55) / 0.45));
        break;
      }
      case A.block: {
        blendPose(p, LIFT, BLOCK, BLOCK, 0, smooth(c.time / 0.07));
        break;
      }
      case A.grabbed: {
        const k = smooth(c.time / 0.1),
          b = c.time * 13;
        blendPose(p, LIFT, GRABBED, GRABBED, 0, k);
        // esperneia tentando sair
        p[X(BONE.pelvis)] += 0.16 * Math.sin(b) * k;
        p[Y(BONE.chest)] += 0.25 * Math.sin(b * 0.8) * k;
        p[X(BONE.head)] += 0.25 * Math.sin(b + 1) * k;
        break;
      }
      case A.flee: {
        const k = smooth(c.time / 0.15),
          b = now * 15 + this.seed;
        set(Z(BONE.armL), 2.6 + 0.35 * Math.sin(b), k);
        set(Z(BONE.armR), 2.6 - 0.35 * Math.sin(b), k);
        set(X(BONE.armL), 0.6, k);
        set(X(BONE.armR), -0.6, k);
        set(Z(BONE.foreL), 0.4, k);
        set(Z(BONE.foreR), 0.4, k);
        set(Z(BONE.chest), 0.1, k);
        set(Y(BONE.head), 0.9 * Math.sin(now * 3), k);
        break;
      }
      case A.stretcher:
        blendPose(p, LIFT, CARRIED, CARRIED, 0, 1);
        break;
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

    if (c.hold) {
      hop = 0;
      this.grapple(p, c, now, dt);
    } else this.held = null;
    if (c.gesture) this.signal(p, c.gesture, c.gestureT);

    // Braço grave: cai junto ao corpo, mesmo na guarda
    const limb = SLACK[c.action] ?? 0;
    if (limb > 0 && !c.holding && !c.hold)
      for (const right of [false, true]) {
        const d = limb * smooth((H[right ? 2 : 1] - 0.6) / 0.15);
        if (d <= 0) continue;
        const arm = right ? BONE.armR : BONE.armL,
          fore = right ? BONE.foreR : BONE.foreL;
        p[Z(arm)] = lerp(p[Z(arm)], 0.06 + 0.12 * s * w - p[Z(BONE.chest)] * 0.8, d);
        p[X(arm)] = lerp(p[X(arm)], right ? -0.06 : 0.06, d);
        p[Y(arm)] = lerp(p[Y(arm)], 0, d);
        p[Z(fore)] = lerp(p[Z(fore)], 0.12, d);
        p[X(fore)] = lerp(p[X(fore)], 0, d);
        p[Y(fore)] = lerp(p[Y(fore)], 0, d);
      }
    if (c.carry)
      for (const right of [false, true]) {
        const arm = right ? BONE.armR : BONE.armL,
          fore = right ? BONE.foreR : BONE.foreL;
        p[Z(arm)] = 0.12;
        p[X(arm)] = right ? -0.08 : 0.08;
        p[Z(fore)] = 0.2;
      }

    this.lying =
      c.hold === "ground" || c.hold === "choke"
        ? true
        : c.action === A.down || c.action === A.ko
          ? this.lying || c.time > 0.6
          : false;
    const fresh = c.action !== this.prev || c.time < this.prevTime - 1e-3;
    if (c.action === A.hit && fresh) this.hits++;
    this.since = fresh ? 0 : this.since + dt;
    this.prev = c.action;
    this.prevTime = c.time;
    // giros completos seguem pelo caminho curto
    for (const i of [Y(BONE.pelvis), Z(BONE.pelvis)]) {
      const turn = Math.round((p[i] - this.pose[i]) / (Math.PI * 2));
      if (turn) this.pose[i] += turn * Math.PI * 2;
    }

    // Molas em cada articulação: preparo, passagem e recuo com peso, sem salto entre estados
    if (!this.seen) {
      this.pose.set(p);
      this.vel.fill(0);
    } else {
      const soft = CALM.has(c.action) || c.hold ? lerp(0.36, 1, smooth(this.since / 0.34)) : 1;
      const n = dt > 0.05 ? 3 : dt > 0.02 ? 2 : 1,
        h = Math.min(dt, 0.1) / n;
      for (let e = 0; e < n; e++)
        for (let i = 0; i < POSE_SIZE; i++) {
          const o = STIFF[i] * soft;
          this.vel[i] += ((p[i] - this.pose[i]) * o * o - 2 * DAMP[i] * o * this.vel[i]) * h;
          this.pose[i] += this.vel[i] * h;
        }
    }
    this.aim += (holdArms - this.aim) * (this.seen ? 1 - Math.exp(-dt / 0.06) : 1);
    this.seen = true;

    this.solve(c, hop);
    if (this.aim > 0.02 || c.hands[3] > 0.02 || c.hands[7] > 0.02) this.reach(c);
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

  /** Guarda viva: respira, balança conforme a arte e anda em passos curtos na direção do movimento. */
  private guard(
    p: Float32Array,
    c: CharInput,
    now: number,
    speed: number,
    fwd: number,
    side: number,
    dt: number,
  ) {
    const b = now * 4.4 + this.seed,
      bob = Math.sin(b);
    blendPose(p, LIFT, STANCE[c.style], STANCE[c.style], 0, 1);
    p[LIFT] = 0;
    if (c.style === "capoeira") {
      // ginga: as pernas trocam de lado e o braço protege o rosto
      const g = Math.sin(now * 3.1 + this.seed);
      p[Z(BONE.thighL)] = 0.35 + 0.65 * g;
      p[Z(BONE.shinL)] = -0.8 - 0.35 * g;
      p[Z(BONE.thighR)] = 0.35 - 0.65 * g;
      p[Z(BONE.shinR)] = -0.8 + 0.35 * g;
      p[Y(BONE.pelvis)] = -0.35 * g;
      p[Z(BONE.armL)] = 0.5 - 1.0 * g;
      p[Z(BONE.armR)] = 0.5 + 1.0 * g;
      p[Z(BONE.foreL)] = 1 - 0.6 * g;
      p[Z(BONE.foreR)] = 1 + 0.6 * g;
      p[X(BONE.pelvis)] = 0.14 * g;
    } else if (c.style === "taekwondo" || c.style === "boxe") {
      p[LIFT] += Math.abs(bob) * 0.05;
      p[Z(BONE.foreL)] += 0.12 * bob;
      p[Z(BONE.foreR)] -= 0.12 * bob;
      p[X(BONE.chest)] += 0.09 * Math.sin(b * 0.5);
    } else if (c.style === "muaythai") {
      const tap = Math.max(0, bob);
      p[Z(BONE.thighL)] += 0.35 * tap;
      p[Z(BONE.shinL)] -= 0.45 * tap;
    } else {
      p[Z(BONE.shinL)] -= 0.07 * bob;
      p[Z(BONE.shinR)] -= 0.07 * bob;
      p[Z(BONE.armL)] += 0.1 * Math.sin(b * 0.6);
      p[Z(BONE.armR)] -= 0.1 * Math.sin(b * 0.6 + 0.8);
    }
    // cansado respira fundo com o corpo todo
    const tired = 0.03 + 0.06 * clamp(1 - c.health);
    p[Z(BONE.chest)] += tired * Math.sin(now * 3.2 + this.seed);
    p[X(BONE.pelvis)] += 0.045 * Math.sin(now * 1.3 + this.seed);
    const w = smooth((speed - 0.12) / 0.7);
    this.step += dt * (3 + speed * 4.5) * w;
    if (w <= 0) return;
    const s = Math.sin(this.step),
      co = Math.cos(this.step),
      f = clamp(fwd / 2.2, -1, 1) * w,
      o = clamp(side / 2.2, -1, 1) * w;
    for (const [thigh, shin, foot, q, lift] of [
      [BONE.thighL, BONE.shinL, BONE.footL, s, Math.max(0, co)],
      [BONE.thighR, BONE.shinR, BONE.footR, -s, Math.max(0, -co)],
    ]) {
      p[Z(thigh)] += 0.34 * q * f + 0.3 * lift * w;
      p[X(thigh)] -= 0.22 * q * o;
      p[Z(shin)] -= 0.55 * lift * w;
      p[Z(foot)] += 0.15 * lift * w;
    }
    p[Z(BONE.pelvis)] -= 0.12 * f;
    p[X(BONE.pelvis)] += 0.1 * o;
    p[LIFT] += 0.02 * w * Math.abs(s);
  }

  /** Preso ou dominando: os dois fazem força, e quem está quase saindo se mexe mais. */
  private grapple(p: Float32Array, c: CharInput, now: number, dt: number) {
    const k = c.hold!,
      pose = c.lead ? HOLD_BY[k] : HOLD_ON[k];
    if (this.held !== k) {
      this.held = k;
      this.heldT = 0;
      this.since = 0;
    }
    this.heldT += dt;
    blendPose(p, LIFT, pose, pose, 0, 1);
    const f = c.lead ? 0.35 + 0.65 * c.progress : 0.4 + 0.6 * c.escape,
      a = now * (c.lead ? 5 : 7.5) + this.seed,
      s = Math.sin(a) * f,
      q = Math.sin(a * 0.63 + 1) * f;
    if (c.lead && k === "clinch") {
      const q2 = ((c.holdT + LEAD) / 0.6) % 1;
      playClip(p, LIFT, TECH.joelhada, pose, q2 < 0.5 ? 1 + 1.4 * q2 : 0.4 + 1.2 * (q2 - 0.5), 1);
      p[GO] = 0;
      return;
    }
    if (c.lead && k === "ground") {
      // mão que segura e mão que bate
      const q2 = ((c.holdT + LEAD) / 0.8) % 1,
        up = q2 < 0.55 ? smooth(q2 / 0.55) : 1 - smooth((q2 - 0.55) / 0.45);
      p[Z(BONE.armR)] += 1.35 * up;
      p[Z(BONE.foreR)] += 1.0 * up;
      p[Y(BONE.chest)] -= 0.4 * up;
      p[Z(BONE.chest)] += 0.15 * up;
    }
    if (c.lead) {
      p[Z(BONE.chest)] += 0.07 * s;
      p[X(BONE.pelvis)] += 0.06 * q;
      p[Z(BONE.foreR)] += 0.1 * c.progress + 0.05 * s;
      if (k === "push") {
        // empurra em passos curtos
        p[Z(BONE.thighL)] += 0.4 * Math.sin(a * 1.3);
        p[Z(BONE.thighR)] -= 0.4 * Math.sin(a * 1.3);
        p[Z(BONE.shinL)] -= 0.3 * Math.max(0, Math.cos(a * 1.3));
        p[Z(BONE.shinR)] -= 0.3 * Math.max(0, -Math.cos(a * 1.3));
      } else if (k === "choke") p[Z(BONE.pelvis)] += 0.1 * c.progress;
    } else {
      const tired = k === "choke" ? 1 - 0.75 * smooth((c.progress - 0.55) / 0.4) : 1;
      p[X(BONE.pelvis)] += 0.16 * s * tired;
      p[Y(BONE.chest)] += 0.24 * q * tired;
      p[X(BONE.head)] += 0.2 * s * tired;
      if (k === "ground" || k === "choke") {
        // bate as pernas tentando virar o quadril
        p[Z(BONE.thighL)] += 0.35 * s * tired;
        p[Z(BONE.shinL)] -= 0.4 * Math.max(0, q) * tired;
        p[Z(BONE.thighR)] -= 0.35 * q * tired;
        p[Z(BONE.shinR)] -= 0.4 * Math.max(0, s) * tired;
      }
      if (k === "choke") {
        // vai apagando: braços caem e a cabeça tomba
        const out = 1 - tired;
        p[Z(BONE.head)] -= 0.7 * out;
        p[Z(BONE.foreL)] *= 1 - 0.7 * out;
        p[Z(BONE.foreR)] *= 1 - 0.7 * out;
        p[Z(BONE.armL)] *= 1 - 0.6 * out;
        p[Z(BONE.armR)] *= 1 - 0.6 * out;
      }
    }
  }

  /** Gestos do árbitro. */
  private signal(p: Float32Array, kind: number, t: number) {
    const k = smooth(t / 0.18);
    const set = (i: number, v: number) => {
      p[i] = lerp(p[i], v, k);
    };
    if (kind === 2) {
      // cartão erguido, a outra mão aponta
      set(Z(BONE.armR), 2.95);
      set(X(BONE.armR), -0.12);
      set(Z(BONE.foreR), 0.08);
      set(Z(BONE.armL), 1.3);
      set(Z(BONE.foreL), 0.15);
      set(Z(BONE.head), 0.15);
    } else if (kind === 1) {
      // dedo em riste, balançando
      set(Z(BONE.armR), 1.5);
      set(Z(BONE.foreR), 1.0 + 0.3 * Math.sin(t * 13));
      set(Z(BONE.pelvis), -0.24 - 0.05 * Math.sin(t * 6.5));
      set(Z(BONE.head), 0.12 + 0.1 * Math.sin(t * 13));
      set(Z(BONE.armL), -0.2);
      set(X(BONE.armL), 0.5);
      set(Z(BONE.foreL), 1.5);
    } else if (kind === 3) {
      // braços abertos entre os dois
      set(Z(BONE.armL), 0.25);
      set(Z(BONE.armR), 0.25);
      set(X(BONE.armL), 1.5);
      set(X(BONE.armR), -1.5);
      set(Z(BONE.foreL), 0.1);
      set(Z(BONE.foreR), 0.1);
    } else if (kind === 5) {
      // braços abertos, palmas para cima, balança a cabeça
      const q = Math.sin(t * 9);
      set(Z(BONE.armL), 0.75 + 0.18 * q);
      set(Z(BONE.armR), 0.75 + 0.18 * q);
      set(X(BONE.armL), 0.75);
      set(X(BONE.armR), -0.75);
      set(Z(BONE.foreL), 1.05 - 0.25 * q);
      set(Z(BONE.foreR), 1.05 - 0.25 * q);
      set(Y(BONE.head), 0.35 * Math.sin(t * 7));
      set(Z(BONE.chest), -0.12);
    } else if (kind === 6) {
      // mãos na cabeça, depois um soco no ar para baixo; repete enquanto sai
      const u = t % 1.9,
        a = smooth(u / 0.25) * (1 - smooth((u - 1) / 0.2)),
        b = smooth((u - 1) / 0.12) * (1 - smooth((u - 1.5) / 0.3));
      set(Z(BONE.armL), 0.2 + 2.2 * a);
      set(Z(BONE.armR), 0.2 + 2.2 * a + 0.5 * b);
      set(X(BONE.armL), 0.2 + 0.45 * a);
      set(X(BONE.armR), -0.2 - 0.45 * a);
      set(Z(BONE.foreL), 0.5 + 1.7 * a);
      set(Z(BONE.foreR), 0.5 + 1.7 * a - 0.3 * b);
      set(Z(BONE.chest), 0.12 * a - 0.4 * b);
      set(Z(BONE.head), 0.3 * a - 0.3 * b);
    } else if (kind === 7) {
      // o juiz leva o golpe: tronco para trás, mãos à frente
      const e = Math.exp(-t * 3.5);
      set(Z(BONE.chest), 0.45 * e);
      set(Z(BONE.head), 0.4 * e);
      set(Z(BONE.armL), 1.25);
      set(Z(BONE.armR), 1.25);
      set(X(BONE.armL), 0.25);
      set(X(BONE.armR), -0.25);
      set(Z(BONE.foreL), 0.9);
      set(Z(BONE.foreR), 0.9);
    } else if (kind === 8) {
      // segurança: braços à frente, segurando
      set(Z(BONE.armL), 1.15);
      set(Z(BONE.armR), 1.05);
      set(X(BONE.armL), -0.15);
      set(X(BONE.armR), 0.15);
      set(Z(BONE.foreL), 0.55);
      set(Z(BONE.foreR), 0.7);
      set(Z(BONE.chest), -0.18);
    } else {
      // olha para o alto e coça a cabeça
      set(Z(BONE.head), 0.5);
      set(Z(BONE.armR), 2.3);
      set(Z(BONE.foreR), 2.0 + 0.2 * Math.sin(t * 10));
      set(X(BONE.armR), -0.5);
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
        tx = c.x + cf * p[GO];
        ty = JOINT[0][1];
        tz = c.z + sf * p[GO];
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
      const g = s < 0 ? 0 : 4,
        grip = c.hands[g + 3] > 0.02;
      const bx = grip ? c.hands[g] : c.ballX - sf * s * 0.12,
        by = grip ? c.hands[g + 1] : c.ballY - 0.02,
        bz = grip ? c.hands[g + 2] : c.ballZ + cf * s * 0.12;
      const near = grip
        ? clamp((1.15 - Math.hypot(bx - sx, by - sy, bz - sz)) / 0.4)
        : clamp(1.7 - Math.hypot(c.ballX - sx, c.ballY - sy, c.ballZ - sz));
      const w = (grip ? c.hands[g + 3] : this.aim) * near;
      if (w <= 0) continue;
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
