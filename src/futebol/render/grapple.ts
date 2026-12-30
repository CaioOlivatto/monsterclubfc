// Encaixa os dois lutadores nos agarrados, nas quedas e no estrangulamento.
// A simulação manda no resultado; aqui só se ajusta onde cada corpo aparece, sem salto.
import type { DuelState, FightStyle, TeamId } from "../sim/types.ts";
import type { HoldKind } from "./fight-poses.ts";
import { techniqueOf } from "../sim/fight-styles.ts";
import { GAP } from "./techniques.ts";
import { ACTIONS, P_STRIDE, PLAYERS } from "./snapshot.ts";

const DOWN = ACTIONS.indexOf("down"),
  KO = ACTIONS.indexOf("ko"),
  STRETCHER = ACTIONS.indexOf("stretcher"),
  GETUP = ACTIONS.indexOf("getup");
/** segundos do voo por cima de quem projeta */
const FLIGHT = 0.5;
/** quanto cada um fica à frente do meio do encaixe, em metros: [quem domina, quem está preso] */
const SPOT: Record<HoldKind, [number, number]> = {
  clinch: [-0.27, 0.27],
  push: [-0.36, 0.34],
  ground: [-0.02, 0.08],
  choke: [-0.2, 0.17],
};
const turnTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export class Grapple {
  /** desvio x,z de cada um em relação à simulação */
  private off = new Float32Array(PLAYERS * 2);
  private turn = new Float32Array(PLAYERS);
  private last = new Uint8Array(PLAYERS);
  private axis = 0;
  private held = false;
  private flight: { v: number; a: number; t: number; x: number; z: number } | null = null;
  readonly now: {
    kind: HoldKind | null;
    lead: number;
    held: number;
    progress: number;
    escape: number;
    t: number;
  } = { kind: null, lead: -1, held: -1, progress: 0, escape: 0, t: 0 };

  /** desvio atual, para a maca buscar o corpo onde ele aparece */
  offset(id: number): [number, number] {
    return [this.off[id * 2], this.off[id * 2 + 1]];
  }

  /** over(id) = o golpe em curso deste jogador joga o rival por cima. */
  apply(
    view: Float32Array,
    duel: DuelState | null,
    dt: number,
    over: (id: number) => boolean,
    style: (id: number) => FightStyle,
  ) {
    const n = this.now,
      h = duel && duel.stage === "fight" ? (duel.hold ?? null) : null;
    n.kind = h?.kind ?? null;
    if (duel) {
      const a = duel.sides[0].player,
        b = duel.sides[1].player;
      if (h) {
        const by = duel.sides[h.by].player,
          on = duel.sides[(1 - h.by) as TeamId].player,
          i = by * P_STRIDE,
          j = on * P_STRIDE;
        n.lead = by;
        n.held = on;
        n.progress = h.progress;
        n.escape = h.escape;
        n.t = h.t;
        const dx = view[j] - view[i],
          dz = view[j + 2] - view[i + 2];
        if (!this.held) this.axis = Math.hypot(dx, dz) > 0.2 ? Math.atan2(dz, dx) : view[i + 3];
        const cx = (view[i] + view[j]) / 2,
          cz = (view[i + 2] + view[j + 2]) / 2,
          s = SPOT[h.kind],
          c = Math.cos(this.axis),
          q = Math.sin(this.axis);
        this.pull(by, cx + c * s[0] - view[i], cz + q * s[0] - view[i + 2], dt);
        this.pull(on, cx + c * s[1] - view[j], cz + q * s[1] - view[j + 2], dt);
        this.face(view, by, this.axis, dt);
        this.face(view, on, h.kind === "choke" ? this.axis : this.axis + Math.PI, dt);
        view[i + 4] = view[i + 5] = view[j + 4] = view[j + 5] = 0;
        this.flight = null;
      }
      for (const [v, k] of [
        [a, b],
        [b, a],
      ]) {
        const act = view[v * P_STRIDE + 6];
        if ((act === DOWN || act === KO) && this.last[v] !== DOWN && this.last[v] !== KO && !h)
          if (over(k)) {
            const dx = view[v * P_STRIDE] - view[k * P_STRIDE],
              dz = view[v * P_STRIDE + 2] - view[k * P_STRIDE + 2],
              l = Math.hypot(dx, dz) || 1;
            this.flight = { v, a: k, t: 0, x: dx / l, z: dz / l };
          }
      }
    } else this.flight = null;
    // abre espaço para o golpe: recua um pouco os dois até a distância certa
    let spaced = false;
    if (duel && !h && duel.stage === "fight")
      for (const d of duel.sides) {
        if (!d.technique || (d.move !== "quick" && d.move !== "heavy" && d.move !== "special"))
          continue;
        const gap = GAP[d.technique],
          te = techniqueOf(style(d.player), d.move);
        if (!gap || d.moveTime > te.windup + 0.16) continue;
        const foe = duel.sides[d === duel.sides[0] ? 1 : 0].player,
          i = d.player * P_STRIDE,
          j = foe * P_STRIDE,
          dx = view[j] - view[i],
          dz = view[j + 2] - view[i + 2],
          l = Math.hypot(dx, dz);
        if (l < 0.2 || l >= gap) continue;
        const m = (gap - l) / 2 / l;
        this.pull(d.player, -dx * m, -dz * m, dt, 0.07);
        this.pull(foe, dx * m, dz * m, dt, 0.07);
        spaced = true;
      }
    this.held = !!h;
    const f = this.flight;
    if (f) {
      f.t += dt;
      const s = Math.min(1, f.t / FLIGHT),
        k = s * s * (3 - 2 * s),
        i = f.v * P_STRIDE,
        j = f.a * P_STRIDE,
        far = 0.45 + (-1.15 - 0.45) * k;
      const tx = view[j] + f.x * far - view[i],
        tz = view[j + 2] + f.z * far - view[i + 2],
        w = Math.min(1, s * 5);
      this.off[f.v * 2] += (tx - this.off[f.v * 2]) * w;
      this.off[f.v * 2 + 1] += (tz - this.off[f.v * 2 + 1]) * w;
      if (s >= 1) this.flight = null;
    }
    for (let p = 0; p < PLAYERS; p++) {
      const i = p * P_STRIDE,
        act = view[i + 6];
      this.last[p] = act;
      const busy =
        (h && (p === n.lead || p === n.held)) ||
        f?.v === p ||
        (spaced && duel && (p === duel.sides[0].player || p === duel.sides[1].player));
      if (!busy) {
        this.turn[p] *= Math.exp(-dt / 0.14);
        const x = this.off[p * 2],
          z = this.off[p * 2 + 1],
          l = Math.hypot(x, z);
        // caído fica onde caiu; de pé, volta andando ao lugar da simulação
        const lying = act === DOWN || act === KO || act === STRETCHER || act === GETUP;
        if (l > 0 && !lying) {
          const step = Math.min(l, dt * (0.6 + l * 3.2));
          this.off[p * 2] -= (x / l) * step;
          this.off[p * 2 + 1] -= (z / l) * step;
          if (dt > 0) {
            view[i + 4] -= (x / l) * (step / dt);
            view[i + 5] -= (z / l) * (step / dt);
          }
        }
      }
      view[i] += this.off[p * 2];
      view[i + 2] += this.off[p * 2 + 1];
      view[i + 3] += this.turn[p];
    }
  }
  private pull(p: number, x: number, z: number, dt: number, time = 0.11) {
    const k = 1 - Math.exp(-dt / time);
    this.off[p * 2] += (x - this.off[p * 2]) * k;
    this.off[p * 2 + 1] += (z - this.off[p * 2 + 1]) * k;
  }
  private face(view: Float32Array, p: number, f: number, dt: number) {
    const want = turnTo(view[p * P_STRIDE + 3], f);
    this.turn[p] += turnTo(this.turn[p], want) * (1 - Math.exp(-dt / 0.12));
  }
}
