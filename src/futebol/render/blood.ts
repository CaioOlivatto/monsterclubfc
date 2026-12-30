// Manchas de sangue no gramado: quantidade fixa, a mais antiga dá lugar à nova. Uma chamada de desenho.
import * as THREE from "three";

const MAX = 40;

export function createStains() {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.instanceCount = 0;
  const spot = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(
    THREE.DynamicDrawUsage,
  ) as THREE.InstancedBufferAttribute; // x, z, tamanho, nascimento
  geo.setAttribute("aSpot", spot);
  const time = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uT: time },
    vertexShader: /* glsl */ `
      attribute vec4 aSpot; uniform float uT; varying vec2 u; varying float vS;
      void main(){
        float k = clamp((uT - aSpot.w) * 3., 0., 1.);
        vS = fract(aSpot.x * 7.13 + aSpot.y * 3.7) * 6.28;
        u = position.xy * 2.;
        vec2 p = position.xy * aSpot.z * (.35 + .65 * sqrt(k));
        gl_Position = projectionMatrix * viewMatrix * vec4(aSpot.x + p.x, .018, aSpot.y + p.y, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 u; varying float vS;
      void main(){
        float a = atan(u.y, u.x), r = length(u);
        float edge = .42 + .1 * sin(a * 3. + vS) + .07 * sin(a * 7. - vS * 2.) + .05 * sin(a * 13. + vS * 5.);
        float m = smoothstep(edge, edge - .07, r);
        // respingos soltos em volta
        for (int i = 0; i < 4; i++) {
          float t = vS + float(i) * 1.7, d = .62 + .2 * sin(t * 3.);
          m = max(m, smoothstep(.1, .05, length(u - vec2(cos(t), sin(t)) * d)));
        }
        if (m < .02) discard;
        gl_FragColor = vec4(mix(vec3(.27, .01, .02), vec3(.42, .02, .03), smoothstep(.1, .4, r)), m * .82);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0.95;
  mesh.visible = false;
  let next = 0;
  return {
    mesh,
    update(now: number) {
      time.value = now;
    },
    add(x: number, z: number, size: number) {
      (spot.array as Float32Array).set([x, z, size, time.value], next * 4);
      spot.needsUpdate = true;
      geo.instanceCount = Math.max(geo.instanceCount, next + 1);
      next = (next + 1) % MAX;
      mesh.visible = true;
    },
    clear() {
      geo.instanceCount = next = 0;
      mesh.visible = false;
    },
    dispose() {
      quad.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
