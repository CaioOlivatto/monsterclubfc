// Memória da IA e análise coletiva: previsão da bola, posse percebida, linha defensiva,
// quem pressiona/cobre/marca, apoios, desmarques e entrada na área.
import type { MatchState, PlayerState, TeamId } from "./types.ts";
import { newBeaten, newDuelBrain } from "./ai-duel.ts";
import type { Beaten, DuelBrain } from "./ai-duel.ts";
import { DRAG, ROLL } from "./ball.ts";
import {
  gone,
  humanOf,
  offPitch,
  HL,
  HW,
  clamp,
  hyp,
  isKeeper,
  lerp,
  nearestOpp,
  passChance,
  teamOf,
  topSpeed,
} from "./ai-util.ts";

const PRED_N = 44;
const PRED_DT = 0.1;

export type Job =
  | "shape"
  | "chase"
  | "press"
  | "cover"
  | "contain"
  | "mark"
  | "run"
  | "support"
  | "box"
  | "overlap";

export interface PlayerBrain {
  job: Job;
  tx: number;
  tz: number; // alvo no mundo
  urgent: boolean; // vale correr
  // condução
  ownSince: number;
  decideAt: number;
  mvx: number;
  mvz: number;
  sprint: boolean;
  shield: boolean;
  skillAt: number;
  // defesa
  tackleAt: number;
  slideAt: number;
  strikeAt: number;
  callAt: number;
  /** último alvo de golpe avaliado e reação a pancada repetida. */
  strikeTo: number;
  beat: Beaten;
  dodgeAt: number;
  engageAt: number;
  // desmarque
  runUntil: number;
  runNext: number;
  runV: number;
  supOff: number;
  moving: boolean;
}
export interface TeamBrain {
  inPoss: boolean;
  line: number; // altura da linha defensiva (u)
  oppLine: number; // linha de impedimento a respeitar no ataque (u)
  chaser: number;
  presser: number;
  cover: number;
  carrierFree: boolean;
  driving: boolean;   // rival arrancando com a bola para o nosso gol
  lostAt: number; // quando perdeu a posse
  nextAt: number;
}
export interface AIMemory {
  rng: number;
  t: number;
  phase: string;
  predAt: number;
  predOwner: number | null;
  pvx: number;
  pvy: number;
  pvz: number;
  bx: Float64Array;
  by: Float64Array;
  bz: Float64Array;
  /** tempo e ponto em que cada jogador alcança a bola. */
  it: Float64Array;
  ix: Float64Array;
  iz: Float64Array;
  possTeam: TeamId;
  possSince: number;
  /** último passe feito: destinatário esperado. */
  pass: { to: number; from: number; t: number } | null;
  lastPasser: number;
  owner: number | null;
  ownerSince: number;
  spDelay: number;
  spFor: number;
  spReady: number;
  spTargets: { x: number; z: number }[];
  spAt: number;
  p: PlayerBrain[];
  team: [TeamBrain, TeamBrain];
  /** luta: resposta ao chamado, intervalo entre chamados e leitura do duelo. */
  answer: { from: number; to: number; last: number; at: number; yes: boolean } | null;
  fight: [{ nextCall: number }, { nextCall: number }];
  duel: [DuelBrain, DuelBrain];
  /** recusas seguidas da IA a chamados do humano. */
  refused: number;
}

