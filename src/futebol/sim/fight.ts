// Luta em campo: golpe da arte de cada jogador, nocaute, lesão, saída e volta. Mesmas regras para IA e humano.
import { DT, PITCH, PLAYER, SPEED } from "./constants.ts";
import { emit, LOCKED, setAction } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import { FIGHT_STYLES, STRIKE_LEVELS } from "./fight-styles.ts";
import type { FightStyleDef } from "./fight-styles.ts";
import { loosen } from "./players.ts";
import { judge, judgeDirty } from "./referee.ts";
import type {
  InjurySeverity,
  PlayerDef,
  MatchState,
  PlayerState,
  StrikeLevel,
  TeamId,
} from "./types.ts";
import { angDiff, clamp, distXZ, gone, hyp, lerp, speedOf } from "./util.ts";
import { armOf, gritOf, injure, pickZone, wound } from "./wounds.ts";

export const MIN_PLAYERS = 7;
/** fora até voltar pela lateral. */
export const KO_TIME = 20;
const KEEPER_KO_TIME = 8;
export const RETURN_HEALTH = 0.35;
/** raiva: ~3 acertos em sequência no mesmo rival abrem o duelo. */
export const ANGER_HIT = 0.4,
  ANGER_COOL = 0.02;

/** golpe repetido no mesmo rival: tempo que emenda, quanto rende cada um e proteção de quem levou. */
export const REPEAT = { window: 9, keep: 0.55, floor: 0.12, guard: 0.9, guarded: 0.3 } as const;
/** vida mínima que golpe leve e médio deixam em campo; pancadas na partida para o médio poder nocautear. */
const FLOOR = { light: 0.1, medium: 0.05, worn: 10 } as const;
/** saiu carregado de um nocaute; quem volta entra de novo pela lateral. */
const carried = new WeakSet<PlayerState>();

export const isFallen = (p: PlayerState) => p.action === "down" || p.action === "getup";
export const attackPower = (p: PlayerState) =>
  lerp(0.7, 1.3, p.def.fightAttrs.golpe / 99) * armOf(p);

/** diferença de nível a partir da qual um lutador é "muito superior". */
export const SUPERIOR_GAP = 15;
const KO_CHANCE = { base: 0.06, perPoint: 0.006, perWound: 0.1, special: 1.6, max: 0.35 } as const;
/** nível de luta de a menos o de b (média de golpe, resistência e técnica). Pura. */
export function fightGap(
  a: { def: Pick<PlayerDef, "fightAttrs"> },
  b: { def: Pick<PlayerDef, "fightAttrs"> },
): number {
  const x = a.def.fightAttrs,
    y = b.def.fightAttrs;
  return (x.golpe + x.resistencia + x.tecnica - y.golpe - y.resistencia - y.tecnica) / 3;
}
/** chance de K.O. direto num golpe forte ou especial limpo do duelo; zero sem grande diferença. */
export function directKoChance(a: PlayerState, b: PlayerState, special: boolean): number {
  const gap = fightGap(a, b);
  if (gap < SUPERIOR_GAP) return 0;
  const hurt = b.wounds ? Math.max(...Object.values(b.wounds)) : 0;
  const k = KO_CHANCE.base + (gap - SUPERIOR_GAP) * KO_CHANCE.perPoint + hurt * KO_CHANCE.perWound;
  return Math.min(KO_CHANCE.max, k * (special ? KO_CHANCE.special : 1));
}
export const toughness = (p: PlayerState) =>
  lerp(1.25, 0.75, p.def.fightAttrs.resistencia / 99) / gritOf(p);

/** números do golpe da arte em campo, conforme a força. */
export function fieldStrike(p: PlayerState, level: StrikeLevel): FightStyleDef {
  const st = FIGHT_STYLES[p.def.fight],
    k = STRIKE_LEVELS[level];
  return {
    ...st,
    damage: st.damage * k.damage,
    windup: st.windup * k.windup,
    recovery: st.recovery * k.recovery,
    cooldown: st.cooldown * k.cooldown,
    reach: st.reach + k.reach,
    knockdown: st.knockdown * k.knockdown,
    push: st.push * k.push,
  };
}

