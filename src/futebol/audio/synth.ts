// Síntese dos sons em Float32Array. Sem DOM e sem arquivos: tudo nasce daqui.

/** Ruído determinístico: o mesmo som em toda execução. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(d: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (const v of d) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  return d;
}

/** Fecha o fim do buffer em zero para não estalar. */
function fadeEnds(d: Float32Array, sr: number, inS = 0.001, outS = 0.01): Float32Array {
  const a = Math.max(1, Math.floor(inS * sr)),
    b = Math.max(1, Math.floor(outS * sr));
  for (let i = 0; i < a && i < d.length; i++) d[i] *= i / a;
  for (let i = 0; i < b && i < d.length; i++) d[d.length - 1 - i] *= i / b;
  return d;
}

/** Ressonador de 2 polos, com ganho aproximadamente 1 no pico. */
function resonator(freq: number, bw: number, sr: number): (x: number) => number {
  const r = Math.exp((-Math.PI * bw) / sr);
  const b1 = 2 * r * Math.cos((2 * Math.PI * freq) / sr),
    b2 = -r * r;
  const g = (1 - r) * Math.sqrt(1 + r * r - 2 * r * Math.cos((4 * Math.PI * freq) / sr));
  let y1 = 0,
    y2 = 0;
  return (x) => {
    const y = g * x + b1 * y1 + b2 * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
}

/** Falatório de estádio em laço sem emenda: várias "bocas" com ritmo de sílaba próprio. */
export function crowdLoop(sr: number, seconds: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    fade = Math.floor(sr * 0.5),
    total = n + fade;
  const raw = new Float32Array(total);
  for (let v = 0; v < 12; v++) {
    const f1 = resonator(280 + rand() * 480, 130, sr);
    const f2 = resonator(850 + rand() * 1300, 260, sr);
    let env = 0.5,
      target = 0.5,
      left = 0;
    for (let i = 0; i < total; i++) {
      if (left-- <= 0) {
        left = Math.floor(sr * (0.1 + rand() * 0.28));
        target = 0.25 + rand() * 0.75;
      }
      env += (target - env) * 0.0007;
      const x = (rand() * 2 - 1) * env;
      raw[i] += f1(x) + 0.55 * f2(x);
    }
  }
  const out = raw.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k);
  }
  return normalize(out, 0.8);
}

/** Muitas gargantas na mesma vogal; a vogal vem dos filtros na hora de tocar. */
export function choir(sr: number, seconds: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  for (let v = 0; v < 26; v++) {
    const f0 = (v % 3 === 0 ? 230 : 135) * (0.85 + rand() * 0.45);
    const start = Math.floor(rand() * 0.16 * sr);
    const vib = 4 + rand() * 2.5,
      vp = rand() * 6.28,
      fall = 0.1 + rand() * 0.14;
    let ph = rand(),
      step = 0;
    for (let i = start; i < n; i++) {
      const t = (i - start) / sr;
      // O tom muda devagar: recalcular a cada 32 amostras basta.
      if (((i - start) & 31) === 0)
        step = (f0 * (1.05 - (fall * t) / seconds + 0.012 * Math.sin(6.283 * vib * t + vp))) / sr;
      ph += step;
      if (ph >= 1) ph -= 1;
      out[i] += (ph * 2 - 1) * Math.min(1, t / 0.12);
    }
  }
  for (let i = 0; i < n; i++) out[i] += (rand() * 2 - 1) * 3;
  return fadeEnds(normalize(out, 0.8), sr, 0.02, 0.1);
}

/** Apito com bolinha: dois tons próximos, trinado rápido em frequência e volume, e sopro. */
export function whistle(sr: number, seconds: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  const air = resonator(2900, 900, sr);
  let a = 0,
    b = 0,
    tr = 0,
    wobble = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr,
      left = seconds - t;
    wobble += (rand() * 2 - 1 - wobble) * 0.002;
    tr += (37 + wobble * 60) / sr;
    const pea = 0.5 + 0.5 * Math.sin(6.2832 * tr);
    const rise = 1 - 0.1 * Math.exp(-t / 0.018) - 0.07 * Math.exp(-left / 0.02);
    a += ((2740 + 130 * pea) * rise) / sr;
    b += ((3115 + 95 * pea) * rise) / sr;
    const env = Math.min(1, t / 0.012) * Math.min(1, left / 0.035);
    const tone = Math.sin(6.2832 * a) + 0.55 * Math.sin(6.2832 * b) + 0.12 * Math.sin(12.5664 * a);
    out[i] = env * (tone * (0.45 + 0.55 * pea) + 0.9 * air(rand() * 2 - 1));
  }
  return fadeEnds(normalize(out, 0.8), sr);
}

