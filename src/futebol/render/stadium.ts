// Estádio noturno: arquibancada em anel com torcida por shader, placas de LED, cobertura, refletores e céu.
import * as THREE from "three";
import type { TeamDef } from "../sim/types.ts";
import type { Kit } from "./kits.ts";

interface PathPoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
  s: number;
}

/** Retângulo arredondado em volta do campo; normal para fora. */
function ringPath(): PathPoint[] {
  const hx = 59.5,
    hz = 40.5,
    r = 15,
    out: PathPoint[] = [];
  const add = (x: number, z: number, nx: number, nz: number) => {
    const p = out[out.length - 1];
    out.push({ x, z, nx, nz, s: p ? p.s + Math.hypot(x - p.x, z - p.z) : 0 });
  };
  const corner = (cx: number, cz: number, a0: number) => {
    for (let i = 0; i <= 8; i++) {
      const a = a0 + (i / 8) * (Math.PI / 2);
      add(cx + Math.cos(a) * r, cz + Math.sin(a) * r, Math.cos(a), Math.sin(a));
    }
  };
  corner(hx - r, hz - r, 0);
  corner(-hx + r, hz - r, Math.PI / 2);
  corner(-hx + r, -hz + r, Math.PI);
  corner(hx - r, -hz + r, Math.PI * 1.5);
  const f = out[0];
  add(f.x, f.z, f.nx, f.nz);
  return out;
}

