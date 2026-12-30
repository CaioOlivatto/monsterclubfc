// Teclado, controle e toque viram HumanInput. As bordas (apertou/soltou) nunca se perdem entre quadros e passos.
import type { HumanInput, StrikeLevel } from "../sim/types.ts";

export type Hold = "pass" | "lob" | "through" | "shoot" | "quick" | "flee";
export type Tap =
  | "skill"
  | "switch"
  | "strike"
  | "strike2"
  | "strike3"
  | "challenge"
  | "accept"
  | "fire";
type Act = Hold | Tap | "sprint";
/** Situação da partida: em campo, sendo chamado para a briga ou no duelo. */
export type Context = "field" | "called" | "duel" | "card" | "brawl";
export type Mode = "fight" | "full";
export type Device = "teclado" | "controle" | "toque";

const KEYS: Record<string, Act | "up" | "down" | "left" | "right"> = {
  KeyW: "up",
  ArrowUp: "up",
  KeyS: "down",
  ArrowDown: "down",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  Space: "shoot",
  KeyK: "shoot",
  KeyJ: "pass",
  KeyL: "lob",
  KeyI: "through",
  ShiftLeft: "sprint",
  ShiftRight: "sprint",
  KeyE: "skill",
  KeyU: "skill",
  KeyQ: "switch",
  KeyF: "strike",
  KeyO: "strike",
  KeyR: "strike2",
  KeyT: "strike3",
  KeyG: "fire",
  KeyC: "challenge",
  Enter: "accept",
  KeyX: "flee",
};
/** Só no modo em que o time joga sozinho: as teclas do futebol viram golpe. */
const FIGHT_KEYS: Record<string, Act> = {
  Space: "strike2",
  KeyE: "strike3",
  KeyJ: "strike",
  KeyK: "strike2",
  KeyI: "strike3",
  KeyU: "strike3",
};
const DUEL_KEYS: Record<string, Act> = {
  KeyF: "quick",
  KeyO: "quick",
  KeyJ: "quick",
  Space: "shoot",
  KeyK: "shoot",
  KeyE: "through",
  KeyI: "through",
  KeyU: "through",
};
/** Mapeamento padrão da Gamepad API. */
const PAD: Record<number, Act> = {
  0: "pass",
  1: "shoot",
  2: "lob",
  3: "through",
  4: "switch",
  5: "sprint",
  6: "skill",
  11: "challenge",
};
/** Jogo completo: com RT apertado, os botões viram golpe. RT sozinho, ao soltar, é o golpe leve. */
const RT = 7;
const RT_PAD: Record<number, Act> = { 0: "strike", 1: "strike2", 3: "strike3", 2: "fire" };
const FIGHT_PAD: Record<number, Act> = {
  0: "strike",
  1: "strike2",
  2: "challenge",
  3: "strike3",
  4: "switch",
  5: "sprint",
  7: "fire",
};
const CALLED_PAD: Record<number, Act> = { 0: "accept", 1: "flee" };
/** Cena do cartão: A aceita ou pula, X briga com o juiz; na briga com ele, os golpes valem. */
const CARD_PAD: Record<number, Act> = { 0: "accept", 2: "challenge" };
const BRAWL_PAD: Record<number, Act> = { 0: "strike", 1: "strike2", 3: "strike3" };
const DUEL_PAD: Record<number, Act> = {
  0: "quick",
  1: "shoot",
  2: "quick",
  3: "through",
  4: "flee",
  5: "sprint",
  7: "quick",
};
const DEAD = 0.18;
const HOLDS: Hold[] = ["pass", "lob", "through", "shoot", "quick", "flee"];
const TAPS: Tap[] = [
  "skill",
  "switch",
  "strike",
  "strike2",
  "strike3",
  "challenge",
  "accept",
  "fire",
];
const isTap = (a: string): a is Tap => TAPS.includes(a as Tap);
const isHold = (a: string): a is Hold => HOLDS.includes(a as Hold);
const empty = <K extends string, V>(keys: K[], v: () => V) =>
  Object.fromEntries(keys.map((k) => [k, v()])) as Record<K, V>;

