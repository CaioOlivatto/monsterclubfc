// Resgate do estádio: dois socorristas trazem a maca, erguem quem não volta mais e levam até a ambulância.
// Tudo é criado uma vez e só aparece em uso.
import * as THREE from "three";

export interface Casualty {
  id: number;
  x: number;
  z: number;
  /** altura do corpo: sobe com a maca */ y: number;
  facing: number;
  /** já está dentro do veículo */ loaded: boolean;
  /** volta depois: vai só até a lateral, sem ambulância */ brief: boolean;
}
export interface Medic {
  x: number;
  z: number;
  f: number;
  vx: number;
  vz: number;
  /** segurança já segurando o jogador */ hold?: boolean;
}
const OUT = 42,
  CARRY = 0.62;

function build(what: "van" | "stretcher") {
  const pos: number[] = [],
    nor: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  const add = (
    g: THREE.BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    lamp = 0,
  ) => {
    const base = pos.length / 3,
      p = g.getAttribute("position"),
      n = g.getAttribute("normal"),
      c = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z);
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.r, c.g, c.b, lamp);
    }
    for (let i = 0; i < g.index!.count; i++) idx.push(base + g.index!.getX(i));
    g.dispose();
  };
  const finish = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("aCol", new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    return g;
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  if (what === "stretcher") {
    add(box(1.95, 0.05, 0.62), "#7c3aed", 0, -0.03, 0);
    add(box(1.8, 0.03, 0.5), "#f4f3fb", 0, 0.005, 0);
    add(box(0.32, 0.07, 0.44), "#67e8f9", -0.78, 0.03, 0);
    for (const s of [-1, 1]) add(box(2.7, 0.05, 0.05), "#e8e6f5", 0, -0.04, s * 0.33);
    return finish();
  }
  add(box(2.7, 1.55, 1.75), "#f4f3fb", -0.55, 1.25, 0); // baú
  add(box(1.25, 0.8, 1.7), "#f4f3fb", 1.35, 0.85, 0); // capô e cabine
  add(box(0.75, 0.62, 1.6), "#e8e6f5", 1.05, 1.5, 0);
  add(box(0.06, 0.5, 1.4), "#1b2340", 1.44, 1.5, 0); // para-brisa
  add(box(0.5, 0.4, 1.64), "#1b2340", 1.08, 1.52, 0);
  add(box(4.02, 0.2, 1.8), "#7c3aed", 0.02, 0.86, 0); // faixa do clube
  add(box(4.05, 0.07, 1.81), "#22d3ee", 0.02, 0.7, 0);
  add(box(0.05, 0.16, 1.3), "#fff3b0", 1.98, 0.75, 0, 0.5); // faróis
  for (const s of [-1, 1]) {
    // cruz ciano sobre fundo violeta: desenho nosso, sem emblema protegido
    add(box(0.86, 0.86, 0.03), "#5b21b6", -0.6, 1.5, s * 0.885);
    add(box(0.6, 0.2, 0.05), "#67e8f9", -0.6, 1.5, s * 0.89);
    add(box(0.2, 0.6, 0.05), "#67e8f9", -0.6, 1.5, s * 0.89);
    for (const x of [-1.2, 1.25])
      add(
        new THREE.CylinderGeometry(0.36, 0.36, 0.24, 14).rotateX(Math.PI / 2),
        "#12131f",
        x,
        0.36,
        s * 0.78,
      );
    add(box(0.32, 0.17, 0.42), s > 0 ? "#38bdf8" : "#e879f9", 0.85, 2.12, s * 0.45, s > 0 ? 1 : 2);
  }
  add(box(0.86, 0.02, 0.86), "#5b21b6", -0.6, 2.035, 0);
  add(box(0.6, 0.05, 0.2), "#67e8f9", -0.6, 2.04, 0);
  add(box(0.2, 0.05, 0.6), "#67e8f9", -0.6, 2.04, 0);
  return finish();
}

