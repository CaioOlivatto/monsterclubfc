// Som da partida, todo sintetizado em WebAudio a partir dos MatchEvent.
// Os timbres são gerados uma vez; durante o jogo só se tocam buffers, o que mantém a CPU baixa.
import { PITCH } from "../sim/constants.ts";
import type {
  BodyZone,
  FightStyle,
  MatchEvent,
  MatchState,
  StrikeLevel,
  TeamId,
  TechniqueId,
  Vec3,
} from "../sim/types.ts";
import {
  bell,
  boom,
  choir,
  claps,
  crowdLoop,
  fingerWhistle,
  flame,
  koSlide,
  outChant,
  postHit,
  rustle,
  siren,
  smack,
  thump,
  whistle,
  whoosh,
} from "./synth.ts";
import { strikeTier, techniqueOf } from "./techniques.ts";

export interface MatchAudio {
  resume(): Promise<void>;
  handle(events: MatchEvent[], state: MatchState): void;
  update(state: MatchState, dt: number): void;
  setVolume(v: number): void;
  setMuted(m: boolean): void;
  setPaused(p: boolean): void;
  dispose(): void;
}

type SoundName =
  | "whistleShort"
  | "whistleLong"
  | "whistleFinal"
  | "kick"
  | "bounce"
  | "hands"
  | "post"
  | "net"
  | "tackle"
  | "clap"
  | "applause"
  | "choir"
  | "drum"
  | "roar"
  // luta
  | "punch"
  | "kickHit"
  | "knee"
  | "cloth"
  | "shove"
  | "guard"
  | "slap"
  | "swish"
  | "spin"
  | "fall"
  | "bell"
  | "ko"
  | "siren"
  | "outChant"
  | "fingers"
  | "flame"
  | "boom";

interface PlayOptions {
  gain: number;
  pan?: number;
  rate?: number;
  delay?: number;
  /** passa-baixa em Hz. */ lowpass?: number;
  /** passa-banda em Hz (vogal). */ band?: number;
  /** envelope em segundos; sem ele o buffer toca inteiro. */
  attack?: number;
  hold?: number;
  release?: number;
  /** começa a tocar a partir daqui, em segundos do buffer. */ offset?: number;
  /** conta no teto próprio da luta, para pancadaria não calar bola e apito. */ fight?: boolean;
}

interface Layer {
  s: SoundName;
  gain: number;
  rate?: number;
  delay?: number;
}
/** Camadas de cada golpe: o que se ouve quando ele acerta. */
const HITS: Record<TechniqueId, Layer[]> = {
  // boxe: seco
  jab: [{ s: "punch", gain: 0.9, rate: 1.2 }],
  cruzado: [{ s: "punch", gain: 1 }],
  gancho: [
    { s: "punch", gain: 1, rate: 0.85 },
    { s: "slap", gain: 0.5, delay: 0.01 },
  ],
  // karatê: curto e estalado
  soco_reto: [{ s: "punch", gain: 0.95, rate: 1.3 }],
  chute_frontal: [{ s: "kickHit", gain: 0.95, rate: 1.15 }],
  chute_lateral: [
    { s: "kickHit", gain: 1, rate: 0.95 },
    { s: "slap", gain: 0.5, rate: 1.1 },
  ],
  // kung fu: corrente
  socos_corrente: [
    { s: "punch", gain: 0.85, rate: 1.55 },
    { s: "punch", gain: 0.85, rate: 1.45, delay: 0.06 },
    { s: "punch", gain: 0.95, rate: 1.5, delay: 0.12 },
    { s: "punch", gain: 1.05, rate: 1.3, delay: 0.18 },
  ],
  chute_rapido: [
    { s: "kickHit", gain: 0.8, rate: 1.4 },
    { s: "kickHit", gain: 0.9, rate: 1.25, delay: 0.11 },
  ],
  chute_voador: [
    { s: "swish", gain: 0.6, rate: 0.7 },
    { s: "kickHit", gain: 1.1, rate: 0.95, delay: 0.04 },
  ],
  // muay thai: osso
  cotovelada: [
    { s: "guard", gain: 1, rate: 1.25 },
    { s: "punch", gain: 0.7, rate: 1.35 },
  ],
  canelada: [
    { s: "knee", gain: 0.9, rate: 1.15 },
    { s: "slap", gain: 0.9, rate: 0.7 },
  ],
  joelhada: [
    { s: "cloth", gain: 0.5 },
    { s: "knee", gain: 1.1, rate: 0.9, delay: 0.03 },
  ],
  // sumô: mão aberta e massa
  tapas: [
    { s: "slap", gain: 1.1, rate: 0.85 },
    { s: "slap", gain: 1, rate: 0.95, delay: 0.1 },
    { s: "slap", gain: 1.2, rate: 0.8, delay: 0.2 },
  ],
  agarra_empurra: [
    { s: "cloth", gain: 0.9, rate: 0.85 },
    { s: "shove", gain: 0.75, delay: 0.09 },
  ],
  empurrao: [
    { s: "slap", gain: 0.8, rate: 0.7 },
    { s: "shove", gain: 1, rate: 0.85, delay: 0.02 },
  ],
  // wrestling: agarra e joga
  gola: [
    { s: "cloth", gain: 1.1, rate: 1.1 },
    { s: "guard", gain: 0.4, rate: 0.8, delay: 0.04 },
  ],
  entrada_pernas: [
    { s: "cloth", gain: 0.6 },
    { s: "shove", gain: 0.6, rate: 1.2, delay: 0.03 },
    { s: "fall", gain: 0.9, delay: 0.26 },
  ],
  suplex: [
    { s: "cloth", gain: 0.8, rate: 0.9 },
    { s: "swish", gain: 0.6, rate: 0.6, delay: 0.12 },
    { s: "fall", gain: 1.3, rate: 0.8, delay: 0.42 },
  ],
  // jiu-jitsu: pano, chão e aperto
  pegada: [{ s: "cloth", gain: 1.4 }],
  queda: [
    { s: "cloth", gain: 1.1, rate: 0.9 },
    { s: "fall", gain: 0.9, rate: 1.05, delay: 0.24 },
  ],
  mata_leao: [
    { s: "cloth", gain: 1.3, rate: 0.75 },
    { s: "cloth", gain: 1.1, rate: 0.6, delay: 0.24 },
  ],
  // judô: pano e queda limpa
  puxao: [{ s: "cloth", gain: 1.3, rate: 1.25 }],
  ceifada: [
    { s: "cloth", gain: 0.9, rate: 1.1 },
    { s: "slap", gain: 0.5, rate: 0.7, delay: 0.05 },
    { s: "fall", gain: 0.8, rate: 1.1, delay: 0.22 },
  ],
  projecao: [
    { s: "cloth", gain: 1, rate: 1 },
    { s: "spin", gain: 0.8, rate: 1.2, delay: 0.05 },
    { s: "fall", gain: 1.2, rate: 0.9, delay: 0.36 },
  ],
  // capoeira: giro
  bencao: [{ s: "kickHit", gain: 0.85, rate: 1.05 }],
  rasteira: [
    { s: "tackle", gain: 0.7, rate: 1.1 },
    { s: "slap", gain: 0.7, rate: 0.7, delay: 0.05 },
    { s: "fall", gain: 0.6, rate: 1.15, delay: 0.2 },
  ],
  meia_lua: [
    { s: "spin", gain: 0.7 },
    { s: "kickHit", gain: 1, delay: 0.03 },
  ],
  // taekwondo: estalo
  chute_estalado: [
    { s: "slap", gain: 0.9, rate: 1.15 },
    { s: "kickHit", gain: 0.6, rate: 1.4 },
  ],
  chute_alto: [
    { s: "kickHit", gain: 0.95, rate: 1.1 },
    { s: "slap", gain: 0.6 },
  ],
  chute_giratorio: [
    { s: "spin", gain: 0.7, rate: 1.25 },
    { s: "kickHit", gain: 1.15, rate: 0.9, delay: 0.03 },
  ],
  // krav maga: curto e feio
  palma: [{ s: "slap", gain: 1.3, rate: 0.95 }],
  dedo_no_olho: [
    { s: "swish", gain: 0.4, rate: 1.8 },
    { s: "guard", gain: 0.9, rate: 1.7, delay: 0.02 },
  ],
  golpe_garganta: [
    { s: "guard", gain: 1.1, rate: 0.75 },
    { s: "knee", gain: 0.6, rate: 1.4 },
  ],
};
/** Golpes em sequência: um evento por acerto da simulação não pode reiniciar o som inteiro. */
const CHAINS = new Set<TechniqueId>(["socos_corrente", "chute_rapido", "tapas"]);
/** Onde pegou muda o timbre: cara seca, tronco abafado, perna estalada, braço no meio-termo. */
interface ZoneTone {
  rate: number;
  gain: number;
  lowpass?: number;
  extra?: { s: SoundName; gain: number; rate: number };
}
const FACE: ZoneTone = { rate: 1.12, gain: 0.85, extra: { s: "slap", gain: 0.9, rate: 1.35 } };
const TRUNK: ZoneTone = { rate: 0.84, gain: 1.15, lowpass: 420 };
const ARM: ZoneTone = { rate: 1, gain: 0.9, extra: { s: "guard", gain: 0.4, rate: 1.15 } };
const LEG: ZoneTone = { rate: 0.97, gain: 0.85, extra: { s: "slap", gain: 1.1, rate: 0.75 } };
const ZONES: Record<BodyZone, ZoneTone> = {
  face: FACE,
  body: TRUNK,
  armL: ARM,
  armR: ARM,
  legL: LEG,
  legR: LEG,
};
/** Vento de quem arma o golpe; agarrões quase não fazem. */
const SWING: Record<FightStyle, { s: SoundName; gain: number; rate: number }> = {
  boxe: { s: "swish", gain: 0.16, rate: 1.3 },
  karate: { s: "swish", gain: 0.18, rate: 1.45 },
  kungfu: { s: "swish", gain: 0.13, rate: 1.7 },
  muaythai: { s: "swish", gain: 0.2, rate: 1 },
  taekwondo: { s: "swish", gain: 0.24, rate: 0.85 },
  capoeira: { s: "spin", gain: 0.28, rate: 1 },
  sumo: { s: "swish", gain: 0.12, rate: 0.7 },
  wrestling: { s: "swish", gain: 0.12, rate: 0.8 },
  jiujitsu: { s: "cloth", gain: 0.12, rate: 1.3 },
  judo: { s: "cloth", gain: 0.12, rate: 1.2 },
  kravmaga: { s: "swish", gain: 0.12, rate: 1.6 },
};

