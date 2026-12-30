// Todos os personagens (22 + arbitragem) em uma chamada de desenho, mais uma para as sombras projetadas.
import * as THREE from "three";
import type { PlayerDef, TeamDef } from "../sim/types.ts";
import {
  BONE_COUNT,
  buildCharacterGeometry,
  FEATURE,
  SLOT,
  SLOT_COUNT,
} from "./character-geometry.ts";
import { CharacterAnimator, type CharInput } from "./animation.ts";
import { B_OFFSET, P_STRIDE, PLAYERS } from "./snapshot.ts";
import { hashText, mix, refereeColor, rgb, type Kit } from "./kits.ts";

export const REFEREES = 3;
const TOTAL = PLAYERS + REFEREES;
const TEX_W = BONE_COUNT * 3;

const SKIN_VERTEX = /* glsl */ `
  uniform highp sampler2D uBones;
  attribute vec3 aBone; attribute vec2 aMeta;
  mat4 boneAt(float b) {
    int x = int(b) * 3;
    vec4 r0 = texelFetch(uBones, ivec2(x, gl_InstanceID), 0);
    vec4 r1 = texelFetch(uBones, ivec2(x + 1, gl_InstanceID), 0);
    vec4 r2 = texelFetch(uBones, ivec2(x + 2, gl_InstanceID), 0);
    return mat4(r0.x, r1.x, r2.x, 0., r0.y, r1.y, r2.y, 0., r0.z, r1.z, r2.z, 0., r0.w, r1.w, r2.w, 1.);
  }
  mat4 skinMat() {
    mat4 m = boneAt(aBone.x);
    if (aBone.z > 0.) m = m * (1. - aBone.z) + boneAt(aBone.y) * aBone.z;
    return m;
  }
  uniform highp sampler2D uInfo; // r = traços, g = estampa, b = célula do número, a = visível
  bool hidden(vec4 info) {
    int f = int(aMeta.y + .5);
    return info.a < .5 || (f != 0 && (int(info.r + .5) & f) == 0);
  }
`;

const VERT = /* glsl */ `
  ${SKIN_VERTEX}
  uniform sampler2D uPalette;
  varying vec3 vN; varying vec3 vW; varying vec3 vC; varying vec3 vAlt; varying vec3 vNum; varying vec3 vB;
  varying float vShirt; varying float vCell; varying float vPattern; varying float vGlow;
  void main() {
    vec4 info = texelFetch(uInfo, ivec2(gl_InstanceID, 0), 0);
    int slot = int(aMeta.x + .5);
    mat4 m = skinMat();
    vec4 w = m * vec4(position, 1.);
    vN = mat3(m) * normal; vW = w.xyz; vB = position;
    vC = texelFetch(uPalette, ivec2(slot, gl_InstanceID), 0).rgb;
    vAlt = texelFetch(uPalette, ivec2(${SLOT.trim}, gl_InstanceID), 0).rgb;
    vNum = texelFetch(uPalette, ivec2(${SLOT_COUNT}, gl_InstanceID), 0).rgb;
    vShirt = slot == ${SLOT.shirt} ? (abs(position.z) < .2 && aBone.x < 1.5 ? 2. : 1.) : 0.;
    vGlow = slot == ${SLOT.eye} ? 1. : 0.;
    vPattern = info.g; vCell = info.b;
    gl_Position = hidden(info) ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * w;
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uDigits;
  varying vec3 vN; varying vec3 vW; varying vec3 vC; varying vec3 vAlt; varying vec3 vNum; varying vec3 vB;
  varying float vShirt; varying float vCell; varying float vPattern; varying float vGlow;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vW);
    vec3 c = vC;
    if (vShirt > .5) {
      float p = vPattern, k = 0.;
      if (p > .5 && p < 1.5) k = smoothstep(-.12, .12, sin(vB.z * 42.));
      else if (p > 1.5 && p < 2.5) k = smoothstep(-.12, .12, sin(vB.y * 40.));
      else if (p > 2.5 && p < 3.5) k = vShirt > 1.5 ? smoothstep(.062, .05, abs((vB.y - 1.18) * .75 - vB.z * (vB.x > 0. ? 1. : -1.))) : 0.;
      else if (p > 3.5) k = smoothstep(-.006, .006, vB.z);
      c = mix(c, vAlt, k);
      // número grande nas costas e pequeno no peito
      vec2 uv = vB.x < 0. ? vec2(vB.z / .27 + .5, (vB.y - 1.09) / .25) : vec2(-(vB.z + .075) / .1 + .5, (vB.y - 1.245) / .093);
      if (vShirt > 1.5 && uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.) {
        vec2 cell = vec2(mod(vCell, 8.), floor(vCell / 8.));
        vec4 d = texture2D(uDigits, vec2((cell.x + uv.x) / 8., 1. - (cell.y + 1. - uv.y) / 4.));
        c = mix(c, vec3(.04, .05, .1), d.g * .8);
        c = mix(c, vNum, d.r);
      }
    }
    // refletores: luz principal, céu frio, chão verde, contraluz violeta e azul
    float key = max(0., dot(n, vec3(.28, .82, .5)));
    float fill = max(0., dot(n, vec3(-.55, .45, .7)));
    vec3 light = mix(vec3(.24, .32, .24), vec3(.46, .47, .62), n.y * .5 + .5) + vec3(.72, .70, .64) * key + vec3(.20, .19, .27) * fill;
    float rim = pow(1. - max(0., dot(n, v)), 3.);
    vec3 side = mix(vec3(.62, .3, 1.), vec3(.22, .55, 1.), smoothstep(-.5, .5, n.x));
    vec3 col = c * light + side * rim * .42;
    float spec = pow(max(0., dot(n, normalize(v + vec3(.28, .82, .5)))), 28.);
    col += spec * .12;
    col = mix(col, c * 1.08, vGlow * .75);
    col *= .72 + .28 * smoothstep(0., .55, vW.y); // contato com o chão
    gl_FragColor = vec4(col, 1.);
  }
`;