export function rand(m: AIMemory): number {
  // mulberry32
  m.rng = (m.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(m.rng ^ (m.rng >>> 15), 1 | m.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** aproximadamente normal, desvio 1. */
export const gauss = (m: AIMemory): number => (rand(m) + rand(m) + rand(m) + rand(m) - 2) * 1.73;

const newPlayer = (): PlayerBrain => ({
  job: "shape",
  tx: 0,
  tz: 0,
  urgent: false,
  ownSince: -1,
  decideAt: 0,
  mvx: 0,
  mvz: 0,
  sprint: false,
  shield: false,
  skillAt: 0,
  tackleAt: 0,
  slideAt: 0,
  strikeAt: 0,
  callAt: 0,
  strikeTo: -1,
  beat: newBeaten(),
  dodgeAt: 0,
  engageAt: 0,
  runUntil: -1,
  runNext: 0,
  runV: 0,
  supOff: 0,
  moving: false,
});
const newTeam = (): TeamBrain => ({
  inPoss: false,
  line: -20,
  oppLine: 0,
  chaser: -1,
  presser: -1,
  cover: -1,
  carrierFree: false,
  driving: false,
  lostAt: -9,
  nextAt: -1,
});
export function newMemory(seed: number): AIMemory {
  return {
    rng: (seed ^ 0x9e3779b9) | 0,
    t: -1,
    phase: "",
    predAt: -9,
    predOwner: null,
    pvx: 0,
    pvy: 0,
    pvz: 0,
    bx: new Float64Array(PRED_N),
    by: new Float64Array(PRED_N),
    bz: new Float64Array(PRED_N),
    it: new Float64Array(22),
    ix: new Float64Array(22),
    iz: new Float64Array(22),
    possTeam: 0,
    possSince: 0,
    pass: null,
    lastPasser: -1,
    owner: null,
    ownerSince: 0,
    spDelay: 0,
    spFor: -1,
    spReady: -1,
    spTargets: Array.from({ length: 22 }, () => ({ x: 0, z: 0 })),
    spAt: -9,
    p: Array.from({ length: 22 }, newPlayer),
    team: [newTeam(), newTeam()],
    answer: null,
    fight: [{ nextCall: 20 + ((seed >>> 3) % 40) }, { nextCall: 20 + ((seed >>> 9) % 40) }],
    duel: [newDuelBrain(), newDuelBrain()],
    refused: 0,
  };
}
function reset(m: AIMemory): void {
  const fresh = newMemory(0);
  fresh.rng = m.rng;
  fresh.refused = m.refused;
  Object.assign(m, fresh);
}

// ---------------------------------------------------------------- bola

function predict(s: MatchState, m: AIMemory): void {
  const b = s.ball;
  m.predAt = s.t;
  m.predOwner = b.owner;
  m.pvx = b.vel.x;
  m.pvy = b.vel.y;
  m.pvz = b.vel.z;
  let x = b.pos.x,
    y = b.pos.y,
    z = b.pos.z,
    vx = b.vel.x,
    vy = b.vel.y,
    vz = b.vel.z;
  if (b.owner !== null) {
    const o = s.players[b.owner];
    vx = b.held ? 0 : o.vel.x;
    vz = b.held ? 0 : o.vel.z;
    for (let i = 0; i < PRED_N; i++) {
      // quem arranca é lido pela corrida inteira; quem está parado, só pelo próximo instante
      const k = Math.min(i * PRED_DT, vx * vx + vz * vz > 14 ? 2.4 : 0.8);
      m.bx[i] = clamp(x + vx * k, -HL, HL);
      m.bz[i] = clamp(z + vz * k, -HW, HW);
      m.by[i] = 0.11;
    }
  } else {
    const h = PRED_DT / 2;
    for (let i = 0; i < PRED_N; i++) {
      m.bx[i] = x;
      m.by[i] = y;
      m.bz[i] = z;
      for (let k = 0; k < 2; k++) {
        const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (y > 0.16 || vy > 0.6) {
          const d = 1 - DRAG * sp * h;
          vx *= d;
          vz *= d;
          vy = vy * d - 9.81 * h;
        } else {
          const dec = clamp(((ROLL + DRAG * sp * sp) * h) / (sp || 1), 0, 1);
          vx *= 1 - dec;
          vz *= 1 - dec;
          vy = 0;
        }
        x += vx * h;
        y += vy * h;
        z += vz * h;
        if (y < 0.11) {
          y = 0.11;
          if (vy < 0) {
            vy = vy < -0.7 ? -vy * 0.6 : 0;
            vx *= 0.84;
            vz *= 0.84;
          }
        }
      }
    }
  }
  for (let i = 0; i < 22; i++) {
    const p = s.players[i];
    m.it[i] = 99;
    m.ix[i] = m.bx[PRED_N - 1];
    m.iz[i] = m.bz[PRED_N - 1];
    if (gone(p)) continue;
    const v = topSpeed(p) * 0.93;
    const px = p.pos.x + p.vel.x * 0.25,
      pz = p.pos.z + p.vel.z * 0.25;
    const busy =
      p.actionDur > 0 && (p.action === "slide" || p.action === "stumble" || p.action === "tackle")
        ? Math.max(0, p.actionDur - p.actionTime)
        : 0;
    const wait = Math.max(busy, p.touchCooldown * 0.8) + 0.25;
    for (let k = 0; k < PRED_N; k++) {
      if (m.by[k] > 1.5) continue;
      const d = hyp(m.bx[k] - px, m.bz[k] - pz) - 0.7;
      const t = k * PRED_DT;
      if (d <= v * Math.max(0, t - wait) || k === PRED_N - 1) {
        m.it[i] = k === PRED_N - 1 ? t + Math.max(0, d) / v : t;
        m.ix[i] = m.bx[k];
        m.iz[i] = m.bz[k];
        break;
      }
    }
  }
}

function possession(s: MatchState, m: AIMemory): void {
  const b = s.ball;
  if (b.owner !== m.owner) {
    m.owner = b.owner;
    m.ownerSince = s.t;
    if (b.owner !== null) {
      if (m.pass && m.pass.to !== b.owner) m.lastPasser = -1;
      else if (m.pass) m.lastPasser = m.pass.from;
      m.pass = null;
    }
  }
  let team = m.possTeam;
  if (b.owner !== null) team = teamOf(b.owner);
  else if (s.setPiece && s.phase !== "play") team = s.setPiece.team;
  else {
    let a = 99,
      c = 99;
    for (let i = 0; i < 11; i++) {
      if (m.it[i] < a) a = m.it[i];
      if (m.it[i + 11] < c) c = m.it[i + 11];
    }
    // só muda a leitura com vantagem clara
    if (team === 0 ? c < a - 0.25 : a < c - 0.25) team = team === 0 ? 1 : 0;
  }
  if (team !== m.possTeam) {
    m.possTeam = team;
    m.possSince = s.t;
  }
}

/** Tempo de reação (s): é aqui, e não na velocidade, que a dificuldade pesa. */
export const reaction = (s: MatchState, team: TeamId): number =>
  lerp(0.55, 0.12, clamp(s.aiLevel[team], 0, 1));

/** Linha de impedimento no referencial de ataque do time (penúltimo defensor, bola, meio). */
export function offsideLine(s: MatchState, team: TeamId): number {
  const dir = s.attackDir[team];
  let a = -99,
    b = -99;
  const from = team === 0 ? 11 : 0;
  for (let j = from; j < from + 11; j++) {
    const o = s.players[j];
    if (offPitch(o)) continue;
    const u = o.pos.x * dir;
    if (u > a) {
      b = a;
      a = u;
    } else if (u > b) b = u;
  }
  return Math.max(0, b, s.ball.pos.x * dir);
}

// ---------------------------------------------------------------- coletivo

const isBack = (p: PlayerState): boolean => p.role === "ZAG" || p.role === "LAT";
const isFwd = (p: PlayerState): boolean => p.role === "ATA" || p.role === "PON";

function collective(s: MatchState, m: AIMemory, team: TeamId): void {
  const T = m.team[team];
  const lvl = clamp(s.aiLevel[team], 0, 1);
  const st = s.config.teams[team].style;
  const dir = s.attackDir[team];
  const b0 = team === 0 ? 0 : 11;
  const o0 = team === 0 ? 11 : 0;
  const ball = s.ball;
  const human = humanOf(s, team);

  if ((m.possTeam === team) !== T.inPoss && s.t - m.possSince >= reaction(s, team)) {
    T.inPoss = m.possTeam === team;
    if (!T.inPoss) T.lostAt = s.t;
    for (let i = b0; i < b0 + 11; i++) m.p[i].runUntil = -1;
  }
  T.oppLine = offsideLine(s, team);

  // bola de referência: onde ela estará em breve
  const loose = ball.owner === null;
  const kA = loose ? 7 : 3;
  const bu = clamp(m.bx[kA] * dir, -HL, HL),
    bv = clamp(m.bz[kA] * dir, -HW, HW);
  const carrier = ball.owner !== null ? s.players[ball.owner] : null;
  const oppHasIt = carrier !== null && carrier.team !== team;
  T.carrierFree = oppHasIt && nearestOpp(s, carrier!.team, ball.pos.x, ball.pos.z) > 3.5;

  // ---- quem vai na bola
  T.chaser = -1;
  if (loose) {
    let best = -1,
      bt = 99;
    for (let i = b0; i < b0 + 11; i++) {
      if (isKeeper(i) || gone(s.players[i]) || i === human) continue;
      let t = m.it[i];
      if (m.pass && m.pass.to === i) t -= 0.45;
      if (i === T.chaser) t -= 0.2;
      if (t < bt) {
        bt = t;
        best = i;
      }
    }
    const ht = human !== null ? m.it[human] : 99;
    if (best >= 0 && !(ht < bt + 0.35)) T.chaser = best;
    // o goleiro está mais perto: não atrapalha
    if (m.it[b0] < bt - 0.3 && Math.abs(m.iz[b0]) < 18 && m.ix[b0] * dir < -HL + 15) T.chaser = -1;
  }

  // ---- linha defensiva
  let line = T.inPoss ? bu * 0.65 - 7 + st.linha * 7 : bu * 0.6 - 10 + st.linha * 8;
  if (!T.inPoss) {
    if (T.carrierFree && bu < 15) line -= 2.5 * lerp(0.4, 1, lvl);
    // recua junto: quem conduz livre ou arrancando nunca encontra a linha rasa
    const drive = oppHasIt ? clamp(-carrier!.vel.x * dir, 0, 8) : 0;
    const depth = bu > -36 ? -2.5 + drive * lerp(0, 0.48, lvl) : 3;
    line = Math.min(line, bu - depth);
    line = clamp(line, -45, 2);
    if (bu < -36) line = Math.min(line, Math.max(bu, -46.5));
  } else line = clamp(line, -40, 9);
  const maxStep = T.inPoss ? 0.9 : 1.05;
  T.line = Math.abs(line - T.line) > 14 ? line : T.line + clamp(line - T.line, -maxStep, maxStep);
  const L = T.line;

  // ---- posição-base do bloco
  const len = T.inPoss ? 42 : 31;
  const wide = T.inPoss ? 0.97 : 0.6;
  const shift = bv * (T.inPoss ? 0.16 : 0.5);
  for (let i = b0; i < b0 + 11; i++) {
    const p = s.players[i],
      P = m.p[i];
    P.job = "shape";
    P.urgent = false;
    const frac = clamp((p.slot.x + 0.7) / 0.96, 0, 1);
    let u = L + frac * len;
    let v = clamp(p.slot.z * HW * wide + shift, -HW + 1.5, HW - 1.5);
    if (isBack(p) && p.slot.x < -0.5) u = p.role === "LAT" && T.inPoss ? L + 6 : L; // linha reta
    if (!T.inPoss) {
      if (isFwd(p)) u = Math.min(u, bu + (p.role === "ATA" ? 7 : 1));
      else if (!isBack(p)) u = Math.min(u, Math.max(L + 5, bu - 2));
      if (p.role === "VOL") v *= 0.8;
    } else {
      if (isFwd(p) || p.role === "MEI") u = Math.min(u, T.oppLine - 0.9);
      if (p.role === "VOL") u = Math.min(u, Math.max(L + 7, bu - 6));
    }
    P.tx = u * dir;
    P.tz = v * dir;
  }

  // adiantado: volta logo à posição legal
  if (T.inPoss)
    for (let i = b0; i < b0 + 11; i++)
      if (s.players[i].pos.x * dir > T.oppLine + 0.4) m.p[i].urgent = true;

  if (T.inPoss) attack(s, m, team, bu, bv);
  else defend(s, m, team, bu, bv, oppHasIt);

  // ---- espaçamento: ninguém em cima do companheiro nem amontoado na bola
  const cx = m.bx[kA],
    cz = m.bz[kA];
  for (let i = b0; i < b0 + 11; i++) {
    if (isKeeper(i) || i === human || i === ball.owner) continue;
    const P = m.p[i];
    if (P.job === "chase" || P.job === "press" || P.job === "contain") continue;
    const min = T.inPoss ? 7 : P.job === "mark" ? 1.5 : P.job === "cover" ? 2.2 : 7.5;
    const dx = P.tx - cx,
      dz = P.tz - cz,
      d = hyp(dx, dz);
    if (d < min) {
      const k = min / (d || 1);
      if (d > 0.1) {
        P.tx = cx + dx * k;
        P.tz = cz + dz * k;
      } else P.tx = cx - dir * min;
    }
    if (P.job === "mark" || P.job === "run" || P.job === "box") continue;
    for (let j = b0; j < b0 + 11; j++) {
      if (j === i || isKeeper(j) || gone(s.players[j])) continue;
      const q = m.p[j];
      const qx = j === human || j === ball.owner ? s.players[j].pos.x : q.tx;
      const qz = j === human || j === ball.owner ? s.players[j].pos.z : q.tz;
      const ex = P.tx - qx,
        ez = P.tz - qz,
        e = hyp(ex, ez),
        sep = T.inPoss ? 7 : 4;
      if (e < sep && e > 0.05) {
        const k = ((sep - e) * 0.5) / e;
        P.tx += ex * k;
        P.tz += ez * k;
      }
    }
  }
  for (let i = b0; i < b0 + 11; i++) {
    const P = m.p[i];
    P.tx = clamp(P.tx, -HL + 0.8, HL - 0.8);
    P.tz = clamp(P.tz, -HW + 0.8, HW - 0.8);
  }
}

function defend(
  s: MatchState,
  m: AIMemory,
  team: TeamId,
  bu: number,
  bv: number,
  oppHasIt: boolean,
): void {
  const T = m.team[team],
    dir = s.attackDir[team];
  const lvl = clamp(s.aiLevel[team], 0, 1),
    st = s.config.teams[team].style;
  const b0 = team === 0 ? 0 : 11,
    o0 = team === 0 ? 11 : 0;
  const human = humanOf(s, team),
    L = T.line;

  // ponto a pressionar: portador ou quem vai receber
  let cx = s.ball.pos.x,
    cz = s.ball.pos.z,
    target = s.ball.owner;
  if (target === null) {
    let bt = 99;
    for (let j = o0; j < o0 + 11; j++)
      if (m.it[j] < bt) {
        bt = m.it[j];
        target = j;
      }
    if (target !== null) {
      cx = m.ix[target];
      cz = m.iz[target];
    }
  }
  const keeperHas = s.ball.held;
  const own = s.ball.owner !== null ? s.players[s.ball.owner] : null;
  const driving = own !== null && oppHasIt && !keeperHas && -own.vel.x * dir > 4 && bu < 22;
  T.driving = driving;
  const counterPress = s.t - T.lostAt < 4 && st.pressao > 0.55;

  // presser e cobertura
  const prev = T.presser,
    prevC = T.cover;
  T.presser = -1;
  T.cover = -1;
  if (!keeperHas) {
    let a = -1,
      ad = 1e9,
      c = -1,
      cd = 1e9;
    for (let i = b0; i < b0 + 11; i++) {
      const p = s.players[i];
      if (isKeeper(i) || gone(p) || i === T.chaser || i === human) continue;
      let d = hyp(p.pos.x + p.vel.x * 0.3 - cx, p.pos.z + p.vel.z * 0.3 - cz);
      if (driving) {
        // arrancada: vale quem fecha o caminho primeiro, não quem está mais perto
        d = m.it[i] * 7 + ((p.pos.x - cx) * dir > 0.5 ? 5 : 0);
        if (Math.abs(p.pos.z - cz) > 14) d += 3;
      } else if ((p.pos.x - cx) * dir > 0.5) d += 2.5; // já foi ultrapassado
      if (p.role === "ZAG" && bu > -20 && !driving) d += 4; // zagueiro não sai da linha à toa
      if (i === prev) d -= 2;
      else if (i === prevC) d -= 0.7;
      if (d < ad) {
        cd = ad;
        c = a;
        ad = d;
        a = i;
      } else if (d < cd) {
        cd = d;
        c = i;
      }
    }
    const zone = lerp(6, 40, st.pressao) + (counterPress ? 25 : 0) + (lvl - 0.5) * 12;
    const should = bu < zone || ad < 5 || driving;
    if (human !== null) {
      // time do humano: só contém, e apenas se o controlado estiver longe do lance
      const h = s.players[human];
      const hd = hyp(h.pos.x - cx, h.pos.z - cz) + ((h.pos.x - cx) * dir > 1 ? 4 : 0);
      if (hd < ad + 1.5) T.cover = ad < 22 ? a : -1;
      else {
        T.presser = a;
        T.cover = -1;
      }
    } else if (should) {
      T.presser = T.chaser >= 0 ? -1 : a;
      T.cover = T.chaser >= 0 ? a : cd < 24 ? c : -1;
    }
    if (T.presser !== prev && T.presser >= 0)
      m.p[T.presser].engageAt =
        s.t + reaction(s, team) + (driving ? 0.5 * clamp((0.75 - lvl) * 4, 0, 1) : lerp(0.9, 0.15, lerp(st.pressao, lvl, 0.6)));
  }
  if (T.chaser >= 0) m.p[T.chaser].job = "chase";

  if (T.presser >= 0) {
    const P = m.p[T.presser];
    P.job = human !== null ? "contain" : "press";
    P.urgent = true;
    P.tx = cx;
    P.tz = cz;
  }
  if (T.cover >= 0) {
    const P = m.p[T.cover];
    P.job = "cover";
    P.urgent = true;
    const gx = -HL * dir - cx,
      gz = -cz * 0.8,
      g = hyp(gx, gz) || 1;
    // dobra: perto do gol ou na arrancada, o segundo chega junto
    const back = driving || bu < -24 ? lerp(4.2, 2.4, lvl) : counterPress ? 3.8 : 6;
    P.tx = cx + (gx / g) * Math.min(back, g * 0.6);
    P.tz = cz + (gz / g) * Math.min(back, g * 0.6);
  }

  // marcação: do atacante mais perigoso para o menos
  const order: number[] = [];
  for (let j = o0; j < o0 + 11; j++)
    if (!isKeeper(j) && !gone(s.players[j]) && j !== target) order.push(j);
  order.sort((p, q) => (s.players[p].pos.x - s.players[q].pos.x) * dir);
  for (const j of order) {
    const o = s.players[j];
    const ou = o.pos.x * dir,
      ov = o.pos.z * dir;
    if (ou > L + 26) break;
    const inBox = ou < -HL + 20 && Math.abs(ov) < 21;
    let best = -1,
      bc = inBox ? 16 : 11;
    for (let i = b0; i < b0 + 11; i++) {
      const p = s.players[i],
        P = m.p[i];
      if (P.job !== "shape" || isKeeper(i) || gone(p) || i === human || p.role === "ATA")
        continue;
      if (isFwd(p) && !inBox) continue;
      const base = hyp(P.tx - o.pos.x, P.tz - o.pos.z);
      const now = hyp(p.pos.x - o.pos.x, p.pos.z - o.pos.z);
      let c = base * 0.6 + now * 0.4;
      if (isBack(p) && ou > L + 9) c += 6; // linha não sobe para caçar meia
      if (!isBack(p) && ou < L + 4) c += 3;
      if (c < bc) {
        bc = c;
        best = i;
      }
    }
    if (best < 0) continue;
    const P = m.p[best],
      p = s.players[best];
    P.job = "mark";
    // antecipa o adversário; em nível baixo lê com atraso
    const lead = lerp(-0.1, 0.35, lvl);
    const ox = o.pos.x + o.vel.x * lead,
      oz = o.pos.z + o.vel.z * lead;
    const gx = -HL * dir - ox,
      gz = -oz,
      g = hyp(gx, gz) || 1;
    const bx = cx - ox,
      bz = cz - oz,
      bd = hyp(bx, bz) || 1;
    const tight = inBox ? 1.0 : 1.9;
    const mx = ox + ((gx / g) * 0.75 + (bx / bd) * 0.5) * tight,
      mz = oz + ((gz / g) * 0.75 + (bz / bd) * 0.5) * tight;
    const w = inBox
      ? lerp(0.72, 0.95, lvl)
      : clamp(0.42 - (ou + 15) * 0.012, 0.15, 0.75) * lerp(0.75, 1.15, lvl);
    P.tx = lerp(P.tx, mx, w);
    P.tz = lerp(P.tz, mz, w);
    const runner = -o.vel.x * dir > 4.2;
    if (isBack(p)) {
      // mantém a linha, exceto para acompanhar infiltração com o portador livre
      const floor = L - (runner ? (T.carrierFree || !oppHasIt ? 14 : 5) : inBox ? 5 : 1.2);
      const u = clamp(P.tx * dir, floor, L + 9);
      P.tx = u * dir;
    }
    if (inBox || (runner && ou < L + 5)) P.urgent = true;
  }
  // recomposição: quem ficou atrás do lance corre
  for (let i = b0; i < b0 + 11; i++) {
    const P = m.p[i],
      p = s.players[i];
    if ((p.pos.x - P.tx) * dir > 7 && p.role !== "ATA") P.urgent = true;
  }
  void bv;
}

const SUP: [number, number][] = [
  [0, 0],
  [5, 0],
  [-5, 0],
  [0, 5],
  [0, -5],
  [4, 4],
  [4, -4],
  [-4, 4],
  [-4, -4],
];

function attack(s: MatchState, m: AIMemory, team: TeamId, bu: number, bv: number): void {
  const T = m.team[team],
    dir = s.attackDir[team];
  const lvl = clamp(s.aiLevel[team], 0, 1),
    st = s.config.teams[team].style;
  const b0 = team === 0 ? 0 : 11;
  const human = humanOf(s, team),
    ball = s.ball;
  const side = bv >= 0 ? 1 : -1;
  if (T.chaser >= 0) m.p[T.chaser].job = "chase";
  T.presser = -1;
  T.cover = -1;

  const skip = (i: number): boolean =>
    isKeeper(i) || i === human || i === ball.owner || i === T.chaser || gone(s.players[i]);
  const crossing = Math.abs(bv) > 11 && bu > 14;
  const carrierReady = ball.owner !== null && !ball.held && s.t - m.ownerSince > 0.3;

  // ---- entrada na área
  if (crossing) {
    const spots: [number, number][] = [
      [47, side * 3],
      [43, -side * 1],
      [45.5, -side * 6.5],
      [36, side * 2],
    ];
    const cand: number[] = [];
    for (let i = b0; i < b0 + 11; i++) {
      const p = s.players[i];
      if (skip(i) || !(isFwd(p) || p.role === "MEI")) continue;
      if (p.slot.z * side > 0.5 && p.role !== "ATA") continue; // o do lado da bola fica no apoio
      cand.push(i);
    }
    const deep = clamp((bu - 14) / 14, 0, 1);
    for (const [su, sv] of spots) {
      let best = -1,
        bd = 1e9;
      for (const i of cand) {
        const p = s.players[i];
        if (m.p[i].job !== "shape") continue;
        const d = hyp(p.pos.x * dir - su, p.pos.z * dir - sv) - (p.role === "ATA" ? 6 : 0);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      if (best < 0) break;
      const P = m.p[best];
      P.job = "box";
      P.urgent = true;
      // chega em movimento, sem passar da linha de impedimento/bola
      P.tx = Math.min(lerp(su - 9, su, deep), T.oppLine - 0.4) * dir;
      P.tz = sv * dir;
    }
  }

  // ---- ultrapassagem do lateral
  if (bu > -8 && Math.abs(bv) > 10 && carrierReady) {
    for (let i = b0; i < b0 + 11; i++) {
      const p = s.players[i];
      if (skip(i) || p.role !== "LAT" || p.slot.z * side < 0.3 || p.stamina < 0.3) continue;
      if (p.pos.x * dir < bu - 22) continue;
      const P = m.p[i];
      P.job = "overlap";
      P.urgent = true;
      P.tx = Math.min(bu + 9, T.oppLine - 0.5, HL - 6) * dir;
      P.tz = side * (HW - 3) * dir;
      break;
    }
  }

  // ---- desmarques em profundidade
  let running = 0;
  for (let i = b0; i < b0 + 11; i++) if (m.p[i].runUntil > s.t) running++;
  for (let i = b0; i < b0 + 11; i++) {
    const p = s.players[i],
      P = m.p[i];
    if (skip(i) || P.job !== "shape" || !(isFwd(p) || p.role === "MEI")) continue;
    const u = p.pos.x * dir,
      v = p.pos.z * dir;
    if (P.runUntil < s.t) {
      const near = T.oppLine - u;
      const want =
        carrierReady &&
        !crossing &&
        running < 2 &&
        s.t > P.runNext &&
        near < 9 &&
        near > 0.3 &&
        T.oppLine < 40 &&
        u > bu - 2 &&
        u - bu < 34 &&
        p.stamina > 0.25;
      if (want) {
        const rate = 0.1 + 0.25 * st.verticalidade + 0.2 * lvl; // por análise (~0,15 s)
        if (rand(m) < rate * (p.role === "MEI" ? 0.35 : 1)) {
          P.runUntil = s.t + 1.7;
          running++;
          P.runV = clamp(v + (rand(m) - 0.5) * 8 - Math.sign(v) * 3, -26, 26);
          P.runNext = s.t + 2.5 + rand(m) * 3;
        }
      }
    }
    if (P.runUntil > s.t) {
      P.job = "run";
      P.urgent = true;
      // com a bola ainda no pé do companheiro, segura na linha correndo de lado; saiu o passe, arranca
      const free = ball.owner === null;
      const lim = T.oppLine - lerp(-0.3, 0.7, lvl);
      const tu = free ? T.oppLine + 14 : Math.min(u + 7, lim);
      P.tx = Math.min(tu, HL - 5) * dir;
      P.tz = lerp(v, P.runV, 0.5) * dir;
      if (!free && u > lim - 0.6) P.tz = (v + Math.sign(P.runV - v || 1) * 3) * dir;
    }
  }

  // ---- apoios: procura ponto livre perto da posição-base (triângulos)
  const holder = ball.owner !== null ? s.players[ball.owner] : null;
  const hx = holder ? holder.pos.x : m.bx[8],
    hz = holder ? holder.pos.z : m.bz[8];
  // os dois mais próximos aproximam do portador
  let n1 = -1,
    n2 = -1,
    d1 = 1e9,
    d2 = 1e9;
  for (let i = b0; i < b0 + 11; i++) {
    if (skip(i) || m.p[i].job !== "shape") continue;
    const d = hyp(m.p[i].tx - hx, m.p[i].tz - hz);
    if (d < d1) {
      d2 = d1;
      n2 = n1;
      d1 = d;
      n1 = i;
    } else if (d < d2) {
      d2 = d;
      n2 = i;
    }
  }
  for (let i = b0; i < b0 + 11; i++) {
    const P = m.p[i],
      p = s.players[i];
    if (skip(i) || P.job !== "shape") continue;
    let ax = P.tx,
      az = P.tz;
    const dx = ax - hx,
      dz = az - hz,
      d = hyp(dx, dz) || 1;
    if ((i === n1 || i === n2) && d > 15) {
      ax = hx + (dx / d) * 14;
      az = hz + (dz / d) * 14;
    }
    const scale = isBack(p) ? 0.5 : 1;
    let best = 0,
      bs = -1e9;
    for (let k = 0; k < SUP.length; k++) {
      const x = clamp(ax + SUP[k][0] * dir * scale, -HL + 2, HL - 2),
        z = clamp(az + SUP[k][1] * dir * scale, -HW + 1.5, HW - 1.5);
      if (x * dir > T.oppLine - 0.5) continue;
      const D = hyp(x - hx, z - hz);
      const lane = passChance(
        s,
        team,
        hx,
        hz,
        x,
        z,
        10 + D * 0.1,
        D > 26,
        hyp(p.pos.x - x, p.pos.z - z) / 6.5,
      );
      const open = Math.min(nearestOpp(s, team, x, z), 9) / 9;
      let sc =
        lane * lerp(0.5, 1, lvl) +
        open * 0.6 +
        SUP[k][0] * scale * 0.012 -
        hyp(SUP[k][0], SUP[k][1]) * 0.012;
      if (D < 8) sc -= (8 - D) * 0.12;
      if (k === P.supOff) sc += 0.13;
      if (sc > bs) {
        bs = sc;
        best = k;
      }
    }
    P.supOff = best;
    P.tx = ax + SUP[best][0] * dir * scale;
    P.tz = az + SUP[best][1] * dir * scale;
    P.job = "support";
    // transição: acompanha o contra-ataque em velocidade
    if (
      (P.tx - p.pos.x) * dir > 11 &&
      !isBack(p) &&
      (s.t - m.possSince < 6 || st.verticalidade > 0.6)
    )
      P.urgent = true;
  }
}

// ---------------------------------------------------------------- por passo

/** Atualiza o que for preciso no máximo uma vez por passo. */
export function refresh(s: MatchState, m: AIMemory): void {
  if (s.t === m.t && s.phase === m.phase) return;
  if (s.t < m.t) reset(m);
  const phaseChanged = s.phase !== m.phase;
  m.t = s.t;
  m.phase = s.phase;
  const b = s.ball;
  const jump = Math.abs(b.vel.x - m.pvx) + Math.abs(b.vel.z - m.pvz) > 1.6 || b.vel.y - m.pvy > 1;
  if (
    phaseChanged ||
    b.owner !== m.predOwner ||
    s.t - m.predAt >= 0.099 ||
    (b.owner === null && jump && s.t - m.predAt > 0.03)
  )
    predict(s, m);
  possession(s, m);
  if (m.pass && s.t - m.pass.t > 5) m.pass = null;
  for (let k = 0; k < 2; k++) {
    const T = m.team[k];
    if (phaseChanged || s.t >= T.nextAt) {
      if (phaseChanged) {
        T.inPoss = m.possTeam === k;
      }
      T.nextAt = s.t + 0.12 + k * 0.01;
      collective(s, m, k as TeamId);
    }
  }
}
