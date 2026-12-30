// Dono da partida em andamento: laço de passo fixo, entrada, som, narração, replay e resolução dinâmica.
import { createAudio, type MatchAudio } from "../audio/audio.ts";
import { createCommentary } from "../audio/commentary.ts";
import { createRenderer, type MatchRenderer, type Quality } from "../render/scene.ts";
import { DT } from "../sim/constants.ts";
import { FORMATIONS } from "../sim/formations.ts";
import { createMatch, drainEvents, stepMatch } from "../sim/match.ts";
import type { FormationId, MatchConfig, MatchEvent, MatchState, TeamId } from "../sim/types.ts";
import { type Device, InputManager } from "./input.ts";

export type Stage = "playing" | "replay" | "paused" | "half" | "full";
export interface SessionHooks {
  stage(s: Stage): void;
  device(d: Device, pad: string | null): void;
  /** a cada quadro; `slow` liga ~12x por segundo para textos e minimapa. */
  frame(s: MatchState, r: MatchRenderer, slow: boolean): void;
  events(e: MatchEvent[], line: string | null, s: MatchState): void;
  menu(dir: "prev" | "next" | "ok" | "back"): void;
  contextLost(): void;
}
export interface FpsStats {
  frames: number;
  seconds: number;
  media: number;
  p95ms: number;
  p99ms: number;
  abaixoDe55Pct: number;
  piorMs: number;
}

const MAX_STEPS = 5;
const REPLAY_AT = 3.3;

export class MatchSession {
  readonly state: MatchState;
  readonly renderer: MatchRenderer;
  readonly input: InputManager;
  readonly audio: MatchAudio;
  readonly canvas = document.createElement("canvas");
  stage: Stage = "playing";
  private commentary = createCommentary();
  private raf = 0;
  private last = 0;
  private acc = 0;
  private dead = false;
  private slowAt = 0;
  private goal: { at: number; side: number; t: number } | null = null;
  private halfSeen = false;
  private times = new Float32Array(3600);
  private n = 0;
  private window: number[] = [];
  private calmSince = 0;
  private raises = 0;
  private wake: WakeLockSentinel | null = null;
  private watch: ResizeObserver;
  private off: (() => void)[] = [];

  constructor(
    private host: HTMLElement,
    config: MatchConfig,
    quality: Quality,
    private hooks: SessionHooks,
    private opts: { auto: boolean; volume: number; muted: boolean },
  ) {
    this.state = createMatch(config);
    this.canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
    this.renderer = createRenderer(this.canvas, this.state, quality);
    host.prepend(this.canvas);
    this.audio = createAudio();
    this.audio.setVolume(opts.volume);
    this.audio.setMuted(opts.muted);
    this.input = new InputManager({
      pause: () => this.togglePause(),
      any: () => {
        if (this.stage === "replay") this.skipReplay();
      },
      device: hooks.device,
      menu: hooks.menu,
    });
    this.input.active = true;
    const size = () => this.renderer.resize(host.clientWidth, host.clientHeight);
    size();
    this.watch = new ResizeObserver(size);
    this.watch.observe(host);
    const listen = (t: EventTarget, n: string, f: (e: Event) => void) => {
      t.addEventListener(n, f);
      this.off.push(() => t.removeEventListener(n, f));
    };
    if (!opts.auto) listen(window, "blur", () => this.pause());
    listen(document, "visibilitychange", () => {
      if (document.hidden && !opts.auto) this.pause();
      this.last = 0;
    });
    listen(this.canvas, "webglcontextlost", (e) => {
      e.preventDefault();
      if (!this.dead) {
        this.set("paused");
        hooks.contextLost();
      }
    });
    listen(this.canvas, "pointerdown", () => {
      if (this.stage === "replay") this.skipReplay();
    });
    void this.audio.resume().catch(() => undefined);
    this.keepAwake();
    listen(document, "visibilitychange", () => this.keepAwake());
    // primeiro quadro fora do laço: compila os shaders antes de o relógio andar
    this.renderer.frame(this.state, 0, 0, false);
    this.raf = requestAnimationFrame(() => {
      this.raf = requestAnimationFrame(this.tick);
    });
  }