const SHADOW_VERT = /* glsl */ `
  ${SKIN_VERTEX}
  uniform vec2 uDir;
  void main() {
    vec4 info = texelFetch(uInfo, ivec2(gl_InstanceID, 0), 0);
    vec4 w = skinMat() * vec4(position, 1.);
    float h = max(0., w.y);
    gl_Position = hidden(info) ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(w.x + uDir.x * h, .015, w.z + uDir.y * h, 1.);
  }
`;

/** Traços por espécie: o time tem um "parentesco", cada jogador varia. */
const LOOKS = [
  FEATURE.horns | FEATURE.tail,
  FEATURE.ears | FEATURE.tail,
  FEATURE.crest | FEATURE.fins,
  FEATURE.bullHorns | FEATURE.tusks,
  FEATURE.ears | FEATURE.crest,
  FEATURE.horns | FEATURE.fins,
  FEATURE.crest | FEATURE.tail,
  FEATURE.bullHorns | FEATURE.tail,
  FEATURE.ears | FEATURE.tusks,
  FEATURE.fins | FEATURE.tail,
];

function digitsTexture(numbers: number[]) {
  const cv = document.createElement("canvas");
  cv.width = 1024;
  cv.height = 512;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 1024, 512);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  numbers.forEach((n, i) => {
    const x = (i % 8) * 128 + 64,
      y = Math.floor(i / 8) * 128 + 68;
    g.font = "900 112px 'Arial Black', Impact, Arial, sans-serif";
    g.strokeStyle = "#0f0";
    g.lineWidth = 12;
    g.strokeText(String(n), x, y, 104);
    g.fillStyle = "#ff0";
    g.fillText(String(n), x, y, 104);
  });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 2;
  return t;
}

export class PlayersView {
  readonly group = new THREE.Group();
  private bones = new Float32Array(TEX_W * TOTAL * 4);
  private boneTex: THREE.DataTexture;
  private infoTex: THREE.DataTexture;
  private palTex: THREE.DataTexture;
  private info = new Float32Array(TOTAL * 4);
  private anim: CharacterAnimator[] = [];
  private shadows: THREE.Mesh[] = [];
  private digits: THREE.Texture;
  private geo = buildCharacterGeometry();
  private refs = Array.from({ length: REFEREES }, (_, i) => ({
    x: i === 0 ? -6 : i === 1 ? 20 : -20,
    z: i === 0 ? -8 : i === 1 ? 35.4 : -35.4,
    vx: 0,
    vz: 0,
    f: i === 1 ? -Math.PI / 2 : Math.PI / 2,
  }));
  private input: CharInput = {
    x: 0,
    y: 0,
    z: 0,
    facing: 0,
    vx: 0,
    vz: 0,
    action: 0,
    time: 0,
    dur: 0,
    dx: 0,
    dy: 0,
    dz: 0,
    keeper: false,
    ballX: 0,
    ballY: 0,
    ballZ: 0,
    holding: false,
    windup: false,
  };

