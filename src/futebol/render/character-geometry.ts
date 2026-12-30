// Corpo único dos "monstros": uma só geometria com ossos, desenhada em uma chamada para todos.
// Frente do modelo = +x, cima = +y, lado direito = +z.
import * as THREE from "three";

export const BONE = {
  pelvis: 0,
  chest: 1,
  head: 2,
  armL: 3,
  foreL: 4,
  armR: 5,
  foreR: 6,
  thighL: 7,
  shinL: 8,
  footL: 9,
  thighR: 10,
  shinR: 11,
  footR: 12,
  tail: 13,
} as const;
export const BONE_COUNT = 14;

/** Posição das articulações na pose de repouso. */
export const JOINT: [number, number, number][] = [
  [0, 0.94, 0],
  [0, 1.04, 0],
  [0.0, 1.45, 0],
  [0, 1.385, -0.205],
  [0, 1.115, -0.25],
  [0, 1.385, 0.205],
  [0, 1.115, 0.25],
  [0, 0.9, -0.1],
  [0.012, 0.5, -0.108],
  [0, 0.085, -0.11],
  [0, 0.9, 0.1],
  [0.012, 0.5, 0.108],
  [0, 0.085, 0.11],
  [-0.1, 0.93, 0],
];

/** Regiões de cor. */
export const SLOT = {
  skin: 0,
  shirt: 1,
  shorts: 2,
  socks: 3,
  boots: 4,
  horn: 5,
  eye: 6,
  pupil: 7,
  accent: 8,
  hand: 9,
  trim: 10,
  sole: 11,
  gear: 12,
  bruise: 13,
  bandage: 14,
} as const;
export const SLOT_COUNT = 15;

/** Traços opcionais: cada jogador liga alguns por bits. 0 = sempre visível. */
export const FEATURE = {
  horns: 1,
  ears: 2,
  crest: 4,
  tail: 8,
  tusks: 16,
  bullHorns: 32,
  fins: 64,
  // equipamento da arte marcial
  gloves: 128,
  headband: 256,
  belt: 512,
  armband: 1024,
  bun: 2048,
  // machucados
  bandage: 4096,
  blackEye: 8192,
  blackEyeL: 16384,
} as const;