interface Graph {
  ctx: BaseAudioContext;
  input: GainNode;
  /** sons de bola e apito: sem compressor, para manter o ataque por cima da torcida. */ fx: GainNode;
  master: GainNode;
  /** torcida de fundo; baixa um instante para o chute forte aparecer. */ crowdBus: GainNode;
  murmur: GainNode;
  excited: GainNode;
  excitedTone: BiquadFilterNode;
  sounds: Record<SoundName, AudioBuffer>;
  loops: AudioBufferSourceNode[];
  nodes: AudioNode[];
}

const CROWD_SOUNDS = new Set<SoundName>([
  "clap",
  "applause",
  "choir",
  "drum",
  "roar",
  "outChant",
  "fingers",
]);
/** Tocam em laço quando recebem `release`. */
const LOOPS = new Set<SoundName>(["roar", "siren", "outChant"]);
/** Um "Fo-ra!" por compasso. */
const CHANT_BEAT = 0.92;
const MAX_VOICES = 40;
const MAX_FIGHT_VOICES = 12;
/** Leve, médio e forte precisam se distinguir de ouvido. */
const TIER_GAIN: Record<StrikeLevel, number> = { 1: 1, 2: 1.1, 3: 1.2 };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Vozes não têm nada útil acima de 8 kHz; sintetizá-las a 16 kHz custa um terço. */
const VOICE_RATE = 16000;

function toBuffer(ctx: BaseAudioContext, rate: number, ...channels: Float32Array[]): AudioBuffer {
  const b = ctx.createBuffer(channels.length, channels[0].length, rate);
  channels.forEach((c, i) => b.getChannelData(i).set(c));
  return b;
}

/** Reto até 0,7 e arredondado daí para cima: a saída nunca passa de 0,95. */
function limiterCurve(): Float32Array<ArrayBuffer> {
  const n = 4097,
    c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 4,
      a = Math.abs(x);
    c[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
  }
  return c;
}

