// Todos os personagens (22 + arbitragem) em uma chamada de desenho, mais uma para as sombras projetadas.
import * as THREE from "three";
import type {
  BodyZone,
  FightStyle,
  PlayerDef,
  RefereeState,
  TeamDef,
  TechniqueId,
} from "../sim/types.ts";
import { STRIKE_LEVELS, FIGHT_STYLES, TECHNIQUES } from "../sim/fight-styles.ts";
import {
  BONE,
  BONE_COUNT,
  buildCharacterGeometry,
  FEATURE,
  SLOT,
  SLOT_COUNT,
} from "./character-geometry.ts";
import { CharacterAnimator, type CharInput } from "./animation.ts";
import type { Grapple } from "./grapple.ts";
import { CONTACT_Y, FALL_OF, HANDS } from "./techniques.ts";
import { ACTIONS, B_OFFSET, P_STRIDE, PLAYERS, WOUND_AT } from "./snapshot.ts";
import { WOUND_GLSL } from "./wounds-glsl.ts";
import type { Medic } from "./ambulance.ts";
import { hashText, mix, refereeColor, rgb, type Kit } from "./kits.ts";

const OFFICIALS = 3,
  MEDICS = 2;
/** arbitragem e socorristas */
export const REFEREES = OFFICIALS + MEDICS;
const TOTAL = PLAYERS + REFEREES;
const TEX_W = BONE_COUNT * 3;
const ACT = Object.fromEntries(ACTIONS.map((a, i) => [a, i])) as Record<
  (typeof ACTIONS)[number],
  number
>;
/** Equipamento e cor de cada arte, para reconhecer de longe. */
const GEAR: Record<FightStyle, [number, string]> = {
  boxe: [FEATURE.gloves, "#ef233c"],
  muaythai: [FEATURE.armband | FEATURE.headband, "#fb8500"],
  karate: [FEATURE.headband | FEATURE.belt, "#f1f5f9"],
  kungfu: [FEATURE.belt | FEATURE.armband, "#facc15"],
  judo: [FEATURE.belt, "#0b0d14"],
  jiujitsu: [FEATURE.belt, "#3b82f6"],
  wrestling: [FEATURE.armband | FEATURE.headband, "#dc2626"],
  sumo: [FEATURE.bun | FEATURE.belt, "#7c3aed"],
  capoeira: [FEATURE.belt, "#22c55e"],
  taekwondo: [FEATURE.headband | FEATURE.gloves, "#38bdf8"],
  kravmaga: [FEATURE.armband | FEATURE.gloves, "#4d5d3a"],
};
const ZONE_CODE: Record<BodyZone, number> = {
  face: 1,
  armL: 2,
  armR: 3,
  body: 4,
  legL: 5,
  legR: 6,
};
/** pontos do corpo do rival onde a mão chega: osso, x, y e afastamento do meio */
const GRIP: Record<string, [number, number, number, number]> = {
  r: [BONE.head, 0.13, 1.6, 0.01],
  n: [BONE.head, -0.09, 1.55, 0.05],
  g: [BONE.head, 0.08, 1.45, 0.03],
  o: [BONE.chest, 0.1, 1.32, 0.17],
  c: [BONE.pelvis, -0.06, 1.0, 0.16],
  b: [BONE.chest, 0.14, 1.2, 0.08],
};
/** mãos nos agarrados: [quem domina, quem está preso] */
const HOLD_GRIP: Record<string, [string, string]> = {
  clinch: ["n", "b"],
  push: ["c", "o"],
  ground: ["o", "b"],
  choke: ["g", "g"],
};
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
  varying vec3 vHa; varying vec3 vHb; varying vec2 vMat; // machucados e tipo de superfície
  void main() {
    vec4 info = texelFetch(uInfo, ivec2(gl_InstanceID, 0), 0);
    int slot = int(aMeta.x + .5);
    vec4 wa = texelFetch(uInfo, ivec2(gl_InstanceID, 1), 0), wb = texelFetch(uInfo, ivec2(gl_InstanceID, 2), 0);
    vHa = wa.xyz; vHb = vec3(wa.w, wb.xy);
    vMat = vec2(slot == ${SLOT.skin} || slot == ${SLOT.accent} || slot == ${SLOT.hand} ? 1. : slot == ${SLOT.shirt} ? 2. : slot == ${SLOT.socks} || slot == ${SLOT.shorts} ? 3. : slot == ${SLOT.bruise} ? 4. : 0., wb.z);
    // inchaço do olho e da maçã do rosto
    vec3 rest = position;
    if (wa.x > .25 && position.y > 1.5) {
      float eye = position.z * wb.z > 0. ? 1. : smoothstep(.65, .85, wa.x);
      if (slot == ${SLOT.bruise}) {
        vec3 e = vec3(.13, 1.681, sign(position.z) * .053);
        rest = e + (position - e) * mix(.84, 1.3, smoothstep(.3, .95, wa.x) * eye);
      } else if (slot == ${SLOT.skin} && position.x > 0.)
        rest += normal * .017 * eye * smoothstep(.4, 1., wa.x) * smoothstep(.08, .01, distance(position, vec3(.1, 1.62, sign(position.z) * .085)));
    }
    mat4 m = skinMat();
    vec4 w = m * vec4(rest, 1.);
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
  varying vec3 vHa; varying vec3 vHb; varying vec2 vMat;
  uniform float uBlood;
  ${WOUND_GLSL}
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
    float wet = 0.;
    if (vMat.x > .5 && max(max(vHa.x, max(vHa.y, vHa.z)), max(vHb.x, max(vHb.y, vHb.z))) > .12) c = wounds(c, wet);
    // refletores: luz principal, céu frio, chão verde, contraluz violeta e azul
    float key = max(0., dot(n, vec3(.28, .82, .5)));
    float fill = max(0., dot(n, vec3(-.55, .45, .7)));
    vec3 light = mix(vec3(.24, .32, .24), vec3(.46, .47, .62), n.y * .5 + .5) + vec3(.72, .70, .64) * key + vec3(.20, .19, .27) * fill;
    float rim = pow(1. - max(0., dot(n, v)), 3.);
    vec3 side = mix(vec3(.62, .3, 1.), vec3(.22, .55, 1.), smoothstep(-.5, .5, n.x));
    vec3 col = c * light + side * rim * .42;
    float spec = pow(max(0., dot(n, normalize(v + vec3(.28, .82, .5)))), 28.);
    col += spec * (.12 + wet * .5);
    col = mix(col, c * 1.08, vGlow * .75);
    col *= .72 + .28 * smoothstep(0., .55, vW.y); // contato com o chão
    gl_FragColor = vec4(col, 1.);
  }