export function createAmbulance() {
  const geo = build("van"),
    bedGeo = build("stretcher"),
    time = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { uT: time },
    vertexShader: `attribute vec4 aCol; varying vec3 n; varying vec4 c; varying float y; void main(){ n = mat3(modelMatrix) * normal; c = aCol; y = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `uniform float uT; varying vec3 n; varying vec4 c; varying float y; void main(){ vec3 m = normalize(n);
      vec3 l = mix(vec3(.26,.32,.28), vec3(.5,.5,.66), m.y * .5 + .5) + vec3(.7,.68,.62) * max(0., dot(m, vec3(.28,.82,.5)));
      vec3 k = c.rgb * l * (.7 + .3 * smoothstep(0., .8, y));
      if (c.a > .25) { float on = c.a < .75 ? 1. : step(.5, fract(uT * 2.6 + c.a * .5)); k = mix(c.rgb * .35, c.rgb * 1.25 + .15, on); }
      gl_FragColor = vec4(k, 1.); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  mesh.renderOrder = 3;
  const shade = new THREE.Mesh(
    new THREE.PlaneGeometry(13, 11).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uT: time },
      vertexShader: `varying vec2 u; void main(){ u = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: `uniform float uT; varying vec2 u; void main(){ vec2 q = smoothstep(1., .55, abs(u) * vec2(2.65, 4.07)); float s = .6 * q.x * q.y;
        float on = step(.5, fract(uT * 2.6)); vec3 c = mix(vec3(.1,.45,1.), vec3(1.,.15,.75), on); float g = .42 * smoothstep(1., .15, length(u - vec2(0., on * .24 - .12)));
        gl_FragColor = vec4(c * g * (1. - s), max(s, g)); }`,
    }),
  );
  shade.position.y = 0.014;
  shade.renderOrder = 0.6;
  mesh.add(shade);
  const bed = new THREE.Mesh(bedGeo, mat);
  bed.visible = false;
  bed.renderOrder = 3;
  const medics: Medic[] = [0, 1].map(() => ({ x: 0, z: 0, f: 0, vx: 0, vz: 0 }));
  const queue: Casualty[] = [];
  let side = 1,
    stage: "off" | "drive" | "in" | "load" | "carry" | "leave" = "off",
    t = 0,
    total = 0,
    // maca
    x = 0,
    z = 0,
    y = CARRY,
    h = 0,
    v = 0,
    // ambulância
    vanX = 0,
    vanZ = OUT,
    vanV = 0,
    vanH = 0,
    // onde a maca entra e sai do veículo
    doorX = 0,
    doorZ = 0;
  const near = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const place = (dt: number) => {
    // cada socorrista numa ponta; a velocidade deles faz as pernas andarem
    medics.forEach((m, i) => {
      const s = i ? -1.42 : 1.42,
        nx = x + Math.cos(h) * s,
        nz = z + Math.sin(h) * s;
      if (dt > 0) {
        m.vx = (nx - m.x) / dt;
        m.vz = (nz - m.z) / dt;
        if (Math.hypot(m.vx, m.vz) > 12) m.vx = m.vz = 0;
      }
      m.x = nx;
      m.z = nz;
      m.f = h;
    });
    bed.position.set(x, y, z);
    bed.rotation.y = -h;
  };
  return {
    mesh,
    bed,
    /** fila de quem espera; o primeiro é o atendido agora. */
    queue,
    get busy() {
      return stage !== "off";
    },
    /** socorristas em campo, ou null. */
    get medics() {
      return stage === "in" || stage === "load" || stage === "carry" ? medics : null;
    },
    /** a cena já contou o que tinha: a maca saiu andando, ou a ambulância arrancou. */
    get done() {
      return queue[0]?.brief ? stage === "carry" && t > 0.55 : stage === "leave" && t > 1.3;
    },
    /** onde está o veículo, para a câmera; null sem ele. */
    get at() {
      return stage === "off" || queue[0]?.brief ? null : mesh.position;
    },
    /** a ambulância aparece neste atendimento? */
    get van() {
      return !queue[0]?.brief;
    },
    call(id: number, px: number, pz: number, facing: number, brief = false) {
      if (queue.some((c) => c.id === id)) return;
      queue.push({ id, x: px, y: 0, z: pz, facing, loaded: false, brief });
    },
    /** go = pode entrar em campo; antes disso espera do lado de fora. */
    update(dt: number, now: number, go: boolean) {
      time.value = now;
      const c = queue[0];
      if (stage === "off") {
        if (!c || !go) return;
        side = c.z >= 0 ? 1 : -1;
        // a maca entra já perto, pelo lado da linha lateral
        const far = Math.min(9, Math.max(3, 36 - Math.abs(c.z)));
        h = Math.atan2(-side, c.x > 0 ? 0.35 : -0.35);
        x = c.x - Math.cos(h) * far;
        z = c.z - Math.sin(h) * far;
        y = CARRY;
        v = 6;
        t = total = 0;
        stage = c.brief ? "in" : "drive";
        if (!c.brief) {
          // entra em campo de frente e para ao lado do jogador, com a traseira para ele
          vanX = c.x + (c.x > 0 ? -3.3 : 3.3);
          doorX = vanX;
          doorZ = c.z + side * 2.5;
          vanZ = side * Math.min(OUT, Math.abs(c.z - side * 2) + 22);
          vanH = (-side * Math.PI) / 2;
          vanV = 17;
          x = doorX;
          z = doorZ;
          h = Math.atan2(c.z - z, c.x - x);
        } else {
          doorX = Math.max(-46, Math.min(46, c.x));
          doorZ = side * 32.6;
        }
        mesh.visible = !c.brief;
        bed.visible = c.brief;
        place(0);
      }
      total += dt;
      t += dt;
      const turn = (want: number, rate: number) => {
        h += Math.max(-rate * dt, Math.min(rate * dt, near(want, h)));
      };
      if (stage === "drive") {
        const d = Math.abs(vanZ - (c.z - side * 2));
        vanV = Math.min(17, Math.sqrt(2 * 13 * d) + 0.4);
        vanZ -= side * Math.min(d, vanV * dt);
        if (d < 0.08 && t > 0.2) {
          vanV = 0;
          stage = "in";
          bed.visible = true;
          t = v = 0;
          medics.forEach((m) => (m.vx = m.vz = 0));
          place(0);
        }
      } else if (stage === "in") {
        const dx = c.x - x,
          dz = c.z - z,
          d = Math.hypot(dx, dz);
        v += (Math.min(8, d * 4 + 0.6) - v) * (1 - Math.exp(-dt / 0.12));
        const step = Math.min(d, v * dt);
        if (d > 1e-3) {
          x += (dx / d) * step;
          z += (dz / d) * step;
        }
        if (d < 0.12 || t > 2.5) {
          x = c.x;
          z = c.z;
          stage = "load";
          t = 0;
        }
      } else if (stage === "load") {
        // vira a maca para o lado do corpo, abaixa, e ergue os dois juntos
        turn(c.facing, 7);
        if (t < 0.4) y = CARRY - 0.5 * Math.min(1, t / 0.3);
        else {
          y = 0.12 + 0.5 * Math.min(1, (t - 0.4) / 0.35);
          c.y = y - 0.02;
          c.facing = h;
        }
        if (t > 0.85) {
          stage = "carry";
          t = v = 0;
        }
      } else if (stage === "carry") {
        const dx = doorX - x,
          dz = doorZ - z,
          d = Math.hypot(dx, dz);
        turn(Math.atan2(dz, dx), 3.4);
        v += (Math.min(6.6, d * 3 + 0.8) - v) * (1 - Math.exp(-dt / 0.35));
        if (d > 0.02) {
          x += (dx / d) * Math.min(d, v * dt);
          z += (dz / d) * Math.min(d, v * dt);
        }
        c.x = x;
        c.z = z;
        c.y = y - 0.02;
        c.facing = h;
        if (d < 0.35) {
          c.loaded = true;
          bed.visible = false;
          stage = c.brief ? "off" : "leave";
          if (c.brief) queue.shift();
          t = 0;
        }
      } else if (stage === "leave" && t > 0.45) {
        // arranca, faz a volta e sai pelo mesmo lado
        vanV += (15 - vanV) * (1 - Math.exp(-dt / 0.55));
        vanH += Math.max(-1.9 * dt, Math.min(1.9 * dt, near((side * Math.PI) / 2, vanH + 0.001)));
        vanX += Math.cos(vanH) * vanV * dt;
        vanZ += Math.sin(vanH) * vanV * dt;
        if (vanZ * side > OUT || t > 9) {
          stage = "off";
          mesh.visible = false;
          queue.shift();
        }
      }
      if (stage !== "off") place(dt);
      // atrás das placas há uma rampa: ela surge e some por baixo da arquibancada
      const ramp = Math.max(0, Math.abs(vanZ) - 36.4) * -0.55;
      mesh.position.set(vanX, ramp, vanZ);
      mesh.rotation.y = -vanH;
    },
    dispose() {
      geo.dispose();
      bedGeo.dispose();
      mat.dispose();
      shade.geometry.dispose();
      (shade.material as THREE.Material).dispose();
    },
  };
}