/** Gera os timbres em fatias, devolvendo a vez à tela entre uma e outra para não travar o jogo. */
async function buildSounds(ctx: BaseAudioContext): Promise<Record<SoundName, AudioBuffer>> {
  const sr = ctx.sampleRate,
    vr = VOICE_RATE;
  const make = async (rate: number, ...parts: (() => Float32Array)[]) => {
    const channels: Float32Array[] = [];
    for (const part of parts) {
      await new Promise<void>((done) => setTimeout(done, 0));
      channels.push(part());
    }
    return toBuffer(ctx, rate, ...channels);
  };
  return {
    whistleShort: await make(sr, () => whistle(sr, 0.26, 3)),
    whistleLong: await make(sr, () => whistle(sr, 0.85, 4)),
    whistleFinal: await make(sr, () => whistle(sr, 1.5, 5)),
    kick: await make(sr, () =>
      thump(sr, { from: 175, to: 62, decay: 0.05, click: 5, clickFreq: 1500, seconds: 0.24 }, 6),
    ),
    bounce: await make(sr, () =>
      thump(sr, { from: 135, to: 78, decay: 0.03, click: 2, clickFreq: 700, seconds: 0.14 }, 7),
    ),
    hands: await make(sr, () =>
      thump(sr, { from: 210, to: 110, decay: 0.026, click: 7, clickFreq: 950, seconds: 0.16 }, 8),
    ),
    post: await make(sr, () => postHit(sr, 9)),
    net: await make(sr, () =>
      rustle(sr, { seconds: 0.75, freq: 3400, bw: 3200, attack: 0.02, decay: 0.17, grain: 90 }, 10),
    ),
    tackle: await make(sr, () =>
      rustle(
        sr,
        { seconds: 0.32, freq: 1300, bw: 1500, attack: 0.008, decay: 0.08, grain: 60 },
        12,
      ),
    ),
    clap: await make(sr, () => claps(sr, 0.2, 45, 0.09, 13)),
    applause: await make(
      vr,
      () => claps(vr, 3, 420, 2.9, 14),
      () => claps(vr, 3, 420, 2.9, 15),
    ),
    choir: await make(
      vr,
      () => choir(vr, 4, 16),
      () => choir(vr, 4, 17),
    ),
    drum: await make(sr, () =>
      thump(sr, { from: 105, to: 54, decay: 0.13, click: 0.6, clickFreq: 300, seconds: 0.5 }, 18),
    ),
    roar: await make(
      vr,
      () => crowdLoop(vr, 7, 11),
      () => crowdLoop(vr, 7, 29),
    ),
    punch: await make(sr, () =>
      smack(sr, { from: 190, to: 85, decay: 0.035, snap: 5, snapFreq: 2100, seconds: 0.2 }, 21),
    ),
    kickHit: await make(sr, () =>
      smack(sr, { from: 160, to: 62, decay: 0.06, snap: 6, snapFreq: 1500, seconds: 0.3 }, 22),
    ),
    knee: await make(sr, () =>
      smack(sr, { from: 135, to: 52, decay: 0.075, snap: 2.6, snapFreq: 950, seconds: 0.34 }, 23),
    ),
    cloth: await make(sr, () =>
      rustle(sr, { seconds: 0.36, freq: 950, bw: 1100, attack: 0.03, decay: 0.12, grain: 45 }, 24),
    ),
    shove: await make(sr, () =>
      smack(sr, { from: 105, to: 44, decay: 0.12, snap: 1.6, snapFreq: 600, seconds: 0.5 }, 25),
    ),
    guard: await make(sr, () =>
      smack(sr, { from: 240, to: 150, decay: 0.018, snap: 4, snapFreq: 1100, seconds: 0.13 }, 26),
    ),
    slap: await make(sr, () =>
      smack(sr, { from: 420, to: 260, decay: 0.008, snap: 14, snapFreq: 2700, seconds: 0.16 }, 34),
    ),
    swish: await make(sr, () => whoosh(sr, 0.22, 1, 27)),
    spin: await make(sr, () => whoosh(sr, 0.46, 2, 28)),
    fall: await make(sr, () => {
      // Corpo na grama: baque duplo e folhas.
      const body = { from: 95, to: 46, decay: 0.08, snap: 0.9, snapFreq: 480, seconds: 0.45 };
      const hit = smack(sr, body, 30);
      const grass = { seconds: 0.45, freq: 2100, bw: 2200, attack: 0.01, decay: 0.11, grain: 70 };
      const leaves = rustle(sr, grass, 31);
      const second = Math.floor(sr * 0.11);
      return hit.map(
        (v, i) => 0.7 * v + 0.3 * leaves[i] + (i > second ? 0.3 * hit[i - second] : 0),
      );
    }),
    bell: await make(sr, () => bell(sr, 1.6, 32)),
    ko: await make(sr, () => koSlide(sr, 33)),
    siren: await make(vr, () => siren(vr)),
    outChant: await make(vr, () => outChant(vr, CHANT_BEAT, 37)),
    fingers: await make(sr, () => fingerWhistle(sr, 38)),
    flame: await make(vr, () => flame(vr, 1.9, 35)),
    boom: await make(vr, () => boom(vr, 36)),
  };
}

function buildGraph(ctx: BaseAudioContext, sounds: Record<SoundName, AudioBuffer>): Graph {
  const crowd = sounds.roar;
  const input = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 10;
  comp.ratio.value = 6;
  comp.attack.value = 0.004;
  comp.release.value = 0.22;
  const pre = ctx.createGain();
  pre.gain.value = 0.25; // a curva cobre -4..4
  const fx = ctx.createGain();
  fx.gain.value = 1.8; // compensa o ganho que o compressor dá à torcida
  fx.connect(pre);
  const shaper = ctx.createWaveShaper();
  shaper.curve = limiterCurve();
  const master = ctx.createGain();
  master.gain.value = 0;
  input.connect(comp).connect(pre).connect(shaper).connect(master).connect(ctx.destination);

  const loop = (rate: number, offset: number) => {
    const s = ctx.createBufferSource();
    s.buffer = crowd;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, offset);
    return s;
  };
  const crowdBus = ctx.createGain();
  crowdBus.connect(input);
  const low = loop(0.86, 0),
    high = loop(1.17, 3.1);
  const lowTone = ctx.createBiquadFilter();
  lowTone.type = "lowpass";
  lowTone.frequency.value = 1100;
  const murmur = ctx.createGain();
  murmur.gain.value = 0.16;
  low.connect(lowTone).connect(murmur).connect(crowdBus);
  const excitedTone = ctx.createBiquadFilter();
  excitedTone.type = "bandpass";
  excitedTone.frequency.value = 800;
  excitedTone.Q.value = 0.5;
  const excited = ctx.createGain();
  excited.gain.value = 0;
  high.connect(excitedTone).connect(excited).connect(crowdBus);

  return {
    ctx,
    input,
    fx,
    master,
    crowdBus,
    murmur,
    excited,
    excitedTone,
    sounds,
    loops: [low, high],
    nodes: [
      low,
      high,
      lowTone,
      murmur,
      excitedTone,
      excited,
      crowdBus,
      input,
      fx,
      comp,
      pre,
      shaper,
      master,
    ],
  };
}

