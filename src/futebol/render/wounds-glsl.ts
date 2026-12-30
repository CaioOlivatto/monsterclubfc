// Machucados pintados na pele e na roupa pelo próprio desenho do corpo: nenhuma malha nem chamada a mais.
// vB = posição no corpo em repouso; vHa = cara, braço E, braço D; vHb = tronco, perna E, perna D.
export const WOUND_GLSL = /* glsl */ `
  float h21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + 1.), f.x), f.y);
  }
  const vec3 BLOOD = vec3(.6, .015, .035);
  const vec3 RAW = vec3(.78, .25, .2);
  vec3 bruise(vec3 c, float k) { return mix(c, mix(c * vec3(.42, .22, .5), vec3(.3, .08, .3), .45), k * .88); }
  // fio de sangue: desce de y0 até y1 em volta de z
  float drip(float y, float z, float y0, float y1, float w) {
    float m = z + .006 * sin(y * 70.);
    return smoothstep(w, w * .55, abs(m)) * step(y, y0) * smoothstep(y1, y1 + .012, y) ;
  }
  vec3 wounds(vec3 c, out float wet) {
    wet = 0.;
    float y = vB.y, z = vB.z, az = abs(z), blood = 0.;
    if (vMat.x > 1.5 && vMat.x < 2.5) { // camisa: pancada no tronco e sangue que pinga do rosto
      float n = noise(vec2(y * 26., z * 26. + vB.x * 9.)), t = vHb.x;
      float scuff = smoothstep(.2, .45, t) * smoothstep(.16, .05, length(vec2(y - 1.12, z - vMat.y * .07)) + (n - .5) * .09);
      c = mix(c, c * vec3(.5, .42, .36), scuff * .75);
      blood = smoothstep(.45, .95, t) * step(0., vB.x) * smoothstep(.13, .1, length(vec2((y - 1.14) * .9, z - vMat.y * .08)) + (n - .5) * .11 + .05 * (1. - t));
      float drops = smoothstep(.62, .7, noise(vec2(y * 34., z * 40.)) + .16 * smoothstep(1.2, 1.42, y)) * step(0., vB.x) * smoothstep(1.12, 1.24, y) * step(az, .13);
      blood = max(blood, drops * smoothstep(.45, .8, vHa.x));
    } else if (y > 1.5) { // cara
      float f = vHa.x, side = z * vMat.y > 0. ? 1. : smoothstep(.62, .85, f), front = step(.02, vB.x);
      float n = noise(vec2(y * 40., z * 40.));
      float cheek = smoothstep(.085, .03, length(vec2(y - 1.625, az - .085)) + (n - .5) * .035) * front * side;
      c = bruise(c, cheek * smoothstep(.2, .55, f));
      if (vMat.x > 3.5) c = mix(c, vec3(.42, .07, .16), smoothstep(.45, .9, n) * .55);
      // corte no supercílio e na maçã do rosto
      float cut = smoothstep(.0085, .004, abs(y - 1.768 + (az - .07) * .55)) * smoothstep(.04, .032, abs(az - .068));
      cut = max(cut, smoothstep(.007, .003, abs(y - 1.6 - (az - .09) * .5)) * smoothstep(.034, .026, abs(az - .09)));
      cut *= front * side * smoothstep(.33, .42, f);
      c = mix(c, RAW * .62, cut);
      float fall = smoothstep(.36, 1., f);
      blood = drip(y, az - .098, 1.768, 1.75 - .25 * fall, .013) * side;
      blood = max(blood, drip(y, az - .076, 1.6, 1.59 - .1 * fall, .008) * side);
      // nariz
      if (vB.x > .12) blood = max(blood, drip(y, z - .02 * vMat.y, 1.634, 1.62 - .13 * smoothstep(.45, 1., f), .012) * smoothstep(.45, .5, f));
      blood = max(blood * front * smoothstep(.35, .42, f), cut * .5);
    } else if (vMat.x < 1.5 && az > .17 && y > .74 && y < 1.32) { // braço
      float a = z < 0. ? vHa.y : vHa.z;
      if (a > .12) {
        float n = noise(vec2(y * 17., vB.x * 24. + z * 9.));
        c = bruise(c, smoothstep(.2, .5, a) * smoothstep(.72 - .42 * a, .86 - .42 * a, n));
        float s = noise(vec2(y * 26., (vB.x * .5 + z) * 260.)) * smoothstep(.12, .04, abs(y - .99)) ;
        float raw = smoothstep(.42, .56, s) * smoothstep(.28, .45, a);
        c = mix(c, RAW, raw * .85);
        blood = max(raw * smoothstep(.6, .8, a) * .8, drip(y, vB.x - .018, 1.12, 1.08 - .32 * smoothstep(.55, 1., a), .012) * smoothstep(.55, .62, a));
        blood = max(blood, smoothstep(.022, .014, length(vec2(y - 1.12, vB.x - .018))) * smoothstep(.5, .6, a));
      }
    } else if (y < .76 && az < .22) { // perna: joelho ralado, roxo na coxa e sangue até o meião
      float l = z < 0. ? vHb.y : vHb.z;
      if (l > .12) {
        float n = noise(vec2(y * 22., vB.x * 20. + z * 14.)), skin = step(vMat.x, 1.5);
        c = bruise(c, skin * smoothstep(.2, .5, l) * smoothstep(.74 - .4 * l, .88 - .4 * l, n));
        float knee = smoothstep(.075, .045, length(vec2(y - .5, az - .108)) + (n - .5) * .04) * step(.0, vB.x);
        float s = noise(vec2(y * 170., z * 30.));
        c = mix(c, RAW, skin * knee * smoothstep(.3, .5, s) * smoothstep(.28, .42, l));
        blood = knee * smoothstep(.6, .85, l) * smoothstep(.35, .6, s + .25 * l);
        blood = max(blood, drip(y, az - .1, .5, .48 - .34 * smoothstep(.55, 1., l), .013) * step(0., vB.x) * smoothstep(.55, .62, l));
      }
    }
    blood *= uBlood;
    wet = blood;
    return mix(c, BLOOD * (.8 + .35 * noise(vB.yz * 60.)), min(1., blood) * .95);
  }
`;
