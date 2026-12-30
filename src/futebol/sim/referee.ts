// Juiz: corre atrás do lance, enxerga por cone e distância, às vezes finge que não viu e pune com cartões.
// Só vale para golpe em campo. Em briga aceita ele não interfere.
import { BALL, DT, PITCH } from "./constants.ts";
import { emit } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import { cover, MIN_PLAYERS, roster } from "./fight.ts";
import { drainFury, feedFury } from "./fury.ts";
import { loosen } from "./players.ts";
import { openCard } from "./card.ts";
import { commitFoul, startRestart } from "./rules.ts";
import type { MatchState, PlayerState, RefereeState, StrikeLevel, Vec3 } from "./types.ts";
import { angDiff, clamp, distXZ, gone, hyp } from "./util.ts";

export const REF = {
  speed: 6.4,
  accel: 9,
  turn: 3.2, // rad/s
  /** meio cone em que enxerga tudo, e onde deixa de ver (rad) */ cone: 0.95,
  edge: 1.45,
  /** distância até onde vê bem e onde deixa de ver (m) */ near: 13,
  far: 36,
  /** chance de notar cada força, com o lance bem na frente dele */ notice: [0.12, 0.6, 0.92],
  /** paciência gasta por golpe visto e recuperada por segundo */ heat: [0.12, 0.25, 0.4],
  cool: 0.008,
  /** viu, mas deixou passar */ pretend: 0.12,
  maxOff: 2,
  /** segundos em que quem apanhou pode revidar sem culpa, e quantos golpes isso cobre */ grace: 8,
  payback: 3,
} as const;

export const newReferee = (): RefereeState => ({
  pos: { x: -7, y: 0, z: 7 },
  vel: { x: 0, y: 0, z: 0 },
  facing: -0.8,
  sight: [0, 0],
  heat: new Array<number>(22).fill(0),
  warned: new Array<boolean>(22).fill(false),
  sentOff: [0, 0],
  marked: new Array<boolean>(22).fill(false),
  provoked: {},
  look: "calm",
});

/** 0..1: o quanto o juiz enxerga este ponto agora. Pura. */
export function refSees(r: RefereeState, at: Vec3): number {
  const dx = at.x - r.pos.x,
    dz = at.z - r.pos.z,
    d = hyp(dx, dz);
  const a = d < 0.3 ? 0 : Math.abs(angDiff(r.facing, Math.atan2(dz, dx)));
  const cone = clamp((REF.edge - a) / (REF.edge - REF.cone), 0, 1),
    range = clamp((REF.far - d) / (REF.far - REF.near), 0, 1);
  return cone * range * (r.look === "away" ? 0.12 : r.look === "calm" ? 0.85 : 1);
}

/** Um passo do juiz. `ring`: centro da briga aceita, que ele só acompanha de longe. */
export function stepReferee(s: MatchState, c: Ctx, ring: Vec3 | null = null): void {
  const r = s.referee!,
    f = ring ?? s.ball.pos;
  if (ring) r.look = "calm";
  else if (s.t >= c.lookUntil) {
    const k = c.rng(),
      hot = Math.max(...r.heat) > 0.6;
    r.look = k < (hot ? 0.12 : 0.2) ? "away" : k < (hot ? 0.45 : 0.7) ? "calm" : "watch";
    c.lookUntil = s.t + (r.look === "away" ? 2 + c.rng() * 2 : 4 + c.rng() * 5);
  }
  // corre na diagonal do lance: atrás da bola e aberto para o lado
  const back = c.poss === null ? 0 : -s.attackDir[c.poss];
  let tx = f.x + (ring ? 5 : back * 8),
    tz = f.z + (f.z > 0 ? -1 : 1) * (ring ? 5 : 9);
  // marcado perto do lance: corre mais colado nele
  let suspect: number | null = null,
    sd = 24;
  if (!ring)
    for (const p of s.players) {
      if (!r.marked![p.id] || gone(p)) continue;
      const q = distXZ(p.pos, f);
      if (q < sd) {
        sd = q;
        suspect = p.id;
      }
    }
  if (suspect !== null) {
    tx = tx * 0.45 + s.players[suspect].pos.x * 0.55;
    tz = tz * 0.45 + (s.players[suspect].pos.z + (s.players[suspect].pos.z > 0 ? -4 : 4)) * 0.55;
  }
  tx = clamp(tx, -PITCH.halfLength + 6, PITCH.halfLength - 6);
  tz = clamp(tz, -PITCH.halfWidth + 3, PITCH.halfWidth - 3);
  const dx = tx - r.pos.x,
    dz = tz - r.pos.z,
    d = hyp(dx, dz),
    v = d < 1.5 ? 0 : Math.min(REF.speed, (d - 1) * 0.9);
  let gx = d > 0 ? (dx / d) * v : 0,
    gz = d > 0 ? (dz / d) * v : 0;
  for (const p of s.players) {
    // sai da frente dos jogadores
    if (p.sentOff) continue;
    const ox = r.pos.x - p.pos.x,
      oz = r.pos.z - p.pos.z,
      o = hyp(ox, oz);
    if (o < 1.4 && o > 0.01) {
      gx += (ox / o) * (1.4 - o) * 5;
      gz += (oz / o) * (1.4 - o) * 5;
    }
  }
  const g = hyp(gx, gz),
    k = g > REF.speed ? REF.speed / g : 1;
  r.vel.x += clamp(gx * k - r.vel.x, -REF.accel * DT, REF.accel * DT);
  r.vel.z += clamp(gz * k - r.vel.z, -REF.accel * DT, REF.accel * DT);
  r.pos.x += r.vel.x * DT;
  r.pos.z += r.vel.z * DT;
  // de olho em alguém: quem está batendo seguido ou já deu nocaute
  if (c.watch && (s.t > c.watch.until || gone(s.players[c.watch.id]))) c.watch = null;
  const at = ring ? null : (c.watch?.id ?? (Math.floor(s.t / 2.5) % 2 ? suspect : null)),
    eye = at === null ? f : s.players[at].pos;
  const to =
    Math.atan2(eye.z - r.pos.z, eye.x - r.pos.x) + (r.look === "away" && at === null ? 2.2 : 0);
  r.facing = angDiff(0, r.facing + clamp(angDiff(r.facing, to), -REF.turn * DT, REF.turn * DT));
  for (let i = 0; i < 22; i++) r.heat[i] = Math.max(0, r.heat[i] - REF.cool * DT);
  const open = r.provoked!;
  for (const k in open) {
    open[k] -= ring ? 0 : DT;
    if (open[k] <= 0) delete open[k];
  }
  for (const t of [0, 1] as const) {
    const id = s.controlled[t];
    let p = id !== null && !gone(s.players[id]) ? s.players[id] : null;
    if (!p)
      for (const q of s.players)
        if (q.team === t && !gone(q) && q.index !== 0)
          if (!p || distXZ(q.pos, s.ball.pos) < distXZ(p.pos, s.ball.pos)) p = q;
    const see = p && !ring && s.phase === "play" ? refSees(r, p.pos) : 0,
      was = r.sight[t];
    r.sight[t] = see > (was === 2 ? 0.45 : 0.55) ? 2 : see > (was >= 1 ? 0.1 : 0.16) ? 1 : 0;
  }
}