`;

/** cor exclusiva de quem o humano controla; nada mais no jogo usa este amarelo com preto */
export const YOU = "#ffe100";
/** Contorno do controlado: a silhueta marca o estêncil e o corpo inchado pinta só a sobra em volta. */
const HALO_VERT = /* glsl */ `
  uniform int uId; uniform vec2 uPx;
  ${SKIN_VERTEX.replaceAll("gl_InstanceID", "uId")}
  void main() {
    vec4 info = texelFetch(uInfo, ivec2(uId, 0), 0);
    mat4 m = skinMat();
    vec4 p = projectionMatrix * viewMatrix * m * vec4(position, 1.);
    vec2 n = (projectionMatrix * viewMatrix * vec4(mat3(m) * normal, 0.)).xy;
    p.xy += normalize(n + 1e-5) * uPx * p.w;
    gl_Position = hidden(info) ? vec4(2., 2., 2., 1.) : p;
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
  /** linha 0: traços, estampa, número, visível; linhas 1 e 2: machucados e lado do olho roxo */
  private info = new Float32Array(TOTAL * 4 * 3);
  private hurt = new Float32Array(TOTAL * 6).fill(-1); // -1: ainda não desenhado
  private struck = new Uint8Array(PLAYERS);
  private blood = { value: 1 };
  private anim: CharacterAnimator[] = [];
  private shadows: THREE.Mesh[] = [];
  private digits: THREE.Texture;
  private geo = buildCharacterGeometry();
  private refs = Array.from({ length: OFFICIALS }, (_, i) => ({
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
    style: "boxe",
    health: 1,
    hurt: new Float32Array(6),
    struck: 0,
    carry: false,
    impact: 0.2,
    front: true,
    fall: 0,
    force: 0.5,
    tech: null,
    bout: false,
    hold: null,
    lead: false,
    progress: 0,
    escape: 0,
    holdT: 0,
    hands: new Float32Array(8),
    gesture: 0,
    gestureT: 0,
  };
  private force = new Float32Array(PLAYERS).fill(0.5);
  private techs: (TechniqueId | null)[] = new Array(PLAYERS).fill(null);
  /** os dois do duelo, para a base de guarda e as mãos */
  pair: [number, number] | null = null;
  private gesture = { kind: 0, t: 0, until: 0, face: 0 };
  private styles: FightStyle[] = [];
  private front: boolean[] = [];
  private fall: number[] = [];
  private last: number[] = [];
  private hold = new Float32Array(PLAYERS);
  private looks: number[] = [];
  /** ferido no começo da partida já entra com curativo */
  private wounded: boolean[] = [];

  private haloGeo = new THREE.InstancedBufferGeometry();
  private haloId = { value: 0 };
  private haloPx = { value: new THREE.Vector2() };
  private halos: THREE.Mesh[] = [];
  /** contorno em volta de um jogador, visível mesmo atrás de outros; null apaga. px = espessura. */
  halo(id: number | null, px: number, width: number, height: number) {
    for (const m of this.halos) m.visible = id !== null;
    if (id === null) return;
    this.haloId.value = id;
    this.haloPx.value.set((2 * px) / width, (2 * px) / height);
  }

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
      const medic = i >= PLAYERS + OFFICIALS;
      const shirt = medic ? "#f4f3fb" : ref ? refShirt : gk ? k.keeper : k.shirt,
        alt = medic ? "#7c3aed" : ref ? refTrim : gk ? k.keeperAlt : k.alt;
      put(i, SLOT.skin, skin);
      put(i, SLOT.shirt, shirt);
      put(i, SLOT.trim, alt);
      put(i, SLOT.shorts, medic ? "#7c3aed" : ref ? "#16182b" : gk ? k.keeperAlt : k.shorts);
      put(i, SLOT.socks, medic ? "#f4f3fb" : ref ? "#16182b" : gk ? k.keeper : k.socks);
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
      const gear = ref ? null : GEAR[def!.fight];
      put(i, SLOT.gear, gear ? gear[1] : "#ffffff");
      put(i, SLOT.bruise, mix(skin, "#3b0f63", 0.8));
      put(i, SLOT.bandage, "#f4efe4");
      if (!ref) {
        this.styles.push(def!.fight);
        this.front.push(true);
        this.fall.push(0);
        this.last.push(0);
        this.wounded.push(!!def!.injured);
      }
      const look = LOOKS[(family + (h % 3) * 3) % LOOKS.length];
      this.info.set(
        [ref ? FEATURE.ears : look | gear![0], ref || gk ? 0 : k.pattern, i < 22 ? i : 22, 1],
        i * 4,
      );
      this.info[(TOTAL * 2 + i) * 4 + 2] = h & 1 ? 1 : -1;
      if (medic) this.info[i * 4 + 3] = 0;
      this.looks.push(this.info[i * 4]);
      if (!ref) numbers.push(def!.number);
      this.anim.push(new CharacterAnimator((h % 1000) / 37 + i));
    }
    this.boneTex = tex(this.bones, TEX_W, TOTAL, THREE.FloatType);
    this.infoTex = tex(this.info, TOTAL, 3, THREE.FloatType);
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
        uBlood: this.blood,
      },
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    this.group.add(mesh);
    this.haloGeo.index = this.geo.index;
    for (const k of ["position", "normal", "aBone", "aMeta"])
      this.haloGeo.setAttribute(k, this.geo.getAttribute(k));
    this.haloGeo.instanceCount = 1;
    for (const rim of [false, true]) {
      const hm = new THREE.ShaderMaterial({
        vertexShader: HALO_VERT,
        fragmentShader: `uniform vec3 uC; void main(){ gl_FragColor = vec4(uC, 1.); }`,
        uniforms: {
          uBones: { value: this.boneTex },
          uInfo: { value: this.infoTex },
          uId: this.haloId,
          uPx: rim ? this.haloPx : { value: new THREE.Vector2() },
          uC: { value: new THREE.Color(YOU).convertLinearToSRGB() },
        },
        side: THREE.DoubleSide,
        colorWrite: rim,
        depthTest: false,
        depthWrite: false,
        stencilWrite: true,
        stencilRef: 7,
        stencilFunc: rim ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc,
        stencilZPass: THREE.ReplaceStencilOp,
      });
      const h = new THREE.Mesh(this.haloGeo, hm);
      h.frustumCulled = false;
      h.visible = false;
      h.renderOrder = rim ? 3.2 : 3.1;
      this.halos.push(h);
      this.group.add(h);
    }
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

  setBlood(on: boolean) {
    this.blood.value = on ? 1 : 0;
  }

  /** Onde o golpe pegou e com que força: muda a reação do corpo. */
  strikeAt(id: number, zone: BodyZone, force: number, by?: number) {
    const t = by === undefined ? null : this.techs[by];
    // olho e garganta têm reação própria: as mãos vão ao lugar atingido
    this.struck[id] = t === "dedo_no_olho" ? 7 : t === "golpe_garganta" ? 8 : ZONE_CODE[zone];
    this.force[id] = force;
    this.anim[id].kick(ZONE_CODE[zone], force, this.front[id]);
  }
  private levels = new Uint8Array(PLAYERS);
  /** força do golpe em campo: 1, 2 ou 3 escolhe qual das três técnicas da arte aparece. */
  level(id: number, v: number) {
    this.levels[id] = v - 1;
  }
  /** altura em que a técnica pega, para o clarão sair no lugar certo; null = pela parte atingida */
  contactY(id: number): number | undefined {
    const t = this.techs[id];
    return t ? CONTACT_Y[t] : undefined;
  }
  /** o golpe em curso, ou o último, joga o rival por cima? */
  throws(id: number) {
    const t = this.techs[id];
    return t !== null && FALL_OF[t] === 4;
  }
  /** humor de um jogador na cena do cartão: 5 reclama, 6 furioso; 0 apaga */
  private moods = new Uint8Array(PLAYERS);
  private moodT = new Float32Array(PLAYERS);
  mood(id: number, kind: number) {
    if (this.moods[id] === kind) return;
    this.moods[id] = kind;
    this.moodT[id] = 0;
  }
  /** árbitro à vista mesmo com o quadro fechado (cena do cartão) */
  official = false;
  /** os dois ajudantes entram de branco (maca) ou de preto (segurança) */
  private guards = false;
  staff(guards: boolean) {
    if (this.guards === guards) return;
    this.guards = guards;
    const pal = this.palTex.image.data as Uint8Array;
    for (let j = 0; j < MEDICS; j++) {
      const row = (PLAYERS + OFFICIALS + j) * (SLOT_COUNT + 1);
      for (const [slot, a, b] of [
        [SLOT.shirt, "#f4f3fb", "#11131d"],
        [SLOT.trim, "#7c3aed", "#e2e8f0"],
        [SLOT.shorts, "#7c3aed", "#11131d"],
        [SLOT.socks, "#f4f3fb", "#11131d"],
      ] as const)
        pal.set(rgb(guards ? b : a), (row + slot) * 4);
    }
    this.palTex.needsUpdate = true;
  }
  /** Gesto do árbitro: 1 advertir, 2 cartão, 3 separar, 4 finge que não vê. */
  signal(kind: number, seconds: number, x: number, z: number, soft = false) {
    // o cartão tem precedência sobre o gesto de separar
    if (soft && this.gesture.kind === 2) return;
    const r = this.refs[0];
    this.gesture = { kind, t: 0, until: seconds, face: Math.atan2(z - r.z, x - r.x) };
  }
  /** mão do árbitro que segura o cartão, no mundo; null se não há cartão */
  card(out: { x: number; y: number; z: number }): boolean {
    if (this.gesture.kind !== 2 || this.gesture.t < 0.1) return false;
    this.point(PLAYERS, BONE.foreR, 0.0, 0.74, 0.255, out);
    return true;
  }
  /** ponto do corpo em repouso levado para onde o osso está */
  private point(
    i: number,
    bone: number,
    x: number,
    y: number,
    z: number,
    out: { x: number; y: number; z: number },
  ) {
    const m = this.bones,
      o = i * TEX_W * 4 + bone * 12;
    out.x = m[o] * x + m[o + 1] * y + m[o + 2] * z + m[o + 3];
    out.y = m[o + 4] * x + m[o + 5] * y + m[o + 6] * z + m[o + 7];
    out.z = m[o + 8] * x + m[o + 9] * y + m[o + 10] * z + m[o + 11];
  }
  private spot = { x: 0, y: 0, z: 0 };
  /** Leva as duas mãos aos pontos do corpo do rival (pose do quadro anterior). */
  private grip(
    i: number,
    foe: number,
    left: string | null,
    right: string | null,
    w: number,
    same: boolean,
  ) {
    const h = this.input.hands;
    for (const s of [0, 1]) {
      const g = s ? right : left,
        q = GRIP[g ?? ""];
      if (!q) continue;
      // de frente, a minha esquerda é a direita dele
      const side = (s ? 1 : -1) * (same ? 1 : -1);
      this.point(foe, q[0], q[1], q[2], q[3] * side, this.spot);
      h[s * 4] = this.spot.x;
      h[s * 4 + 1] = this.spot.y;
      h[s * 4 + 2] = this.spot.z;
      h[s * 4 + 3] = w;
    }
  }

  /** Machucado aparece aos poucos; no replay volta ao que era na hora. */
  private wound(view: Float32Array, i: number, dt: number) {
    const k = i * P_STRIDE + WOUND_AT,
      o = i * 6,
      c = this.input.hurt;
    for (let j = 0; j < 6; j++) {
      const t = view[k + j],
        v = this.hurt[o + j];
      c[j] = this.hurt[o + j] = v < 0 || t < v || dt > 0.2 ? t : Math.min(t, v + dt * 0.7);
    }
    const a = (TOTAL + i) * 4,
      b = (TOTAL * 2 + i) * 4;
    this.info[a] = c[0];
    this.info[a + 1] = c[1];
    this.info[a + 2] = c[2];
    this.info[a + 3] = c[3];
    this.info[b] = c[4];
    this.info[b + 1] = c[5];
  }

  /** Micro-pausa: congela a pose de quem bateu e de quem levou. */
  freeze(id: number, seconds: number) {
    this.hold[id] = Math.max(this.hold[id], seconds);
  }

  /** De que lado veio o golpe e como ele derruba. */
  private blame(view: Float32Array, i: number) {
    const k = i * P_STRIDE,
      foe = i < 11 ? 11 : 0;
    let best = -1,
      score = 1e9;
    for (let j = foe; j < foe + 11; j++) {
      const q = j * P_STRIDE,
        a = view[q + 6],
        d = Math.hypot(view[q] - view[k], view[q + 2] - view[k + 2]);
      const hitting = a === ACT.strike || a === ACT.heavy || a === ACT.special;
      const v = d - (hitting ? 6 : 0);
      if (v < score) {
        score = v;
        best = j;
      }
    }
    if (best < 0) return;
    const q = best * P_STRIDE,
      f = view[k + 3];
    this.front[i] =
      Math.cos(f) * (view[q] - view[k]) + Math.sin(f) * (view[q + 2] - view[k + 2]) >= 0;
    const t = this.techs[best];
    this.fall[i] = (t && FALL_OF[t]) ?? 0;
  }

  /** Quem fica entre a câmera e os lutadores some do quadro; os dois nunca somem. */
  clear: {
    cx: number;
    cz: number;
    x: number;
    z: number;
    keep: [number, number];
    wide: number;
  } | null = null;

  /** view = fotografia interpolada. Também grava posição x,z,altura de cada um em `spots` para as manchas de contato. */
  update(
    view: Float32Array,
    dt: number,
    now: number,
    spots: Float32Array,
    medics: readonly Medic[] | null = null,
    grapple: Grapple | null = null,
    referee: RefereeState | null = null,
  ) {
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
      if (this.clear && !this.clear.keep.includes(i)) {
        const q = this.clear,
          dx = q.cx - q.x,
          dz = q.cz - q.z,
          l = Math.hypot(dx, dz) || 1,
          along = ((c.x - q.x) * dx + (c.z - q.z) * dz) / l,
          off = Math.abs((c.x - q.x) * dz - (c.z - q.z) * dx) / l;
        if (along > (this.clear.wide > 3 ? -1.5 : 0.4) && off < this.clear.wide + along * 0.4)
          this.info[i * 4 + 3] = 0;
      }
      c.style = this.styles[i];
      c.health = view[k + 13];
      let kind =
        c.action === ACT.strike
          ? 0
          : c.action === ACT.heavy
            ? 1
            : c.action === ACT.special
              ? 2
              : -1;
      c.tech = null;
      if (kind >= 0) {
        // em campo a ação é sempre "strike" e a força vem do evento; no duelo a ação já diz qual é
        if (c.dur > 0 && i < PLAYERS) kind = this.levels[i];
        const te = TECHNIQUES[c.style][kind as 0 | 1 | 2];
        c.tech = this.techs[i] = te.id;
        // sem duração = golpe de duelo, com os tempos da técnica
        if (c.dur > 0)
          c.impact = FIGHT_STYLES[c.style].windup * STRIKE_LEVELS[(kind + 1) as 1 | 2 | 3].windup;
        else {
          c.impact = te.windup;
          c.dur = te.dur;
        }
      }
      const pair = this.pair,
        foe = pair && (pair[0] === i ? pair[1] : pair[1] === i ? pair[0] : -1);
      c.bout = foe !== null && foe >= 0;
      c.force = i < PLAYERS ? this.force[i] : 0;
      const g = grapple?.now;
      c.hold = g && g.kind && (i === g.lead || i === g.held) ? g.kind : null;
      c.hands.fill(0);
      if (c.hold && g && foe !== null) {
        c.lead = i === g.lead;
        c.progress = g.progress;
        c.escape = g.escape;
        c.holdT = g.t;
        const q = HOLD_GRIP[c.hold],
          w = Math.min(1, g.t / 0.2) * 0.92;
        if (c.hold === "choke") {
          if (c.lead) this.grip(i, foe, "n", "g", w, true);
          else {
            // tenta arrancar o braço que aperta
            const tired = Math.max(0, 1 - Math.max(0, g.progress - 0.55) / 0.35);
            this.grip(i, i, "g", "g", w * tired, true);
          }
        } else if (c.lead && c.hold === "ground") this.grip(i, foe, "o", null, w, false);
        else this.grip(i, foe, q[c.lead ? 0 : 1], q[c.lead ? 0 : 1], w, false);
      } else if (c.bout && c.tech && foe !== null) {
        // no contato a mão encontra o corpo do rival
        const q = HANDS[c.tech],
          u = c.time < c.impact ? c.time / c.impact : 1 + (c.time - c.impact) / (c.dur - c.impact),
          w = Math.max(0, u < 1 ? 1 - (1 - u) * 5 : 1 - (u - 1) * 3.2);
        if (q && w > 0) this.grip(i, foe, q[0], q[1], w * 0.9, false);
      }
      if (c.action !== this.last[i]) {
        const falling = c.action === ACT.down || c.action === ACT.ko,
          was = this.last[i] === ACT.down;
        if (c.action === ACT.hit || (falling && !was)) this.blame(view, i);
        this.last[i] = c.action;
      }
      c.front = this.front[i];
      c.fall = this.fall[i];
      this.wound(view, i, dt);
      c.struck = this.struck[i];
      const right = this.info[(TOTAL * 2 + i) * 4 + 2] > 0,
        face = c.hurt[0];
      this.info[i * 4] =
        this.looks[i] |
        (this.wounded[i] ? FEATURE.bandage : 0) |
        ((right && face > 0.3) || face > 0.68 ? FEATURE.blackEye : 0) |
        ((!right && face > 0.3) || face > 0.68 ? FEATURE.blackEyeL : 0);
      const held2 = this.hold[i] > 0;
      this.hold[i] = Math.max(0, this.hold[i] - dt);
      if (held2 && dt < 0.05) {
        spots[i * 3] = c.x;
        spots[i * 3 + 1] = c.z;
        spots[i * 3 + 2] = c.y;
        continue;
      }
      if (this.moods[i]) {
        c.gesture = this.moods[i];
        c.gestureT = this.moodT[i] += dt;
      }
      this.anim[i].update(c, dt, now, this.bones, i * TEX_W * 4);
      c.gesture = 0;
      spots[i * 3] = c.x;
      spots[i * 3 + 1] = c.z;
      spots[i * 3 + 2] = view[k + 12] > 0.5 ? c.y : 99;
    }
    this.referees(view, dt, referee);
    c.hands.fill(0);
    c.hold = null;
    c.tech = null;
    c.bout = false;
    c.keeper = false;
    c.hurt.fill(0);
    c.struck = 0;
    c.health = 1;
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
      const e = this.gesture,
        on = j === 0 && e.kind > 0;
      if (on) {
        e.t += dt;
        if (e.t > e.until) e.kind = 0;
        else if (e.kind !== 4) c.facing = e.face;
      }
      c.gesture = on ? e.kind : 0;
      c.gestureT = e.t;
      // a cabeça acompanha o olhar do árbitro, não a bola
      if (j === 0 && referee) {
        c.ballX = r.x + Math.cos(referee.facing) * 12;
        c.ballZ = r.z + Math.sin(referee.facing) * 12;
      }
      this.anim[i].update(c, dt, now, this.bones, i * TEX_W * 4);
      spots[i * 3] = r.x;
      spots[i * 3 + 1] = r.z;
      spots[i * 3 + 2] = 0;
      c.gesture = 0;
      c.ballX = view[B_OFFSET];
      c.ballZ = view[B_OFFSET + 2];
    });
    for (let j = 0; j < OFFICIALS; j++)
      this.info[(PLAYERS + j) * 4 + 3] = this.clear && !(this.official && j === 0) ? 0 : 1;
    for (let j = 0; j < MEDICS; j++) {
      const i = PLAYERS + OFFICIALS + j,
        m = medics?.[j];
      this.info[i * 4 + 3] = m ? 1 : 0;
      spots[i * 3 + 2] = m ? 0 : 99;
      if (!m) continue;
      c.x = m.x;
      c.z = m.z;
      c.facing = m.f;
      c.vx = m.vx;
      c.vz = m.vz;
      c.carry = !this.guards;
      c.gesture = this.guards && m.hold ? 8 : 0;
      c.gestureT = 1;
      this.anim[i].update(c, dt, now, this.bones, i * TEX_W * 4);
      c.carry = false;
      c.gesture = 0;
      spots[i * 3] = m.x;
      spots[i * 3 + 1] = m.z;
    }
    this.boneTex.needsUpdate = true;
    this.infoTex.needsUpdate = true;
  }

  /** Árbitro acompanha na diagonal; assistentes na linha do penúltimo defensor. O árbitro vem da simulação quando ela o tem. */
  private referees(view: Float32Array, dt: number, sim: RefereeState | null) {
    if (dt <= 0) return;
    const bx = view[B_OFFSET],
      bz = view[B_OFFSET + 2];
    this.refs.forEach((r, j) => {
      if (j === 0 && sim) {
        // o árbitro é da simulação; aqui só se alisa entre um passo e outro
        const far = Math.hypot(sim.pos.x - r.x, sim.pos.z - r.z) > 6,
          k = far ? 1 : 1 - Math.exp(-dt / 0.07);
        r.x += (sim.pos.x - r.x) * k;
        r.z += (sim.pos.z - r.z) * k;
        r.vx = sim.vel.x;
        r.vz = sim.vel.z;
        r.f = sim.facing;
        return;
      }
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
        tx = s * Math.max(0, Math.min(51, Math.max(xs[1], bx * s)));
        // sai da frente de quem cobra lateral ou escanteio
        const d = tx - bx;
        if (Math.abs(bz) > 31 && bz * s > 0 && Math.abs(d) < 4)
          tx = Math.abs(bx) > 46 ? s * 46.5 : bx + (d < 0 || bx * s > 40 ? -4 : 4);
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
    this.haloGeo.dispose();
    [this.boneTex, this.infoTex, this.palTex, this.digits].forEach((t) => t.dispose());
    this.group.children.forEach((m) => ((m as THREE.Mesh).material as THREE.Material).dispose());
  }
}