  /** Quem joga só com o controle não mexe no mouse: impede a tela de apagar no meio da partida. */
  private keepAwake() {
    if (document.hidden || !("wakeLock" in navigator)) return;
    navigator.wakeLock
      .request("screen")
      .then((w) => {
        if (this.dead) void w.release();
        else this.wake = w;
      })
      .catch(() => undefined);
  }

  private set(s: Stage) {
    if (this.stage === s) return;
    this.stage = s;
    this.input.active = s === "playing" || s === "replay";
    this.input.releaseAll();
    this.audio.setPaused(s === "paused");
    this.last = 0;
    this.window.length = 0;
    this.hooks.stage(s);
  }
  pause() {
    if (this.stage === "playing" || this.stage === "replay") this.set("paused");
  }
  resume() {
    if (this.stage === "paused") {
      void this.audio.resume().catch(() => undefined);
      this.set(this.renderer.replaying ? "replay" : "playing");
    }
  }
  togglePause() {
    if (this.stage === "paused") this.resume();
    else if (this.stage === "half") this.secondHalf();
    else this.pause();
  }
  secondHalf() {
    if (this.stage === "half") this.set("playing");
  }
  skipReplay() {
    if (this.stage !== "replay") return;
    this.renderer.stopReplay();
    this.afterReplay();
  }

  /** Troca de formação do time humano: só redistribui vagas, com a partida pausada. */
  setFormation(team: TeamId, id: FormationId) {
    if (this.stage !== "paused" && this.stage !== "half") return;
    const s = this.state;
    s.config.formations[team] = id;
    const free = FORMATIONS[id].slice(1),
      men = s.players.filter((p) => p.team === team && p.index > 0);
    const give = (p: (typeof men)[number], k: number) => {
      const v = free.splice(k, 1)[0];
      p.role = v.role;
      p.slot = { x: v.x, z: v.z };
    };
    const rest = men.filter((p) => {
      const k = free.findIndex((f) => f.role === p.def.role);
      if (k < 0) return true;
      give(p, k);
      return false;
    });
    // sem vaga do próprio papel: a mais próxima da posição atual
    for (const p of rest) {
      let b = 0;
      free.forEach((f, i) => {
        if (
          Math.hypot(f.x - p.slot.x, f.z - p.slot.z) <
          Math.hypot(free[b].x - p.slot.x, free[b].z - p.slot.z)
        )
          b = i;
      });
      give(p, b);
    }
  }

  private step() {
    const s = this.state,
      before = s.phase,
      human = s.config.human;
    const input = human[0] || human[1] ? this.input.sample() : null;
    stepMatch(s, [human[0] ? input : null, human[1] && !human[0] ? input : null]);
    this.renderer.push(s);
    const ev = drainEvents(s);
    if (ev.length) {
      for (const e of ev) {
        if (e.type === "goal") {
          this.goal = {
            at: this.renderer.snapshots() - 1,
            side: Math.sign(s.ball.pos.x) || 1,
            t: s.t,
          };
          this.renderer.setScorer(e.ownGoal ? null : (e.player ?? null));
          this.renderer.cheer(1);
        } else if (
          e.type === "nearMiss" ||
          e.type === "save" ||
          e.type === "post" ||
          e.type === "shot"
        )
          this.renderer.cheer(0.65);
      }
      this.audio.handle(ev, s);
      this.hooks.events(ev, this.commentary.handle(ev, s), s);
    }
    if (this.goal && (s.t - this.goal.t > REPLAY_AT || (before === "goal" && s.phase !== "goal"))) {
      this.renderer.startReplay(this.goal.at, this.goal.side);
      this.goal = null;
      this.set("replay");
      return false;
    }
    if (s.phase === "halfTime" && !this.halfSeen && s.phaseTime > 1.6) {
      this.halfSeen = true;
      if (!this.opts.auto) {
        this.set("half");
        return false;
      }
    }
    if (s.phase === "fullTime" && s.phaseTime > 2.2 && this.stage === "playing") {
      this.set("full");
      return false;
    }
    return true;
  }