function sweep(path: PathPoint[], profile: [number, number][]) {
  const pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [];
  let v = 0;
  for (let j = 0; j < profile.length - 1; j++) {
    const [o0, h0] = profile[j],
      [o1, h1] = profile[j + 1],
      len = Math.hypot(o1 - o0, h1 - h0),
      base = pos.length / 3;
    for (const p of path)
      for (const [o, h, w] of [
        [o0, h0, v],
        [o1, h1, v + len],
      ]) {
        pos.push(p.x + p.nx * o, h, p.z + p.nz * o);
        uv.push(p.s, w);
      }
    for (let i = 0; i < path.length - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    v += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const TINT = `vec3 tint(float x){ return mix(vec3(.55,.2,1.), vec3(.12,.42,1.), smoothstep(-38., 38., x)); }`;

/** Marcas só do próprio jogo. */
function adsCanvas(teams: readonly [TeamDef, TeamDef], logo?: HTMLImageElement) {
  const cv = document.createElement("canvas");
  cv.width = 2048;
  cv.height = 128;
  const g = cv.getContext("2d")!;
  const items: [string, string, string, string][] = [
    ["MONSTER CLUB FC", "#3b0f7a", "#12062e", "#ffffff"],
    ["ARENA PVP", "#0b2a6b", "#071233", "#7dd3fc"],
    [teams[0].name.toUpperCase(), "#1a0b3d", "#0a0620", "#e9d5ff"],
    ["COPA DOS MONSTROS", "#4a1d06", "#1a0a05", "#fdba74"],
    ["MONSTER CLUB FC", "#0a2c5e", "#06122b", "#ffffff"],
    [teams[1].name.toUpperCase(), "#0a1c44", "#060c22", "#bae6fd"],
  ];
  const w = 2048 / items.length;
  items.forEach(([t, a, b, c], i) => {
    const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, a);
    gr.addColorStop(1, b);
    g.fillStyle = gr;
    g.fillRect(i * w, 0, w, 128);
    g.fillStyle = c;
    g.globalAlpha = 0.9;
    g.fillRect(i * w, 118, w, 6);
    g.globalAlpha = 1;
    const useLogo = logo && t === "MONSTER CLUB FC";
    let x = i * w + w / 2,
      max = w - 36;
    if (useLogo) {
      const lh = 104,
        lw = Math.min(110, (logo.width / logo.height) * lh);
      g.drawImage(logo, i * w + 14, 8, lw, lh);
      x += lw / 2;
      max -= lw;
    }
    g.font = "italic 900 54px 'Arial Black', Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(t, x, 62, max);
  });
  return cv;
}

export function createStadium(teams: readonly [TeamDef, TeamDef], kits: readonly [Kit, Kit]) {
  const group = new THREE.Group(),
    path = ringPath(),
    trash: { dispose(): void }[] = [];
  const time = { value: 0 },
    excite = { value: 0 },
    detail = { value: 1 },
    fury = { value: 0 };
  /** 1 = câmera de transmissão: some com a arquibancada do lado dela, que taparia a visão. */
  const cutNear = { value: 1 };
  const CUT = `uniform float uCut; vec3 cutNear(vec3 q){ if (uCut > .5 && q.z > 41.) q.y = -40.; return q; }`;
  const colors = {
    uA: { value: new THREE.Color(kits[0].shirt) },
    uB: { value: new THREE.Color(kits[1].shirt) },
  };
  const add = (g: THREE.BufferGeometry, m: THREE.Material, order = 0) => {
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = order;
    o.matrixAutoUpdate = false;
    group.add(o);
    trash.push(g, m);
    return o;
  };

  // --- Torcida: cada célula é um monstrinho, desenhado e animado no próprio shader ---
  const crowdMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uT: time, uX: excite, uUp: fury, uDetail: detail, uCut: cutNear, ...colors },
    vertexShader: `${CUT} varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(cutNear(position),1.); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vW; uniform float uT, uX, uUp, uDetail; uniform vec3 uA, uB; ${TINT}
      float h1(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main(){
        vec2 g = vUv / vec2(.62, .88);
        float row = floor(g.y); g.x += mod(row, 2.) * .5;
        vec2 id = vec2(floor(g.x), row); vec2 p = fract(g);
        float r = h1(id), r2 = h1(id + 71.3);
        float aisle = step(abs(fract(vUv.x / 15.) - .5), .035);
        // pula: ritmo próprio, mais alto quando a torcida se empolga
        float hop = abs(sin(uT * (2.2 + r * 2.5 + uX * 4.) + r2 * 6.28)) * (.04 + .26 * uX * step(.25, r2));
        vec2 q = vec2((p.x - .5 + (r2 - .5) * .26) * .74, p.y - hop + (r - .5) * .12) * (.94 + .2 * r);
        vec2 fw = fwidth(vUv / vec2(.62, .88)); float far = smoothstep(.16, .42, max(fw.x, fw.y));
        float aa = max(fw.y, .03);
        float here = step(.07, fract(r2 * 13.7));
        float head = here * smoothstep(.13 + aa, .13 - aa * .3, length((q - vec2(0., .56)) * vec2(1., .95)));
        float body = here * smoothstep(.235 + aa, .235 - aa * .3, length((q - vec2(0., .16)) * vec2(1., .72)));
        // expulsão: todo mundo de pé, braços para o alto sacudindo
        float wave = uUp * .06 * sin(uT * 11. + r * 6.28);
        float arms = max(uX * step(.4, r), uUp * here) * smoothstep(.05 + .02 * uUp + aa, .05, abs(abs(q.x + wave) - .24)) * step(.3, q.y) * step(q.y, .85 + .15 * uUp);
        // setores: mandante à esquerda, visitante à direita, neutros misturados
        float side = smoothstep(-22., 22., vW.x + (r - .5) * 30.);
        vec3 fan = mix(uA, uB, step(.5, side));
        vec3 cloth = r2 < .52 ? fan : mix(vec3(.16,.15,.3), vec3(.78,.76,.9), r * r);
        vec3 skin = mix(vec3(.42,.3,.5), vec3(.36,.62,.56), step(.5, fract(r * 7.)));
        float shade = .2 + .55 * r2 * r2 + .12 * q.y;
        vec3 c = vec3(.028,.026,.07) + .025 * step(.86, p.y);
        c = mix(c, cloth * shade * .75, max(body, arms)); c = mix(c, skin * (shade + .12) * 1.25, head);
        vec3 avg = mix(vec3(.04,.036,.09), mix(uA, uB, side) * .1 + .045, .75) * (.8 + .5 * r);
        c = mix(c, avg, far);
        c = mix(c, vec3(.075,.075,.16) * (.7 + .5 * step(.5, p.y)), aisle);
        // luz: violeta de um lado, azul do outro, e escurece para cima
        float up = clamp((vW.y - 1.) / 30., 0., 1.);
        c = c * mix(1.05, .42, up) + tint(vW.x) * (.03 + .05 * (1. - up));
        // flashes de câmera e celulares
        float tw = step(.985, h1(id + floor(uT * 7. + r * 9.) * 1.7)) * step(.90 - uX * .3, r2) ;
        float phone = step(.975, r) * (.5 + .5 * sin(uT * 1.5 + r2 * 40.));
        float dotp = smoothstep(.13, .02, length(q - vec2(.12, .5)));
        c += vec3(.95,.95,1.) * dotp * (tw * 1.2 + phone * .7) * (1. - aisle);
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  add(
    sweep(path, [
      [0.6, 1.25],
      [17, 11],
    ]),
    crowdMat,
  );
  add(
    sweep(path, [
      [18.5, 14.2],
      [36, 29],
    ]),
    crowdMat,
  );

  // --- Paredes, laje, cobertura ---
  const wallMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uCut: cutNear },
    vertexShader: `${CUT} varying vec3 w; varying vec2 vUv; void main(){ w = position; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(cutNear(position),1.); }`,
    fragmentShader: `varying vec3 w; varying vec2 vUv; ${TINT} void main(){ float rib = smoothstep(.46,.5,abs(fract(vUv.x / 6.) - .5)); vec3 c = vec3(.03,.03,.075) + tint(w.x) * (.03 + .06 * rib); gl_FragColor = vec4(c,1.); }`,
  });
  add(
    sweep(path, [
      [0, 0],
      [0, 0.35],
    ]),
    wallMat,
  );
  add(
    sweep(path, [
      [17, 11],
      [17, 11.6],
    ]),
    wallMat,
  );
  add(
    sweep(path, [
      [17, 12.9],
      [18.5, 14.2],
    ]),
    wallMat,
  );
  add(
    sweep(path, [
      [36, 29],
      [37, 40],
      [15, 43],
      [15, 41.6],
    ]),
    wallMat,
  );

  // --- Fitas de LED ---
  const texLoad = new THREE.CanvasTexture(adsCanvas(teams));
  texLoad.wrapS = THREE.RepeatWrapping;
  texLoad.anisotropy = 8;
  texLoad.colorSpace = THREE.NoColorSpace;
  trash.push(texLoad);
  const logo = new Image();
  let alive = true;
  logo.onload = () => {
    if (alive) {
      texLoad.image = adsCanvas(teams, logo);
      texLoad.needsUpdate = true;
    }
  };
  logo.src = "/assets/monster-club-logo.webp";
  const led = (len: number, h: number, speed: number, gain: number, ring = false) =>
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uMap: { value: texLoad },
        uT: time,
        uX: excite,
        uCut: ring ? cutNear : { value: 0 },
      },
      vertexShader: `${CUT} varying vec2 vUv; varying float x; void main(){ vUv = uv; x = position.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(cutNear(position),1.); }`,
      fragmentShader: `uniform sampler2D uMap; uniform float uT, uX; varying vec2 vUv; varying float x; ${TINT}
      void main(){ vec2 u = vec2(vUv.x / ${f(len)} + uT * ${f(Math.abs(speed))}, vUv.y / ${f(h)}); vec3 c = texture2D(uMap, u).rgb * ${f(gain)} + tint(x) * .1;
      c += tint(x) * uX * (.5 + .5 * sin(vUv.x * .8 - uT * 14.)) * .7; gl_FragColor = vec4(c, 1.); }`,
    });
  add(
    sweep(path, [
      [0, 0.35],
      [0, 1.25],
    ]),
    led(54, 0.9, 0.004, 0.8, true),
  );
  add(
    sweep(path, [
      [17, 11.6],
      [17, 12.9],
    ]),
    led(78, 1.3, 0.006, 0.6, true),
  );

  // --- Placas em volta do campo (lado de lá e atrás dos gols) ---
  const board = (pts: [number, number][], y: number) => {
    const pos: number[] = [],
      uv: number[] = [],
      idx: number[] = [];
    let s = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i],
        [x1, z1] = pts[i + 1],
        l = Math.hypot(x1 - x0, z1 - z0),
        b = pos.length / 3;
      pos.push(x0, 0.02, z0, x1, 0.02, z1, x0, y, z0, x1, y, z1);
      uv.push(s, 0, s + l, 0, s, y, s + l, y);
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      s += l;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };
  const adsMat = led(57, 0.95, 0.006, 1.15);
  add(
    board(
      [
        [-56.6, 36],
        [-56.6, -30],
        [-50, -37.6],
        [50, -37.6],
        [56.6, -30],
        [56.6, 36],
      ],
      0.95,
    ),
    adsMat,
  );

  // --- Bandeiras na torcida ---
  const N = 54,
    fg = new THREE.PlaneGeometry(2.0, 1.25, 6, 1).translate(1.0, 1.7, 0);
  const flags = new THREE.InstancedMesh(
    fg,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uT: time, uX: excite, uCut: cutNear },
      vertexShader: `${CUT} uniform float uT, uX; varying vec3 c; varying float s; varying vec2 vUv; void main(){ vUv = uv; float o = float(gl_InstanceID) * 1.7; vec3 q = position;
      s = sin(q.x * 2.6 - uT * 6. + o); q.z += s * .16 * q.x; float a = sin(uT * (1.6 + uX * 2.) + o) * (.25 + uX * .4); q.xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.xy;
      c = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * vec4(cutNear((instanceMatrix * vec4(q,1.)).xyz), 1.); }`,
      fragmentShader: `varying vec3 c; varying float s; varying vec2 vUv; void main(){ vec3 k = mix(c, vec3(.95), step(abs(vUv.y - .5), .1)); gl_FragColor = vec4(k * (.38 + .12 * s), 1.); }`,
    }),
    N,
  );
  const m4 = new THREE.Matrix4(),
    q4 = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < N; i++) {
    const p = path[Math.floor(((i * 0.618) % 1) * (path.length - 1))],
      n = path[Math.min(path.length - 1, path.indexOf(p) + 1)],
      t = (i * 0.37) % 1;
    const o = 2.5 + ((i * 5.3) % 13),
      x = p.x + (n.x - p.x) * t + p.nx * o,
      z = p.z + (n.z - p.z) * t + p.nz * o;
    m4.compose(
      new THREE.Vector3(x, 1.25 + (o - 0.6) * 0.595, z),
      q4.setFromAxisAngle(up, Math.atan2(-p.nx, -p.nz)),
      new THREE.Vector3(1, 1, 1),
    );
    flags.setMatrixAt(i, m4);
    flags.setColorAt(
      i,
      new THREE.Color(i % 5 === 0 ? "#8b5cf6" : x < 0 ? kits[0].shirt : kits[1].shirt),
    );
  }
  flags.frustumCulled = false;
  group.add(flags);
  trash.push(fg, flags.material as THREE.Material, flags);

  // --- Refletores na borda da cobertura: painéis e brilho ---
  const lampPos: THREE.Vector3[] = [],
    lampN: THREE.Vector3[] = [];
  for (const [x, z] of [
    [-34, -1],
    [-12, -1],
    [12, -1],
    [34, -1],
    [-34, 1],
    [-12, 1],
    [12, 1],
    [34, 1],
  ]) {
    lampPos.push(new THREE.Vector3(x, 40.8, z * 55));
    lampN.push(new THREE.Vector3(-x * 0.3, -34, -z * 48).normalize());
  }
  for (const x of [-1, 1])
    for (const z of [-16, 16]) {
      lampPos.push(new THREE.Vector3(x * 74, 40.8, z));
      lampN.push(new THREE.Vector3(-x * 60, -34, -z * 0.5).normalize());
    }
  const panelGeo = new THREE.PlaneGeometry(9, 2.6),
    panels = new THREE.InstancedMesh(
      panelGeo,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        vertexShader: `varying vec2 u; varying float x; void main(){ u = uv; vec4 w = instanceMatrix * vec4(position,1.); x = w.x; gl_Position = projectionMatrix * modelViewMatrix * w; }`,
        fragmentShader: `varying vec2 u; varying float x; ${TINT} void main(){ vec2 p = fract(u * vec2(8., 2.)) - .5; float d = smoothstep(.46, .2, length(p)); gl_FragColor = vec4(mix(vec3(.03,.03,.08), mix(tint(x), vec3(1.), .78), d), 1.); }`,
      }),
      lampPos.length,
    );
  const glowGeo = new THREE.PlaneGeometry(1, 1),
    glow = new THREE.InstancedMesh(
      glowGeo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec2 u; varying float x; void main(){ u = uv * 2. - 1.; vec4 c = instanceMatrix * vec4(0.,0.,0.,1.); x = c.x; vec4 v = modelViewMatrix * c; v.xy += position.xy * vec2(34., 24.); gl_Position = projectionMatrix * v; }`,
        fragmentShader: `varying vec2 u; varying float x; ${TINT} void main(){ float k = max(0., 1. - length(u)); gl_FragColor = vec4(tint(x) * k * k * .75 + vec3(.5) * pow(k, 7.), 1.); }`,
      }),
      lampPos.length,
    );
  lampPos.forEach((p, i) => {
    q4.setFromRotationMatrix(new THREE.Matrix4().lookAt(lampN[i], new THREE.Vector3(), up));
    panels.setMatrixAt(i, m4.compose(p, q4, new THREE.Vector3(1, 1, 1)));
    glow.setMatrixAt(i, m4.makeTranslation(p.x, p.y, p.z));
  });
  panels.frustumCulled = glow.frustumCulled = false;
  glow.renderOrder = 6;
  group.add(panels, glow);
  trash.push(
    panelGeo,
    glowGeo,
    panels.material as THREE.Material,
    glow.material as THREE.Material,
    panels,
    glow,
  );

  // --- Céu ---
  add(
    new THREE.SphereGeometry(290, 24, 14),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: `varying vec3 d; ${TINT}
      float n(vec3 p){ return sin(p.x * 3.1 + sin(p.y * 5.3 + p.z * 2.1)) * sin(p.z * 4.3 + sin(p.x * 3.7 - p.y * 4.1)) ; }
      void main(){ vec3 q = normalize(d); float c = .5 + .3 * n(q * 1.6) + .2 * n(q * 3.7 + 2.); vec3 k = vec3(.012,.01,.04) + tint(q.x * 90.) * (.05 + .3 * c * c) * smoothstep(1., .05, q.y); gl_FragColor = vec4(k, 1.); }`,
    }),
    10,
  );

  return {
    group,
    /** level 0..1: empolgação da torcida. */
    /** 0..1: torcida revoltada, de pé e com os braços para cima */
    rage(v: number) {
      fury.value = v;
    },
    update(now: number, level: number, broadcast: boolean) {
      time.value = now;
      excite.value = level;
      cutNear.value = broadcast ? 1 : 0;
    },
    dispose() {
      alive = false;
      logo.onload = null;
      trash.forEach((t) => t.dispose());
    },
  };
}
const f = (n: number) => n.toFixed(4);
