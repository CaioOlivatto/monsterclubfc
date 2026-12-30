// Impactos de desenho animado: estrelas, poeira, clarão, riscos de velocidade e onda no chão.
// Tudo em uma chamada de desenho; a placa anima sozinha e só se grava memória quando nasce algo.
import * as THREE from "three";

const MAX = 240;
const KIND = { star: 0, dust: 1, burst: 2, orbit: 3, line: 4, wave: 5, drop: 6, fire: 7 } as const;

export function createEffects() {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.instanceCount = MAX;
  const attr = () =>
    new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(
      THREE.DynamicDrawUsage,
    ) as THREE.InstancedBufferAttribute;
  const from = attr(), // xyz + nascimento
    move = attr(), // velocidade + duração
    look = attr(); // tipo, tamanho, giro, tom
  (from.array as Float32Array).fill(-100);
  geo.setAttribute("aFrom", from);
  geo.setAttribute("aMove", move);
  geo.setAttribute("aLook", look);
  const time = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uT: time },
    vertexShader: /* glsl */ `
      attribute vec4 aFrom, aMove, aLook; uniform float uT;
      varying vec2 u; varying float vK, vKind, vTone;
      void main(){
        float age = uT - aFrom.w, k = age / max(aMove.w, .01);
        vKind = aLook.x; vTone = aLook.w; vK = k; u = position.xy * 2.;
        if (k < 0. || k >= 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
        vec3 p = aFrom.xyz; float size = aLook.y, a = aLook.z;
        if (vKind < .5) { p += aMove.xyz * age - vec3(0., 4.5 * age * age, 0.); p.y = max(p.y, .1); a += age * 9.; size *= 1. - k * k; }
        else if (vKind < 1.5) { p += aMove.xyz * age * (1. - .5 * k); size *= .5 + 1.4 * sqrt(k); }
        else if (vKind < 2.5) size *= .55 + .6 * sqrt(k);
        else if (vKind < 3.5) { float q = a + uT * 4.2; p += vec3(cos(q) * .33, sin(q * 2.) * .04, sin(q) * .33); a = uT * 3.; size *= min(1., min(age * 6., (1. - k) * 8.)); }
        else if (vKind < 4.5) p += aMove.xyz * age;
        else if (vKind > 6.5) { p += aMove.xyz * age + vec3(0., 1.6 * age * age, 0.); size *= (1. - .75 * k) * (1. + .25 * sin(uT * 40. + aLook.z * 9.)); a += age * 3.; }
        else if (vKind > 5.5) { p += aMove.xyz * age - vec3(0., 4.9 * age * age, 0.); p.y = max(p.y, .03); size *= 1. - .5 * k; }
        else { p += vec3(position.x, 0., position.y) * size * (.25 + sqrt(k)); gl_Position = projectionMatrix * viewMatrix * vec4(p.x, .03, p.z, 1.); return; }
        vec4 v = viewMatrix * vec4(p, 1.);
        if (vKind > 3.5 && vKind < 4.5) {
          vec2 d = (viewMatrix * vec4(aMove.xyz, 0.)).xy; d = normalize(d + vec2(1e-4, 0.));
          v.xy += d * position.x * size + vec2(-d.y, d.x) * position.y * size * .09;
        } else { float c = cos(a), s = sin(a); v.xy += mat2(c, s, -s, c) * position.xy * size; }
        v.z += .35;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 u; varying float vK, vKind, vTone;
      float spikes(float n, float inner){ float a = atan(u.x, u.y), w = 6.28318 / n; float t = abs(mod(a, w) - w * .5) / (w * .5); return length(u) - mix(inner, .95, t * t); }
      float k0(){ return vK * vK; }
      void main(){
        vec3 warm = mix(vec3(1., .86, .2), vec3(.55, .85, 1.), vTone);
        if (vKind < .5 || (vKind > 2.5 && vKind < 3.5)) {
          float d = spikes(5., .42); if (d > 0.) discard;
          gl_FragColor = vec4(d > -.13 ? vec3(.16, .07, .02) : warm, 1.);
        } else if (vKind < 1.5) {
          float a = max(0., 1. - dot(u, u)); gl_FragColor = vec4(mix(vec3(.78, .8, .7), vec3(.95), a), a * .62 * (1. - vK));
        } else if (vKind < 2.5) {
          float d = spikes(9., .52); if (d > 0.) discard;
          float e = spikes(9., .3);
          gl_FragColor = vec4(e < 0. ? vec3(1.) : d > -.09 ? vec3(.9, .2, .06) : warm, 1. - smoothstep(.55, 1., vK));
        } else if (vKind < 4.5) {
          gl_FragColor = vec4(1., 1., 1., (1. - abs(u.x)) * (1. - u.y * u.y) * .85 * (1. - vK));
        } else if (vKind > 6.5) {
          float r = length(u * vec2(1.15, .9)); float a = smoothstep(1., .1, r) * (1. - k0());
          vec3 c = mix(vec3(.95, .12, .02), vec3(1., .62, .08), smoothstep(.75, .3, r + vK * .5));
          c = mix(c, vec3(1., .96, .7), smoothstep(.4, .05, r + vK * .7));
          gl_FragColor = vec4(c, a);
        } else if (vKind > 5.5) {
          float r = length(u); if (r > .9) discard;
          gl_FragColor = vec4(r > .62 ? vec3(.3, .0, .02) : vec3(.72, .03, .05) + .25 * smoothstep(.4, .1, length(u - vec2(-.25, .3))), 1.);
        } else {
          float r = length(u); float a = smoothstep(.62, .86, r) * smoothstep(1., .92, r);
          gl_FragColor = vec4(1., .9, .65, a * .75 * (1. - vK));
        }
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  let next = 0,
    until = 0;
  const put = (
    kind: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    spin: number,
    tone = 0,
  ) => {
    const o = next * 4;
    next = (next + 1) % MAX;
    const a = from.array as Float32Array,
      b = move.array as Float32Array,
      c = look.array as Float32Array;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = time.value;
    b[o] = vx;
    b[o + 1] = vy;
    b[o + 2] = vz;
    b[o + 3] = life;
    c[o] = kind;
    c[o + 1] = size;
    c[o + 2] = spin;
    c[o + 3] = tone;
    until = Math.max(until, time.value + life);
    from.needsUpdate = move.needsUpdate = look.needsUpdate = true;
  };
  const R = Math.random;
  return {
    mesh,
    update(now: number) {
      time.value = now;
      mesh.visible = now < until;
    },
    /** Golpe certo: clarão no ponto, estrelas espirrando e riscos na direção da pancada. */
    hit(
      x: number,
      y: number,
      z: number,
      dx: number,
      dz: number,
      power: number,
      tone: number,
      near: boolean,
    ) {
      put(
        KIND.burst,
        x,
        y,
        z,
        0,
        0,
        0,
        0.2 + power * 0.08,
        near ? 0.4 + power * 0.35 : 0.75 + power * 0.75,
        R() * 6,
        tone,
      );
      const n = 3 + Math.round(power * 5);
      for (let i = 0; i < n; i++) {
        const a = R() * 6.28,
          v = 1.2 + R() * 2;
        put(
          KIND.star,
          x,
          y,
          z,
          Math.cos(a) * v + dx * 1.8,
          1.6 + R() * 2.2,
          Math.sin(a) * v + dz * 1.8,
          0.55 + R() * 0.3,
          (near ? 0.11 : 0.2) + R() * (near ? 0.08 : 0.16),
          R() * 6,
          i % 3 ? tone : 1 - tone,
        );
      }
      for (let i = 0; i < 4; i++)
        put(
          KIND.line,
          x - dx * 0.5 + (R() - 0.5) * 0.3,
          y + (R() - 0.5) * 0.7,
          z - dz * 0.5 + (R() - 0.5) * 0.3,
          dx * 5,
          0,
          dz * 5,
          0.17,
          0.8 + R() * 0.7,
          0,
        );
    },
    /** Respingo de sangue na direção da pancada. */
    blood(x: number, y: number, z: number, dx: number, dz: number, power: number, near: boolean) {
      const n = 4 + Math.round(power * 8);
      for (let i = 0; i < n; i++) {
        const v = 1 + R() * 2.4;
        put(
          KIND.drop,
          x,
          y,
          z,
          dx * v + (R() - 0.5) * 1.8,
          0.8 + R() * 2,
          dz * v + (R() - 0.5) * 1.8,
          0.5 + R() * 0.35,
          (near ? 0.035 : 0.09) + R() * (near ? 0.05 : 0.09),
          0,
        );
      }
    },
    /** Chamas soltas no ponto, com impulso contrário ao movimento da bola. */
    fire(x: number, y: number, z: number, vx: number, vz: number, n: number, size: number) {
      for (let i = 0; i < n; i++)
        put(
          KIND.fire,
          x + (R() - 0.5) * 0.25 * size,
          y + (R() - 0.5) * 0.25 * size,
          z + (R() - 0.5) * 0.25 * size,
          vx * 0.12 + (R() - 0.5) * 1.6 * size,
          0.3 + R() * 1.2 * size,
          vz * 0.12 + (R() - 0.5) * 1.6 * size,
          0.28 + R() * 0.3,
          (0.5 + R() * 0.5) * size,
          R() * 6,
        );
    },
    block(x: number, y: number, z: number) {
      put(KIND.burst, x, y, z, 0, 0, 0, 0.14, 0.55, R() * 6, 1);
    },
    dust(x: number, z: number, n: number, spread: number) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28 + R(),
          v = spread * (0.5 + R());
        put(
          KIND.dust,
          x,
          0.18,
          z,
          Math.cos(a) * v,
          0.35 + R() * 0.5,
          Math.sin(a) * v,
          0.6 + R() * 0.4,
          0.5 + R() * 0.45,
          R() * 6,
        );
      }
    },
    wave(x: number, z: number, size: number) {
      put(KIND.wave, x, 0, z, 0, 0, 0, 0.5, size, 0);
    },
    /** Estrelinhas girando sobre quem apagou. */
    dizzy(x: number, z: number, seconds: number) {
      for (let i = 0; i < 4; i++)
        put(KIND.orbit, x, 0.62, z, 0, 0, 0, seconds, 0.2, (i * 6.28) / 4, i % 2);
    },
    dispose() {
      quad.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