  private afterReplay() {
    // o resto da comemoração já foi visto: avança até a saída de bola
    for (let i = 0; i < 400 && this.state.phase === "goal"; i++) {
      stepMatch(this.state, [null, null]);
      this.renderer.push(this.state);
    }
    const ev = drainEvents(this.state);
    if (ev.length) {
      this.audio.handle(ev, this.state);
      this.hooks.events(ev, null, this.state);
    }
    this.renderer.setScorer(null);
    this.acc = 0;
    this.set("playing");
  }

  private tick = (t: number) => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.tick);
    this.input.poll();
    const raw = this.last ? (t - this.last) / 1000 : DT;
    const measured = this.last > 0;
    this.last = t;
    const moving = this.stage === "playing" || this.stage === "replay";
    // relógio de tela a 60 Hz oscila décimos de ms: encaixar evita tremida
    let dt = Math.min(raw, 0.1);
    if (Math.abs(dt - DT) < 0.0022) dt = DT;
    if (this.stage === "playing") {
      this.acc = Math.min(this.acc + dt, DT * MAX_STEPS);
      while (this.acc >= DT - 1e-7) {
        this.acc -= DT;
        if (!this.step()) {
          this.acc = 0;
          break;
        }
      }
    }
    if (moving || this.stage === "half" || this.stage === "full") this.audio.update(this.state, dt);
    this.renderer.frame(
      this.state,
      moving ? dt : 0,
      Math.max(0, Math.min(1, this.acc / DT)),
      this.stage !== "full",
    );
    if (this.stage === "replay" && !this.renderer.replaying) this.afterReplay();
    if (moving && measured && !document.hidden) this.measure(raw, t);
    const slow = t - this.slowAt > 80;
    if (slow) this.slowAt = t;
    this.hooks.frame(this.state, this.renderer, slow);
  };

  /** Guarda tempos de quadro e ajusta a resolução para segurar 60 fps. */
  private measure(dt: number, t: number) {
    this.times[this.n++ % this.times.length] = dt * 1000;
    if (this.n < 150) return; // aquecimento não conta para a resolução dinâmica
    this.window.push(dt);
    if (this.window.length < 75) return;
    const slow = this.window.filter((d) => d > 0.0195).length / this.window.length;
    this.window.length = 0;
    if (slow > 0.12) {
      if (this.renderer.step(1)) this.window.push(DT);
      this.calmSince = t;
    } else if (slow > 0.02) this.calmSince = t;
    else if (t - this.calmSince > 15000 && this.raises < 2) {
      if (this.renderer.step(-1)) this.raises++;
      this.calmSince = t;
    }
  }
  resetFps() {
    this.n = 0;
    this.window.length = 0;
  }
  fps(): FpsStats {
    const m = Math.min(this.n, this.times.length),
      a = Array.from(this.times.subarray(0, m)).sort((x, y) => x - y),
      sum = a.reduce((x, y) => x + y, 0),
      at = (q: number) => a[Math.min(m - 1, Math.floor(m * q))] ?? 0;
    return {
      frames: m,
      seconds: +(sum / 1000).toFixed(1),
      media: +(m ? (1000 * m) / sum : 0).toFixed(1),
      p95ms: +at(0.95).toFixed(2),
      p99ms: +at(0.99).toFixed(2),
      abaixoDe55Pct: +(m ? (100 * a.filter((v) => v > 1000 / 55).length) / m : 0).toFixed(2),
      piorMs: +(a[m - 1] ?? 0).toFixed(1),
    };
  }

  dispose() {
    this.dead = true;
    void this.wake?.release().catch(() => undefined);
    cancelAnimationFrame(this.raf);
    this.watch.disconnect();
    this.off.forEach((f) => f());
    this.input.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