/** Começa o golpe: dá para ver a preparação e sair do alcance. */
export function startStrike(s: MatchState, c: Ctx, p: PlayerState, level: StrikeLevel = 1): void {
  const b = s.ball;
  if (
    s.phase !== "play" ||
    p.strikeCooldown > 0 ||
    LOCKED(p) ||
    p.action === "strike" ||
    p.action === "tackle" ||
    c.pending[p.id] ||
    (b.held && b.owner === p.id)
  )
    return;
  const st = fieldStrike(p, level);
  // mira no rival de pé mais próximo dentro do que daria para virar
  let best: PlayerState | null = null,
    bs = Infinity;
  for (const o of s.players) {
    if (o.team === p.team || gone(o)) continue;
    const d = distXZ(o.pos, p.pos);
    if (d > st.reach + 1.7) continue;
    const a = Math.abs(angDiff(p.facing, Math.atan2(o.pos.z - p.pos.z, o.pos.x - p.pos.x)));
    const k = d + a * 0.7 + (isFallen(o) || (b.held && b.owner === o.id) ? 4 : 0);
    if (a < 1.9 && k < bs) {
      bs = k;
      best = o;
    }
  }
  if (best) {
    const lead = st.windup;
    p.facing = Math.atan2(
      best.pos.z + best.vel.z * lead - p.pos.z - p.vel.z * lead,
      best.pos.x + best.vel.x * lead - p.pos.x - p.vel.x * lead,
    );
  }
  if (st.effect === "takedown") {
    // entrada nas pernas: avança o corpo
    const v = clamp(speedOf(p) + 2, 4.5, SPEED.sprintMax);
    p.vel.x = Math.cos(p.facing) * v;
    p.vel.z = Math.sin(p.facing) * v;
  }
  setAction(p, "strike", st.windup + st.recovery);
  p.strikeCooldown = st.cooldown;
  c.struck[p.id] = 0;
  c.level[p.id] = level;
  s.stats[p.team].strikes++;
  emit(s, c, {
    type: "strike",
    level,
    team: p.team,
    player: p.id,
    target: best?.id,
    fight: p.def.fight,
    pos: { ...p.pos },
  });
}

/** cambaleia sem encurtar uma queda em andamento. */
function stagger(p: PlayerState, t: number): void {
  if (!isFallen(p)) setAction(p, "hit", t);
}
function shove(p: PlayerState, fx: number, fz: number, v: number): void {
  p.vel.x = p.vel.x * 0.3 + fx * v;
  p.vel.z = p.vel.z * 0.3 + fz * v;
  const k = Math.min(1, SPEED.sprintMax / (speedOf(p) || 1));
  p.vel.x *= k;
  p.vel.z *= k;
}