/** Batida grave que desce de tom, com estalo de contato. Serve para chute, quique e mãos. */
export function thump(
  sr: number,
  o: { from: number; to: number; decay: number; click: number; clickFreq: number; seconds: number },
  seed: number,
): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * o.seconds),
    out = new Float32Array(n);
  const skin = resonator(o.clickFreq, o.clickFreq * 0.9, sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += (o.to + (o.from - o.to) * Math.exp(-t / 0.022)) / sr;
    out[i] =
      Math.sin(6.2832 * ph) * Math.exp(-t / o.decay) +
      o.click * skin(rand() * 2 - 1) * Math.exp(-t / 0.011);
  }
  return fadeEnds(normalize(out, 0.9), sr);
}

/** Trave: parciais inarmônicas de tubo metálico, as agudas somem antes. */
export function postHit(sr: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * 1.1),
    out = new Float32Array(n);
  const partials = [
    [412, 1, 0.3],
    [1130, 0.75, 0.22],
    [1175, 0.4, 0.2],
    [2214, 0.5, 0.13],
    [3660, 0.3, 0.07],
    [5470, 0.18, 0.04],
  ];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let s =
      (rand() * 2 - 1) * 0.8 * Math.exp(-t / 0.004) +
      0.8 * Math.sin(6.2832 * 130 * t) * Math.exp(-t / 0.05);
    for (const [f, g, d] of partials) s += g * Math.sin(6.2832 * f * t) * Math.exp(-t / d);
    out[i] = s;
  }
  return fadeEnds(normalize(out, 0.9), sr, 0.0005, 0.05);
}

/** Chiado granulado: rede estufando ou carrinho raspando a grama. */
export function rustle(
  sr: number,
  o: { seconds: number; freq: number; bw: number; attack: number; decay: number; grain: number },
  seed: number,
): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * o.seconds),
    out = new Float32Array(n);
  const f = resonator(o.freq, o.bw, sr);
  let g = 1,
    left = 0,
    target = 1;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (left-- <= 0) {
      left = Math.floor((sr / o.grain) * (0.4 + rand()));
      target = 0.15 + rand() * 0.85;
    }
    g += (target - g) * 0.02;
    out[i] = f(rand() * 2 - 1) * g * Math.min(1, t / o.attack) * Math.exp(-t / o.decay);
  }
  return fadeEnds(normalize(out, 0.85), sr);
}

/** Palmas espalhadas. spread curto = palma em uníssono; longo = aplauso. */
export function claps(
  sr: number,
  seconds: number,
  count: number,
  spread: number,
  seed: number,
): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  for (let c = 0; c < count; c++) {
    const at = Math.floor((spread < 0.2 ? (rand() + rand()) / 2 : rand()) * spread * sr);
    const f = resonator(850 + rand() * 1500, 700, sr);
    const amp = 0.3 + rand() * 0.7,
      len = Math.floor(sr * 0.05);
    for (let i = 0; i < len && at + i < n; i++)
      out[at + i] += amp * f(rand() * 2 - 1) * Math.exp(-i / sr / 0.009);
  }
  if (spread >= 0.2)
    for (let i = 0; i < n; i++) {
      const t = i / n;
      out[i] *= Math.min(1, t / 0.12) * Math.min(1, (1 - t) / 0.55);
    }
  return fadeEnds(normalize(out, 0.8), sr);
}

/** Golpe: corpo grave, estalo de pele e, se pedido, um segundo contato logo atrás. */
export function smack(
  sr: number,
  o: { from: number; to: number; decay: number; snap: number; snapFreq: number; seconds: number },
  seed: number,
): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * o.seconds),
    out = new Float32Array(n);
  const hi = resonator(o.snapFreq, o.snapFreq * 0.7, sr),
    mid = resonator(o.snapFreq * 0.4, o.snapFreq * 0.35, sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr,
      x = rand() * 2 - 1;
    ph += (o.to + (o.from - o.to) * Math.exp(-t / 0.018)) / sr;
    // tanh engrossa o grave sem precisar de volume.
    out[i] =
      Math.tanh(2.2 * Math.sin(6.2832 * ph) * Math.exp(-t / o.decay)) +
      o.snap * (hi(x) * Math.exp(-t / 0.007) + 0.8 * mid(x) * Math.exp(-t / 0.028));
  }
  return fadeEnds(normalize(out, 0.9), sr, 0.0005, 0.02);
}

