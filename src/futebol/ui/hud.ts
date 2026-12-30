// Placar, avisos e minimapa escritos direto no DOM: nada aqui passa pelo React a cada quadro.
import type { MatchRenderer } from "../render/scene.ts";
import type { Kit } from "../render/kits.ts";
import { PITCH } from "../sim/constants.ts";
import type { MatchEvent, MatchState, Phase } from "../sim/types.ts";
import type { Device } from "./input.ts";

const PIECE: Partial<Record<Phase, string>> = {
  kickoff: "Saída de bola",
  throwIn: "Lateral",
  corner: "Escanteio",
  goalKick: "Tiro de meta",
  freeKick: "Falta",
  penalty: "Pênalti",
};
const KEYS: Record<Device, { pass: string; shoot: string; lob: string }> = {
  teclado: { pass: "J", shoot: "Espaço", lob: "L" },
  controle: { pass: "A", shoot: "B", lob: "X" },
  toque: { pass: "Passe", shoot: "Chute", lob: "Lançar" },
};

export class Hud {
  device: Device = "teclado";
  private el: Record<string, HTMLElement> = {};
  private cache: Record<string, string> = {};
  private noticeUntil = 0;
  private lineUntil = 0;
  private map: CanvasRenderingContext2D | null;
  private human: 0 | 1 | null;
  constructor(
    root: HTMLElement,
    private kits: readonly [Kit, Kit],
    state: MatchState,
  ) {
    root.querySelectorAll<HTMLElement>("[data-h]").forEach((e) => {
      this.el[e.dataset.h!] = e;
    });
    this.map = (this.el.map as HTMLCanvasElement | undefined)?.getContext("2d") ?? null;
    this.human = state.config.human[0] ? 0 : state.config.human[1] ? 1 : null;
  }
  private text(k: string, v: string) {
    if (this.cache[k] !== v) {
      this.cache[k] = v;
      if (this.el[k]) this.el[k].textContent = v;
    }
  }
  private show(k: string, on: boolean) {
    const v = on ? "1" : "0";
    if (this.cache["o" + k] !== v) {
      this.cache["o" + k] = v;
      if (this.el[k]) {
        this.el[k].style.opacity = v;
        this.el[k].style.visibility = on ? "visible" : "hidden";
      }
    }
  }
  private css(k: string, p: "transform" | "background" | "color", v: string) {
    if (this.cache[p + k] !== v) {
      this.cache[p + k] = v;
      if (this.el[k]) this.el[k].style[p] = v;
    }
  }

  private notice(title: string, sub: string, color: string, ms: number) {
    this.text("notice", title);
    this.text("noticeSub", sub);
    this.css("notice", "color", color);
    this.show("noticeBox", true);
    this.noticeUntil = performance.now() + ms;
    const b = this.el.noticeBox;
    b?.animate?.(
      [
        { transform: "translate(-50%,0) scale(.82)", opacity: 0 },
        { transform: "translate(-50%,0) scale(1)", opacity: 1 },
      ],
      { duration: 220, easing: "cubic-bezier(.2,1.4,.4,1)" },
    );
  }

  events(ev: MatchEvent[], line: string | null, s: MatchState) {
    const name = (id?: number) => (id === undefined ? "" : s.players[id].def.name),
      team = (t?: 0 | 1) => (t === undefined ? "" : s.config.teams[t].name);
    for (const e of ev)
      switch (e.type) {
        case "goal":
          this.notice(
            "GOOOL!",
            `${e.ownGoal ? "Gol contra de " : ""}${name(e.player)}${e.assist !== undefined ? ` · passe de ${name(e.assist)}` : ""} · ${team(e.team)}`,
            "#fde047",
            3200,
          );
          break;
        case "offside":
          this.notice("IMPEDIMENTO", name(e.player), "#fdba74", 1900);
          break;
        case "foul":
          this.notice("FALTA", name(e.player) ? `de ${name(e.player)}` : "", "#fda4af", 1700);
          break;
        case "yellow":
          this.notice("CARTÃO AMARELO", name(e.player), "#facc15", 2100);
          break;
        case "red":
          this.notice("CARTÃO VERMELHO", `${name(e.player)} está expulso`, "#f87171", 2600);
          break;
        case "corner":
          this.notice("ESCANTEIO", team(e.team), "#c4b5fd", 1500);
          break;
        case "penalty":
          this.notice("PÊNALTI!", team(e.team), "#fde047", 2400);
          break;
        case "throwIn":
          this.notice("LATERAL", team(e.team), "#cbd5e1", 1000);
          break;
        case "goalKick":
          this.notice("TIRO DE META", team(e.team), "#cbd5e1", 1000);
          break;
        case "halfTime":
          this.notice("INTERVALO", "", "#c4b5fd", 1800);
          break;
        case "fullTime":
          this.notice("FIM DE JOGO", "", "#c4b5fd", 2400);
          break;
      }
    if (line) {
      this.text("line", line);
      this.show("line", true);
      this.lineUntil = performance.now() + 4200;
    }
  }

