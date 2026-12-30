// Som da partida, todo sintetizado em WebAudio a partir dos MatchEvent.
// Os timbres são gerados uma vez; durante o jogo só se tocam buffers, o que mantém a CPU baixa.
import { PITCH } from "../sim/constants.ts";
import type { MatchEvent, MatchState, TeamId, Vec3 } from "../sim/types.ts";
import { choir, claps, crowdLoop, postHit, rustle, thump, whistle } from "./synth.ts";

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
  | "roar";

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
}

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

const CROWD_SOUNDS = new Set<SoundName>(["clap", "applause", "choir", "drum", "roar"]);
const MAX_VOICES = 40;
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
    nextChant = 14;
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
      src.loop = name === "roar";
      src.start(at);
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
    src.onended = () => {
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
    if (power > 0.5 && graph) {
      const now = graph.ctx.currentTime,
        bus = graph.crowdBus.gain;
      bus.cancelScheduledValues(now);
      bus.setTargetAtTime(1 - 0.6 * power, now, 0.01);
      bus.setTargetAtTime(1, now + 0.13, 0.12);
    }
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
      gain: 1.1 * k,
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
          if (ready("boo", 3)) {
            // Falta sofrida pelo time da casa irrita mais o estádio.
            const k = e.team === 1 ? 1 : 0.45;
            play("choir", {
              gain: 0.3 * k,
              band: 300,
              rate: 0.74,
              attack: 0.3,
              hold: 0.8,
              release: 1.5,
              delay: 0.25,
            });
          }
          break;
        case "yellow":
        case "red":
          boost = Math.max(boost, 0.4);
          break;
        case "whistle": {
          const kind = e.whistle ?? "short";
          if (!ready("whistle", 0.3)) break;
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