/** Resolve um acerto no instante do impacto. */
function land(s: MatchState, c: Ctx, p: PlayerState, o: PlayerState, k: number): void {
  const b = s.ball;
  if (isFallen(o) || (b.held && b.owner === o.id)) {
    judgeDirty(s, c, p, o, c.level[p.id]);
    return;
  }
  const os = fieldStrike(o, c.level[o.id]);
  // judô: quem bate nele durante a preparação, ou o acertou há pouco, é projetado
  let a = p,
    v = o,
    st = fieldStrike(p, c.level[p.id]),
    level = c.level[p.id],
    mul = 1,
    countered = false;
  if (os.effect === "counter" && o.action === "strike" && o.actionTime < os.windup + 0.12) {
    a = o;
    v = p;
    st = os;
    level = c.level[o.id];
    mul = 1.5;
    countered = true;
    c.struck[o.id] = 9; // o golpe dele vira a projeção
  } else if (st.effect === "counter" && s.t - c.hitAt[o.id * 22 + p.id] < 1.6) {
    mul = 1.5;
    countered = true;
  }
  const dx = v.pos.x - a.pos.x,
    dz = v.pos.z - a.pos.z,
    l = hyp(dx, dz) || 1,
    fx = dx / l,
    fz = dz / l;
  const crit = st.effect === "crit" && c.rng() < 0.16 + a.def.fightAttrs.tecnica / 550;
  if (crit) mul *= 2.2;
  if (v.action === "strike") mul *= 1.25; // exposto
  // insistir no mesmo rival rende cada vez menos, e quem acabou de levar está protegido
  const key = a.id * 22 + v.id,
    last = c.beat[key],
    guarded = k === 0 && s.t < c.guard[v.id];
  if (k === 0) c.beat[key] = { n: last && s.t - last.t < REPEAT.window ? last.n + 1 : 0, t: s.t };
  const chain = c.beat[key]?.n ?? 0;
  mul *= Math.max(REPEAT.floor, REPEAT.keep ** chain) * (guarded ? REPEAT.guarded : 1);
  const dmg = st.damage * attackPower(a) * toughness(v) * mul * (st.effect === "combo" ? 0.42 : 1);
  const before = v.health;
  // nocaute em campo: golpe forte limpo em quem já está mal, ou desgaste da partida inteira
  const can =
    !guarded &&
    ((level === 3 && before < 0.4 && chain < 3) || (level === 2 && c.taken[v.id] >= FLOOR.worn));
  const floor = can ? 0 : Math.min(before, level === 1 ? FLOOR.light : FLOOR.medium);
  v.health = Math.max(floor, before - dmg);
  const groggy = !can && before > floor && v.health <= floor;
  const zone = pickZone(c.rng, a.def.fight, "field");
  wound(v, zone, dmg);
  c.lastZone[v.id] = zone;
  if (k === 0) {
    s.stats[a.team].strikesHit++;
    a.xpFight += 2;
    c.taken[v.id]++;
    c.hitAt[key] = s.t;
    s.anger[key] = Math.min(1.2, (s.anger[key] ?? 0) + ANGER_HIT * [0.6, 1, 1.2][level - 1]);
  }
  emit(s, c, {
    type: "hit",
    level,
    team: a.team,
    player: a.id,
    target: v.id,
    fight: a.def.fight,
    zone,
    heavy: crit || countered,
    power: clamp(dmg / 0.25, 0.1, 1),
    pos: { ...v.pos },
  });
  c.pending[v.id] = null;
  if (b.owner === v.id) {
    const push = 2.5 + st.push * 0.35;
    loosen(s, c, v, fx * push + v.vel.x * 0.3, 0.5, fz * push + v.vel.z * 0.3);
  }
  v.touchCooldown = Math.max(v.touchCooldown, 0.55);
  if (v.health <= 0) {
    knockOut(s, c, v, a.team);
    judge(s, c, a, v, level, chain, true);
    return;
  }
  // forte: derruba ou, se der, abre o chamado para a briga
  const open =
    level === 3 &&
    k === 0 &&
    c.duelCd <= 0 &&
    !guarded &&
    !s.challenge &&
    v.index !== 0 &&
    a.index !== 0 &&
    c.rng() < 0.5;
  if (open) s.anger[a.id * 22 + v.id] = 1.2;
  const fall =
    st.knockdown *
    FIGHT_STYLES[v.def.fight].stability *
    lerp(1.3, 0.75, v.def.fightAttrs.resistencia / 99) *
    (st.effect === "combo" ? 0.4 : 1);
  if (level === 2 && !guarded && chain < 2 && st.effect === "grab") {
    // preso: nenhum dos dois sai enquanto dura
    setAction(v, "grabbed", st.effectTime);
    v.vel.x = v.vel.z = 0;
    a.vel.x = a.vel.z = 0;
    a.actionDur = Math.max(a.actionDur, a.actionTime + st.effectTime * 0.6);
  } else if (
    !open &&
    !guarded &&
    (groggy || (level === 3 && chain < 3) || crit || countered || c.rng() < fall / (1 + chain))
  ) {
    shove(v, fx, fz, Math.min(4, st.push));
    setAction(v, "down", st.effect === "takedown" ? 1.35 : 1.05);
    emit(s, c, { type: "down", team: v.team, player: v.id, pos: { ...v.pos } });
  } else {
    shove(v, fx, fz, st.push * (guarded ? 0.4 : 1));
    if (!guarded)
      stagger(v, st.effect === "stun" ? st.effectTime : st.effect === "push" ? 0.7 : 0.4);
  }
  if (level > 1 && (st.effect === "slow" || st.effect === "blind"))
    v.slow = Math.max(v.slow, st.effectTime);
  if (k > 0) return;
  if (!guarded)
    c.guard[v.id] =
      s.t + REPEAT.guard + (v.action === "down" || v.action === "grabbed" ? v.actionDur + 0.45 : 0);
  judge(s, c, a, v, level, chain, false);
}