type V3 = [number, number, number];
interface Ring {
  c: V3;
  u: V3;
  v: V3;
  a: number;
  b: number;
  w: number;
}

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  bone: number[] = [];
  meta: number[] = [];
  idx: number[] = [];

  loft(rings: Ring[], seg: number, slot: number, feat = 0, square = 1) {
    const base = this.pos.length / 3;
    const pts: number[] = [];
    const cen: number[] = [];
    for (const r of rings) {
      for (let i = 0; i < seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        const cs = Math.cos(t),
          sn = Math.sin(t);
        const x = Math.sign(cs) * Math.abs(cs) ** square,
          y = Math.sign(sn) * Math.abs(sn) ** square;
        for (let k = 0; k < 3; k++) {
          pts.push(r.c[k] + r.u[k] * x + r.v[k] * y);
          cen.push(r.c[k]);
        }
        this.bone.push(r.a, r.b, r.w);
        this.meta.push(slot, feat);
      }
    }
    const first = rings[0],
      last = rings[rings.length - 1];
    for (const r of [first, last]) {
      pts.push(...r.c);
      cen.push(...r.c);
      this.bone.push(r.a, r.b, r.w);
      this.meta.push(slot, feat);
    }
    const ix: number[] = [];
    for (let j = 0; j < rings.length - 1; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * seg + i,
          b = j * seg + ((i + 1) % seg),
          c = a + seg,
          d = b + seg;
        ix.push(a, c, b, b, c, d);
      }
    const c0 = rings.length * seg,
      c1 = c0 + 1,
      top = (rings.length - 1) * seg;
    for (let i = 0; i < seg; i++) {
      ix.push(c0, i, (i + 1) % seg);
      ix.push(c1, top + ((i + 1) % seg), top + i);
    }
    this.finish(base, pts, cen, ix);
  }

  /** Esfera deformável. */
  blob(
    c: V3,
    r: V3,
    seg: number,
    rows: number,
    bone: number,
    slot: number,
    feat = 0,
    warp?: (p: V3) => V3,
  ) {
    const base = this.pos.length / 3;
    const pts: number[] = [],
      cen: number[] = [],
      ix: number[] = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i < seg; i++) {
        const th = (j / rows) * Math.PI,
          ph = (i / seg) * Math.PI * 2;
        let p: V3 = [
          Math.sin(th) * Math.cos(ph) * r[0],
          Math.cos(th) * r[1],
          Math.sin(th) * Math.sin(ph) * r[2],
        ];
        if (warp) p = warp(p);
        pts.push(c[0] + p[0], c[1] + p[1], c[2] + p[2]);
        cen.push(...c);
        this.bone.push(bone, bone, 0);
        this.meta.push(slot, feat);
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * seg + i,
          b = j * seg + ((i + 1) % seg),
          cc = a + seg,
          d = b + seg;
        ix.push(a, b, cc, b, d, cc);
      }
    this.finish(base, pts, cen, ix);
  }

  private finish(base: number, pts: number[], cen: number[], ix: number[]) {
    const n = new Float32Array(pts.length);
    let sign = 0;
    for (let i = 0; i < ix.length; i += 3) {
      const [a, b, c] = [ix[i] * 3, ix[i + 1] * 3, ix[i + 2] * 3];
      const ux = pts[b] - pts[a],
        uy = pts[b + 1] - pts[a + 1],
        uz = pts[b + 2] - pts[a + 2];
      const vx = pts[c] - pts[a],
        vy = pts[c + 1] - pts[a + 1],
        vz = pts[c + 2] - pts[a + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        n[k] += x;
        n[k + 1] += y;
        n[k + 2] += z;
      }
      sign += x * (pts[a] - cen[a]) + y * (pts[a + 1] - cen[a + 1]) + z * (pts[a + 2] - cen[a + 2]);
    }
    const s = sign < 0 ? -1 : 1;
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      this.nor.push((s * n[i]) / l, (s * n[i + 1]) / l, (s * n[i + 2]) / l);
    }
    this.pos.push(...pts);
    for (let i = 0; i < ix.length; i += 3) {
      if (s > 0) this.idx.push(base + ix[i], base + ix[i + 1], base + ix[i + 2]);
      else this.idx.push(base + ix[i], base + ix[i + 2], base + ix[i + 1]);
    }
  }
}

/** Anel horizontal (membros e tronco). */
const h = (
  x: number,
  y: number,
  z: number,
  rx: number,
  rz: number,
  a: number,
  b = a,
  w = 0,
): Ring => ({ c: [x, y, z], u: [rx, 0, 0], v: [0, 0, rz], a, b, w });

/** Cone curvo ao longo de um caminho (chifres, cauda, presas). */
function path(points: V3[], radii: number[], bone: number, flat = 1): Ring[] {
  return points.map((c, i) => {
    const p0 = points[Math.max(0, i - 1)],
      p1 = points[Math.min(points.length - 1, i + 1)];
    const t = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
    const u = new THREE.Vector3(1, 0, 0).addScaledVector(t, -t.x);
    if (u.lengthSq() < 0.05) u.set(0, 1, 0).addScaledVector(t, -t.y);
    u.normalize();
    const v = new THREE.Vector3().crossVectors(t, u).multiplyScalar(radii[i] * flat);
    u.multiplyScalar(radii[i]);
    return { c, u: [u.x, u.y, u.z] as V3, v: [v.x, v.y, v.z] as V3, a: bone, b: bone, w: 0 };
  });
}

