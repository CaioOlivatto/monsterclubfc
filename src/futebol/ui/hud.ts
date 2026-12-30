// Placar, avisos e minimapa escritos direto no DOM: nada aqui passa pelo React a cada quadro.
import type { MatchRenderer } from "../render/scene.ts";
import { YOU } from "../render/players";
import type { Kit } from "../render/kits.ts";
import { PITCH } from "../sim/constants.ts";
import { getCtx } from "../sim/ctx.ts";
import { fightGap, SUPERIOR_GAP } from "../sim/fight.ts";
import { FIGHT_STYLES, TECHNIQUES } from "../sim/fight-styles.ts";
import { TECHNIQUE_NAME } from "../render/techniques.ts";
import type { MatchEvent, CardScene, MatchState, Phase, PlayerState } from "../sim/types.ts";
import type { Device } from "./input.ts";
import { fightLevel, woundColor, ZONE_NAME, ZONES } from "./wounds.ts";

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

const INJURY = {
  leve: "Lesão leve: fora por 1 jogo",
  moderada: "Lesão moderada: fora por 2 jogos",
  grave: "Lesão grave: fora por 2 jogos",
};
const art = (p: PlayerState) => FIGHT_STYLES[p.def.fight].name;
const GREEN = "#4ade80",
  AMBER = "#fde047",
  RED = "#fb7185";
/** o que cada golpe arrisca, por quanto o juiz enxerga */
const RISK = [
  ["sem risco", "sem risco", "sem risco"],
  ["sem risco", "pode dar falta", "risco de cartão"],
  ["advertência", "amarelo", "vermelho"],
];
const SEE = ["Juiz não vê", "Juiz por perto", "Juiz olhando"];
const TIP: Record<Device, string> = {
  teclado:
    "F bate rápido, Espaço bate forte, E solta o especial com a barra cheia. Shift defende. Ele anda sozinho até o rival.",
  controle:
    "A bate rápido, B bate forte, Y solta o especial com a barra cheia. RB defende. Ele anda sozinho até o rival.",
  toque:
    "Rápido interrompe, Forte quebra a defesa, Especial só com a barra cheia. Ele anda sozinho até o rival.",
};
/** faixas da arquibancada na expulsão, textos nossos */
const BOO = ["FORA, JUIZ!", "JUIZ LADRÃO!", "TÁ MALUCO, JUIZ?"],
  CHEER = ["TCHAU, TCHAU!", "VAI PRO CHUVEIRO!", "BEM FEITO!"];
const SEEN = "monster-club-futebol:dica-luta";
const life = (v: number) => (v < 0.3 ? "#f43f5e" : v < 0.6 ? "#facc15" : "#34d399");