interface Command {
  action: string;
  defense?: string;
  keys: string;
  pad: string;
}
export const FIGHT_COMMANDS: Command[] = [
  { action: "Escolher o rival", keys: "WASD ou setas", pad: "Analógico esquerdo" },
  { action: "Trocar de lutador", keys: "Q", pad: "LB" },
  { action: "Golpe leve: o juiz quase nunca percebe", keys: "F", pad: "A" },
  { action: "Golpe médio: pode dar amarelo", keys: "Espaço", pad: "B" },
  { action: "Golpe forte: derruba; amarelo ou vermelho", keys: "E", pad: "Y" },
  { action: "Chute de fogo (quando acender)", keys: "G", pad: "RT" },
  { action: "Chamar para a briga", keys: "C", pad: "X" },
  { action: "Aceitar a briga", keys: "Enter", pad: "A" },
  { action: "Fugir do chamado", keys: "X", pad: "B" },
  { action: "Cartão: aceitar ou pular / brigar com o juiz", keys: "Enter / C", pad: "A / X" },
  { action: "Pausar", keys: "Esc ou P", pad: "Start" },
];
export const DUEL_COMMANDS: Command[] = [
  { action: "Golpe rápido", keys: "F ou J", pad: "A" },
  { action: "Golpe forte (segure para carregar)", keys: "Espaço", pad: "B" },
  { action: "Especial da arte (barra cheia)", keys: "E", pad: "Y" },
  { action: "Preso? Aperte os golpes para escapar", keys: "F, Espaço, E", pad: "A, B, Y" },
  { action: "Defender", keys: "Shift", pad: "RB" },
  { action: "Fugir (segure): derruba a moral", keys: "X", pad: "LB" },
  { action: "Andar", keys: "WASD ou setas", pad: "Analógico esquerdo" },
];
export const COMMANDS: Command[] = [
  { action: "Mover", keys: "WASD ou setas", pad: "Analógico esquerdo" },
  { action: "Correr", keys: "Shift", pad: "RB" },
  { action: "Passe curto", defense: "Pressionar", keys: "J", pad: "A" },
  {
    action: "Chute (segure para dar força)",
    defense: "Desarme em pé",
    keys: "Espaço ou K",
    pad: "B",
  },
  { action: "Lançamento / cruzamento", defense: "Carrinho", keys: "L", pad: "X" },
  { action: "Enfiada", defense: "Chamar 2º marcador", keys: "I", pad: "Y" },
  { action: "Drible", keys: "E ou U", pad: "Analógico direito ou LT" },
  { action: "Trocar jogador", keys: "Q", pad: "LB" },
  { action: "Golpe leve", keys: "F ou O", pad: "RT" },
  { action: "Golpe médio: pode dar amarelo", keys: "R", pad: "RT + B" },
  { action: "Golpe forte: amarelo ou vermelho", keys: "T", pad: "RT + Y" },
  { action: "Chute de fogo (quando acender)", keys: "G", pad: "RT + X" },
  { action: "Chamar para a briga", keys: "C", pad: "R3 (apertar o analógico direito)" },
  { action: "Aceitar / fugir do chamado", keys: "Enter / X", pad: "A / B" },
  { action: "Pausar", keys: "Esc ou P", pad: "Start" },
];

export class InputManager {
  device: Device = "teclado";
  padName: string | null = null;
  /** direção do analógico virtual e botões do toque. */
  touch = { x: 0, z: 0, sprint: false };
  private keys = new Set<string>();
  private sources = empty(HOLDS, () => new Set<string>());
  private down = empty(HOLDS, () => false);
  private up = empty(HOLDS, () => false);
  private taps = empty(TAPS, () => false);
  mode: Mode = "full";
  private ctx: Context = "field";
  get context() {
    return this.ctx;
  }
  /** Mudou a situação: botão apertado antes não vale para a nova. */
  set context(c: Context) {
    if (c === this.ctx) return;
    this.ctx = c;
    for (const h of HOLDS) {
      this.sources[h].clear();
      this.down[h] = this.up[h] = false;
    }
    for (const t of TAPS) this.taps[t] = false;
  }
  /** direção da câmera na briga: "para a direita" é a direita da tela. null = câmera de transmissão. */
  yaw: number | null = null;
  private combo = false;
  private prevPad: boolean[] = [];
  private stickFlick = false;
  private pad = { x: 0, z: 0, sprint: false };
  private off: (() => void)[] = [];
  /** enquanto false, teclas de jogo não são capturadas (menus usam o teclado normal). */
  active = false;