/** Sem argumento cria o próprio AudioContext no primeiro resume() (precisa ser num clique ou tecla). */
export function createAudio(context?: BaseAudioContext): MatchAudio {
  let graph: Graph | null = null;
  let ctx: BaseAudioContext | null = null;
  let building: Promise<void> | null = null;
  let disposed = false,
    muted = false,
    paused = false,
    volume = 0.8;
  let suspendTimer: ReturnType<typeof setTimeout> | undefined;
  let excitement = 0.1,
    boost = 0,
    sinceUpdate = 1,
    nextChant = 14,
    nextShout = 0,
    nextSqueeze = 0,
    fightVoices = 0;
  /** volume de fundo da torcida: cai no silêncio do cartão e do nocaute. */
  let hush = 1,
    cardStage: string | null = null,
    nextWorry = 0,
    redFor: number | undefined;
  const carried = new Set<number>(),
    /** caiu fora da briga: a maca vem mesmo que ele volte depois */ fieldKo = new Set<number>();
  let sceneT = 0;
  const voices = new Set<{ src: AudioBufferSourceNode; nodes: AudioNode[] }>();
  const lastPlayed = new Map<string, number>();

  const ownContext = () => (ctx && !context ? (ctx as AudioContext) : null);

  function applyMaster() {
    if (!graph) return;
    const now = graph.ctx.currentTime;
    graph.master.gain.cancelScheduledValues(now);
    graph.master.gain.setTargetAtTime(muted || paused ? 0 : volume, now, 0.03);
  }

  function play(name: SoundName, o: PlayOptions) {
    if (!graph || voices.size >= MAX_VOICES || o.gain <= 0.001) return;
    if (o.fight && fightVoices >= MAX_FIGHT_VOICES) return;
    const { ctx, sounds, input, fx } = graph;
    const at = ctx.currentTime + (o.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = sounds[name];
    src.playbackRate.value = o.rate ?? 1;
    const nodes: AudioNode[] = [src];
    const chain = (n: AudioNode) => {
      nodes[nodes.length - 1].connect(n);
      nodes.push(n);
    };
    if (o.band || o.lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = o.band ? "bandpass" : "lowpass";
      f.frequency.value = o.band ?? o.lowpass ?? 1000;
      f.Q.value = o.band ? 0.8 : 0.5;
      chain(f);
    }
    const g = ctx.createGain();
    chain(g);
    if (o.release) {
      const attack = o.attack ?? 0.01,
        end = at + attack + (o.hold ?? 0);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(o.gain, at + attack);
      g.gain.setValueAtTime(o.gain, end);
      g.gain.setTargetAtTime(0, end, o.release / 4);
      src.loop = LOOPS.has(name);
      src.start(at, o.offset ?? 0);
      src.stop(end + o.release * 1.5);
    } else {
      g.gain.value = o.gain;
      src.start(at);
    }
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      chain(p);
    }
    nodes[nodes.length - 1].connect(CROWD_SOUNDS.has(name) ? input : fx);
    const voice = { src, nodes };
    voices.add(voice);
    if (o.fight) fightVoices++;
    src.onended = () => {
      if (o.fight) fightVoices--;
      for (const n of nodes) n.disconnect();
      voices.delete(voice);
    };
  }

  /** Evita metralhadora quando a simulação repete o mesmo evento em passos vizinhos. */
  function ready(key: string, gap: number): boolean {
    const now = graph!.ctx.currentTime,
      last = lastPlayed.get(key);
    if (last !== undefined && now - last < gap) return false;
    lastPlayed.set(key, now);
    return true;
  }

  const panOf = (pos: Vec3 | undefined, state: MatchState) =>
    clamp((pos ?? state.ball.pos).x / PITCH.halfLength, -1, 1) * 0.65;

  function kickSound(power: number, pan: number) {
    if (!ready("kick", 0.05)) return;
    play("kick", {
      gain: 0.28 + 1.25 * power,
      pan,
      rate: 1.3 - 0.4 * power,
      lowpass: 900 + 7000 * power * power,
    });
    if (power > 0.5) duck(0.6 * power);
  }

  /** Abaixa a torcida por um instante para o impacto aparecer. */
  function duck(depth: number) {
    const now = graph!.ctx.currentTime,
      bus = graph!.crowdBus.gain;
    bus.cancelScheduledValues(now);
    bus.setTargetAtTime(hush * (1 - depth), now, 0.01);
    bus.setTargetAtTime(hush, now + 0.13, 0.12);
  }

  function fightHit(e: MatchEvent, state: MatchState, pan: number) {
    const technique = techniqueOf(e, state),
      tier = strikeTier(e, state);
    // Golpes simultâneos em lutas diferentes soam juntos; o mesmo golpe repetido, não.
    if (!ready(`hit${e.player ?? -1}`, CHAINS.has(technique) ? 0.24 : 0.07)) return;
    const power = clamp(e.power ?? 0.4, 0, 1); // golpe comum fica perto de 0,4
    const gain = 0.46 * (0.35 + 0.65 * power) * TIER_GAIN[tier],
      slower = 1 - 0.07 * (tier - 1);
    const tone = e.zone && ZONES[e.zone];
    for (const l of HITS[technique]) {
      // A queda no gramado não muda com a parte do corpo que o golpe pegou.
      const t = l.s === "fall" ? undefined : tone;
      play(l.s, {
        gain: gain * l.gain * (t?.gain ?? 1),
        lowpass: t?.lowpass,
        rate: (l.rate ?? 1) * (t?.rate ?? 1) * slower * (0.95 + 0.1 * ((state.t * 13.7) % 1)),
        delay: l.delay,
        pan,
        fight: true,
      });
    }
    if (tone?.extra) {
      const { s, gain: k, rate } = tone.extra;
      play(s, { gain: gain * k, rate: rate * slower, pan, fight: true });
    }
    if (tier > 1) {
      play("shove", { gain: 0.18 * gain * tier, rate: 0.95, pan, fight: true });
      duck(0.25 + 0.12 * tier);
    }
    if (tier === 3 || (tier === 2 && power > 0.45) || power > 0.8)
      gasp(tier === 3 ? 0.95 : 0.7, pan);
  }

  function boo(strength: number, delay = 0.25) {
    if (!ready("boo", 3)) return;
    play("choir", {
      gain: 0.7 * strength,
      band: 300,
      rate: 0.74,
      attack: 0.3,
      hold: 0.8,
      release: 1.5,
      delay,
    });
  }

  /** Apito do juiz conforme o peso: advertência leve, parada dupla, amarelo firme, expulsão longa. */
  function refereeCall(events: MatchEvent[], state: MatchState): boolean {
    const has = (t: MatchEvent["type"]) => events.find((e) => e.type === t);
    const red = has("red"),
      gone = has("refSendOff");
    // A saída de campo vem segundos depois do cartão: não apita de novo.
    const off = red ?? (gone && gone.player !== redFor ? gone : undefined);
    if (red || state.t < sceneT) redFor = red?.player;
    const call = off ?? has("yellow") ?? has("refStop") ?? has("refWarn");
    if (!call) return false;
    if (!ready("card", 0.6)) return true;
    // Cena do cartão: aqui só para o jogo; o apito e a torcida vêm quando o juiz mostra.
    if (state.card?.stage === "arrive") {
      if (ready("whistle", 0.3)) play("whistleShort", { gain: 0.42 });
      return true;
    }
    if (off || call.type === "yellow") {
      if (ready("cardShown", 2.5)) showCard(!!off, call.team === 0, panOf(call.pos, state));
    } else if (call.type === "refStop") {
      for (let i = 0; i < 3; i++) play("whistleShort", { gain: 0.4, delay: i * 0.3 });
    } else if (call.player !== undefined && state.referee?.marked?.[call.player]) {
      // Bronca em quem deu nocaute: dois apitos secos e o "iiih" da torcida.
      play("whistleShort", { gain: 0.38, delay: 0.3 });
      play("whistleShort", { gain: 0.4, delay: 0.62 });
      const cry = { attack: 0.25, hold: 0.35, release: 1.1, delay: 0.9 };
      play("choir", { ...cry, gain: 0.5, band: 420, rate: 0.95 });
      play("choir", { ...cry, gain: 0.25, band: 1500, rate: 1.05 });
    } else play("whistleShort", { gain: 0.26, rate: 1.06 });
    return true;
  }

  function showCard(red: boolean, ours: boolean, pan: number) {
    // Quem é punido sendo da casa rende vaia; do visitante, festa.
    if (red) {
      play("whistleLong", { gain: 0.5, rate: 0.94 });
      // Depois da briga com o juiz já houve apito de sobra: basta um.
      if (graph!.ctx.currentTime - (lastPlayed.get("refAttack") ?? -99) > 12)
        play("whistleLong", { gain: 0.52, rate: 0.9, delay: 0.98 });
      gasp(0.8, pan);
      revolt(ours);
      boost = Math.max(boost, 0.7);
    } else {
      play("whistleShort", { gain: 0.36 });
      play("whistleLong", { gain: 0.44, rate: 1.04, delay: 0.34 });
      if (ours) boo(0.8, 0.6);
      boost = Math.max(boost, 0.35);
    }
  }

  /**
   * Expulsão: a torcida punida vaia cada vez mais alto, assobia e puxa o "Fo-ra! Fo-ra!";
   * a outra faz festa do seu lado. A casa é maioria e fica à esquerda.
   */
  function revolt(ours: boolean) {
    if (!ready("revolt", 6)) return;
    lastPlayed.set("boo", graph!.ctx.currentTime);
    const k = ours ? 1 : 0.72,
      angry = ours ? -0.2 : 0.4,
      glad = -angry;
    const swell = { attack: 2, hold: 2.4, release: 2.6, pan: angry };
    play("choir", { ...swell, gain: 0.85 * k, band: 300, rate: 0.72, delay: 0.5 });
    play("roar", { ...swell, gain: 0.5 * k, band: 620, rate: 0.95, delay: 0.7 });
    // O coro entra depois dos apitos, com o bumbo no tempo do "ra".
    const from = 1.9,
      beats = ours ? 6 : 5;
    play("outChant", {
      gain: 1.4 * k,
      pan: angry,
      delay: from,
      attack: 1.6,
      hold: beats * CHANT_BEAT - 1.65,
      release: 0.12,
    });
    for (let i = 0; i < beats; i++)
      play("drum", {
        gain: (0.26 + 0.05 * i) * k,
        pan: angry,
        delay: from + i * CHANT_BEAT + 0.38,
      });
    for (const [delay, rate, pan, gain] of [
      [0.9, 1, -0.6, 0.1],
      [1.7, 0.86, 0.35, 0.13],
      [2.5, 1.1, -0.15, 0.12],
      [3.4, 0.93, 0.6, 0.15],
      [4.5, 1.04, -0.45, 0.14],
      [5.6, 0.89, 0.1, 0.1],
    ])
      play("fingers", { gain: gain * k, rate, pan: clamp(pan + angry, -0.8, 0.8), delay });
    const party = 1.3 - k;
    play("applause", { gain: 0.5 * party, pan: glad, delay: 0.9 });
    play("applause", { gain: 0.45 * party, pan: glad, delay: 3.2, rate: 0.95 });
    play("choir", {
      gain: 0.8 * party,
      band: 760,
      rate: 1.22,
      attack: 0.15,
      hold: 1,
      release: 1.4,
      pan: glad,
      delay: 0.8,
    });
  }

  /** O resgate dura o quanto a cena dura (render/ambulance.ts): chega em 2 s, carrega e vai embora. */
  function ambulanceRun(p: MatchState["players"][number], state: MatchState) {
    if (!ready("siren", 6)) return;
    const pan = panOf(p.pos, state) * 0.8,
      away = 4.3 + Math.max(0, 32.6 - Math.abs(p.pos.z)) / 6.6;
    // Vem de longe (abafada e baixa) e chega; a segunda camada é a de perto.
    play("siren", { gain: 0.07, pan, lowpass: 800, attack: 0.5, hold: 0.9, release: 0.6 });
    play("siren", { gain: 0.15, rate: 1.03, pan, attack: 1.7, hold: 0.25, release: 0.4 });
    // Porta: trinco, batida e o baú que ressoa.
    const door = (delay: number, gain: number) => {
      play("guard", { gain: 0.45 * gain, rate: 0.8, pan, delay });
      play("shove", { gain: 0.6 * gain, rate: 1.25, pan, delay: delay + 0.09 });
      play("drum", { gain: 0.22 * gain, rate: 1.5, pan, delay: delay + 0.09 });
    };
    door(2.35, 0.8);
    door(away - 0.55, 1);
    door(away - 0.25, 0.85);
    play("siren", {
      gain: 0.13,
      rate: 0.95,
      pan,
      delay: away,
      attack: 0.12,
      hold: 0.7,
      release: 3.4,
    });
    play("siren", {
      gain: 0.05,
      rate: 0.93,
      pan,
      lowpass: 700,
      delay: away + 1.2,
      attack: 0.8,
      hold: 0.8,
      release: 3.6,
    });
  }

  /** Cena do cartão, nocaute no gramado e maca: seguem o estado, não os eventos. */
  function watchScenes(state: MatchState, now: number) {
    if (state.t < sceneT) for (const x of [carried, fieldKo]) x.clear(); // partida nova com o mesmo som
    sceneT = state.t;
    const card = state.card ?? null,
      stage = card?.stage ?? null;
    if (card && stage !== cardStage) {
      const who = state.players[card.player],
        ours = who?.team === 0,
        pan = panOf(who?.pos, state);
      if (stage === "arrive" && ready("whistle", 0.3)) play("whistleShort", { gain: 0.42 });
      if (stage === "show" && card.card !== "warning" && ready("cardShown", 2.5))
        showCard(card.card === "red", ours, pan);
      if (stage === "react") {
        // Dois "ôôô" curtos de quem não concorda.
        for (const [delay, k] of [
          [0.1, 1],
          [0.75, 0.75],
        ])
          play("choir", {
            gain: 0.42 * k * (ours ? 1 : 0.7),
            band: 520,
            rate: 1.06,
            attack: 0.06,
            hold: 0.2,
            release: 0.6,
            delay,
          });
      }
      if (stage === "leave" && card.card === "red") {
        // Se a escolha demorou e o coro já acabou, ele volta mais curto na saída.
        if (now - (lastPlayed.get("revolt") ?? -99) > 7.5) {
          const k = ours ? 0.85 : 0.6;
          boo(k, 0.1);
          play("outChant", {
            gain: 1.25 * k,
            pan: ours ? -0.2 : 0.4,
            attack: 0.1,
            hold: 3 * CHANT_BEAT - 0.15,
            release: 0.12,
          });
        }
      } else if (stage === "leave" && card.card === "yellow") {
        if (ours) boo(0.6, 0.2);
        else {
          play("applause", { gain: 0.24, delay: 0.2 });
          play("choir", {
            gain: 0.5,
            band: 700,
            rate: 1.15,
            attack: 0.2,
            hold: 0.7,
            release: 1,
            delay: 0.3,
          });
        }
      }
    }
    cardStage = stage;

    let fallen = false;
    for (const p of state.players) {
      if (p.action === "ko" && p.outTime === Infinity && state.phase !== "duel") fallen = true;
      // A maca entra 0,9 s depois da queda, junto com a cena do resgate; antes do fim da briga, não.
      const due =
        p.action === "stretcher" ||
        (p.action === "ko" &&
          p.actionTime > 0.85 &&
          state.phase !== "duel" &&
          (p.outTime === Infinity || fieldKo.has(p.id)));
      if (!due) {
        if (p.action !== "ko") {
          carried.delete(p.id); // voltou ao jogo: pode sair de novo
          fieldKo.delete(p.id);
        }
        continue;
      }
      if (carried.has(p.id)) continue;
      carried.add(p.id);
      if (p.outTime === Infinity) ambulanceRun(p, state);
      // Passos apressados, a lona e o aplauso de respeito.
      const pan = panOf(p.pos, state);
      for (let i = 0; i < 12; i++)
        play("bounce", {
          gain: 0.3 + 0.06 * (i % 2),
          rate: 0.72 + 0.1 * (i % 2),
          lowpass: 900,
          delay: i * 0.17,
          pan,
        });
      play("cloth", { gain: 0.4, rate: 0.75, delay: 0.5, pan });
      play("cloth", { gain: 0.45, rate: 0.62, delay: 1.5, pan });
      for (let i = 0; i < 2; i++)
        play("applause", { gain: 0.24, rate: 0.92, delay: 1.9 + i * 1.5 });
    }
    const level = state.phase === "goal" ? 1 : fallen ? 0.35 : stage === "arrive" ? 0.3 : 1;
    if (level !== hush) {
      hush = level;
      const bus = graph!.crowdBus.gain;
      bus.cancelScheduledValues(now);
      bus.setTargetAtTime(hush, now, hush < 1 ? 0.12 : 0.6);
    }
    if (fallen && now >= nextWorry) {
      // Torcida apreensiva: murmúrio grave que sobe e desce, sem festa.
      nextWorry = now + 2.1;
      const worry = { attack: 0.7, hold: 0.3, release: 1.3, delay: 0.9 };
      play("choir", { ...worry, gain: 0.34, band: 260, rate: 0.7 });
      play("roar", { ...worry, gain: 0.12, band: 480, rate: 0.8 });
    }
  }

  /** Aperto no chão: pano esticando e um coração que acelera até soltar ou apagar. */
  function holdSound(state: MatchState, now: number) {
    const h = state.duel?.hold;
    if (!h || now < nextSqueeze) return;
    const choke = h.kind === "choke";
    nextSqueeze = now + (choke ? 0.75 - 0.35 * clamp(h.progress, 0, 1) : 0.7);
    if (choke) {
      play("drum", { gain: 0.5, rate: 1.05, fight: true });
      play("drum", { gain: 0.32, rate: 0.95, delay: 0.17, fight: true });
    }
    play("cloth", { gain: choke ? 0.22 : 0.3, rate: 0.7, fight: true });
  }

  /** A roda em volta da luta: "Ei! Ei! Ei!" que acelera conforme a briga se arrasta. */
  function duelShout(state: MatchState, now: number) {
    const d = state.duel;
    if (state.phase !== "duel" || !d || d.stage !== "fight" || now < nextShout) return;
    const heat = clamp(d.t / 25, 0, 1); // sem relógio: a roda esquenta com a duração
    nextShout = now + 0.62 - 0.2 * heat;
    const pan = clamp(d.center.x / PITCH.halfLength, -1, 1) * 0.3;
    const k = 0.75 + 0.35 * heat;
    const shout = { attack: 0.03, hold: 0.07, release: 0.2, offset: 0.4, pan };
    play("choir", { ...shout, gain: 0.5 * k, band: 520, rate: 1.12 });
    play("choir", { ...shout, gain: 0.3 * k, band: 1750, rate: 1.2 });
    play("clap", { gain: 0.2 * k, pan });
  }

  function gasp(strength: number, pan: number) {
    if (!ready("gasp", 1.2)) return;
    // "uuuh": vogal fechada, com um pouco da segunda formante para soar como gente.
    play("choir", {
      gain: 0.75 * strength,
      band: 360,
      pan: pan * 0.4,
      attack: 0.09,
      hold: 0.45,
      release: 1.3,
    });
    play("choir", {
      gain: 0.24 * strength,
      band: 820,
      rate: 1.04,
      pan: pan * 0.4,
      attack: 0.09,
      hold: 0.35,
      release: 1.1,
    });
    play("roar", { gain: 0.3 * strength, band: 700, attack: 0.08, hold: 0.4, release: 1.6 });
  }

  function goalRoar(team: TeamId | undefined) {
    if (!ready("goal", 3)) return;
    const k = team === 1 ? 0.45 : 1; // time 0 joga em casa
    play("roar", {
      gain: 1.25 * k,
      band: 950,
      rate: 1.22,
      attack: 0.16,
      hold: 2.6 * k + 0.6,
      release: 5 * k + 1.5,
    });
    play("choir", { gain: 0.8 * k, band: 740, rate: 1.22, attack: 0.12, hold: 1.3, release: 1.8 });
    play("choir", { gain: 0.4 * k, band: 1250, rate: 1.3, attack: 0.15, hold: 1.2, release: 1.7 });
    play("applause", { gain: 0.42 * k, delay: 1.6 });
    play("applause", { gain: 0.34 * k, delay: 3.4, rate: 0.94 });
    boost = k;
    if (team === 0) chant(5.2, 0.8);
  }

  /** Tum, tum, tá-tá-tá: palmas e bumbo da torcida da casa. */
  function chant(delay: number, strength: number) {
    const beat = 0.42;
    for (let bar = 0; bar < 2; bar++) {
      for (const b of [0, 1, 2, 2.5, 3]) {
        const at = delay + (bar * 4 + b) * beat;
        play("clap", { gain: 0.2 * strength, delay: at, pan: -0.25, rate: 0.96 + 0.03 * b });
        if (b < 3 && b !== 2.5) play("drum", { gain: 0.3 * strength, delay: at, pan: -0.25 });
      }
    }
  }

  function handle(events: MatchEvent[], state: MatchState) {
    if (!graph || paused || events.length === 0) return;
    // kick, pass e shot podem descrever o mesmo toque: soa só o mais forte.
    let kick = -1,
      kickPos: Vec3 | undefined;
    // O apito com peso próprio toma o lugar do apito comum do mesmo instante.
    const called = refereeCall(events, state);
    for (const e of events) {
      const pan = panOf(e.pos, state);
      switch (e.type) {
        case "kick":
        case "pass":
        case "shot": {
          const power = clamp(e.power ?? (e.type === "shot" ? 0.8 : 0.35), 0, 1);
          if (power > kick) {
            kick = power;
            kickPos = e.pos;
          }
          if (e.type === "shot") boost = Math.max(boost, 0.35);
          break;
        }
        case "skill":
          if (ready("skill", 0.15)) play("kick", { gain: 0.14, pan, rate: 1.4, lowpass: 1200 });
          break;
        case "bounce": {
          const power = clamp(e.power ?? 0.4, 0, 1);
          if (power > 0.04 && ready("bounce", 0.06))
            play("bounce", { gain: 0.08 + 0.45 * power, pan, rate: 1.1 - 0.2 * power });
          break;
        }
        case "post":
          if (ready("post", 0.12))
            play("post", { gain: 0.4 + 0.35 * clamp(e.power ?? 0.7, 0, 1), pan });
          gasp(1, pan);
          break;
        case "net":
          if (ready("net", 0.4))
            play("net", { gain: 0.3 + 0.35 * clamp(e.power ?? 0.7, 0, 1), pan });
          break;
        case "goal":
          goalRoar(e.team);
          break;
        case "save":
          if (ready("hands", 0.1)) play("hands", { gain: 0.6, pan });
          gasp(0.85, pan);
          if (ready("applause", 3))
            play("applause", { gain: e.team === 1 ? 0.12 : 0.26, delay: 0.9 });
          break;
        case "catch":
          if (ready("hands", 0.1)) play("hands", { gain: 0.42, pan, rate: 0.88 });
          break;
        case "nearMiss":
          gasp(1, pan);
          break;
        case "tackle":
          if (ready("tackle", 0.12))
            play("tackle", { gain: 0.2 + 0.25 * clamp(e.power ?? 0.5, 0, 1), pan });
          break;
        case "foul":
          // Falta sofrida pelo time da casa irrita mais o estádio.
          boo(e.team === 1 ? 1 : 0.45);
          break;
        case "refIgnore":
          // "Ô, juiz!": reclama mais quando quem apanhou é da casa.
          if (ready("complain", 2)) {
            const k = e.team === 1 ? 1 : 0.6;
            const cry = { attack: 0.06, hold: 0.25, release: 0.7, delay: 0.2 };
            play("choir", { ...cry, gain: 0.6 * k, band: 560, rate: 1.1 });
            play("choir", { ...cry, gain: 0.35 * k, band: 950, rate: 1.18 });
            boo(0.9 * k, 0.75);
          }
          break;
        case "refAttack":
          // Cada soco no juiz repete o evento: só a pancada.
          if ((e.power ?? 0) >= 1 && ready("refHit", 0.2)) {
            play("punch", { gain: 0.5, pan });
            play("cloth", { gain: 0.35, pan });
          }
          // Espanto, depois o estádio inteiro de pé.
          if (ready("refAttack", 10)) {
            gasp(1, pan);
            play("shove", { gain: 0.5, rate: 0.9, pan });
            play("roar", {
              gain: 0.7,
              band: 1000,
              rate: 1.2,
              attack: 0.5,
              hold: 1.4,
              release: 2.2,
              delay: 0.3,
            });
            for (let i = 0; i < 4; i++)
              play("whistleShort", { gain: 0.4, rate: 1.05, delay: 0.9 + i * 0.24 });
            boost = Math.max(boost, 0.8);
          }
          break;
        case "suspension":
          // Sentença: dois bumbos e o "uuuh" grave.
          if (ready("suspension", 2)) {
            play("drum", { gain: 0.5, rate: 0.85 });
            play("drum", { gain: 0.6, rate: 0.75, delay: 0.42 });
            play("choir", {
              gain: 0.6,
              band: 340,
              rate: 0.85,
              attack: 0.15,
              hold: 0.6,
              release: 1.3,
              delay: 0.6,
            });
          }
          break;
        case "furyReady":
          if (ready("fury", 1.5)) {
            play("flame", { gain: 0.3, rate: 1.25 });
            play("roar", { gain: 0.4, band: 900, attack: 0.7, hold: 0.4, release: 1.4 });
            boost = Math.max(boost, 0.5);
          }
          break;
        case "fireShot":
          if (ready("fire", 1)) {
            play("boom", { gain: 0.75, rate: 1.25, pan });
            play("flame", { gain: 0.65, pan });
            duck(0.6);
            boost = Math.max(boost, 0.8);
          }
          break;
        case "fireGoal":
          // Soma-se à explosão do gol; o estrondo é o goleiro indo junto com a bola.
          if (ready("fireEnd", 1)) {
            play("boom", { gain: 0.95, rate: 0.95, pan });
            play("flame", { gain: 0.4, rate: 0.85, pan, delay: 0.05 });
            goalRoar(e.team);
            const k = e.team === 1 ? 0.45 : 1;
            play("roar", {
              gain: 0.6 * k,
              band: 1300,
              rate: 1.35,
              attack: 0.3,
              hold: 2.2,
              release: 3,
            });
          }
          break;
        case "fireSaved":
          if (ready("fireEnd", 1)) {
            play("boom", { gain: 0.55, rate: 1.5, pan });
            play("hands", { gain: 0.75, rate: 0.8, pan });
            play("flame", { gain: 0.25, rate: 1.6, pan });
            gasp(1, pan);
            if (ready("applause", 3)) play("applause", { gain: 0.34, delay: 0.7 });
          }
          break;
        case "strike": {
          const w = SWING[e.fight ?? "boxe"];
          const k = [0.8, 1.2, 1.7][strikeTier(e, state) - 1];
          if (ready(`swing${e.player ?? -1}`, 0.12))
            play(w.s, { gain: 2.4 * w.gain * k, rate: w.rate / Math.sqrt(k), pan, fight: true });
          break;
        }
        case "hit":
          fightHit(e, state, pan);
          break;
        case "block":
          if (ready("guard", 0.07))
            play("guard", {
              gain: e.heavy ? 0.55 : 0.4,
              rate: e.heavy ? 0.85 : 1,
              pan,
              fight: true,
            });
          break;
        case "down":
          if (ready("fall", 0.1)) play("fall", { gain: 0.5, pan, fight: true });
          break;
        case "ko":
          if (!state.duel && e.player !== undefined && state.players[e.player]?.index !== 0)
            fieldKo.add(e.player);
          // Fora do teto da luta: nocaute sempre se ouve.
          if (!ready("ko", 0.8)) break;
          play("ko", { gain: 0.34, pan: pan * 0.5, delay: 0.05 });
          play("fall", { gain: 0.65, rate: 0.85, pan, delay: 0.6 });
          gasp(1, pan);
          boost = Math.max(boost, 0.7);
          break;
        case "duelStart":
          // Luta no canto do lance, com o jogo correndo, ganha um sino distante.
          if (ready("bell", 0.8)) {
            const k = state.phase === "duel" ? 1 : 0.3;
            play("bell", { gain: 0.34 * k });
            play("bell", { gain: 0.38 * k, delay: 0.26 });
            boost = Math.max(boost, 0.6 * k);
            nextShout = graph.ctx.currentTime + 0.8;
          }
          break;
        case "duelEnd":
          if (ready("bell", 0.8)) {
            const k = state.phase === "duel" || state.duel?.sides.some((d) => d.human) ? 1 : 0.3;
            for (let i = 0; i < 3; i++) play("bell", { gain: 0.36 * k, delay: i * 0.19 });
            if (ready("applause", 3)) play("applause", { gain: 0.34 * k, delay: 0.5 });
          }
          break;
        case "challenge":
          // Chamado: dois toques de bumbo e o "ôôô" que vai crescendo até a resposta.
          if (ready("challenge", 1.5)) {
            play("drum", { gain: 0.26 });
            play("drum", { gain: 0.32, delay: 0.24 });
            const swell = { attack: 1.1, hold: 0.3, release: 0.8, pan: pan * 0.3 };
            play("choir", { ...swell, gain: 0.75, band: 480, rate: 1.05 });
            play("roar", { ...swell, gain: 0.5, band: 850, rate: 1.1 });
            boost = Math.max(boost, 0.5);
          }
          break;
        case "challengeAccept":
          // Explode, mas abaixo do gol: a maior festa continua sendo do futebol.
          if (ready("accept", 1.5)) {
            play("roar", { gain: 0.85, band: 950, rate: 1.2, attack: 0.08, hold: 0.8, release: 2 });
            play("choir", {
              gain: 0.7,
              band: 760,
              rate: 1.25,
              attack: 0.07,
              hold: 0.6,
              release: 1,
            });
            play("applause", { gain: 0.26, delay: 0.3 });
            boost = Math.max(boost, 0.7);
          }
          break;
        case "challengeRefuse":
        case "flee":
          // A recusa pode vir com os dois eventos: uma vaia só.
          if (ready("flee", 1.5)) {
            play("spin", { gain: 0.3, rate: 1.3, pan, fight: true });
            play("choir", {
              gain: 1,
              band: 300,
              rate: 0.74,
              attack: 0.2,
              hold: 0.5,
              release: 1.2,
              pan: pan * 0.4,
            });
          }
          break;
        case "whistle": {
          const kind = e.whistle ?? "short";
          if ((called && kind !== "final") || !ready("whistle", 0.3)) break;
          if (kind === "final") {
            play("whistleShort", { gain: 0.42 });
            play("whistleShort", { gain: 0.42, delay: 0.42 });
            play("whistleFinal", { gain: 0.45, delay: 0.84 });
          } else
            play(kind === "long" ? "whistleLong" : "whistleShort", {
              gain: 0.42 * (0.4 + 0.6 * clamp(e.power ?? 1, 0, 1)),
            });
          break;
        }
        case "halfTime":
        case "fullTime":
          if (ready("applause", 3)) play("applause", { gain: 0.32, delay: 1.2 });
          break;
        default:
          break;
      }
    }
    if (kick >= 0) kickSound(kick, panOf(kickPos, state));
  }

  /** 0..1: quão perigoso está o lance agora. */
  function danger(state: MatchState): number {
    if (state.phase === "goal") return 0.7;
    if (state.phase === "penalty") return 0.75;
    if (state.phase === "duel") return 0.55;
    if (state.phase === "card") return state.card?.stage === "brawl" ? 0.8 : 0.2;
    if (state.phase === "halfTime" || state.phase === "fullTime") return 0.12;
    const { ball, players, attackDir } = state;
    const side = ball.pos.x >= 0 ? 1 : -1;
    const dist = Math.hypot(PITCH.halfLength - Math.abs(ball.pos.x), ball.pos.z * 0.8);
    const near = clamp(1 - (dist - 8) / 38, 0, 1);
    const attacker: TeamId = attackDir[0] === side ? 0 : 1;
    const toucher = ball.owner ?? ball.lastTouch;
    const attacking = toucher !== null && players[toucher]?.team === attacker;
    let d = near * near * (attacking ? 1 : 0.4) * (attacker === 0 ? 1 : 0.75);
    d += clamp((ball.vel.x * side) / 28, 0, 1) * near * 0.3;
    const close = Math.abs(state.score[0] - state.score[1]) <= 1;
    if (state.half === 2 && state.clock > 80 * 60 && close) d += 0.15;
    return clamp(d + 0.08, 0, 1);
  }

  function update(state: MatchState, dt: number) {
    if (!graph || paused) return;
    boost = Math.max(0, boost - dt / 7);
    const target = clamp(danger(state) + boost * 0.5, 0, 1);
    excitement += (target - excitement) * (1 - Math.exp(-dt / (target > excitement ? 0.45 : 1.8)));
    duelShout(state, graph.ctx.currentTime);
    holdSound(state, graph.ctx.currentTime);
    watchScenes(state, graph.ctx.currentTime);
    sinceUpdate += dt;
    if (sinceUpdate < 0.1) return;
    sinceUpdate = 0;
    const now = graph.ctx.currentTime;
    graph.murmur.gain.setTargetAtTime(0.15 + 0.16 * excitement, now, 0.15);
    graph.excited.gain.setTargetAtTime(0.46 * Math.pow(excitement, 1.4), now, 0.15);
    graph.excitedTone.frequency.setTargetAtTime(700 + 500 * excitement, now, 0.2);
    if (now > nextChant) {
      if (state.phase === "play" && excitement < 0.35) {
        chant(0.05, 0.55);
        nextChant = now + 28 + ((state.t * 7) % 14);
      } else nextChant = now + 3;
    }
  }

  function syncSuspension() {
    clearTimeout(suspendTimer);
    const own = ownContext();
    if (!own || own.state === "closed") return;
    if (paused)
      suspendTimer = setTimeout(() => {
        if (paused && !disposed) void own.suspend();
      }, 200);
    else void own.resume().catch(() => undefined);
  }

  return {
    async resume() {
      if (disposed) return;
      if (!ctx) {
        if (!context && typeof AudioContext === "undefined") return; // servidor
        ctx = context ?? new AudioContext({ latencyHint: "interactive" });
      }
      // Pede a liberação ainda dentro do clique, antes de qualquer espera.
      const own = ownContext();
      const unlocked = own && !paused ? own.resume() : undefined;
      const target = ctx;
      building ??= buildSounds(target).then((sounds) => {
        if (disposed) return;
        graph = buildGraph(target, sounds);
        applyMaster();
      });
      await building;
      await unlocked;
    },
    handle,
    update,
    setVolume(v) {
      volume = clamp(Number.isFinite(v) ? v : 0, 0, 1);
      applyMaster();
    },
    setMuted(m) {
      muted = m;
      applyMaster();
    },
    setPaused(p) {
      if (p === paused) return;
      paused = p;
      applyMaster();
      syncSuspension();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(suspendTimer);
      const own = ownContext();
      for (const v of voices) {
        v.src.onended = null;
        try {
          v.src.stop();
        } catch {
          /* já terminou */
        }
        for (const n of v.nodes) n.disconnect();
      }
      voices.clear();
      if (graph) {
        for (const l of graph.loops) l.stop();
        for (const n of graph.nodes) n.disconnect();
      }
      graph = null;
      if (own && own.state !== "closed") void own.close();
    },
  };
}