  frame(s: MatchState, r: MatchRenderer, slow: boolean) {
    const now = performance.now(),
      h = this.human,
      id = h === null || r.replaying ? null : s.controlled[h];
    // etiqueta que segue o jogador controlado
    const at = id === null || s.phase === "goal" ? null : r.project(id, 2.72);
    this.show("tag", !!at);
    if (at)
      this.css(
        "tag",
        "transform",
        `translate3d(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px,0) translate(-50%,-100%)`,
      );
    const ch = h === null ? null : s.charge[h];
    this.show("power", !!ch && !!at);
    if (ch) {
      this.css("powerFill", "transform", `scaleX(${ch.value.toFixed(3)})`);
      this.css(
        "powerFill",
        "background",
        ch.value > 0.85 ? "#f43f5e" : ch.value > 0.55 ? "#facc15" : "#22d3ee",
      );
    }
    if (!slow) return;
    if (now > this.noticeUntil) this.show("noticeBox", false);
    if (now > this.lineUntil) this.show("line", false);
    this.text("s0", String(s.score[0]));
    this.text("s1", String(s.score[1]));
    const c = Math.floor(s.clock),
      limit = s.half === 1 ? 2700 : 5400,
      shown = Math.min(c, limit);
    this.text(
      "clock",
      `${String(Math.floor(shown / 60)).padStart(2, "0")}:${String(shown % 60).padStart(2, "0")}`,
    );
    this.text("half", s.half === 1 ? "1º T" : "2º T");
    const extra = c >= limit && s.stoppage > 0,
      near = s.stoppage > 0 && c > limit - 120 ? "flex" : "none";
    if (this.cache.extraOn !== near) {
      this.cache.extraOn = near;
      this.el.extra.style.display = near;
    }
    this.text(
      "extra",
      extra
        ? `+${Math.min(s.stoppage, Math.floor((c - limit) / 60) + 1)} de ${s.stoppage}`
        : `+${s.stoppage}`,
    );
    for (const t of [0, 1] as const) {
      const reds = s.stats[t].reds;
      this.text(`r${t}`, reds ? "■".repeat(reds) : "");
    }
    this.show("replay", r.replaying);
    this.show("map", !r.replaying);
    if (id !== null) {
      const p = s.players[id];
      this.text("tagName", p.def.name);
      this.text("pName", p.def.name);
      this.text("pNum", String(p.def.number));
      this.css("stamina", "transform", `scaleX(${p.stamina.toFixed(2)})`);
      this.css(
        "stamina",
        "background",
        p.stamina < 0.3 ? "#f43f5e" : p.stamina < 0.6 ? "#facc15" : "#34d399",
      );
      this.text("pCard", p.yellows ? "■" : "");
    }
    this.show("pBox", id !== null);
    const sp = s.setPiece,
      mine = sp && h !== null && sp.team === h && !r.replaying;
    this.show("piece", !!mine);
    if (mine) {
      const k = KEYS[this.device],
        label = PIECE[sp.phase] ?? "Bola parada";
      this.text(
        "piece",
        sp.wait > 0 && s.phaseTime < sp.wait
          ? `${label}: prepare a cobrança`
          : sp.phase === "penalty"
            ? `Pênalti: mire com a direção e segure ${k.shoot} para chutar`
            : sp.phase === "throwIn"
              ? `Lateral: escolha a direção e aperte ${k.pass}`
              : sp.phase === "freeKick"
                ? `Falta: mire com a direção. ${k.shoot} chuta, ${k.lob} cruza, ${k.pass} toca`
                : `${label}: mire com a direção. ${k.lob} manda longe, ${k.pass} toca curto`,
      );
    }
    this.minimap(s, id);
  }

  private minimap(s: MatchState, me: number | null) {
    const g = this.map;
    if (!g) return;
    const w = g.canvas.width,
      h = g.canvas.height,
      m = 8,
      X = (x: number) => m + ((x + PITCH.halfLength) / (2 * PITCH.halfLength)) * (w - 2 * m),
      Z = (z: number) => m + ((z + PITCH.halfWidth) / (2 * PITCH.halfWidth)) * (h - 2 * m);
    g.clearRect(0, 0, w, h);
    g.fillStyle = "rgba(6,20,14,.78)";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,.38)";
    g.lineWidth = 1.5;
    g.strokeRect(m, m, w - 2 * m, h - 2 * m);
    g.beginPath();
    g.moveTo(w / 2, m);
    g.lineTo(w / 2, h - m);
    g.moveTo(w / 2 + 18, h / 2);
    g.arc(w / 2, h / 2, 18, 0, 7);
    g.stroke();
    for (const x of [-1, 1]) {
      const a = X(x * PITCH.halfLength),
        b = X(x * (PITCH.halfLength - PITCH.boxDepth));
      g.strokeRect(
        Math.min(a, b),
        Z(-PITCH.boxHalfWidth),
        Math.abs(a - b),
        Z(PITCH.boxHalfWidth) - Z(-PITCH.boxHalfWidth),
      );
    }
    for (const p of s.players) {
      if (p.sentOff) continue;
      const k = this.kits[p.team],
        x = X(p.pos.x),
        y = Z(p.pos.z);
      g.beginPath();
      g.arc(x, y, p.id === me ? 7 : 5, 0, 7);
      g.fillStyle = p.index === 0 ? k.keeper : k.shirt;
      g.fill();
      g.lineWidth = p.id === me ? 3 : 1.2;
      g.strokeStyle = p.id === me ? "#fff" : p.team ? "rgba(255,255,255,.85)" : "rgba(0,0,0,.85)";
      g.stroke();
    }
    g.beginPath();
    g.arc(X(s.ball.pos.x), Z(s.ball.pos.z), 4, 0, 7);
    g.fillStyle = "#fff";
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = "#000";
    g.stroke();
  }
}