/** pode perder mais um? No máximo 2 expulsos por time, nunca menos de 7, goleiro fica. */
export const canExpel = (s: MatchState, p: PlayerState) =>
  p.index !== 0 && s.referee!.sentOff[p.team] < REF.maxOff && roster(s, p.team) > MIN_PLAYERS;

/** o vermelho aparece; o jogador só sai quando a cena termina. */
export function showRed(s: MatchState, c: Ctx, p: PlayerState, level: StrikeLevel): void {
  s.stats[p.team].reds++;
  s.referee!.sentOff[p.team]++;
  emit(s, c, { type: "red", level, team: p.team, player: p.id, pos: { ...p.pos } });
}
export function sendOff(s: MatchState, c: Ctx, p: PlayerState, level: StrikeLevel): void {
  if (s.ball.owner === p.id) loosen(s, c, p, 0, 0, 0);
  c.pending[p.id] = null;
  p.outTime = Infinity; // sai andando; stepOut o tira de campo
  p.action = "run";
  p.actionTime = 0;
  p.actionDur = 0;
  emit(s, c, { type: "refSendOff", level, team: p.team, player: p.id, pos: { ...p.pos } });
  for (let i = 0; i < 22; i++) {
    delete s.anger[p.id * 22 + i];
    delete s.anger[i * 22 + p.id];
  }
  cover(s, p);
}

/** Deu nocaute e continua em campo: o juiz passa a persegui-lo. */
export const mark = (s: MatchState, p: PlayerState): void => {
  s.referee!.marked![p.id] = true;
};

interface Verdict {
  card: "yellow" | "red" | null;
  second: boolean;
}
/** Cartão conforme a força, a paciência, a insistência e o histórico. */
function verdict(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  level: StrikeLevel,
  chain: number,
  ko: boolean,
): Verdict {
  const r = s.referee!,
    h = r.heat[p.id],
    off = canExpel(s, p),
    lenient = r.sentOff[p.team] > 0 ? 0.5 : 1,
    marked = r.marked![p.id];
  if (
    (level === 3 || ko) &&
    off &&
    c.rng() < (0.07 + 0.2 * h + (ko ? 0.2 : 0) + (marked ? 0.1 : 0)) * lenient
  )
    return { card: "red", second: false };
  // marcado e já avisado: a próxima vista é cartão
  const sure = level === 3 || ko || (marked && r.warned[p.id]);
  if (!sure && c.rng() >= (0.12 + 0.45 * h + 0.15 * chain + (marked ? 0.3 : 0)) * lenient)
    return { card: null, second: false };
  if (p.yellows < 1) return { card: "yellow", second: false };
  // segundo amarelo pesa: às vezes vira bronca
  if (!off || (!ko && !marked && c.rng() > 0.6 * lenient)) return { card: null, second: false };
  return { card: "red", second: true };
}