export class Hud {
  private root: HTMLElement;
  private ghost: [number, number] = [1, 1];
  device: Device = "teclado";
  private el: Record<string, HTMLElement> = {};
  private cache: Record<string, string> = {};
  private noticeUntil = 0;
  private lineUntil = 0;
  private map!: CanvasRenderingContext2D | null;
  private human: 0 | 1 | null;
  constructor(
    root: HTMLElement,
    private kits: readonly [Kit, Kit],
    state: MatchState,
  ) {
    this.root = root;
    this.rescan();
    this.human = state.config.human[0] ? 0 : state.config.human[1] ? 1 : null;
  }
  /** Pausa, intervalo e troca de aparelho remontam partes da tela: procura os elementos de novo. */
  rescan() {
    this.el = {};
    this.cache = {};
    this.root.querySelectorAll<HTMLElement>("[data-h]").forEach((e) => {
      this.el[e.dataset.h!] = e;
    });
    this.map = (this.el.map as HTMLCanvasElement | undefined)?.getContext("2d") ?? null;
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
  private css(
    k: string,
    p: "transform" | "background" | "color" | "display" | "opacity" | "boxShadow" | "fill",
    v: string,
  ) {
    if (this.cache[p + k] !== v) {
      this.cache[p + k] = v;
      if (this.el[k]) this.el[k].style[p] = v;
    }
  }

  private bar(k: string, v: number) {
    this.css(k, "transform", `scaleX(${Math.max(0, Math.min(1, v)).toFixed(3)})`);
  }
  private follow(k: string, at: { x: number; y: number } | null) {
    this.show(k, !!at);
    if (at)
      this.css(
        k,
        "transform",
        `translate3d(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px,0) translate(-50%,-100%)`,
      );
  }

  /** até quando um aviso importante (cartão, fogo, gol) não pode ser coberto por falta ou lateral */
  private lock = 0;
  private strong(title: string, sub: string, color: string, ms: number) {
    this.lock = 0;
    this.notice(title, sub, color, ms);
    this.lock = performance.now() + ms * 0.8;
  }
  private notice(title: string, sub: string, color: string, ms: number, low = false) {
    if (performance.now() < this.lock) return;
    if (this.el.noticeBox) this.el.noticeBox.dataset.at = low ? "low" : "";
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

  /** contado depois do desfecho da luta, para não cobrir o letreiro */
  private injury: string | null = null;

  events(ev: MatchEvent[], line: string | null, s: MatchState) {
    const name = (id?: number) => (id === undefined ? "" : s.players[id].def.name),
      team = (t?: 0 | 1) => (t === undefined ? "" : s.config.teams[t].name);
    for (const e of ev)
      switch (e.type) {
        case "goal":
          this.strong(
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
        case "challengeAccept":
          this.notice("ACEITOU!", `${name(e.player)} topou a briga`, "#86efac", 1300);
          break;
        case "challengeRefuse":
          this.notice(
            "FUGIU!",
            e.team === this.human
              ? `Você recusou a briga com ${name(e.target)}`
              : `${name(e.player)} não quis brigar`,
            "#cbd5e1",
            1800,
          );
          break;
        case "refAttack":
          if ((e.power ?? 0) < 0.6) this.strong("PARTIU PARA O JUIZ!", name(e.player), RED, 1500);
          break;
        case "suspension":
          this.strong(
            `GANCHO: ${Math.round((e.power ?? 0) * 5)} JOGOS`,
            `${name(e.player)} brigou com o juiz e está expulso`,
            RED,
            3200,
          );
          break;
        case "yellow":
          if (ev.some((q) => q.type === "red")) break;
          this.strong("CARTÃO AMARELO", `${name(e.player)}: mais um e está fora`, AMBER, 2300);
          break;
        case "red":
          if (ev.some((q) => q.type === "suspension")) break;
          this.strong(
            "EXPULSO!",
            `${name(e.player)}${ev.some((q) => q.type === "yellow") ? ": segundo amarelo" : " levou o vermelho"}`,
            RED,
            2900,
          );
          break;
        case "refWarn":
          if (s.card) break; // a cena mostra a bronca
          if (e.retaliation)
            this.notice("REVIDOU", `Para o juiz, a culpa é de ${name(e.target)}`, GREEN, 1500);
          else
            this.notice("ADVERTÊNCIA", `O juiz chamou a atenção de ${name(e.player)}`, AMBER, 1500);
          break;
        case "refIgnore":
          if (e.team === this.human)
            this.notice("PASSOU EM BRANCO", "O juiz fingiu que não viu", GREEN, 1300);
          break;
        case "furyReady":
          if (e.team === this.human)
            this.strong("FOGO PRONTO!", "Chegue perto do gol com um bom chutador", "#fdba74", 2200);
          else this.notice("CUIDADO!", `${team(e.team)} tem o chute de fogo`, "#fdba74", 1900);
          break;
        case "fireShot":
          this.strong("CHUTE DE FOGO!", name(e.player), "#fb923c", 1500);
          break;
        case "fireGoal":
          this.strong("GOL DE FOGO!", `${name(e.player)} afundou o goleiro`, "#fb923c", 3200);
          break;
        case "fireSaved":
          this.strong("SEGUROU O FOGO!", `Defesa incrível de ${name(e.player)}`, "#7dd3fc", 2400);
          break;
        case "duelStart":
          this.lock = 0;
          this.repeats = this.varyUntil = 0;
          this.morale = [e.player, e.target].map((q) =>
            q === undefined ? 0 : (s.players[q].morale ?? 0),
          );
          this.ghost = [
            e.player === undefined ? 1 : s.players[e.player].health,
            e.target === undefined ? 1 : s.players[e.target].health,
          ];
          this.notice("ABRIU A LUTA!", `${name(e.player)} x ${name(e.target)}`, "#fbbf24", 1450);
          break;
        case "duelEnd":
          if (!s.duel || this.bigKo > performance.now()) break;
          this.notice(
            s.duel.ending === "submission"
              ? "APAGOU!"
              : s.duel.ending === "flee"
                ? "FUGIU!"
                : "NOCAUTE!",
            s.duel.ending === "submission"
              ? `${name(e.player)} venceu no estrangulamento`
              : `${name(e.player)} venceu a luta`,
            s.duel.ending === "flee" ? "#fde047" : "#fb7185",
            2000,
            true,
          );
          break;
        case "ko":
          if (e.player !== undefined && s.players[e.player].index > 0) {
            const gone = s.players[e.player].outTime === Infinity;
            this.out = `${name(e.player)} ${gone ? "sai de ambulância e não volta" : "sai de maca, mas volta depois"}`;
            if (!s.duel) this.bigKo = performance.now() + 1400;
          }
          break;
        case "injury":
          this.injury = e.injury
            ? `${name(e.player)}. ${e.zone ? INJURY[e.injury].replace(":", ` ${ZONE_NAME[e.zone]}:`) : INJURY[e.injury]}`
            : null;
          break;
        case "ambulance":
          this.injury = `${name(e.player)} sai de ambulância e não volta`;
          this.bigKo = performance.now() + 1700;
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
    const free =
      !r.replaying &&
      s.phase !== "goal" &&
      s.phase !== "duel" &&
      s.phase !== "card" &&
      r.closeness < 0.2;
    const scene = r.replaying || r.tending ? null : (s.card ?? null),
      cast = scene && h !== null && s.players[scene.player].team === h ? scene.player : null;
    this.cardScene(s, r, scene);
    // expulsão: a torcida do time punido xinga o juiz, a do outro comemora
    const red =
      scene?.card === "red" &&
      scene.stage !== "arrive" &&
      scene.stage !== "show" &&
      scene.stage !== "brawl";
    if (red && scene) this.fouled = s.players[scene.player].team;
    const jeer = red || (r.exiting && !r.replaying);
    this.root.dataset.exit = r.exiting && !r.replaying ? "1" : "0";
    this.css("jeer", "display", jeer ? "block" : "none");
    if (jeer)
      for (let i = 0; i < 6; i++) {
        const t = i % 2;
        this.text(`jeer${i}`, (t === this.fouled ? BOO : CHEER)[i >> 1]);
        this.css(`jeer${i}`, "background", this.kits[t].shirt);
      }
    this.css(
      "kRed",
      "display",
      scene?.card === "red" && scene.stage !== "arrive" && scene.stage !== "brawl"
        ? "block"
        : "none",
    );
    let at =
      cast !== null ? r.project(cast, 2.05) : id === null || !free ? null : r.project(id, 2.35);
    // perto do alto da tela a etiqueta desce para o pé do jogador e não cobre avisos nem placar
    const low = !!at && at.y < 150 && id !== null && cast === null;
    if (low && at) {
      const foot = r.project(id, 0);
      if (foot) at.y = foot.y + 58;
    }
    // fora da tela: seta na borda, com a direção de onde ele está
    let edge: { x: number; y: number } | null = null;
    if (id !== null && free) {
      const v = r.aim(id);
      if (!at || Math.abs(v.x) > 0.97 || Math.abs(v.y) > 0.97) {
        at = null;
        const w = this.root.clientWidth,
          hh = this.root.clientHeight,
          bottom = hh < 500 ? 120 : 210;
        edge = {
          x: Math.max(58, Math.min(w - 58, (v.x * 0.5 + 0.5) * w)),
          y: Math.max(130, Math.min(hh - bottom, (v.y * 0.5 + 0.5) * hh)),
        };
        const px = (v.x * 0.5 + 0.5) * w - edge.x,
          py = (v.y * 0.5 + 0.5) * hh - edge.y;
        this.css("edgeArrow", "transform", `rotate(${Math.atan2(py, px).toFixed(2)}rad)`);
      }
    }
    if (cast !== null && at) at.y = Math.max(this.root.clientHeight < 500 ? 46 : 74, at.y);
    this.follow("tag", at);
    this.follow("edge", edge);
    if (this.el.tag) this.el.tag.dataset.low = low ? "1" : "0";
    // trocou de lutador: a etiqueta salta para puxar o olho
    if (free && id !== this.lastMe) {
      this.lastMe = id;
      this.el.tagPill?.animate?.(
        [{ transform: "scale(2.1)" }, { transform: "scale(.92)" }, { transform: "scale(1)" }],
        { duration: 420, easing: "ease-out" },
      );
    }
    const foe = h === null || !free ? null : (s.fightTarget?.[h] ?? null);
    const at2 = foe === null ? null : r.project(foe, 2.35);
    // a do rival é menor e, com os dois juntos, vai para o pé dele
    if (at2 && at && foe !== null && Math.abs(at2.x - at.x) < 95 && Math.abs(at2.y - at.y) < 52) {
      const foot = r.project(foe, 0);
      if (foot) at2.y = foot.y + 24;
    }
    this.follow("tag2", at2);
    this.wounded(s, r, free, id, foe);
    this.duel(s, r);
    this.css("ko", "display", now < this.bigKo ? "grid" : "none");
    const call = r.replaying ? null : (s.challenge ?? null);
    this.show("call", !!call);
    this.show("callGlow", !!call && s.players[call.to].team === h);
    if (call) this.call(s, r, call);
    else this.callOpen = false;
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
      let n = 0;
      for (let i = t * 11; i < t * 11 + 11; i++)
        if (!s.players[i].sentOff && s.players[i].outTime <= 0) n++;
      this.text(`r${t}`, n < 11 ? `${n} em campo` : "");
      this.css(`r${t}`, "display", n < 11 ? "block" : "none");
    }
    if (this.injury && !s.duel && s.phase !== "goal") {
      this.notice("LESÃO", this.injury, "#fda4af", 2600);
      this.injury = null;
    }
    this.show("replay", r.replaying);
    this.css("rescue", "display", r.tending ? "block" : "none");
    this.show("fightRow", !r.tending && !scene && !r.exiting);
    if (r.tending) this.show("noticeBox", false);
    if (r.tending) this.text("rescueName", this.out);
    this.show("map", !r.replaying && !r.tending && !scene && !r.exiting);
    if (id !== null) {
      const p = s.players[id];
      this.text("tagName", cast !== null ? s.players[cast].def.name : p.def.name);
      this.card("me", p, !!s.referee?.marked?.[p.id]);
      this.bar("meWind", p.stamina);
      this.coolMax = p.strikeCooldown > 0 ? Math.max(this.coolMax, p.strikeCooldown) : 0;
      this.strikes(s, p);
    }
    this.show("meBox", id !== null && free);
    if (foe !== null) {
      const o = s.players[foe];
      this.text("tag2Name", o.def.name);
      this.card("foe", o, !!s.referee?.marked?.[o.id]);
      const over = id !== null && fightGap(o, s.players[id]) >= SUPERIOR_GAP;
      this.css("foeRisk", "display", over ? "block" : "none");
      const a = id === null ? 0 : (s.anger[id * 22 + foe] ?? 0),
        b = id === null ? 0 : (s.anger[foe * 22 + id] ?? 0);
      this.bar("foeAnger", Math.max(a, b));
    }
    this.show("foeBox", foe !== null);
    if (h !== null) {
      const wait = getCtx(s).duelCd;
      this.waitMax = wait > 0 ? Math.max(this.waitMax, wait) : 0;
      this.show("callCd", wait > 0);
      this.bar("callCd", this.waitMax ? wait / this.waitMax : 0);
      const f = s.fury;
      this.bar("fury", f ? (f.used[h] ? 0 : f.bar[h]) : 0);
      this.css(
        "fireBtn",
        "display",
        f && !f.used[h] && !f.active && f.bar[h] >= 1 && !r.replaying && !r.tending
          ? "flex"
          : "none",
      );
      // apertar antes da hora deixa o chute armado por alguns segundos
      const armed = getCtx(s).human[h].fire > s.t;
      this.text(
        "fireText",
        f?.shooter[h] != null ? "Chute de fogo" : armed ? "Fogo armado" : "Armar fogo",
      );
      if (this.el.fireBtn) this.el.fireBtn.dataset.now = armed || f?.shooter[h] != null ? "1" : "0";
      this.text("callText", wait > 0 ? `${Math.ceil(wait)}s` : "Chamar");
    }
    if (call) {
      const a = s.players[call.from],
        b = s.players[call.to],
        mine = b.team === h,
        pct = (p: PlayerState) => `${Math.round(p.health * 100)}% de vida`;
      this.text(
        "callTitle",
        mine
          ? `${a.def.name} chamou você: aceitar ou fugir?`
          : `Você chamou ${b.def.name}. Será que ele topa?`,
      );
      this.text(
        "callSub",
        `${a.def.name}: ${art(a)}, ${pct(a)} · ${b.def.name}: ${art(b)}, ${pct(b)}`,
      );
      const la = fightLevel(a),
        lb = fightLevel(b),
        gap = mine ? fightGap(a, b) : fightGap(b, a);
      this.text("callLv", `Nível de luta: ${a.def.name} ${la} x ${lb} ${b.def.name}`);
      this.css("callRisk", "display", Math.abs(gap) >= SUPERIOR_GAP ? "block" : "none");
      this.css("callRisk", "background", gap > 0 ? "#e11d48" : "#047857");
      this.text(
        "callRisk",
        gap > 0
          ? "Ele é muito superior. Risco de K.O.: sai de maca"
          : "Você é muito superior: pode dar K.O. nele",
      );
      this.css("callBtns", "display", mine ? "grid" : "none");
    }
    const sp = s.setPiece,
      mine = sp && s.config.humanMode !== "fight" && h !== null && sp.team === h && !r.replaying;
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

  private fouled: 0 | 1 = 0;
  /** maior tempo de revide visto, para a barra começar cheia */
  private revMax = 1;
  /** Balão do juiz, texto e escolha da cena do cartão. */
  private cardScene(s: MatchState, r: MatchRenderer, k: CardScene | null) {
    const on = k || this.rehearse > 0 ? "1" : "0";
    if (this.cache.cardOn !== on) {
      this.cache.cardOn = on;
      this.root.dataset.card = on;
    }
    if (!k || !s.referee) {
      this.show("kTalk", false);
      return;
    }
    const p = s.players[k.player],
      mine = p.team === this.human,
      open = s.referee.provoked ?? {};
    // passou do ponto no revide, ou começou a confusão
    let over = false;
    for (const q in open) if (open[q] > 0 && Number(q) % 22 === p.id) over = true;
    const who = over ? "Exagerou no revide!" : mine ? "Você começou!" : "Ele começou!",
      after = p.suspension ?? 0;
    const say =
      k.stage === "arrive"
        ? "Ei! Vem cá!"
        : k.stage === "brawl"
          ? k.hits
            ? "Segurança!"
            : "Que isso?!"
          : after
            ? "Fora daqui!"
            : k.card === "warning"
              ? "Que isso? Na próxima é cartão!"
              : k.card === "red"
                ? "Vermelho! Pra fora!"
                : "Amarelo! Mais uma e está fora!";
    this.text("kSay", say);
    const w = this.root.clientWidth,
      hh = this.root.clientHeight,
      tall = hh > w,
      at = r.projectRef(s, tall ? 2.75 : 1.75);
    if (at) {
      // ao lado da cabeça, para não cobrir o cartão erguido; em pé, por cima dele
      at.x = tall
        ? Math.min(w * 0.67, Math.max(w * 0.33, at.x))
        : Math.min(w * 0.85, at.x + w * 0.15);
      at.y = Math.max(hh < 500 ? 72 : 110, at.y);
    }
    this.follow("kTalk", at);
    // o painel conta tudo: nenhum aviso grande por cima dos dois
    this.show("noticeBox", false);
    this.noticeUntil = this.lock = 0;
    this.css("kTitle", "color", after || k.card === "red" ? RED : AMBER);
    const pick = k.stage === "choice" && mine,
      hit = k.stage === "brawl" && mine;
    this.text(
      "kTitle",
      pick
        ? "E agora?"
        : hit
          ? "Você partiu para cima do juiz!"
          : k.card === "red" && k.stage !== "arrive" && k.stage !== "brawl" && !after
            ? p.def.name
            : after
              ? `${p.def.name}: ${after} jogos de gancho`
              : `${p.def.name}: ${k.card === "warning" ? "bronca do juiz" : k.card === "red" ? (k.second ? "segundo amarelo, expulso" : "cartão vermelho") : "cartão amarelo"}`,
    );
    const skip = { teclado: "Enter pula", controle: "A pula", toque: "Toque para pular" }[
      this.device
    ];
    this.text(
      "kSub",
      pick
        ? "Brigar com o juiz custa expulsão e 4 ou 5 jogos de gancho."
        : hit
          ? "Se acertar um golpe, são 5 jogos. A segurança já vem."
          : after
            ? "Expulso por brigar com o juiz."
            : `${who} ${skip}`,
    );
    this.css("kPick", "display", pick ? "block" : "none");
    this.root.dataset.pick = pick ? "1" : "0";
    this.css("kHit", "display", hit ? "flex" : "none");
    if (pick) this.bar("kBar", 1 - k.t / 4);
  }

  private lastMe: number | null = null;
  private coolMax = 0;
  private waitMax = 0;
  /** moral de cada time quando a briga abriu */
  private morale: number[] = [0, 0];
  private tipUntil = 0;
  /** golpes rápidos seguidos nesta briga: repetir só ele perde força */
  private repeats = 0;
  private lastMove: { move: string | null; t: number } = { move: null, t: 0 };
  private varyUntil = 0;

  /** Nome dos três golpes da arte e o que cada um arrisca agora. */
  private strikes(s: MatchState, p: PlayerState) {
    const ref = s.referee,
      see = ref ? ref.sight[p.team] : 0,
      away = ref?.look === "away";
    // rival que começou: revidar nele não dá cartão enquanto o tempo durar
    const foe = s.fightTarget?.[p.team] ?? null,
      open = ref?.provoked ?? {};
    let left0 = 0;
    for (let i = 0; i < 22; i++) left0 = Math.max(left0, open[i * 22 + p.id] ?? 0);
    const free = foe !== null && (open[foe * 22 + p.id] ?? 0) > 0;
    this.revMax = left0 > 0 ? Math.max(this.revMax, left0) : 1;
    this.css("rev", "display", left0 > 0 ? "block" : "none");
    this.bar("revBar", left0 / this.revMax);
    this.text("refText", away && see < 2 ? "Juiz distraído" : SEE[see]);
    this.css("ref", "color", [GREEN, AMBER, RED][see]);
    if (this.el.ref) this.el.ref.dataset.see = String(see);
    const left = 1 - (ref?.heat[p.id] ?? 0);
    this.bar("patience", left);
    this.css("patience", "background", life(left));
    for (let i = 0; i < 3; i++) {
      this.text(`sk${i}`, TECHNIQUE_NAME[TECHNIQUES[p.def.fight][i].id]);
      const out = p.yellows > 0 && see > 0 && i > 0;
      this.text(`risk${i}`, free ? "sem risco" : out ? "expulsão" : RISK[see][i]);
      const lv = free ? 0 : out ? 2 : see === 0 ? 0 : see === 1 ? (i ? 1 : 0) : i ? 2 : 1;
      this.css(`risk${i}`, "background", [GREEN, AMBER, RED][lv]);
      const cd = this.coolMax ? p.strikeCooldown / this.coolMax : 0;
      this.show(`ready${i}`, cd > 0);
      this.bar(`ready${i}`, cd);
    }
  }

  private card(k: "me" | "foe", p: PlayerState, marked: boolean) {
    const st = FIGHT_STYLES[p.def.fight];
    this.text(`${k}Name`, `${p.def.number} ${p.def.name}`);
    this.text(`${k}Art`, st.name);
    this.css(`${k}Card`, "display", p.yellows > 0 ? "inline-block" : "none");
    this.css(`${k}Eye`, "display", marked ? "block" : "none");
    const m = p.morale ?? 0;
    this.text(`${k}Moral`, m > 0.08 ? "▲ Moral alta" : m < -0.08 ? "▼ Moral baixa" : "");
    this.css(`${k}Moral`, "color", m > 0 ? GREEN : RED);
    this.text(`${k}Lv`, `Luta: nível ${fightLevel(p)}`);
    this.bar(`${k}Hp`, p.health);
    this.css(`${k}Hp`, "background", life(p.health));
    this.body(k, p);
  }

  /** Silhueta com as partes machucadas. */
  private body(k: string, p: PlayerState) {
    for (const z of ZONES) this.css(`${k}W${z}`, "fill", woundColor(p.wounds?.[z] ?? 0));
  }
  private bigKo = 0;
  private out = "";

  /** Vida fininha só de quem está machucado e perto da bola, além dos dois marcados. */
  private wounded(
    s: MatchState,
    r: MatchRenderer,
    on: boolean,
    me: number | null,
    foe: number | null,
  ) {
    let n = 0;
    if (on)
      for (const p of s.players) {
        if (n >= 5) break;
        if (p.outTime > 0 || p.sentOff) continue;
        const mark = p.id === me || p.id === foe;
        if (
          !mark &&
          (p.health > 0.75 || Math.hypot(p.pos.x - s.ball.pos.x, p.pos.z - s.ball.pos.z) > 9)
        )
          continue;
        const at = r.project(p.id, 2.15);
        if (!at) continue;
        this.follow(`hp${n}`, at);
        this.bar(`hpf${n}`, p.health);
        this.css(`hpf${n}`, "background", life(p.health));
        n++;
      }
    for (; n < 5; n++) this.show(`hp${n}`, false);
  }

  private callOpen = false;
  /** o aviso troca de lado no máximo uma vez, para o botão não fugir do dedo */
  private callMoved = false;

  /** Chamado para a briga: contagem grande e, se a bola passar por baixo do aviso, ele muda de lado. */
  private call(s: MatchState, r: MatchRenderer, call: NonNullable<MatchState["challenge"]>) {
    this.bar("callBar", 1 - call.t / call.limit);
    this.text("callTime", String(Math.max(1, Math.ceil(call.limit - call.t))));
    const box = this.el.call;
    if (!this.callOpen) {
      this.callOpen = true;
      this.callMoved = false;
      box.dataset.at = "";
      this.show("noticeBox", false);
      if (this.device === "toque" && s.players[call.to].team === this.human)
        navigator.vibrate?.([90, 60, 90]);
    }
    const b = this.callMoved ? null : r.projectBall(s);
    if (!b) return;
    const q = box.getBoundingClientRect(),
      m = 26;
    if (b.x > q.left - m && b.x < q.right + m && b.y > q.top - m && b.y < q.bottom + m) {
      box.dataset.at = "top";
      this.callMoved = true;
    }
  }

  /** time que aparece à esquerda da tela no duelo; o painel acompanha */
  private left: 0 | 1 = 0;
  private rehearse = 12;

  private duel(s: MatchState, r: MatchRenderer) {
    const d = s.duel,
      // nos primeiros quadros, atrás do carregamento, monta o painel para não engasgar depois
      on = d || this.rehearse-- > 0 ? "1" : "0";
    if (this.cache.duelOn !== on) {
      this.cache.duelOn = on;
      this.root.dataset.duel = on;
    }
    this.show("dYou", !!d && this.human !== null);
    this.show("dFoe", !!d && this.human !== null);
    if (!d) return;
    const hs = this.human;
    for (const t of [0, 1]) this.css(`d${t}Who`, "display", hs === null ? "none" : "inline");
    if (hs !== null) {
      // quem joga fica sempre no painel da esquerda, e a câmera acompanha
      this.left = hs;
      // logo acima da cabeça, sem entrar embaixo das barras de vida
      const top = this.root.clientHeight < 500 ? 126 : 150;
      for (const [k, q] of [
        ["dYou", hs],
        ["dFoe", 1 - hs],
      ] as const) {
        const at = r.project(d.sides[q].player, 1.98);
        if (at) at.y = Math.max(top, at.y);
        this.follow(k, at);
      }
    } else if (d.stage === "intro") {
      const a = r.project(d.sides[0].player, 1),
        b = r.project(d.sides[1].player, 1);
      if (a && b && Math.abs(a.x - b.x) > 12) this.left = a.x < b.x ? 0 : 1;
    }
    for (const t of [0, 1] as const) {
      const side = (t ? 1 - this.left : this.left) as 0 | 1,
        q = d.sides[side],
        p = s.players[q.player];
      const crest = s.config.teams[side].crest;
      if (this.cache["crest" + t] !== crest) {
        this.cache["crest" + t] = crest;
        (this.el[`d${t}Crest`] as HTMLImageElement).src = crest;
      }
      this.text(`d${t}Name`, `${p.def.name} ${fightLevel(p)}`);
      this.body(`d${t}`, p);
      this.text(`d${t}Art`, art(p));
      this.ghost[side] = Math.max(p.health, this.ghost[side] - 0.006);
      this.bar(`d${t}Ghost`, this.ghost[side]);
      this.bar(`d${t}Hp`, p.health);
      this.css(`d${t}Hp`, "background", life(p.health));
      this.bar(`d${t}Wind`, q.wind);
      this.bar(`d${t}Sp`, q.special);
      this.css(`d${t}Sp`, "background", q.special >= 1 ? "#fde047" : "#d946ef");
      const dm = (p.morale ?? 0) - this.morale[side],
        told = d.stage === "outro" && Math.abs(dm) > 0.01;
      this.css(`d${t}Moral`, "display", told ? "block" : "none");
      if (told) {
        this.text(`d${t}Moral`, dm > 0 ? "▲ Moral subiu" : "▼ Moral caiu");
        this.css(`d${t}Moral`, "color", dm > 0 ? GREEN : RED);
      }
    }
    const me = d.sides.find((q) => q.human);
    this.css("dBtns", "display", me && d.stage !== "outro" ? "grid" : "none");
    const fight = d.stage === "fight",
      hold = fight ? (d.hold ?? null) : null,
      mine = me ? (d.sides[0] === me ? 0 : 1) : null,
      fleeing = !!me && me.flee > 0.02 && fight && !hold;
    this.css("dFleeBox", "display", fleeing ? "block" : "none");
    this.css("dHold", "display", me && hold ? "block" : "none");
    if (me && hold) {
      const caught = hold.by !== mine,
        keys = { teclado: "F, Espaço ou E", controle: "A, B ou Y", toque: "os golpes" }[
          this.device
        ];
      this.text(
        "dHoldText",
        caught
          ? `PRESO! Aperte ${keys} para escapar`
          : hold.kind === "choke"
            ? "Estrangulando: segure até apagar"
            : hold.kind === "push"
              ? "Empurrando para fora da roda"
              : "Você dominou: continue",
      );
      this.css("dHoldText", "color", caught ? AMBER : GREEN);
      this.bar("dHoldBar", caught ? hold.escape : hold.progress);
      this.css("dHoldRisk", "display", caught ? "block" : "none");
      this.bar("dHoldProg", hold.progress);
    }
    this.css("dBlind", "opacity", String(Math.min(0.85, me?.blind ?? 0).toFixed(2)));
    if (me) {
      const art3 = TECHNIQUES[s.players[me.player].def.fight];
      for (let i = 0; i < 3; i++) this.text(`tq${i}`, TECHNIQUE_NAME[art3[i].id]);
      // dica curta só na primeira briga de todas
      if (fight && !this.tipUntil) {
        this.tipUntil = 1;
        try {
          if (!localStorage.getItem(SEEN)) this.tipUntil = performance.now() + 6500;
          localStorage.setItem(SEEN, "1");
        } catch {
          /* sem armazenamento: sem dica */
        }
      }
    }
    if (me) {
      const q = this.lastMove,
        attack = me.move === "quick" || me.move === "heavy" || me.move === "special";
      if (attack && (me.move !== q.move || me.moveTime < q.t)) {
        this.repeats = me.move === "quick" ? this.repeats + 1 : 0;
        if (this.repeats >= 4) {
          this.repeats = 1;
          this.varyUntil = performance.now() + 2200;
          this.tipUntil = 1;
        } else if (!this.repeats) this.varyUntil = 0;
      }
      q.move = me.move;
      q.t = me.moveTime;
    }
    const vary = performance.now() < this.varyUntil;
    const tip = !!me && fight && !hold && !fleeing && (vary || performance.now() < this.tipUntil);
    this.css("dTip", "display", tip ? "block" : "none");
    if (tip) {
      const strong = { teclado: "Espaço", controle: "B", toque: "Forte" }[this.device];
      this.text(
        "dTip",
        vary ? `Varie os golpes! Use também o ${strong}: ele quebra a defesa.` : TIP[this.device],
      );
    }
    this.bar("dFlee", me?.flee ?? 0);
    const full = !!me && me.special >= 1;
    this.css("dSpecial", "opacity", full ? "1" : "0.55");
    this.css("dSpecial", "boxShadow", full ? "0 0 22px 4px rgba(253,224,71,.85)" : "none");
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
      if (p.sentOff || p.outTime > 0 || p.id === me) continue;
      const k = this.kits[p.team],
        x = X(p.pos.x),
        y = Z(p.pos.z);
      g.beginPath();
      g.arc(x, y, 5, 0, 7);
      g.fillStyle = p.index === 0 ? k.keeper : k.shirt;
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = p.team ? "rgba(255,255,255,.85)" : "rgba(0,0,0,.85)";
      g.stroke();
    }
    if (me !== null) {
      // você: por cima de todos, amarelo com alvo pulsando
      const p = s.players[me],
        x = X(p.pos.x),
        y = Z(p.pos.z);
      g.beginPath();
      g.arc(x, y, 14 + 4 * Math.sin(performance.now() / 160), 0, 7);
      g.lineWidth = 3;
      g.strokeStyle = YOU;
      g.stroke();
      g.beginPath();
      g.arc(x, y, 9, 0, 7);
      g.fillStyle = YOU;
      g.fill();
      g.strokeStyle = "#000";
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