  /** defs: os 22 na ordem do estado (a escalação pode reordenar o elenco). */
  constructor(teams: readonly [TeamDef, TeamDef], defs: PlayerDef[], kits: readonly [Kit, Kit]) {
    this.geo.instanceCount = TOTAL;
    const tex = (
      data: Float32Array | Uint8Array,
      w: number,
      h: number,
      type: THREE.TextureDataType,
    ) => {
      const t = new THREE.DataTexture(data as never, w, h, THREE.RGBAFormat, type);
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    };
    const pal = new Uint8Array((SLOT_COUNT + 1) * TOTAL * 4);
    const put = (i: number, slot: number, color: string) => {
      const c = rgb(color);
      pal.set([...c, 255], (i * (SLOT_COUNT + 1) + slot) * 4);
    };
    const numbers: number[] = [],
      refShirt = refereeColor(kits),
      refTrim = refShirt === "#1c1f2e" ? "#a3e635" : "#16182b";
    for (let i = 0; i < TOTAL; i++) {
      const ref = i >= PLAYERS,
        team = i < 11 ? 0 : 1,
        k = kits[team],
        def = ref ? null : defs[i];
      const gk = !ref && i % 11 === 0;
      const h = hashText(ref ? `arbitro${i}` : `${teams[team].id}${def!.name}`);
      const tone = ((h >>> 8) % 100) / 100 - 0.5;
      const skin = ref
        ? "#7c8296"
        : mix(k.skin, tone > 0 ? "#ffffff" : "#1a1030", Math.abs(tone) * 0.3);
      const shirt = ref ? refShirt : gk ? k.keeper : k.shirt,
        alt = ref ? refTrim : gk ? k.keeperAlt : k.alt;
      put(i, SLOT.skin, skin);
      put(i, SLOT.shirt, shirt);
      put(i, SLOT.trim, alt);
      put(i, SLOT.shorts, ref ? "#16182b" : gk ? k.keeperAlt : k.shorts);
      put(i, SLOT.socks, ref ? "#16182b" : gk ? k.keeper : k.socks);
      put(
        i,
        SLOT.boots,
        ref
          ? "#0c0d18"
          : ["#f8fafc", "#22d3ee", "#f97316", "#a855f7", "#111827", "#eab308"][(h >>> 4) % 6],
      );
      put(i, SLOT.sole, "#1b1e2e");
      put(i, SLOT.horn, k.horn);
      put(i, SLOT.eye, ["#fff7d6", "#ffe066", "#e6fbff"][(h >>> 12) % 3]);
      put(i, SLOT.pupil, "#120b1f");
      put(i, SLOT.accent, ref ? "#4b5068" : mix(skin, k.shirt === shirt ? k.shirt : k.alt, 0.6));
      put(i, SLOT.hand, gk ? "#f8fafc" : skin);
      put(i, SLOT_COUNT, ref ? "#16182b" : gk ? "#101426" : k.number);
      const family = hashText(ref ? "arb" : teams[team].id) % LOOKS.length;
      const look = LOOKS[(family + (h % 3) * 3) % LOOKS.length];
      this.info.set(
        [ref ? FEATURE.ears : look, ref || gk ? 0 : k.pattern, i < 22 ? i : 22, 1],
        i * 4,
      );
      if (!ref) numbers.push(def!.number);
      this.anim.push(new CharacterAnimator((h % 1000) / 37 + i));
    }
    this.boneTex = tex(this.bones, TEX_W, TOTAL, THREE.FloatType);
    this.infoTex = tex(this.info, TOTAL, 1, THREE.FloatType);
    this.palTex = tex(pal, SLOT_COUNT + 1, TOTAL, THREE.UnsignedByteType);
    this.digits = digitsTexture(numbers);

    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uBones: { value: this.boneTex },
        uInfo: { value: this.infoTex },
        uPalette: { value: this.palTex },
        uDigits: { value: this.digits },
      },
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    this.group.add(mesh);
    // Sombras projetadas no plano; o estêncil evita escurecer duas vezes o mesmo ponto
    [
      [0.62, -0.5],
      [-0.75, -0.36],
    ].forEach((d, i) => {
      const sm = new THREE.ShaderMaterial({
        vertexShader: SHADOW_VERT,
        fragmentShader: `uniform float uA; void main(){ gl_FragColor = vec4(0.,.02,.05,uA); }`,
        uniforms: {
          uBones: { value: this.boneTex },
          uInfo: { value: this.infoTex },
          uDir: { value: new THREE.Vector2(d[0], d[1]) },
          uA: { value: i ? 0.2 : 0.4 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        stencilWrite: true,
        stencilRef: i + 1,
        stencilFunc: THREE.NotEqualStencilFunc,
        stencilZPass: THREE.ReplaceStencilOp,
      });
      const s = new THREE.Mesh(this.geo, sm);
      s.frustumCulled = false;
      s.renderOrder = 1 + i * 0.1;
      this.shadows.push(s);
      this.group.add(s);
    });
  }

  setShadows(n: number) {
    this.shadows.forEach((s, i) => {
      s.visible = i < n;
    });
  }

  /** view = fotografia interpolada. Também grava posição x,z,altura de cada um em `spots` para as manchas de contato. */
  update(view: Float32Array, dt: number, now: number, spots: Float32Array) {
    const c = this.input;
    c.ballX = view[B_OFFSET];
    c.ballY = view[B_OFFSET + 1];
    c.ballZ = view[B_OFFSET + 2];
    const held = view[B_OFFSET + 9] > 0.5;
    for (let i = 0; i < PLAYERS; i++) {
      const k = i * P_STRIDE;
      c.x = view[k];
      c.y = view[k + 1];
      c.z = view[k + 2];
      c.facing = view[k + 3];
      c.vx = view[k + 4];
      c.vz = view[k + 5];
      c.action = view[k + 6];
      c.time = view[k + 7];
      c.dur = view[k + 8];
      c.dx = view[k + 9];
      c.dy = view[k + 10];
      c.dz = view[k + 11];
      c.keeper = i % 11 === 0;
      const near = Math.hypot(c.ballX - c.x, c.ballZ - c.z);
      c.holding = held && near < 1;
      // bola ainda no pé: armar a perna; bola já saiu: acompanhar o movimento
      c.windup =
        near < 1.3 && Math.hypot(view[B_OFFSET + 3] - c.vx, view[B_OFFSET + 5] - c.vz) < 4.5;
      this.info[i * 4 + 3] = view[k + 12];
      this.anim[i].update(c, dt, now, this.bones, i * TEX_W * 4);
      spots[i * 3] = c.x;
      spots[i * 3 + 1] = c.z;
      spots[i * 3 + 2] = view[k + 12] > 0.5 ? c.y : 99;
    }
    this.referees(view, dt);
    c.keeper = false;
    c.holding = false;
    c.windup = false;
    c.action = 1;
    c.time = 0;
    c.dur = 0;
    c.dx = c.dy = c.dz = 0;
    c.y = 0;
    this.refs.forEach((r, j) => {
      const i = PLAYERS + j;
      c.x = r.x;
      c.z = r.z;
      c.facing = r.f;
      c.vx = r.vx;
      c.vz = r.vz;
      this.anim[i].update(c, dt, now, this.bones, i * TEX_W * 4);
      spots[i * 3] = r.x;
      spots[i * 3 + 1] = r.z;
      spots[i * 3 + 2] = 0;
    });
    this.boneTex.needsUpdate = true;
    this.infoTex.needsUpdate = true;
  }

  /** Árbitro acompanha na diagonal; assistentes na linha do penúltimo defensor. Só visual. */
  private referees(view: Float32Array, dt: number) {
    if (dt <= 0) return;
    const bx = view[B_OFFSET],
      bz = view[B_OFFSET + 2];
    this.refs.forEach((r, j) => {
      let tx: number, tz: number;
      if (j === 0) {
        tx = bx * 0.82 - Math.sign(bx || 1) * 5;
        tz = bz * 0.55 + (bz > 0 ? -9 : 9);
      } else {
        const s = j === 1 ? 1 : -1;
        tz = 35.4 * s;
        const xs: number[] = [];
        for (let i = 0; i < PLAYERS; i++) xs.push(view[i * P_STRIDE] * s);
        xs.sort((a, b) => b - a);
        tx = s * Math.max(0, Math.min(52, Math.max(xs[1], bx * s)));
      }
      const dx = tx - r.x,
        dz = tz - r.z,
        d = Math.hypot(dx, dz);
      const v = d < 0.8 ? 0 : Math.min(6.6, d * 0.9),
        k = 1 - Math.exp(-dt / 0.3);
      r.vx += ((d ? dx / d : 0) * v - r.vx) * k;
      r.vz += ((d ? dz / d : 0) * v - r.vz) * k;
      r.x += r.vx * dt;
      r.z += r.vz * dt;
      const sp = Math.hypot(r.vx, r.vz);
      const want = sp > 2.4 ? Math.atan2(r.vz, r.vx) : Math.atan2(bz - r.z, bx - r.x);
      const df = Math.atan2(Math.sin(want - r.f), Math.cos(want - r.f));
      r.f += df * (1 - Math.exp(-dt / 0.15));
    });
  }

  dispose() {
    this.geo.dispose();
    [this.boneTex, this.infoTex, this.palTex, this.digits].forEach((t) => t.dispose());
    this.group.children.forEach((m) => ((m as THREE.Mesh).material as THREE.Material).dispose());
  }
}