/** falta, e a cena do cartão ou da bronca por cima dela. */
function punish(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  o: PlayerState,
  level: StrikeLevel,
  v: Verdict,
  scold = false,
): void {
  drainFury(s, p.team);
  delete s.referee!.provoked![p.id * 22 + o.id]; // já pagou por ter começado
  emit(s, c, {
    type: "refStop",
    level,
    team: p.team,
    player: p.id,
    target: o.id,
    pos: { ...p.pos },
  });
  commitFoul(s, c, p, o, level);
  if (v.card) openCard(s, c, p.id, v.card, v.second, level);
  else if (scold) {
    s.referee!.warned[p.id] = true;
    openCard(s, c, p.id, "warning", false, level);
  }
}

/** Golpe em campo acertou: o juiz viu? `chain` = golpes seguidos no mesmo rival antes deste. */
export function judge(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  o: PlayerState,
  level: StrikeLevel,
  chain: number,
  ko: boolean,
): void {
  const r = s.referee!,
    provoked = r.provoked!,
    mine = p.id * 22 + o.id,
    theirs = o.id * 22 + p.id;
  // quem começou: o outro pode revidar por um tempo, sem virar espancamento
  let revenge = false;
  if (provoked[theirs] > 0) {
    c.paid[mine] = (c.paid[mine] ?? 0) + 1;
    revenge = !ko && c.paid[mine] <= REF.payback;
  } else {
    provoked[mine] = REF.grace;
    c.paid[theirs] = 0;
  }
  const by = { level, team: p.team, player: p.id, target: o.id, pos: { ...p.pos } };
  const marked = r.marked![p.id],
    see = refSees(r, p.pos),
    notice = Math.min(
      0.97,
      REF.notice[level - 1] * (1 + chain) * (marked ? 1.8 : 1) + (ko ? 0.3 : 0),
    );
  const noticed = c.rng() < see * notice,
    lets = !marked && !ko && chain < 2 && c.rng() < REF.pretend * (1 - r.heat[p.id]);
  if (chain >= 2 && !revenge) {
    // insistiu: a confusão chama o juiz, mesmo que ele estivesse de costas
    c.watch = { id: p.id, until: s.t + 5 };
    r.look = "watch";
    c.lookUntil = s.t + 6;
  }
  if (!noticed || lets) {
    if (ko) {
      // não viu, mas o rival está no chão: para tudo, dá a bronca e fica de olho
      feedFury(s, c, p.team, level);
      mark(s, p);
      r.warned[p.id] = true;
      stopPlay(s, c);
      openCard(s, c, p.id, "warning", false, level);
      return;
    }
    if ((noticed || r.look === "away") && distXZ(r.pos, p.pos) < 20)
      emit(s, c, { type: "refIgnore", retaliation: revenge || undefined, ...by });
    feedFury(s, c, p.team, level);
    return;
  }
  if (revenge) {
    // a culpa é de quem começou; quem revidou no máximo ouve
    r.heat[o.id] = Math.min(1, r.heat[o.id] + REF.heat[level - 1]);
    emit(s, c, { type: "refWarn", retaliation: true, ...by });
    const v = level === 1 ? { card: null, second: false } : verdict(s, c, o, 2, 1, false);
    if (v.card) punish(s, c, o, p, level, v);
    return;
  }
  r.heat[p.id] = Math.min(1, r.heat[p.id] + REF.heat[level - 1] * (1 + chain * 0.5));
  if (ko) {
    mark(s, p);
    r.warned[p.id] = true;
    punish(s, c, p, o, level, verdict(s, c, p, level, chain, true), true);
    return;
  }
  if (level === 1 && chain < 2 && !marked) {
    if (!r.warned[p.id] || r.heat[p.id] > 0.5) emit(s, c, { type: "refWarn", ...by });
    r.warned[p.id] = true;
    return;
  }
  r.look = "watch";
  c.lookUntil = s.t + 8;
  punish(s, c, p, o, level, verdict(s, c, p, level, chain, false));
}

/** falta certa (goleiro com a bola, rival caído): cartão só se ele viu. */
export function judgeDirty(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  o: PlayerState,
  level: StrikeLevel,
): void {
  if (s.phase !== "play") return;
  const r = s.referee!;
  let v: Verdict = { card: null, second: false };
  if (c.rng() < refSees(r, p.pos)) {
    r.heat[p.id] = Math.min(1, r.heat[p.id] + REF.heat[level - 1]);
    v = verdict(s, c, p, level === 1 ? 2 : level, 0, false);
  }
  punish(s, c, p, o, level, v);
}

/** para o lance sem falta: quem tinha a bola recomeça, fora da área do rival. */
function stopPlay(s: MatchState, c: Ctx): void {
  const team = c.poss ?? 0,
    b = s.ball.pos,
    dir = s.attackDir[team],
    edge = PITCH.halfLength - PITCH.boxDepth - 1,
    x = clamp(b.x * dir, -PITCH.halfLength + 6, edge) * dir;
  emit(s, c, { type: "whistle", whistle: "short" });
  startRestart(s, c, "freeKick", team, {
    x,
    y: BALL.radius,
    z: clamp(b.z, -PITCH.halfWidth + 1, PITCH.halfWidth - 1),
  });
}
