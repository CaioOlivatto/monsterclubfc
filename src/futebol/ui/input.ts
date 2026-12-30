// Teclado, controle e toque viram HumanInput. As bordas (apertou/soltou) nunca se perdem entre quadros e passos.
import type { HumanInput } from "../sim/types.ts";

type Hold = "pass" | "lob" | "through" | "shoot";
type Tap = "skill" | "switch";
export type Device = "teclado" | "controle" | "toque";

const KEYS: Record<string, Hold | Tap | "sprint" | "up" | "down" | "left" | "right"> = {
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
};
/** Mapeamento padrão da Gamepad API. */
const PAD: Record<number, Hold | Tap | "sprint"> = {
  0: "pass",
  1: "shoot",
  2: "lob",
  3: "through",
  4: "switch",
  5: "sprint",
  6: "skill",
  7: "sprint",
};
const DEAD = 0.18;
const HOLDS: Hold[] = ["pass", "lob", "through", "shoot"];

export const COMMANDS: { action: string; defense?: string; keys: string; pad: string }[] = [
  { action: "Mover", keys: "WASD ou setas", pad: "Analógico esquerdo" },
  { action: "Correr", keys: "Shift", pad: "RB ou RT" },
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
  { action: "Pausar", keys: "Esc ou P", pad: "Start" },
];

export class InputManager {
  device: Device = "teclado";
  padName: string | null = null;
  /** direção do analógico virtual e botões do toque. */
  touch = { x: 0, z: 0, sprint: false };
  private keys = new Set<string>();
  private sources: Record<Hold, Set<string>> = {
    pass: new Set(),
    lob: new Set(),
    through: new Set(),
    shoot: new Set(),
  };
  private down: Record<Hold, boolean> = { pass: false, lob: false, through: false, shoot: false };
  private up: Record<Hold, boolean> = { pass: false, lob: false, through: false, shoot: false };
  private taps: Record<Tap, boolean> = { skill: false, switch: false };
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
      HOLDS.forEach((h) => this.release(h, "pad"));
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
    const a = KEYS[e.code];
    if (!this.active) return;
    if (isDown && !e.repeat) this.cb.any();
    if (!a || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat) return;
    if (isDown) {
      this.use("teclado");
      this.keys.add(e.code);
    } else this.keys.delete(e.code);
    if (a === "skill" || a === "switch") {
      if (isDown) this.taps[a] = true;
    } else if (HOLDS.includes(a as Hold)) {
      if (isDown) this.press(a as Hold, e.code);
      else this.release(a as Hold, e.code);
    }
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
      for (const [i, a] of Object.entries(PAD)) {
        const k = +i;
        if (a === "sprint") sprint ||= !!now[k];
        else if (a === "skill" || a === "switch") {
          if (hit(k)) this.taps[a] = true;
        } else if (hit(k)) this.press(a, "pad");
        else if (!now[k] && was(k)) this.release(a, "pad");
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
    this.taps.skill = this.taps.switch = false;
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
    const out: HumanInput = {
      moveX: x,
      moveZ: z,
      sprint: has("ShiftLeft", "ShiftRight") || this.pad.sprint || this.touch.sprint,
      passDown,
      passUp,
      lobDown,
      lobUp,
      throughDown,
      throughUp,
      shootDown,
      shootUp,
      skill: this.taps.skill,
      switchPlayer: this.taps.switch,
    };
    this.taps.skill = this.taps.switch = false;
    return out;
  }

  dispose() {
    this.off.forEach((f) => f());
    this.off = [];
  }
}
