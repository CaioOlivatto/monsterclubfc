// Fotografia compacta de um passo da simulação. O desenho (ao vivo e replay) só lê daqui.
import type { MatchState, PlayerAction } from "../sim/types.ts";

export const ACTIONS: PlayerAction[] = [
  "idle",
  "run",
  "kick",
  "pass",
  "tackle",
  "slide",
  "stumble",
  "header",
  "dive",
  "catch",
  "hold",
  "throw",
  "celebrate",
  "strike",
  "heavy",
  "special",
  "hit",
  "down",
  "getup",
  "block",
  "grabbed",
  "stance",
  "flee",
  "ko",
  "stretcher",
];
const ACTION_INDEX = Object.fromEntries(ACTIONS.map((a, i) => [a, i])) as Record<
  PlayerAction,
  number
>;

/** x y z facing vx vz ação tempo duração dx dy dz visível vida + 6 machucados (cara, braços E/D, tronco, pernas E/D) */
export const P_STRIDE = 20;
export const WOUND_AT = 14;
const FALLEN: PlayerAction[] = ["ko", "down", "stretcher"];
export const PLAYERS = 22;
/** x y z vx vy vz spinX spinY spinZ na-mão */
export const B_OFFSET = PLAYERS * P_STRIDE;
export const SNAP_SIZE = B_OFFSET + 10;
const CAPACITY = 60 * 11;

export class SnapshotBuffer {
  private data = new Float32Array(SNAP_SIZE * CAPACITY);
  /** quantidade total já gravada; o índice absoluto do último é count - 1. */
  count = 0;

  push(s: MatchState) {
    const o = (this.count % CAPACITY) * SNAP_SIZE;
    const d = this.data;
    for (let i = 0; i < PLAYERS; i++) {
      const p = s.players[i];
      const k = o + i * P_STRIDE;
      d[k] = p.pos.x;
      d[k + 1] = p.pos.y;
      d[k + 2] = p.pos.z;
      d[k + 3] = p.facing;
      d[k + 4] = p.vel.x;
      d[k + 5] = p.vel.z;
      d[k + 6] = ACTION_INDEX[p.action];
      d[k + 7] = p.actionTime;
      d[k + 8] = p.actionDur;
      d[k + 9] = p.actionDir.x;
      d[k + 10] = p.actionDir.y;
      d[k + 11] = p.actionDir.z;
      // o expulso sai andando à vista de todos até a lateral
      const walks = p.outTime === Infinity && p.action === "run";
      d[k + 12] = p.sentOff || (p.outTime > 0 && !walks && !FALLEN.includes(p.action)) ? 0 : 1;
      d[k + 13] = p.health;
      const w = p.wounds;
      d[k + 14] = w ? w.face : 0;
      d[k + 15] = w ? w.armL : 0;
      d[k + 16] = w ? w.armR : 0;
      d[k + 17] = w ? w.body : 0;
      d[k + 18] = w ? w.legL : 0;
      d[k + 19] = w ? w.legR : 0;
    }
    const b = o + B_OFFSET;
    const { pos, vel, spin, held } = s.ball;
    d[b] = pos.x;
    d[b + 1] = pos.y;
    d[b + 2] = pos.z;
    d[b + 3] = vel.x;
    d[b + 4] = vel.y;
    d[b + 5] = vel.z;
    d[b + 6] = spin.x;
    d[b + 7] = spin.y;
    d[b + 8] = spin.z;
    d[b + 9] = held ? 1 : 0;
    this.count++;
  }

  oldest() {
    return Math.max(0, this.count - CAPACITY + 1);
  }

  /** Interpola no índice absoluto fracionário `at` e grava em `out`. */
  sample(at: number, out: Float32Array) {
    const last = this.count - 1;
    const a = Math.max(this.oldest(), Math.min(last, Math.floor(at)));
    const b = Math.min(last, a + 1);
    const t = Math.max(0, Math.min(1, at - a));
    const d = this.data;
    const oa = (a % CAPACITY) * SNAP_SIZE,
      ob = (b % CAPACITY) * SNAP_SIZE;
    for (let i = 0; i < PLAYERS; i++) {
      const k = i * P_STRIDE,
        ka = oa + k,
        kb = ob + k;
      const jump = Math.abs(d[kb] - d[ka]) + Math.abs(d[kb + 2] - d[ka + 2]) > 2;
      const u = jump ? 1 : t;
      for (let f = 0; f < P_STRIDE; f++) out[k + f] = d[ka + f] + (d[kb + f] - d[ka + f]) * u;
      let da = d[kb + 3] - d[ka + 3];
      da = Math.atan2(Math.sin(da), Math.cos(da));
      out[k + 3] = d[ka + 3] + da * u;
      // ação não se interpola: vale a do passo mais novo, com o tempo correspondente
      const same = d[ka + 6] === d[kb + 6] && d[kb + 7] >= d[ka + 7];
      out[k + 6] = d[kb + 6];
      out[k + 7] = same ? out[k + 7] : d[kb + 7];
      for (let f = 8; f < P_STRIDE; f++) out[k + f] = d[kb + f];
    }
    const ba = oa + B_OFFSET,
      bb = ob + B_OFFSET;
    const jump = Math.hypot(d[bb] - d[ba], d[bb + 2] - d[ba + 2]) > 3;
    for (let f = 0; f < 10; f++)
      out[B_OFFSET + f] = d[ba + f] + (d[bb + f] - d[ba + f]) * (jump ? 1 : t);
  }
}
