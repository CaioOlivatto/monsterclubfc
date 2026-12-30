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