  constructor(
    private cb: {
      pause(): void;
      any(): void;
      device(d: Device, name: string | null): void;
      menu(dir: "prev" | "next" | "ok" | "back"): void;
    },
  ) {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f);
      this.off.push(() => window.removeEventListener(t, f));
    };
    on("keydown", (e) => this.key(e, true));
    on("keyup", (e) => this.key(e, false));
    on("blur", () => this.releaseAll());
    on("gamepadconnected", (e) => {
      this.padName = e.gamepad.id;
      this.use("controle");
    });
    on("gamepaddisconnected", () => {
      const other = this.firstPad();
      this.padName = other?.id ?? null;
      this.prevPad = [];
      this.pad = { x: 0, z: 0, sprint: false };
      this.lift("pad");
      if (!other) {
        this.use("teclado");
        if (this.active) this.cb.pause();
      }
    });
  }

  private use(d: Device) {
    if (this.device !== d) {
      this.device = d;
      this.cb.device(d, this.padName);
    } else if (d === "controle") this.cb.device(d, this.padName);
  }
  press(h: Hold, src: string) {
    const s = this.sources[h];
    if (!s.size) this.down[h] = true;
    s.add(src);
  }
  release(h: Hold, src: string) {
    const s = this.sources[h];
    if (s.delete(src) && !s.size) this.up[h] = true;
  }
  /** Solta tudo o que veio desta origem (o significado do botão pode ter mudado no meio). */
  private lift(prefix: string) {
    for (const h of HOLDS)
      for (const src of [...this.sources[h]]) if (src.startsWith(prefix)) this.release(h, src);
  }
  tap(t: Tap) {
    this.taps[t] = true;
  }
  usingTouch() {
    this.use("toque");
  }

  private key(e: KeyboardEvent, isDown: boolean) {
    if (isDown && !e.repeat && (e.code === "Escape" || e.code === "KeyP")) {
      e.preventDefault();
      this.cb.pause();
      return;
    }
    const a =
      (this.ctx === "duel" ? DUEL_KEYS[e.code] : null) ??
      (this.ctx === "brawl" && e.code === "Space" ? "strike2" : null) ??
      (this.mode === "fight" ? FIGHT_KEYS[e.code] : null) ??
      KEYS[e.code];
    if (!this.active) return;
    if (isDown && !e.repeat) this.cb.any();
    if (!a || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat) return;
    if (isDown) {
      this.use("teclado");
      this.keys.add(e.code);
    } else this.keys.delete(e.code);
    if (!isDown) this.lift(e.code);
    else if (isTap(a)) this.taps[a] = true;
    else if (isHold(a)) this.press(a, e.code);
  }

  private firstPad(): Gamepad | null {
    return (navigator.getGamepads?.() ?? []).find((p) => p && p.connected) ?? null;
  }

  /** Uma vez por quadro: lê o controle (também conecta/desconecta a quente). */
  poll() {
    const p = this.firstPad();
    if (!p) return;
    this.padName = p.id;
    const axis = (x: number, y: number) => {
      const m = Math.hypot(x, y);
      if (m < DEAD) return { x: 0, z: 0 };
      const k = Math.min(1, (m - DEAD) / (0.95 - DEAD)) / m;
      return { x: x * k, z: y * k };
    };
    const now = p.buttons.map((b) => b.pressed || b.value > 0.4),
      was = (i: number) => this.prevPad[i] ?? false,
      hit = (i: number) => !!now[i] && !was(i);
    let mv = axis(p.axes[0] ?? 0, p.axes[1] ?? 0);
    const dx = (now[15] ? 1 : 0) - (now[14] ? 1 : 0),
      dz = (now[13] ? 1 : 0) - (now[12] ? 1 : 0);
    if (dx || dz) {
      const l = Math.hypot(dx, dz);
      mv = { x: dx / l, z: dz / l };
    }
    if (mv.x || mv.z || now.some(Boolean)) this.use("controle");
    if (now.some((v, i) => v && !was(i))) this.cb.any();
    if (hit(9)) this.cb.pause();
    if (!this.active) {
      const stick = Math.abs(p.axes[1] ?? 0) > 0.6 ? Math.sign(p.axes[1]) : 0;
      if (hit(12) || hit(14) || (stick < 0 && !this.stickFlick)) this.cb.menu("prev");
      if (hit(13) || hit(15) || (stick > 0 && !this.stickFlick)) this.cb.menu("next");
      this.stickFlick = stick !== 0;
      if (hit(0)) this.cb.menu("ok");
      if (hit(1)) this.cb.menu("back");
      this.pad = { x: 0, z: 0, sprint: false };
    } else {
      let sprint = false;
      const base = this.mode === "fight" ? FIGHT_PAD : PAD;
      const mixed = this.ctx === "field" && this.mode === "full";
      if (mixed && hit(RT)) this.combo = false;
      if (mixed && !now[RT] && was(RT) && !this.combo) this.taps.strike = true;
      for (let k = 0; k < now.length; k++) {
        const shift = mixed && now[RT] ? RT_PAD[k] : undefined;
        if (shift && hit(k)) this.combo = true;
        const a =
          shift ??
          (this.ctx === "duel"
            ? DUEL_PAD[k]
            : this.ctx === "card"
              ? CARD_PAD[k]
              : this.ctx === "brawl"
                ? BRAWL_PAD[k]
                : ((this.ctx === "called" ? CALLED_PAD[k] : undefined) ?? base[k]));
        if (!now[k] && was(k)) this.lift(`pad${k}.`);
        if (!a) continue;
        if (a === "sprint") sprint ||= !!now[k];
        else if (hit(k)) {
          if (isTap(a)) this.taps[a] = true;
          else this.press(a, `pad${k}.`);
        }
      }
      const r = Math.hypot(p.axes[2] ?? 0, p.axes[3] ?? 0);
      if (r > 0.65 && !this.stickFlick) {
        this.taps.skill = true;
        this.stickFlick = true;
      } else if (r < 0.35) this.stickFlick = false;
      this.pad = { ...mv, sprint };
    }
    this.prevPad = now;
  }

  releaseAll() {
    this.keys.clear();
    this.pad = { x: 0, z: 0, sprint: false };
    this.touch = { x: 0, z: 0, sprint: false };
    for (const h of HOLDS) {
      this.sources[h].clear();
      this.down[h] = this.up[h] = false;
    }
    for (const t of TAPS) this.taps[t] = false;
  }

  /** Uma vez por passo da simulação; consome as bordas. A câmera olha para -z, então "cima" é -z. */
  sample(): HumanInput {
    const has = (...c: string[]) => c.some((k) => this.keys.has(k));
    let x = (has("KeyD", "ArrowRight") ? 1 : 0) - (has("KeyA", "ArrowLeft") ? 1 : 0),
      z = (has("KeyS", "ArrowDown") ? 1 : 0) - (has("KeyW", "ArrowUp") ? 1 : 0);
    const l = Math.hypot(x, z);
    if (l > 1) {
      x /= l;
      z /= l;
    }
    if (!l) {
      x = this.pad.x || this.touch.x;
      z = this.pad.z || this.touch.z;
    }
    if (this.ctx === "duel" && this.yaw !== null) {
      const c = Math.cos(this.yaw),
        q = Math.sin(this.yaw),
        mx = x;
      x = q * mx + c * z;
      z = -c * mx + q * z;
    }
    const read = (h: Hold) => {
      const fresh = this.down[h];
      this.down[h] = false;
      const held = this.sources[h].size > 0 || fresh;
      // apertou e soltou no mesmo passo: mostra "apertado" agora e "soltou" no próximo
      const up = this.up[h] && !fresh;
      if (up) this.up[h] = false;
      return [held, up] as const;
    };
    const [passDown, passUp] = read("pass"),
      [lobDown, lobUp] = read("lob"),
      [throughDown, throughUp] = read("through"),
      [shootDown, shootUp] = read("shoot");
    const [quick] = read("quick"),
      [flee] = read("flee"),
      duel = this.ctx === "duel",
      ball = duel || this.mode === "full"; // com o time jogando sozinho, nada do futebol passa
    const level: StrikeLevel = this.taps.strike3 ? 3 : this.taps.strike2 ? 2 : 1;
    const out: HumanInput = {
      moveX: x,
      moveZ: z,
      sprint: has("ShiftLeft", "ShiftRight") || this.pad.sprint || this.touch.sprint,
      passDown: ball && (passDown || (duel && quick)),
      passUp: ball && passUp,
      lobDown: ball && lobDown,
      lobUp: ball && lobUp,
      throughDown: ball && throughDown,
      throughUp: ball && throughUp,
      shootDown: ball && shootDown,
      shootUp: ball && shootUp,
      skill: ball && !duel && this.taps.skill,
      switchPlayer: !duel && this.taps.switch,
      strike: !duel && (this.taps.strike || level > 1),
      strikeLevel: level,
      fire: !duel && this.taps.fire,
      challenge: !duel && this.taps.challenge,
      accept: this.taps.accept,
      flee,
    };
    for (const t of TAPS) this.taps[t] = false;
    return out;
  }

  dispose() {
    this.off.forEach((f) => f());
    this.off = [];
  }
}