export function buildCharacterGeometry(): THREE.InstancedBufferGeometry {
  const g = new Builder();
  const B = BONE,
    S = SLOT;

  // Tronco: camisa com barra solta, ombros largos
  g.loft(
    [
      h(0, 0.855, 0, 0.17, 0.212, B.pelvis),
      h(0, 0.95, 0, 0.15, 0.193, B.pelvis, B.chest, 0.3),
      h(0.004, 1.06, 0, 0.13, 0.17, B.pelvis, B.chest, 0.75),
      h(0.01, 1.17, 0, 0.14, 0.186, B.chest),
      h(0.014, 1.27, 0, 0.15, 0.21, B.chest),
      h(0.006, 1.35, 0, 0.14, 0.222, B.chest),
      h(-0.004, 1.405, 0, 0.115, 0.2, B.chest),
      h(-0.006, 1.445, 0, 0.085, 0.135, B.chest),
      h(-0.004, 1.47, 0, 0.068, 0.08, B.chest),
    ],
    18,
    S.shirt,
    0,
    0.86,
  );
  // Gola e pescoço
  g.loft(
    [h(-0.002, 1.455, 0, 0.078, 0.092, B.chest), h(0, 1.485, 0, 0.07, 0.077, B.chest)],
    12,
    S.trim,
  );
  g.loft(
    [
      h(0, 1.43, 0, 0.062, 0.066, B.chest),
      h(0.008, 1.5, 0, 0.06, 0.062, B.chest, B.head, 0.5),
      h(0.018, 1.56, 0, 0.062, 0.064, B.head),
    ],
    10,
    S.skin,
  );

  // Calção
  g.loft(
    [
      h(0, 0.97, 0, 0.13, 0.172, B.pelvis),
      h(0, 0.88, 0, 0.138, 0.186, B.pelvis),
      h(0, 0.8, 0, 0.12, 0.17, B.pelvis),
      h(0, 0.765, 0, 0.06, 0.1, B.pelvis),
    ],
    16,
    S.shorts,
    0,
    0.9,
  );

  for (const side of [-1, 1] as const) {
    const L = side < 0;
    const arm = L ? B.armL : B.armR,
      fore = L ? B.foreL : B.foreR;
    const th = L ? B.thighL : B.thighR,
      sh = L ? B.shinL : B.shinR,
      ft = L ? B.footL : B.footR;
    const z = (v: number) => v * side;

    // Manga e punho da manga
    g.loft(
      [
        h(0, 1.425, z(0.165), 0.07, 0.06, B.chest, arm, 0.4),
        h(0, 1.405, z(0.213), 0.08, 0.066, arm, B.chest, 0.25),
        h(0, 1.33, z(0.228), 0.077, 0.068, arm),
        h(0, 1.235, z(0.24), 0.073, 0.068, arm),
      ],
      12,
      S.shirt,
    );
    g.loft(
      [h(0, 1.25, z(0.239), 0.075, 0.07, arm), h(0, 1.218, z(0.242), 0.076, 0.071, arm)],
      12,
      S.trim,
    );
    // Braço
    g.loft(
      [
        h(0, 1.27, z(0.236), 0.052, 0.05, arm),
        h(0, 1.17, z(0.246), 0.05, 0.047, arm, fore, 0.15),
        h(-0.002, 1.115, z(0.25), 0.046, 0.044, arm, fore, 0.5),
        h(0.004, 1.05, z(0.253), 0.051, 0.047, fore),
        h(0.006, 0.96, z(0.257), 0.042, 0.038, fore),
        h(0.006, 0.885, z(0.26), 0.032, 0.03, fore),
      ],
      10,
      S.skin,
    );
    // Mão com polegar
    g.blob([0.012, 0.825, z(0.262)], [0.046, 0.074, 0.032], 8, 6, fore, S.hand);
    g.loft(
      path(
        [
          [0.03, 0.86, z(0.25)],
          [0.06, 0.82, z(0.235)],
          [0.066, 0.785, z(0.23)],
        ],
        [0.02, 0.018, 0.009],
        fore,
      ),
      6,
      S.hand,
    );

    // Perna do calção
    g.loft(
      [
        h(0, 0.885, z(0.088), 0.1, 0.086, B.pelvis, th, 0.2),
        h(0, 0.81, z(0.1), 0.114, 0.098, th, B.pelvis, 0.2),
        h(0.004, 0.72, z(0.108), 0.112, 0.102, th),
        h(0.006, 0.635, z(0.112), 0.108, 0.102, th),
      ],
      14,
      S.shorts,
    );
    g.loft(
      [h(0.006, 0.655, z(0.111), 0.11, 0.103, th), h(0.006, 0.628, z(0.112), 0.11, 0.104, th)],
      14,
      S.trim,
    );
    // Coxa e joelho
    g.loft(
      [
        h(0.004, 0.72, z(0.106), 0.09, 0.082, th),
        h(0.008, 0.6, z(0.108), 0.077, 0.069, th, sh, 0.08),
        h(0.016, 0.53, z(0.108), 0.066, 0.061, th, sh, 0.35),
        h(0.02, 0.495, z(0.108), 0.066, 0.059, th, sh, 0.6),
        h(0.008, 0.44, z(0.108), 0.061, 0.057, sh),
        h(0.002, 0.41, z(0.108), 0.06, 0.057, sh),
      ],
      12,
      S.skin,
    );
    // Meião com panturrilha
    g.loft(
      [
        h(0.004, 0.452, z(0.108), 0.069, 0.065, sh),
        h(-0.01, 0.38, z(0.109), 0.075, 0.068, sh),
        h(-0.014, 0.31, z(0.109), 0.073, 0.065, sh),
        h(-0.008, 0.21, z(0.11), 0.055, 0.05, sh),
        h(0, 0.12, z(0.11), 0.044, 0.042, sh, ft, 0.4),
        h(0, 0.08, z(0.11), 0.046, 0.043, ft),
      ],
      12,
      S.socks,
    );
    g.loft(
      [h(0.004, 0.462, z(0.108), 0.072, 0.068, sh), h(0.002, 0.432, z(0.108), 0.0725, 0.0685, sh)],
      12,
      S.trim,
    );
    // Chuteira: anéis ao longo do pé
    const f = (x: number, y: number, ry: number, rz: number): Ring => ({
      c: [x, y, z(0.112)],
      u: [0, ry, 0],
      v: [0, 0, rz],
      a: ft,
      b: ft,
      w: 0,
    });
    g.loft(
      [
        f(-0.082, 0.062, 0.03, 0.026),
        f(-0.062, 0.066, 0.05, 0.043),
        f(0, 0.068, 0.054, 0.05),
        f(0.07, 0.056, 0.042, 0.054),
        f(0.135, 0.044, 0.03, 0.053),
        f(0.18, 0.038, 0.019, 0.036),
        f(0.193, 0.036, 0.008, 0.016),
      ],
      12,
      S.boots,
      0,
      0.85,
    );
    g.loft(
      [
        f(-0.075, 0.017, 0.011, 0.034),
        f(0.05, 0.015, 0.012, 0.05),
        f(0.14, 0.018, 0.01, 0.05),
        f(0.182, 0.024, 0.006, 0.03),
      ],
      8,
      S.sole,
    );
  }

  // Cabeça: crânio arredondado, focinho e mandíbula
  const hy = 1.655;
  g.blob([0.02, hy, 0], [0.142, 0.158, 0.132], 20, 14, B.head, S.skin, 0, ([x, y, z]) => {
    const front = Math.max(0, x / 0.142);
    const low = Math.max(0, -y / 0.158);
    const muzzle = front * front * Math.max(0, 1 - Math.abs(y + 0.05) / 0.1);
    return [
      x + muzzle * 0.055 + low * 0.012,
      y - front * low * 0.012,
      z * (1 - low * 0.2 + (y > 0.02 && y < 0.1 ? 0.03 : 0)),
    ];
  });
  // Sobrancelha pesada
  for (const s of [-1, 1]) {
    g.loft(
      path(
        [
          [0.148, hy + 0.05, s * 0.012],
          [0.153, hy + 0.066, s * 0.05],
          [0.115, hy + 0.083, s * 0.1],
        ],
        [0.016, 0.02, 0.012],
        B.head,
      ),
      7,
      S.accent,
    );
    g.blob([0.133, hy + 0.028, s * 0.052], [0.026, 0.031, 0.033], 10, 8, B.head, S.eye);
    g.blob([0.153, hy + 0.028, s * 0.05], [0.0095, 0.018, 0.0125], 8, 6, B.head, S.pupil);
    g.blob([0.212, hy - 0.026, s * 0.02], [0.007, 0.007, 0.009], 6, 4, B.head, S.pupil);
    // Traços opcionais
    g.loft(
      path(
        [
          [0.03, hy + 0.12, s * 0.07],
          [0.02, hy + 0.19, s * 0.1],
          [-0.02, hy + 0.25, s * 0.105],
          [-0.075, hy + 0.285, s * 0.09],
        ],
        [0.033, 0.026, 0.017, 0.003],
        B.head,
      ),
      8,
      S.horn,
      FEATURE.horns,
    );
    g.loft(
      path(
        [
          [0.01, hy + 0.09, s * 0.1],
          [0.01, hy + 0.115, s * 0.18],
          [0.035, hy + 0.165, s * 0.225],
          [0.07, hy + 0.23, s * 0.215],
        ],
        [0.037, 0.032, 0.021, 0.003],
        B.head,
      ),
      8,
      S.horn,
      FEATURE.bullHorns,
    );
    g.loft(
      path(
        [
          [-0.01, hy + 0.02, s * 0.118],
          [-0.025, hy + 0.07, s * 0.19],
          [-0.055, hy + 0.135, s * 0.25],
        ],
        [0.045, 0.036, 0.003],
        B.head,
        0.38,
      ),
      8,
      S.skin,
      FEATURE.ears,
    );
    g.loft(
      path(
        [
          [-0.01, hy + 0.0, s * 0.12],
          [-0.05, hy + 0.02, s * 0.185],
          [-0.11, hy + 0.05, s * 0.22],
        ],
        [0.07, 0.055, 0.004],
        B.head,
        0.2,
      ),
      8,
      S.accent,
      FEATURE.fins,
    );
    g.loft(
      path(
        [
          [0.165, hy - 0.092, s * 0.043],
          [0.186, hy - 0.06, s * 0.049],
          [0.188, hy - 0.03, s * 0.05],
        ],
        [0.013, 0.01, 0.002],
        B.head,
      ),
      6,
      S.horn,
      FEATURE.tusks,
    );
  }
  // --- Luta: equipamento e machucados ---
  for (const s of [-1, 1]) {
    const arm = s < 0 ? B.armL : B.armR,
      fore = s < 0 ? B.foreL : B.foreR;
    g.blob([0.022, 0.815, s * 0.262], [0.082, 0.098, 0.068], 10, 8, fore, S.gear, FEATURE.gloves);
    g.loft(
      [h(0.006, 0.91, s * 0.259, 0.05, 0.047, fore), h(0.006, 0.86, s * 0.261, 0.056, 0.052, fore)],
      10,
      S.bandage,
      FEATURE.gloves,
    );
    g.loft(
      [h(0, 1.215, s * 0.243, 0.07, 0.066, arm), h(0, 1.165, s * 0.247, 0.066, 0.062, arm)],
      10,
      S.gear,
      FEATURE.armband,
    );
    // pontas da faixa da cintura e da testa
    g.loft(
      path(
        [
          [0.15, 0.965, s * 0.02],
          [0.185, 0.88, s * 0.05],
          [0.19, 0.79, s * 0.06],
        ],
        [0.026, 0.026, 0.022],
        B.pelvis,
        0.4,
      ),
      6,
      S.gear,
      FEATURE.belt,
    );
    g.loft(
      path(
        [
          [-0.135, hy + 0.06, s * 0.012],
          [-0.2, hy + 0.0, s * 0.04],
          [-0.24, hy - 0.09, s * 0.05],
        ],
        [0.024, 0.024, 0.018],
        B.head,
        0.35,
      ),
      6,
      S.gear,
      FEATURE.headband,
    );
  }
  g.loft(
    [
      h(0, 0.99, 0, 0.158, 0.196, B.pelvis, B.chest, 0.45),
      h(0, 0.965, 0, 0.168, 0.207, B.pelvis, B.chest, 0.35),
      h(0, 0.92, 0, 0.168, 0.21, B.pelvis, B.chest, 0.2),
      h(0, 0.9, 0, 0.158, 0.2, B.pelvis),
    ],
    18,
    S.gear,
    FEATURE.belt,
    0.86,
  );
  const band = (y0: number, y1: number, tilt: number, slot: number, feat: number) =>
    g.loft(
      [y0, (y0 + y1) / 2, y1].map((y, i) => {
        const q = Math.sqrt(Math.max(0, 1 - ((y + tilt * 0.3) / 0.165) ** 2)),
          k = i === 1 ? 1.07 : 1.05;
        return {
          c: [0.02, hy + y, 0] as V3,
          u: [0.146 * q * k, tilt * 0.146, 0] as V3,
          v: [0, tilt * 0.06, 0.142 * q * k] as V3,
          a: B.head,
          b: B.head,
          w: 0,
        };
      }),
      18,
      slot,
      feat,
    );
  band(0.066, 0.108, 0, S.gear, FEATURE.headband);
  band(0.062, 0.12, 0.28, S.bandage, FEATURE.bandage);
  // curativo no focinho e olho roxo
  g.blob([0.186, hy - 0.004, 0], [0.016, 0.013, 0.05], 8, 6, B.head, S.bandage, FEATURE.bandage);
  for (const s of [-1, 1]) {
    const eye = s > 0 ? FEATURE.blackEye : FEATURE.blackEyeL;
    g.blob([0.129, hy + 0.026, s * 0.053], [0.031, 0.043, 0.045], 12, 8, B.head, S.bruise, eye);
    g.blob([0.147, hy + 0.045, s * 0.053], [0.018, 0.017, 0.036], 8, 6, B.head, S.bruise, eye);
  }
  // coque
  g.blob([-0.03, hy + 0.185, 0], [0.052, 0.045, 0.048], 10, 7, B.head, S.pupil, FEATURE.bun);
  g.loft(
    [h(-0.02, hy + 0.135, 0, 0.034, 0.034, B.head), h(-0.026, hy + 0.165, 0, 0.03, 0.03, B.head)],
    8,
    S.gear,
    FEATURE.bun,
  );
  // Boca
  g.loft(
    path(
      [
        [0.165, hy - 0.07, -0.062],
        [0.203, hy - 0.076, -0.03],
        [0.209, hy - 0.077, 0],
        [0.203, hy - 0.076, 0.03],
        [0.165, hy - 0.07, 0.062],
      ],
      [0.004, 0.008, 0.009, 0.008, 0.004],
      B.head,
    ),
    6,
    S.pupil,
  );
  // Crista de barbatanas
  for (let i = 0; i < 5; i++) {
    const t = i / 4,
      ang = 0.55 + t * 1.9;
    const cx = 0.02 + Math.cos(ang) * 0.12,
      cy = hy + Math.sin(ang) * 0.13;
    const len = 0.115 - Math.abs(t - 0.35) * 0.06;
    g.loft(
      path(
        [
          [cx, cy, 0],
          [cx + Math.cos(ang + 0.35) * len * 0.6, cy + Math.sin(ang + 0.35) * len * 0.6, 0],
          [cx + Math.cos(ang + 0.6) * len, cy + Math.sin(ang + 0.6) * len, 0],
        ],
        [0.036, 0.024, 0.002],
        B.head,
        0.35,
      ),
      7,
      S.accent,
      FEATURE.crest,
    );
  }
  // Cauda
  g.loft(
    path(
      [
        [-0.09, 0.93, 0],
        [-0.2, 0.87, 0],
        [-0.31, 0.77, 0],
        [-0.4, 0.71, 0],
        [-0.5, 0.72, 0],
      ],
      [0.05, 0.043, 0.033, 0.022, 0.003],
      B.tail,
    ),
    9,
    S.skin,
    FEATURE.tail,
  );

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(g.nor, 3));
  geo.setAttribute("aBone", new THREE.Float32BufferAttribute(g.bone, 3));
  geo.setAttribute("aMeta", new THREE.Float32BufferAttribute(g.meta, 2));
  geo.setIndex(g.idx);
  return geo;
}