/** Vento do golpe: chiado que sobe e desce de tom. turns > 1 vira giro. */
export function whoosh(sr: number, seconds: number, turns: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  let low = 0,
    band = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n,
      swell = Math.sin(Math.PI * ((u * turns) % 1)) ** 2;
    const f = 2 * Math.sin((Math.PI * (350 + 1500 * swell)) / sr);
    low += f * band;
    band += f * (rand() * 2 - 1 - low - 0.5 * band);
    out[i] = band * swell * Math.sin(Math.PI * u) ** 0.5;
  }
  return fadeEnds(normalize(out, 0.7), sr, 0.005, 0.02);
}

/** Sino de ringue: uma batida, com parciais de metal grosso. */
export function bell(sr: number, seconds: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  const partials = [
    [622, 0.6, 0.55],
    [1244, 1, 0.42],
    [1251, 0.7, 0.4],
    [1868, 0.45, 0.24],
    [2790, 0.4, 0.15],
    [4130, 0.22, 0.08],
  ];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let s = (rand() * 2 - 1) * 0.9 * Math.exp(-t / 0.003);
    for (const [f, g, d] of partials) s += g * Math.sin(6.2832 * f * t) * Math.exp(-t / d);
    out[i] = s;
  }
  return fadeEnds(normalize(out, 0.85), sr, 0.0005, 0.08);
}

/** Nocaute de desenho animado: assobio que despenca e mola que balança no fim. */
export function koSlide(sr: number, seed: number): Float32Array {
  const rand = rng(seed);
  const fall = 0.55,
    seconds = 1.15,
    n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (t < fall) {
      ph += (1250 * Math.pow(0.22, t / fall) + 14 * Math.sin(6.2832 * 9 * t)) / sr;
      out[i] = 0.6 * Math.sin(6.2832 * ph) * Math.min(1, t / 0.03) * Math.min(1, (fall - t) / 0.03);
    } else {
      const u = t - fall;
      ph += (150 + 70 * Math.sin(6.2832 * 11 * u) * Math.exp(-u / 0.25)) / sr;
      out[i] =
        (Math.sin(6.2832 * ph) + 0.4 * Math.sin(18.85 * ph)) *
        Math.min(1, u / 0.004) *
        Math.exp(-u / 0.17);
      out[i] += (rand() * 2 - 1) * 0.25 * Math.exp(-u / 0.01);
    }
  }
  return fadeEnds(normalize(out, 0.75), sr, 0.002, 0.03);
}

/** Ambulância nossa: três notas que escorregam uma na outra. Toca em laço; quem chega e some é o volume. */
export function siren(sr: number): Float32Array {
  const notes = [587, 880, 698],
    step = 0.23,
    seconds = notes.length * step * 4,
    n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  let ph = 0,
    f = notes[0];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    f += (notes[Math.floor(t / step) % notes.length] - f) * (1 - Math.exp(-1 / (sr * 0.018)));
    ph += f / sr;
    const s = Math.sin(6.2832 * ph) + 0.35 * Math.sin(18.85 * ph) + 0.12 * Math.sin(31.4 * ph);
    out[i] = s;
  }
  return fadeEnds(normalize(out, 0.7), sr);
}

/**
 * "Fo-ra!" de arquibancada, um grito por volta do laço: dezoito gargantas quase juntas,
 * F soprado, "ô" fechado, uma batida de língua e o "á" aberto que cai no fim.
 */
