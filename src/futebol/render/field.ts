// Gramado, gols com rede viva, bandeirinhas, bola, manchas de contato e marcadores.
import * as THREE from "three";
import { BALL, GOAL, PITCH } from "../sim/constants.ts";
import { REFEREES } from "./players.ts";
import { PLAYERS } from "./snapshot.ts";

const f = (n: number) => n.toFixed(4);

function noiseTexture() {
  const n = 256,
    d = new Uint8Array(n * n * 4);
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const g = new Float32Array(n * n);
  // riscos verticais curtos: lê como folha de grama
  for (let i = 0; i < 26000; i++) {
    const x = (rnd() * n) | 0,
      y = (rnd() * n) | 0,
      l = 3 + ((rnd() * 7) | 0),
      v = rnd() - 0.5;
    for (let k = 0; k < l; k++) g[((y + k) % n) * n + x] += v * (1 - k / l);
  }
  for (let i = 0; i < n * n; i++) {
    const v = Math.max(0, Math.min(255, 128 + g[i] * 95));
    d.set([v, v, v, 255], i * 4);
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export function createPitch() {
  const tex = noiseTexture();
  const geo = new THREE.PlaneGeometry(150, 112).rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uNoise: { value: tex } },
    vertexShader: `varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: /* glsl */ `
      varying vec2 p; uniform sampler2D uNoise;
      const vec2 H = vec2(${f(PITCH.halfLength)}, ${f(PITCH.halfWidth)});
      float cov(float d, float w) { return clamp((.06 - abs(d)) / w + .5, 0., 1.) * min(1., .12 / w + .25); }
      void main() {
        vec2 a = abs(p), w = max(fwidth(p), vec2(1e-4));
        float wr = max(w.x, w.y);
        float n1 = texture2D(uNoise, p * .31).r - .5, n2 = texture2D(uNoise, p.yx * .043).r - .5;
        // faixas do corte
        float sx = p.x / 5.25; float e = clamp(w.x / 5.25, .004, .5);
        float tri = abs(fract(sx * .5) - .5) * 2.; // 0..1..0
        float band = smoothstep(.5 - e - .015, .5 + e + .015, tri);
        float sz = abs(fract(p.y / 13.6 + .25) - .5) * 2.;
        float band2 = smoothstep(.47, .53, sz);
        vec3 g = mix(vec3(.085, .255, .085), vec3(.15, .375, .11), band * .8 + band2 * .2);
        g *= 1. + n1 * .55 + n2 * .5;
        // fora do campo: grama mais escura e depois piso
        float outside = max(a.x - H.x - 3.4, a.y - H.y - 2.9);
        float apron = smoothstep(-.1, .1, outside);
        g *= mix(1., .82, smoothstep(0., .6, max(a.x - H.x, a.y - H.y)));
        g = mix(g, vec3(.055, .06, .125) * (1. + n2 * .4), apron);
        // linhas oficiais
        float L = 0.;
        bool in_ = a.x < H.x + .06 && a.y < H.y + .06;
        if (in_) {
          L = max(cov(a.x - H.x + .06, w.x), cov(a.y - H.y + .06, w.y));
          L = max(L, cov(p.x, w.x));
          float r = length(p); L = max(L, cov(r - ${f(PITCH.circle)}, wr)); L = max(L, clamp((.16 - r) / wr + .5, 0., 1.));
          float dx = H.x - a.x; // distância à linha de fundo
          if (dx < ${f(PITCH.boxDepth + 0.1)} && a.y < ${f(PITCH.boxHalfWidth + 0.1)}) {
            L = max(L, cov(dx - ${f(PITCH.boxDepth - 0.06)}, w.x)); L = max(L, cov(a.y - ${f(PITCH.boxHalfWidth - 0.06)}, w.y));
            if (dx < ${f(PITCH.smallBoxDepth + 0.1)} && a.y < ${f(PITCH.smallBoxHalfWidth + 0.1)}) {
              L = max(L, cov(dx - ${f(PITCH.smallBoxDepth - 0.06)}, w.x)); L = max(L, cov(a.y - ${f(PITCH.smallBoxHalfWidth - 0.06)}, w.y));
            }
          }
          vec2 ps = vec2(dx - ${f(PITCH.penaltySpot)}, a.y); float rp = length(ps);
          L = max(L, clamp((.14 - rp) / wr + .5, 0., 1.));
          if (dx > ${f(PITCH.boxDepth)}) L = max(L, cov(rp - ${f(PITCH.circle)}, wr));
          L = max(L, cov(length(H - a) - 1., wr));
        }
        g = mix(g, vec3(.93, .97, .95) * (1. + n1 * .35), L * .9);
        // piscina de luz dos refletores e reflexos violeta/azul nas bordas
        vec2 q = p / vec2(66., 48.); float d2 = dot(q, q);
        g *= 1.28 - .62 * d2;
        float edge = smoothstep(.35, 1.15, d2);
        g += mix(vec3(.10, .015, .18), vec3(.005, .055, .20), smoothstep(-30., 30., p.x)) * (edge * (1. - .6 * apron) + .12);
        gl_FragColor = vec4(g, 1.);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

function merge(parts: { geo: THREE.BufferGeometry; color: number }[]) {
  const pos: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  for (const { geo, color } of parts) {
    const base = pos.length / 3,
      p = geo.getAttribute("position"),
      n = geo.getAttribute("normal"),
      c = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      const l = 0.72 + 0.28 * Math.max(-0.4, n.getY(i) * 0.6 + n.getZ(i) * 0.5 + n.getX(i) * 0.2);
      col.push(c.r * l, c.g * l, c.b * l);
    }
    const ix = geo.index!;
    for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
    geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  return out;
}

/** Traves, redes e bandeirinhas. */
export function createGoals() {
  const group = new THREE.Group();
  const parts: { geo: THREE.BufferGeometry; color: number }[] = [];
  const r = GOAL.postRadius,
    W = GOAL.halfWidth + r,
    Hh = GOAL.height + r,
    D = GOAL.depth;
  const rod = (a: THREE.Vector3, b: THREE.Vector3, rad: number, color: number) => {
    const d = b.clone().sub(a),
      g = new THREE.CylinderGeometry(rad, rad, d.length(), 10);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()),
    );
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    parts.push({ geo: g, color });
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const s of [-1, 1]) {
    const x0 = s * PITCH.halfLength,
      x1 = s * (PITCH.halfLength + D);
    for (const z of [-W, W]) {
      rod(V(x0, 0, z), V(x0, Hh + r, z), r, 0xffffff);
      rod(V(x1, 0, z), V(x1, Hh, z), 0.03, 0x8f96b3);
      rod(V(x0, 0.02, z), V(x1, 0.02, z), 0.03, 0x8f96b3);
      rod(
        V(s * PITCH.halfLength, 0, z > 0 ? PITCH.halfWidth : -PITCH.halfWidth),
        V(s * PITCH.halfLength, 1.5, z > 0 ? PITCH.halfWidth : -PITCH.halfWidth),
        0.025,
        0xf5f7ff,
      );
    }
    rod(V(x0, Hh, -W - r), V(x0, Hh, W + r), r, 0xffffff);
    rod(V(x1, 0.02, -W), V(x1, 0.02, W), 0.03, 0x8f96b3);
  }
  const postGeo = merge(parts),
    postMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  group.add(new THREE.Mesh(postGeo, postMat));

  // Rede: caixa com malha; o shader empurra os pontos perto da bola
  const cv = document.createElement("canvas");
  cv.width = cv.height = 64;
  const g = cv.getContext("2d")!;
  g.strokeStyle = "#fff";
  g.lineWidth = 7;
  g.strokeRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.NoColorSpace;
  const pos: number[] = [],
    uv: number[] = [],
    pin: number[] = [],
    nor: number[] = [],
    idx: number[] = [];
  const sheet = (
    o: THREE.Vector3,
    u: THREE.Vector3,
    v: THREE.Vector3,
    n: THREE.Vector3,
    nu: number,
    nv: number,
  ) => {
    const base = pos.length / 3,
      lu = u.length() / 0.13,
      lv = v.length() / 0.13;
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const a = i / nu,
          b = j / nv,
          p = o.clone().addScaledVector(u, a).addScaledVector(v, b);
        const sag = Math.sin(Math.PI * a) * Math.sin(Math.PI * b);
        p.addScaledVector(n, 0.05 * sag);
        pos.push(p.x, p.y, p.z);
        uv.push(a * lu, b * lv);
        nor.push(n.x, n.y, n.z);
        pin.push(Math.min(1, 5 * Math.min(a, 1 - a)) * Math.min(1, 5 * Math.min(b, 1 - b) + 0.12));
      }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i;
        idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
  };
  for (const s of [-1, 1]) {
    const x0 = s * PITCH.halfLength,
      x1 = s * (PITCH.halfLength + D);
    sheet(V(x1, 0, -W), V(0, 0, 2 * W), V(0, Hh, 0), V(s, 0, 0), 30, 12);
    sheet(V(x0, Hh, -W), V(0, 0, 2 * W), V(x1 - x0, 0, 0), V(0, 1, 0), 24, 8);
    for (const z of [-1, 1])
      sheet(V(x0, 0, z * W), V(x1 - x0, 0, 0), V(0, Hh, 0), V(0, 0, z), 8, 10);
  }
  const net = new THREE.BufferGeometry();
  net.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  net.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  net.setAttribute("aPin", new THREE.Float32BufferAttribute(pin, 1));
  net.setAttribute("aOut", new THREE.Float32BufferAttribute(nor, 3));
  net.setIndex(idx);
  const netMat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex },
      uHit: { value: new THREE.Vector3(0, -50, 0) },
      uAmp: { value: 0 },
      uT: { value: 0 },
      uWave: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `attribute float aPin; attribute vec3 aOut; uniform vec3 uHit; uniform float uAmp, uT, uWave; varying vec2 vUv;
      void main(){ vUv = uv; float d = distance(position, uHit);
        float k = uAmp * exp(-d * d * .55) + uWave * sin(d * 3.2 - uT * 17.) * exp(-d * .32) * .5;
        if (position.x * uHit.x < 0. || uHit.y < -10.) k = 0.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aOut * k * aPin, 1.); }`,
    fragmentShader: `uniform sampler2D uMap; varying vec2 vUv; void main(){ float a = texture2D(uMap, vUv).a; if (a < .03) discard; gl_FragColor = vec4(.9, .93, 1., a * .62); }`,
  });
  const netMesh = new THREE.Mesh(net, netMat);
  netMesh.frustumCulled = false;
  netMesh.renderOrder = 4;
  group.add(netMesh);

  // Bandeirinhas de escanteio
  const flag = new THREE.PlaneGeometry(0.42, 0.3, 4, 1).translate(0.21, 1.34, 0);
  const flags = new THREE.InstancedMesh(
    flag,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uT: { value: 0 } },
      vertexShader: `uniform float uT; varying float s; void main(){ vec3 q = position; s = sin(q.x * 13. - uT * 9.); q.z += s * .05 * q.x * 2.4; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(q,1.); }`,
      fragmentShader: `varying float s; void main(){ gl_FragColor = vec4(vec3(.62,.27,1.) * (.9 + .18 * s), 1.); }`,
    }),
    4,
  );
  let i = 0;
  const mt = new THREE.Matrix4();
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      flags.setMatrixAt(i++, mt.makeTranslation(x * PITCH.halfLength, 0, z * PITCH.halfWidth));
  flags.frustumCulled = false;
  group.add(flags);

  let amp = 0,
    vel = 0,
    wave = 0,
    wasIn = false,
    sink = 0;
  return {
    group,
    blast() {
      sink = 1.6;
    },
    update(ball: { x: number; y: number; z: number; vx: number }, dt: number, now: number) {
      const inside =
        Math.abs(ball.x) > PITCH.halfLength + 0.3 &&
        Math.abs(ball.z) < W + 0.4 &&
        ball.y < Hh + 0.4 &&
        Math.abs(ball.x) < PITCH.halfLength + D + 0.8;
      const reach = Math.abs(ball.x) - (PITCH.halfLength + D) + 0.3;
      if (inside) {
        netMat.uniforms.uHit.value.set(ball.x, ball.y, ball.z);
        const near = reach > -0.25 || Math.abs(ball.z) > W - 0.5 || ball.y > Hh - 0.5;
        if (near && !wasIn) {
          const v = Math.min(26, Math.abs(ball.vx) + 5);
          vel += v * 0.34;
          wave = Math.min(0.5, v * 0.02);
        }
        wasIn = near;
        amp = Math.max(amp, Math.min(1, reach));
      } else wasIn = false;
      if (sink > 0 && inside) {
        // chute de fogo: a rede afunda com o goleiro e demora a voltar
        sink -= dt;
        amp = Math.max(amp, 1.15 * Math.min(1, sink * 2));
        vel = Math.max(vel, 0);
        wave = Math.max(wave, 0.3 * Math.min(1, sink));
      }
      // mola amortecida em passos curtos
      for (let k = 0, h = Math.min(dt, 0.05) / 2; k < 2; k++) {
        vel += (-150 * amp - 7 * vel) * h;
        amp += vel * h;
      }
      wave *= Math.exp(-dt / 0.55);
      netMat.uniforms.uAmp.value = Math.max(-0.35, Math.min(sink > 0 ? 1.15 : 0.8, amp));
      netMat.uniforms.uWave.value = wave;
      netMat.uniforms.uT.value = now;
      (flags.material as THREE.ShaderMaterial).uniforms.uT.value = now;
    },
    dispose() {
      postGeo.dispose();
      postMat.dispose();
      net.dispose();
      netMat.dispose();
      tex.dispose();
      flag.dispose();
      (flags.material as THREE.Material).dispose();
      flags.dispose();
    },
  };
}