export function resolveStrikes(s: MatchState, c: Ctx): void {
  for (const p of s.players) {
    if (gone(p) || p.action !== "strike" || s.phase !== "play") continue;
    const st = fieldStrike(p, c.level[p.id]),
      n = c.struck[p.id];
    const total = st.effect === "combo" ? 3 : 1;
    if (n >= total || p.actionTime < st.windup + n * 0.1) continue;
    c.struck[p.id] = n + 1;
    const hits: { o: PlayerState; d: number }[] = [];
    for (const o of s.players) {
      if (o.team === p.team || gone(o)) continue;
      const d = distXZ(o.pos, p.pos);
      if (d > st.reach + PLAYER.radius * 2) continue;
      const a = Math.abs(angDiff(p.facing, Math.atan2(o.pos.z - p.pos.z, o.pos.x - p.pos.x)));
      if (a <= st.arc || d < 0.75) hits.push({ o, d: d + a * 0.3 });
    }
    // com rival de pé ao alcance, o caído não vira falta por acaso
    const up = hits.filter((h) => !isFallen(h.o) && !(s.ball.held && s.ball.owner === h.o.id));
    const pick = up.length || n > 0 ? up : hits;
    pick.sort((x, y) => x.d - y.d);
    if (!pick.length) {
      if (n === 0) {
        p.actionDur += 0.25; // errou: fica exposto
        c.struck[p.id] = 9;
      }
      continue;
    }
    for (const h of st.effect === "sweep" ? pick : pick.slice(0, 1)) {
      land(s, c, p, h.o, n);
      if (s.phase !== "play") return;
    }
  }
}

export const roster = (s: MatchState, t: TeamId) =>
  s.players.filter((p) => p.team === t && !p.sentOff && p.outTime !== Infinity).length;

/** Vida a zero. `injury` vem do duelo; grave tira de ambulância. */
export function knockOut(
  s: MatchState,
  c: Ctx,
  p: PlayerState,
  by: TeamId,
  injury: InjurySeverity | null = null,
): void {
  if (p.outTime > 0 || p.sentOff) return;
  if (s.ball.owner === p.id) loosen(s, c, p, p.vel.x * 0.4, 0.4, p.vel.z * 0.4);
  c.pending[p.id] = null;
  p.health = 0;
  p.knockouts++;
  p.vel.x *= 0.4;
  p.vel.z *= 0.4;
  p.slow = 0;
  s.stats[by].knockouts++;
  setAction(p, "ko", 0);
  const zone = c.lastZone[p.id];
  emit(s, c, { type: "ko", zone, team: p.team, player: p.id, pos: { ...p.pos } });
  const must = p.index === 0 || roster(s, p.team) <= MIN_PLAYERS; // precisa continuar em campo
  if (injury === "grave" && must) injury = "moderada";
  if (injury) {
    p.injury = injury;
    injure(p, zone, injury);
    emit(s, c, { type: "injury", zone, team: p.team, player: p.id, injury, pos: { ...p.pos } });
  }
  const off = !must && (injury === "grave" || p.knockouts >= 2);
  p.outTime = off ? Infinity : p.index === 0 ? KEEPER_KO_TIME : KO_TIME;
  // a maca leva todo nocauteado, menos o goleiro, atendido ali mesmo; ambulância só para quem não volta
  if (p.index !== 0) carried.add(p);
  if (off) emit(s, c, { type: "ambulance", team: p.team, player: p.id, pos: { ...p.pos } });
  for (let i = 0; i < 22; i++) {
    delete s.anger[p.id * 22 + i];
    delete s.anger[i * 22 + p.id];
  }
  if (off) cover(s, p);
}