export function outChant(sr: number, seconds: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    o = new Float32Array(n),
    a = new Float32Array(n),
    out = new Float32Array(n);
  /** Sobe em `up`, fica, e fecha em `down`; tempos em segundos. */
  const gate = (t: number, from: number, to: number, up: number, down: number) =>
    Math.max(0, Math.min(1, (t - from) / up, (to - t) / down));
  for (let v = 0; v < 18; v++) {
    const f0 = (v % 4 === 0 ? 235 : 140) * (0.88 + rand() * 0.3),
      late = rand() * 0.05;
    let ph = rand();
    for (let i = 0; i < n; i++) {
      const t = i / sr - late;
      // a segunda sílaba é a forte: entra mais aguda e despenca
      const f = t < 0.36 ? f0 : f0 * (1.22 - 0.35 * Math.max(0, t - 0.38));
      ph += f / sr;
      if (ph >= 1) ph -= 1;
      const s = ph * 2 - 1;
      o[i] += s * gate(t, 0.08, 0.33, 0.04, 0.04);
      a[i] += s * gate(t, 0.37, 0.8, 0.025, 0.2);
    }
  }
  const o1 = resonator(480, 110, sr),
    o2 = resonator(850, 130, sr),
    a1 = resonator(760, 130, sr),
    a2 = resonator(1250, 170, sr),
    air = resonator(4200, 2600, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr,
      hiss = rand() * 2 - 1;
    const x = o[i] + hiss * 2 * gate(t, 0.1, 0.33, 0.04, 0.05),
      y = a[i] + hiss * 2.5 * gate(t, 0.39, 0.8, 0.03, 0.2);
    out[i] =
      o1(x) +
      0.6 * o2(x) +
      1.35 * (a1(y) + 0.7 * a2(y)) +
      5 * air(hiss) * gate(t, 0, 0.11, 0.03, 0.03);
  }
  return fadeEnds(normalize(out, 0.8), sr);
}

/** Assobio de dois dedos: sobe depressa, segura e escorrega para baixo. */
export function fingerWhistle(sr: number, seed: number): Float32Array {
  const rand = rng(seed);
  const seconds = 0.75,
    n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  const air = resonator(2600, 1200, sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f =
      t < 0.2
        ? 1500 + 1500 * Math.sin((t / 0.2) * 1.5708)
        : 3000 - 1300 * ((t - 0.2) / 0.55) ** 1.6;
    ph += (f + 25 * Math.sin(6.2832 * 7 * t)) / sr;
    const env = Math.min(1, t / 0.03) * Math.min(1, (seconds - t) / 0.18);
    out[i] = env * (Math.sin(6.2832 * ph) + 0.5 * air(rand() * 2 - 1));
  }
  return fadeEnds(normalize(out, 0.7), sr);
}

/** Labareda: sopro grave que acende, ronca e apaga, com estalos de brasa. */
export function flame(sr: number, seconds: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * seconds),
    out = new Float32Array(n);
  const spark = resonator(2600, 2200, sr);
  let low = 0,
    lower = 0,
    flick = 1,
    aim = 1,
    left = 0,
    pop = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n,
      x = rand() * 2 - 1;
    if (left-- <= 0) {
      left = Math.floor(sr * (0.015 + rand() * 0.05));
      aim = 0.45 + rand() * 0.55;
    }
    flick += (aim - flick) * 0.004;
    const f = 0.02 + 0.11 * Math.sin(Math.PI * Math.min(1, u * 1.6)) ** 2;
    low += (x - low) * f;
    lower += (low - lower) * f;
    if (rand() < 22 / sr) pop = 0.5 + rand() * 0.5;
    pop *= 0.9975;
    out[i] = (lower * 5 * flick + spark(x) * pop * 0.8) * Math.min(1, u / 0.08) * (1 - u) ** 1.3;
  }
  return fadeEnds(normalize(out, 0.85), sr, 0.005, 0.05);
}

/** Estrondo: pancada muito grave com cauda de ronco. */
export function boom(sr: number, seed: number): Float32Array {
  const rand = rng(seed);
  const n = Math.floor(sr * 1.1),
    out = new Float32Array(n);
  let ph = 0,
    rumble = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr,
      x = rand() * 2 - 1;
    ph += (38 + 95 * Math.exp(-t / 0.045)) / sr;
    rumble += (x - rumble) * 0.035;
    out[i] =
      Math.tanh(2.5 * Math.sin(6.2832 * ph) * Math.exp(-t / 0.2)) +
      2.6 * rumble * Math.exp(-t / 0.28) +
      0.5 * x * Math.exp(-t / 0.006);
  }
  return fadeEnds(normalize(out, 0.9), sr, 0.0005, 0.08);
}