/** Bola com gomos pretos, violeta nos detalhes, girando de verdade. */
export function createBall() {
  const w = 256,
    h = 128,
    d = new Uint8Array(w * h * 4);
  const phi = (1 + Math.sqrt(5)) / 2,
    ico: number[][] = [],
    dod: number[][] = [];
  for (const a of [-1, 1]) for (const b of [-phi, phi]) ico.push([0, a, b], [a, b, 0], [b, 0, a]);
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      for (const c of [-1, 1]) dod.push([a, b, c]);
      dod.push([0, a / phi, b * phi], [a / phi, b * phi, 0], [b * phi, 0, a / phi]);
    }
  const all = [...ico.map((v) => [...v, 1]), ...dod.map((v) => [...v, 0])].map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l, v[3]];
  });
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const th = ((j + 0.5) / h) * Math.PI,
        ph = (i / w) * Math.PI * 2;
      const x = -Math.cos(ph) * Math.sin(th),
        y = Math.cos(th),
        z = Math.sin(ph) * Math.sin(th);
      let b1 = -2,
        b2 = -2,
        p = 0;
      for (const c of all) {
        const q = Math.acos(Math.min(1, x * c[0] + y * c[1] + z * c[2])) * -1 - (c[3] ? 0.055 : 0);
        if (q > b1) {
          b2 = b1;
          b1 = q;
          p = c[3];
        } else if (q > b2) b2 = q;
      }
      const seam = b1 - b2 < 0.028;
      const c = seam ? [92, 96, 120] : p ? [28, 24, 48] : [246, 247, 252];
      d.set([...c, 255], ((h - 1 - j) * w + i) * 4);
    }
  const tex = new THREE.DataTexture(d, w, h, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  const geo = new THREE.SphereGeometry(BALL.radius, 24, 16);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: tex }, uFire: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 n; void main(){ vUv = uv; n = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `uniform sampler2D uMap; uniform float uFire; varying vec2 vUv; varying vec3 n; void main(){ vec3 q = normalize(n); float l = .62 + .5 * max(0., dot(q, vec3(.28,.82,.5))) + .1 * q.y; vec3 c = texture2D(uMap, vUv).rgb; gl_FragColor = vec4(mix(c * l, mix(vec3(1., .3, .03), vec3(1., .93, .55), c.g), uFire), 1.); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  const axis = new THREE.Vector3(),
    q = new THREE.Quaternion();
  return {
    mesh,
    /** 0..1: bola em brasa. */
    burn(v: number) {
      mat.uniforms.uFire.value = v;
    },
    update(
      x: number,
      y: number,
      z: number,
      vx: number,
      vz: number,
      spinY: number,
      held: boolean,
      dt: number,
      camDist: number,
    ) {
      mesh.position.set(x, y, z);
      // de longe a bola cresce um pouco para continuar legível, sem sair do chão
      const s = 1 + 0.45 * Math.max(0, Math.min(1, (camDist - 22) / 35));
      mesh.scale.setScalar(s);
      mesh.position.y += BALL.radius * (s - 1);
      const v = Math.hypot(vx, vz);
      if (!held && v > 0.05) {
        axis.set(vz / v, 0, -vx / v);
        mesh.quaternion.premultiply(q.setFromAxisAngle(axis, (v / BALL.radius) * dt * 0.6));
      }
      if (!held && spinY)
        mesh.quaternion.premultiply(q.setFromAxisAngle(axis.set(0, 1, 0), spinY * dt));
      mesh.quaternion.normalize();
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

/** Manchas suaves no chão (contato + bola) e anéis do controlado/alvo, em duas chamadas. */
export function createGroundMarks() {
  const group = new THREE.Group(),
    N = PLAYERS + REFEREES + 1;
  const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const blob = quad.clone() as THREE.BufferGeometry;
  const ig = new THREE.InstancedBufferGeometry();
  ig.index = blob.index;
  ig.setAttribute("position", blob.getAttribute("position"));
  ig.setAttribute("uv", blob.getAttribute("uv"));
  ig.instanceCount = N;
  const data = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
  data.setUsage(THREE.DynamicDrawUsage);
  ig.setAttribute("aSpot", data);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `attribute vec4 aSpot; varying vec2 u; varying float a; void main(){ u = uv * 2. - 1.; a = aSpot.w; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * aSpot.z + vec3(aSpot.x, .012, aSpot.y), 1.); }`,
    fragmentShader: `varying vec2 u; varying float a; void main(){ float k = max(0., 1. - dot(u,u)); gl_FragColor = vec4(0.,.015,.03, k * a); }`,
  });
  const spots = new THREE.Mesh(ig, mat);
  spots.frustumCulled = false;
  spots.renderOrder = 0.5;
  group.add(spots);

  const ringMat = (color: string, dashed: boolean) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uT: { value: 0 },
        uC: { value: new THREE.Color(color) },
        uDir: { value: 0 },
        uArrow: { value: 0 },
      },
      vertexShader: `varying vec2 u; void main(){ u = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: `uniform float uT, uDir, uArrow; uniform vec3 uC; varying vec2 u; void main(){
      float r = length(u), aa = fwidth(r) * 1.2; float ang = atan(-u.y, u.x);
      float k = smoothstep(.5 - aa, .5, r) * smoothstep(.62 + aa, .62, r);
      ${dashed ? "k *= step(.0, sin(ang * 6. + uT * 4.));" : "k = max(k, .22 * smoothstep(.55, .2, r));"}
      float c = cos(uDir), s = sin(uDir); vec2 q = vec2(c * u.x - s * u.y, s * u.x + c * u.y);
      float ar = step(.68, q.x) * smoothstep(0., .03, (.98 - q.x) * .8 - abs(q.y)); k = max(k, ar * uArrow);
      gl_FragColor = vec4(uC, k * .95); }`,
    });
  const make = (c: string, dashed: boolean, size: number) => {
    const m = new THREE.Mesh(quad, ringMat(c, dashed));
    m.scale.set(size, 1, size);
    m.renderOrder = 2;
    m.visible = false;
    m.frustumCulled = false;
    group.add(m);
    return m;
  };
  // amarelo é de quem joga; o segundo anel só aparece com duas pessoas
  const rings = [make("#ffe100", false, 3), make("#38bdf8", false, 3)],
    targets = [make("#e2e8f0", true, 2.2), make("#e2e8f0", true, 2.2)],
    // rival marcado: tracejado e menor, forma diferente do anel cheio de quem joga
    foeRing = make("#fb3b53", true, 1.9);

  const who = [-1, -1],
    since = [0, 0];
  return {
    group,
    spots(src: Float32Array, bx: number, by: number, bz: number, strong: boolean) {
      const a = data.array as Float32Array;
      for (let i = 0; i < N - 1; i++) {
        const y = src[i * 3 + 2];
        const o = i * 4;
        a[o] = src[i * 3];
        a[o + 1] = src[i * 3 + 1];
        a[o + 2] = y > 50 ? 0 : strong ? 1.35 : 1.0;
        a[o + 3] = strong ? 0.6 : 0.42;
      }
      const o = (N - 1) * 4,
        h = Math.max(0, by - BALL.radius);
      a[o] = bx;
      a[o + 1] = bz;
      a[o + 2] = 0.5 + h * 0.12;
      a[o + 3] = Math.max(0.28, 0.75 - h * 0.05);
      data.needsUpdate = true;
    },
    mark(side: 0 | 1, id: number, x: number, z: number, facing: number, now: number, on: boolean) {
      const r = rings[side];
      r.visible = on;
      if (!on) {
        who[side] = -1;
        return;
      }
      // troca de lutador: o anel nasce grande e fecha em cima do novo
      if (who[side] !== id) {
        who[side] = id;
        since[side] = now;
      }
      const e = Math.min(1, (now - since[side]) / 0.45),
        size = 3 + 9 * (1 - e) * (1 - e) + Math.sin(now * 5) * 0.12;
      r.scale.set(size, 1, size);
      r.position.set(x, 0.02, z);
      const u = (r.material as THREE.ShaderMaterial).uniforms;
      u.uDir.value = -facing;
      u.uArrow.value = 1;
      u.uT.value = now;
    },
    foe(x: number, z: number, now: number, on: boolean) {
      foeRing.visible = on;
      if (!on) return;
      foeRing.position.set(x, 0.02, z);
      (foeRing.material as THREE.ShaderMaterial).uniforms.uT.value = now;
    },
    target(side: 0 | 1, x: number, z: number, now: number, on: boolean) {
      const r = targets[side];
      r.visible = on;
      if (on) {
        r.position.set(x, 0.02, z);
        (r.material as THREE.ShaderMaterial).uniforms.uT.value = now;
      }
    },
    dispose() {
      quad.dispose();
      blob.dispose();
      ig.dispose();
      mat.dispose();
      [...rings, ...targets, foeRing].forEach((m) => (m.material as THREE.Material).dispose());
    },
  };
}