/** Um a menos: quem está mais adiantado recua para a vaga de quem saiu, se ela for mais importante. */
export function cover(s: MatchState, out: PlayerState): void {
  let best: PlayerState | null = null;
  for (const p of s.players)
    if (p.team === out.team && p.id !== out.id && p.index !== 0 && !p.sentOff && p.outTime === 0)
      if (!best || p.slot.x > best.slot.x) best = p;
  if (!best || best.slot.x < out.slot.x + 0.25) return;
  const { slot, role } = best;
  best.slot = out.slot;
  best.role = out.role;
  out.slot = slot;
  out.role = role;
}

/** Nocauteado: fica no chão e levanta, ou sai na maca. */
export function stepOut(s: MatchState, p: PlayerState): void {
  const sp = speedOf(p),
    k = sp > 0 ? Math.max(0, sp - 8 * DT) / sp : 0;
  p.vel.x *= k;
  p.vel.z *= k;
  if (p.outTime === Infinity && p.action === "run") {
    // expulso: sai andando pela lateral mais próxima
    const side = p.pos.z >= 0 ? 1 : -1;
    p.vel.x = 0;
    p.vel.z = side * 4.5;
    p.facing = (side * Math.PI) / 2;
    if (Math.abs(p.pos.z) > PITCH.halfWidth + 2.8) {
      p.sentOff = true;
      p.vel.z = 0;
      p.pos.z = side * (PITCH.halfWidth + 5);
    }
    return;
  }
  if (p.outTime === Infinity) {
    if (p.action === "ko" && p.actionTime > 2.5) setAction(p, "stretcher", 0);
    if (p.action === "stretcher") {
      p.vel.x = 0;
      p.vel.z = (p.pos.z >= 0 ? 1 : -1) * 3;
      if (Math.abs(p.pos.z) > PITCH.halfWidth + 2.8) {
        p.sentOff = true;
        p.vel.z = 0;
        p.pos.z = Math.sign(p.pos.z) * (PITCH.halfWidth + 5);
      }
    }
    return;
  }
  if (carried.has(p)) {
    // maca até a lateral; volta por ali quando se recuperar
    if (p.action === "ko" && p.actionTime > 1.2) setAction(p, "stretcher", 0);
    const out = Math.abs(p.pos.z) > PITCH.halfWidth + 1.8;
    p.vel.x = 0;
    p.vel.z = p.action === "stretcher" && !out ? (p.pos.z >= 0 ? 1 : -1) * 3.6 : 0;
    if (!out) p.outTime = Math.max(p.outTime, DT * 2);
    if (s.phase === "play" || s.setPiece) p.outTime -= DT;
    if (p.outTime > 0) return;
    carried.delete(p);
    p.outTime = 0;
  }
  if (s.phase !== "duel" && s.phase !== "card" && s.phase !== "goal" && s.phase !== "halfTime")
    p.outTime -= DT;
  if (s.setPiece) {
    // ninguém fica caído em cima da bola parada
    const dx = p.pos.x - s.setPiece.pos.x,
      dz = p.pos.z - s.setPiece.pos.z,
      d = hyp(dx, dz);
    if (d < 1.8) {
      p.vel.x = (d > 0.05 ? dx / d : 1) * 2;
      p.vel.z = (d > 0.05 ? dz / d : 0) * 2;
    }
  }
  if (p.outTime <= 0) {
    p.outTime = 0;
    p.health = RETURN_HEALTH;
    p.stamina = Math.max(p.stamina, 0.5);
    p.vel.x = p.vel.z = 0;
    setAction(p, "getup", 0.8);
  }
}

export function coolAnger(s: MatchState): void {
  for (const k in s.anger) {
    s.anger[k] -= ANGER_COOL * DT;
    if (s.anger[k] <= 0) delete s.anger[k];
  }
}
