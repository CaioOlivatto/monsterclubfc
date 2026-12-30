// Briga aceita, 1 contra 1: só acaba em nocaute (inclui apagar) ou fuga; o juiz não entra.
// Rápido interrompe forte, forte quebra defesa, defesa pune rápido; especial precisa estar cheio.
// Cada arte tem três golpes próprios (TECHNIQUES) e algumas agarram: preso escapa apertando em ritmo comum.
import { decideDuel } from "./ai-duel.ts";
import { stepBall } from "./ball.ts";
import { DT, PITCH } from "./constants.ts";
import { emit, setAction } from "./ctx.ts";
import type { Ctx, DuelRun, Fighter } from "./ctx.ts";
import { CALL_RANGE, duelReach, FIGHT_STYLES, TECHNIQUES, techniqueOf } from "./fight-styles.ts";
import type { AttackKind } from "./fight-styles.ts";
import {
  attackPower,
  directKoChance,
  fightGap,
  isFallen,
  knockOut,
  stepOut,
  SUPERIOR_GAP,
  toughness,
} from "./fight.ts";
import { mark } from "./referee.ts";
import { drainFury, wonFight } from "./fury.ts";
import { gainBall, integratePlayers, loosen, movePlayer } from "./players.ts";
import type {
  BodyZone,
  DuelMove,
  DuelSide,
  DuelState,
  HumanInput,
  InjurySeverity,
  MatchState,
  PlayerState,
  TeamId,
} from "./types.ts";
import { clamp, distXZ, fighting, gone, hyp, lerp, other } from "./util.ts";
import { armOf, armZone, breathOf, cheer, paceOf, pickZone, wound } from "./wounds.ts";

/** Tempos médios por tipo, só para quem desenha; o real de cada arte está em techniqueOf. */
export const MOVES = {
  quick: { windup: 0.17, dur: 0.44 },
  heavy: { windup: 0.42, dur: 0.85 },
  special: { windup: 0.34, dur: 0.9 },
} as const;

export const DUEL = {
  intro: 1.5,
  outro: 2,
  /** intervalo mínimo, em segundos de jogo rolando, depois de um duelo e de um chamado recusado */
  gap: 80,
  refusedGap: 35,
  flee: 1,
  ring: 6.2,
  /** raio em que a luta cabe; empurrado até aqui, cai */ edge: 3.1,
  /** chamar para a briga: alcance (m) e tempo para responder (s) */ callRange: CALL_RANGE,
  callTime: 3,
} as const;
/** cansaço: a partir de `from` s os golpes pesam mais; a partir de `drain` s o corpo cede sozinho. */
export const TIRED = {
  main: { from: 20, heavier: 0.05, drain: 38, loss: 0.02 },
  side: { from: 3, heavier: 0.35, drain: 8, loss: 0.13 },
} as const;
/** se soltar: quanto vale cada aperto, quanto se perde por segundo e o menor intervalo contado. */
export const ESCAPE = { press: 0.13, decay: 0.1, gap: 0.1 } as const;
const CHOKE = 6.5,
  GROUND = 2.4,
  CLINCH = 2.4;
const HOLD = 0.6; // carga extra do golpe forte
type Attack = AttackKind;
interface DuelCmd {
  moveX: number;
  moveZ: number;
  duel?: DuelMove;
  hold?: boolean;
  /** defesa ou fuga apertada agora */ cancel?: boolean;
  /** apertou algum golpe agora: conta para se soltar */ tug?: boolean;
}
type Inputs = [HumanInput | null, HumanInput | null];

const side = (p: PlayerState, human: boolean): DuelSide => ({
  player: p.id,
  wind: clamp(0.65 + p.stamina * 0.35, 0, 1),
  special: 0,
  move: null,
  technique: null,
  moveTime: 0,
  flee: 0,
  human,
  hits: 0,
});
const fighter = (): Fighter => ({
  fired: false,
  charge: 0,
  stun: 0,
  down: 0,
  slow: 0,
  expose: 0,
  prev: { quick: false, heavy: false, special: false, block: false },
  blind: 0,
  noHold: 0,
  pressAt: -9,
  last: null,
  same: 0,
  want: null,
  taken: 0,
});

/** Abre o duelo. Com humano na partida o jogo para; IA x IA luta no canto do lance. */
export function startDuel(s: MatchState, c: Ctx, a: PlayerState, b: PlayerState): void {
  if (a.team === 1) [a, b] = [b, a];
  const quiet = !s.config.human[0] && !s.config.human[1];
  const d: DuelState = {
    sides: [side(a, s.config.human[0]), side(b, s.config.human[1])],
    t: 0,
    limit: Infinity, // só nocaute ou fuga
    hold: null,
    // longe da linha, para a roda caber
    center: {
      x: clamp((a.pos.x + b.pos.x) / 2, -PITCH.halfLength + 3, PITCH.halfLength - 3),
      y: 0,
      z: clamp((a.pos.z + b.pos.z) / 2, -PITCH.halfWidth + 3, PITCH.halfWidth - 3),
    },
    stage: "intro",
    winner: null,
    ending: null,
  };
  const run: DuelRun = {
    d,
    f: [fighter(), fighter()],
    stageT: 0,
    side: quiet,
    carrier: s.ball.owner,
    receiver: null,
  };
  s.challenge = null;
  if (quiet) {
    // o jogo segue: quem estava com a bola a deixa rolando
    if (s.ball.owner === a.id || s.ball.owner === b.id) {
      const o = s.players[s.ball.owner];
      loosen(s, c, o, o.vel.x * 0.6, 0, o.vel.z * 0.6);
    }
  } else {
    s.ball.owner = null;
    s.ball.held = false;
    c.pass = c.shot = c.offside = c.assist = null;
    c.flight++;
    c.flightT = s.t;
    c.pending.fill(null);
  }
  for (const p of [a, b]) {
    c.pending[p.id] = null;
    setAction(p, "stance", 0);
    p.slow = 0;
  }
  c.duelCd = DUEL.gap;
  emit(s, c, { type: "duelStart", player: a.id, target: b.id, team: 0, pos: { ...d.center } });
  if (quiet) {
    fighting.add(a);
    fighting.add(b);
    c.side = run;
    return;
  }
  c.duel = run;
  s.duel = d;
  s.phase = "duel";
  s.phaseTime = 0;
  s.charge = [null, null];
  s.passTarget = [null, null];
  for (const t of [0, 1] as const) if (s.config.human[t]) s.controlled[t] = d.sides[t].player;
}

const canDuel = (s: MatchState, c: Ctx) =>
  !c.side && s.phase === "play" && !s.ball.held && !c.shot && c.overtime === 0;
const fit = (p: PlayerState) => !gone(p) && !isFallen(p) && p.action !== "dive";

/** Abre um chamado: 3 s com o jogo correndo para o rival responder. */
export function call(s: MatchState, c: Ctx, a: PlayerState, b: PlayerState): boolean {
  if (s.challenge || c.duelCd > 0 || !canDuel(s, c) || !fit(a) || !fit(b)) return false;
  if (a.team === b.team || distXZ(a.pos, b.pos) > DUEL.callRange) return false;
  s.challenge = { from: a.id, to: b.id, t: 0, limit: DUEL.callTime };
  c.accepted = false;
  emit(s, c, { type: "challenge", team: a.team, player: a.id, target: b.id, pos: { ...a.pos } });
  return true;
}

/** Chamados: por comando ou por raiva cheia. Só usa PlayerCommand, igual para humano e IA. */
export function stepChallenge(s: MatchState, c: Ctx): void {
  if (s.phase === "play") c.duelCd = Math.max(0, c.duelCd - DT);
  const ch = s.challenge;
  if (ch) {
    const a = s.players[ch.from],
      b = s.players[ch.to],
      ans = c.cmds[ch.to].answer;
    ch.t += DT;
    if (gone(a) || gone(b) || s.phase !== "play" || distXZ(a.pos, b.pos) > 16) {
      s.challenge = null; // o lance acabou com o chamado
      c.duelCd = Math.max(c.duelCd, 8);
      return;
    }
    if (ans === "accept" && !c.accepted) {
      c.accepted = true;
      emit(s, c, {
        type: "challengeAccept",
        team: b.team,
        player: b.id,
        target: a.id,
        pos: { ...b.pos },
      });
    }
    if (c.accepted) {
      if (canDuel(s, c) && fit(a) && fit(b)) startDuel(s, c, a, b);
      return;
    }
    if (ans === "flee" || ch.t >= ch.limit) {
      // fugiu ou não respondeu: sem lesão, mas entrega a bola
      s.challenge = null;
      c.duelCd = Math.max(c.duelCd, DUEL.refusedGap);
      delete s.anger[a.id * 22 + b.id];
      delete s.anger[b.id * 22 + a.id];
      b.xpFight += 1;
      cheer(b, -0.25);
      drainFury(s, b.team);
      emit(s, c, {
        type: "challengeRefuse",
        team: b.team,
        player: b.id,
        target: a.id,
        pos: { ...b.pos },
      });
      if (s.ball.owner === b.id && !s.ball.held) {
        const l = distXZ(a.pos, b.pos) || 1;
        loosen(s, c, b, ((a.pos.x - b.pos.x) / l) * 6, 0, ((a.pos.z - b.pos.z) / l) * 6);
        b.touchCooldown = 1.5;
      }
    }
    return;
  }
  if (c.duelCd > 0 || !canDuel(s, c)) return;
  for (const p of s.players) {
    const to = c.cmds[p.id].challenge;
    if (to !== undefined && s.players[to] && call(s, c, p, s.players[to])) return;
  }
  for (const k in s.anger)
    if (s.anger[k] >= 1 && call(s, c, s.players[Math.floor(+k / 22)], s.players[+k % 22])) return;
}

/** Botões do duelo. Aceita os três botões de golpe do campo (strike + strikeLevel) ou passe, chute e enfiada. */
function humanDuel(f: Fighter, i: HumanInput, t: number): DuelCmd {
  const lv = i.strike ? (i.strikeLevel ?? 1) : 0;
  const edge = {
    quick: (i.passDown && !f.prev.quick) || lv === 1,
    heavy: (i.shootDown && !f.prev.heavy) || lv === 2,
    special: (i.throughDown && !f.prev.special) || lv === 3,
  };
  const guard = i.sprint || !!i.flee,
    cancel = guard && !f.prev.block;
  f.prev = { quick: i.passDown, heavy: i.shootDown, special: i.throughDown, block: guard };
  for (const m of ["quick", "heavy", "special"] as const)
    if (edge[m]) f.want = { move: m, until: t + 0.22, born: t };
  if (cancel) f.want = null;
  return {
    moveX: Number.isFinite(i.moveX) ? i.moveX : 0,
    moveZ: Number.isFinite(i.moveZ) ? i.moveZ : 0,
    duel: i.flee ? "flee" : i.sprint ? "block" : undefined,
    hold: i.shootDown,
    cancel,
    tug: edge.quick || edge.heavy || edge.special,
  };
}

const isAttack = (m: DuelMove | null | undefined): m is Attack =>
  m === "quick" || m === "heavy" || m === "special";

/** golpes pesam mais com o cansaço. */
const fatigue = (r: DuelRun) => {
  const k = r.side ? TIRED.side : TIRED.main;
  return Math.max(0, r.d.t - k.from) * k.heavier;
};
const power = (r: DuelRun, p: PlayerState, o: PlayerState) =>
  attackPower(p) *
  toughness(o) *
  FIGHT_STYLES[p.def.fight].duel *
  (r.side ? 2.6 : 1) *
  (1 + fatigue(r));

function hurtBy(
  s: MatchState,
  c: Ctx,
  r: DuelRun,
  t: TeamId,
  dmg: number,
  kind: Attack,
  zone: BodyZone,
): void {
  const p = s.players[r.d.sides[t].player],
    o = s.players[r.d.sides[other(t)].player];
  o.health = Math.max(0, o.health - dmg);
  r.f[other(t)].taken += dmg;
  c.lastZone[o.id] = zone;
  wound(o, zone, dmg);
  emit(s, c, {
    type: "hit",
    zone,
    team: p.team,
    player: p.id,
    target: o.id,
    fight: p.def.fight,
    heavy: kind !== "quick",
    power: clamp(dmg / 0.25, 0.1, 1),
    pos: { ...o.pos },
  });
}

function impact(s: MatchState, c: Ctx, r: DuelRun, t: TeamId): void {
  const me = r.d.sides[t],
    op = r.d.sides[other(t)],
    f = r.f[t],
    g = r.f[other(t)],
    p = s.players[me.player],
    o = s.players[op.player],
    m = me.move as Attack,
    te = techniqueOf(p.def.fight, m);
  if (
    g.down > 0.25 ||
    distXZ(p.pos, o.pos) > duelReach(p.def.fight, m) + 0.06 ||
    (f.blind > 0 && c.rng() < 0.4) // enxerga mal: erra
  ) {
    f.expose = 0.22; // no vazio
    return;
  }
  let dmg = te.damage * power(r, p, o);
  // repetir sempre o mesmo golpe fica previsível; variar devolve a força
  f.same = f.last === m ? f.same + 1 : 0;
  f.last = m;
  dmg *= Math.max(0.5, 1 - 0.1 * Math.max(0, f.same - 1));
  if (m === "heavy") dmg *= 1 + (f.charge / HOLD) * 0.55;
  let stun = te.stun,
    push = te.push;
  const blocked = op.move === "block" && g.stun <= 0 && !te.unblockable;
  if (blocked) {
    // defender com o braço machuca o braço
    const zone = armZone(c.rng);
    c.lastZone[o.id] = zone;
    wound(o, zone, dmg * 0.35);
    // braço ruim e cansaço seguram menos
    const pass =
      (m === "quick" ? 0.1 : m === "heavy" ? 0.75 : 0.45) / armOf(o) +
      Math.min(0.4, fatigue(r) * 0.2);
    dmg *= Math.min(1, pass);
    if (m === "quick") {
      // defesa pune o rápido: gasta quem bateu e abre a guarda dele
      stun = 0;
      f.expose = p.def.fight !== "judo" && o.def.fight === "judo" ? 0.5 : 0.25;
      me.wind = Math.max(0, me.wind - 0.05);
      op.special = Math.min(1, op.special + 0.14);
      o.xpFight += 1;
    } else if (m === "heavy") {
      stun = 0.45; // guarda quebrada
      op.wind = Math.max(0, op.wind - 0.12);
    } else {
      stun = 0.15;
      op.wind = Math.max(0, op.wind - 0.3);
    }
    o.health = Math.max(0, o.health - dmg);
    g.taken += dmg;
    emit(s, c, {
      type: "block",
      zone,
      team: o.team,
      player: o.id,
      target: p.id,
      heavy: m !== "quick",
      power: m === "quick" ? 0.3 : 0.8,
      pos: { ...o.pos },
    });
  } else {
    if (g.expose > 0) dmg *= 1.35;
    if (m === "quick" && op.move === "heavy" && !g.fired) {
      dmg *= 1.3; // interrompe a preparação
      stun = Math.max(stun, 0.35);
    }
    if (te.crit && c.rng() < 0.3 + p.def.fightAttrs.tecnica / 500) dmg *= 1.5;
    me.hits++;
    p.xpFight += m === "quick" ? 1 : 2;
    hurtBy(s, c, r, t, dmg, m, pickZone(c.rng, p.def.fight, m));
    // K.O. direto: só golpe forte ou especial limpo de quem é muito superior
    const ko = m === "quick" ? 0 : directKoChance(p, o, m === "special");
    if (ko > 0 && c.rng() < ko) o.health = 0;
    // golpe na garganta: quanto mais machucado, mais fácil apagar
    if (te.faint && c.rng() < 0.05 + 0.3 * (1 - o.health)) o.health = 0;
    if (te.down) g.down = te.down;
    if (te.slow) g.slow = te.slow;
    if (te.blind) g.blind = te.blind;
    if (te.drain) op.wind = Math.max(0, op.wind - te.drain);
  }
  // agarrão passa pela guarda no golpe forte, mas quem defendia já começa a se soltar
  if (te.hold && o.health > 0 && g.noHold <= 0 && (!blocked || m === "heavy")) {
    r.d.hold = { by: t, kind: te.hold, t: 0, progress: 0, escape: blocked ? 0.35 : 0 };
    op.move = null;
    op.technique = null;
    op.flee = 0;
    g.stun = g.down = 0;
    g.want = null;
    push = 0;
    stun = 0;
  }
  if (stun > 0) {
    g.stun = Math.max(g.stun, stun);
    op.flee = Math.max(0, op.flee - 0.35);
    // dois rápidos ao mesmo tempo: os dois acertam; o resto é interrompido
    if (!(op.move === "quick" && m === "quick" && !g.fired)) op.move = null;
  }
  o.vel.x = Math.cos(p.facing) * push;
  o.vel.z = Math.sin(p.facing) * push;
  me.special = Math.min(1, me.special + (m === "quick" ? 0.13 : m === "heavy" ? 0.22 : 0));
  op.special = Math.min(1, op.special + 0.1);
}

/** Agarrados: quem domina age sozinho; quem está preso escapa apertando os botões. true = apagou. */
function stepHold(s: MatchState, c: Ctx, r: DuelRun, cmds: DuelCmd[]): boolean {
  const d = r.d,
    h = d.hold!,
    t = h.by,
    me = d.sides[t],
    op = d.sides[other(t)],
    f = r.f[t],
    g = r.f[other(t)],
    p = s.players[me.player],
    o = s.players[op.player],
    before = h.t,
    pace = r.side ? 1.8 : 1,
    w = cmds[other(t)],
    pw = power(r, p, o);
  h.t += DT * pace;
  const trio = TECHNIQUES[p.def.fight];
  me.technique =
    h.kind === "choke" || h.kind === "clinch"
      ? trio[2].id
      : me.technique && me.technique !== trio[0].id
        ? me.technique
        : trio[1].id;
  me.move = me.technique === trio[2].id ? "special" : "heavy";
  me.moveTime += DT;

  // ---- escapar
  // cada aperto vale igual para pessoa e IA; apertar mais rápido que ESCAPE.gap não ajuda
  let tugs = 0;
  if (w.tug && d.t - g.pressAt >= ESCAPE.gap) {
    g.pressAt = d.t;
    tugs = 1;
  }
  if (w.duel === "flee") h.escape += 0.2 * DT; // segurar fugir também força a saída
  const strength =
    clamp(1 + (o.def.fightAttrs.resistencia - p.def.fightAttrs.tecnica) / 200, 0.8, 1.2) *
    lerp(0.8, 1, o.health);
  h.escape = clamp(h.escape + tugs * ESCAPE.press * strength - ESCAPE.decay * DT, 0, 1);

  // ---- corpos: agarrados frente a frente
  const dx = o.pos.x - p.pos.x,
    dz = o.pos.z - p.pos.z,
    l = hyp(dx, dz) || 1,
    ux = dx / l,
    uz = dz / l,
    pull = clamp((l - 0.74) * 8, -2, 3);
  p.facing = Math.atan2(uz, ux);
  o.facing = Math.atan2(-uz, -ux);
  let vx = 0,
    vz = 0;
  let over = false;
  if (h.kind === "push") {
    const strong = me.technique === trio[2].id;
    const ox = o.pos.x - d.center.x,
      oz = o.pos.z - d.center.z,
      out = hyp(ox, oz);
    // conduz para a beirada mais perto de onde o rival já está
    const ax = ux * 0.6 + (out > 0.1 ? ox / out : ux) * 0.4,
      az = uz * 0.6 + (out > 0.1 ? oz / out : uz) * 0.4,
      al = hyp(ax, az) || 1,
      v = (strong ? 2 : 1.4) * pace;
    vx = (ax / al) * v;
    vz = (az / al) * v;
    h.progress = clamp(out / DUEL.edge, 0, 1);
    if (h.progress >= 1) {
      // fora da roda: cai feio, mas a briga continua
      hurtBy(s, c, r, t, (strong ? 0.22 : 0.13) * pw, "special", "body");
      g.down = 1.3;
      emit(s, c, { type: "down", team: o.team, player: o.id, pos: { ...o.pos } });
      over = true;
    }
  } else if (h.kind === "clinch") {
    h.progress = clamp(h.t / CLINCH, 0, 1);
    if (Math.floor(h.t / 0.6) > Math.floor(before / 0.6))
      hurtBy(s, c, r, t, 0.07 * pw, "special", c.rng() < 0.5 ? "body" : "face");
    if (h.progress >= 1) over = true;
  } else if (h.kind === "ground") {
    h.progress = clamp(h.t / GROUND, 0, 1);
    if (Math.floor(h.t / 0.8) > Math.floor(before / 0.8))
      hurtBy(s, c, r, t, 0.035 * pw, "quick", pickZone(c.rng, p.def.fight, "quick"));
    // jiu-jitsu no chão: com o especial cheio, passa para o mata-leão
    if (
      trio[2].hold === "choke" &&
      me.special >= 1 &&
      (cmds[t].duel === "special" || f.want?.move === "special" || (!me.human && h.t > 0.5))
    ) {
      me.special = 0;
      f.want = null;
      h.kind = "choke";
      h.t = 0;
      h.progress = 0;
      h.escape *= 0.5;
    } else if (h.progress >= 1) {
      over = true;
      g.down = 0.4;
    }
  } else {
    h.progress +=
      ((DT * pace) / CHOKE) *
      (1 + 0.6 * (1 - o.health)) *
      clamp(1 + fightGap(p, o) / 60, 0.7, 1.4) *
      (1 + fatigue(r) * 0.3);
    if (h.progress >= 1) {
      h.progress = 1;
      c.lastZone[o.id] = "body";
      g.taken += 0.2;
      o.health = 0;
      return true;
    }
  }
  p.vel.x = vx + ux * pull * 0.5;
  p.vel.z = vz + uz * pull * 0.5;
  o.vel.x = vx - ux * pull * 0.5;
  o.vel.z = vz - uz * pull * 0.5;
  const low = h.kind === "ground" || h.kind === "choke" ? "down" : "grabbed";
  if (o.action !== low) setAction(o, low, 0);
  const act = me.move === "special" ? "special" : "heavy";
  if (p.action !== act) setAction(p, act, 0);
  if (h.escape >= 1 && !over && o.health > 0) {
    // soltou-se: quem agarrava fica aberto
    over = true;
    f.stun = 0.35;
    f.expose = 0.5;
    o.xpFight += 2;
  }
  if (over || o.health <= 0) {
    d.hold = null;
    me.move = null;
    me.technique = null;
    g.noHold = 2.5;
  }
  return false;
}

/** Um passo da luta. true = alguém apagou no estrangulamento. */
function stepFight(s: MatchState, c: Ctx, r: DuelRun, inputs: Inputs): boolean {
  const d = r.d;
  const cmds: DuelCmd[] = [];
  for (const t of [0, 1] as const) {
    const i = inputs[t],
      f = r.f[t];
    if (d.sides[t].human) cmds.push(i ? humanDuel(f, i, d.t) : { moveX: 0, moveZ: 0 });
    else {
      const keep = s.duel;
      s.duel = d; // a IA lê o duelo pelo estado, também no canto do lance
      const k = decideDuel(s, t, c.mem);
      s.duel = keep;
      if (isAttack(k.move)) f.want = { move: k.move, until: d.t + 0.2, born: d.t };
      cmds.push({
        moveX: k.moveX || 0,
        moveZ: k.moveZ || 0,
        duel: isAttack(k.move) ? undefined : (k.move ?? undefined),
        cancel: k.move === "block" || k.move === "flee",
        tug: isAttack(k.move),
      });
    }
    f.stun = Math.max(0, f.stun - DT);
    f.down = Math.max(0, f.down - DT);
    f.slow = Math.max(0, f.slow - DT);
    f.expose = Math.max(0, f.expose - DT);
    f.blind = Math.max(0, f.blind - DT);
    f.noHold = Math.max(0, f.noHold - DT);
    d.sides[t].blind = f.blind;
  }
  // cansaço extremo: ninguém fica de pé para sempre
  const k = r.side ? TIRED.side : TIRED.main;
  if (d.t > k.drain)
    for (const t of [0, 1] as const) {
      const p = s.players[d.sides[t].player],
        loss = DT * k.loss * toughness(p);
      p.health = Math.max(0, p.health - loss);
      r.f[t].taken += loss;
    }
  if (d.hold) return stepHold(s, c, r, cmds);
  const rest = Math.max(0.45, 1 - fatigue(r) * 0.35);
  for (const t of [0, 1] as const) {
    const me = d.sides[t],
      f = r.f[t],
      p = s.players[me.player],
      o = s.players[d.sides[other(t)].player],
      w = cmds[t],
      l0 = distXZ(p.pos, o.pos);
    const free = f.stun <= 0 && f.down <= 0;
    if (!free && !isAttack(me.move)) me.move = null;
    // defender ou fugir apertado no preparo cancela o golpe
    if (isAttack(me.move) && !f.fired && w.cancel && free) {
      me.wind = Math.min(1, me.wind + techniqueOf(p.def.fight, me.move).cost * 0.5);
      if (me.move === "special") me.special = 0.8;
      me.move = null;
    }
    let chase = false;
    if (f.want && isAttack(f.want.move) && l0 > duelReach(p.def.fight, f.want.move) - 0.08) {
      // fora do alcance: dá o passo sozinho e bate quando chegar
      if (d.t - f.want.born < 1.1) {
        f.want.until = d.t + 0.2;
        chase = true;
      }
    }
    if (f.want && f.want.until < d.t) f.want = null;
    if (isAttack(me.move)) {
      const te = techniqueOf(p.def.fight, me.move);
      if (me.move === "heavy" && !f.fired && me.moveTime >= te.windup && w.hold && f.charge < HOLD)
        f.charge += DT; // segura: mais dano, mais tempo aberto
      else me.moveTime += DT;
      if (me.moveTime >= te.dur) me.move = null;
    } else if (free) {
      const go = f.want && !chase && isAttack(f.want.move) ? f.want.move : null;
      if (
        go &&
        me.wind >= techniqueOf(p.def.fight, go).cost &&
        (go !== "special" || me.special >= 1)
      ) {
        const te = techniqueOf(p.def.fight, go);
        me.move = go;
        me.technique = te.id;
        me.moveTime = 0;
        me.wind -= te.cost;
        if (go === "special") me.special = 0;
        f.fired = false;
        f.charge = 0;
        f.want = null;
        setAction(p, go === "quick" ? "strike" : go, 0);
      } else if (w.duel === "block" || w.duel === "flee") {
        if (me.move !== w.duel) me.moveTime = 0;
        me.move = w.duel;
        me.moveTime += DT;
      } else me.move = null;
    }
    if (!isAttack(me.move)) me.technique = null;
    if (me.move === "flee" && free) me.flee = Math.min(1, me.flee + DT / DUEL.flee);
    else me.flee = Math.max(0, me.flee - DT * 1.2);
    if (!isAttack(me.move)) {
      const gain = me.move === "block" ? 0.12 : me.move === "flee" ? 0 : 0.24;
      me.wind = Math.min(1, me.wind + DT * gain * rest * (f.slow > 0 ? 0.6 : 1) * breathOf(p));
    }
    // deslocamento: sempre de frente um para o outro
    const dx = o.pos.x - p.pos.x,
      dz = o.pos.z - p.pos.z,
      l = hyp(dx, dz) || 1;
    if (free) {
      const n = Math.max(1, hyp(w.moveX, w.moveZ)),
        still = me.human && hyp(w.moveX, w.moveZ) < 0.2;
      const v = me.move === "block" ? 1 : me.move === "flee" ? 1.6 : isAttack(me.move) ? 0.5 : 2.6;
      const q = (v * paceOf(p) * (f.slow > 0 ? 0.6 : 1)) / n;
      // passo automático: no golpe, ao perseguir e, parado, até a distância de luta
      const step =
        isAttack(me.move) && !f.fired && l > 1
          ? 2.8
          : chase
            ? 3 * paceOf(p)
            : still && !me.move && l > 1.5
              ? 1.5
              : 0;
      const mx = chase ? w.moveX * 0.3 : w.moveX,
        mz = chase ? w.moveZ * 0.3 : w.moveZ;
      p.vel.x += clamp(mx * q + (dx / l) * step - p.vel.x, -16 * DT, 16 * DT);
      p.vel.z += clamp(mz * q + (dz / l) * step - p.vel.z, -16 * DT, 16 * DT);
      p.facing = Math.atan2(dz, dx);
    } else {
      p.vel.x *= 0.9;
      p.vel.z *= 0.9;
    }
    const act =
      f.down > 0
        ? "down"
        : f.stun > 0
          ? "hit"
          : isAttack(me.move)
            ? null
            : me.move === "block" || me.move === "flee"
              ? me.move
              : "stance";
    if (act && p.action !== act) setAction(p, act, 0);
  }
  // impactos depois de os dois se mexerem: a ordem dos times não dá vantagem
  const fire: TeamId[] = [];
  for (const t of [0, 1] as const) {
    const m = d.sides[t].move,
      f = r.f[t];
    if (!isAttack(m) || f.fired) continue;
    if (d.sides[t].moveTime < techniqueOf(s.players[d.sides[t].player].def.fight, m).windup)
      continue;
    if (m === "heavy" && cmds[t].hold && f.charge < HOLD) continue;
    fire.push(t);
  }
  if (fire.length === 2 && c.rng() < 0.5) fire.reverse();
  for (const t of fire) {
    if (!isAttack(d.sides[t].move) || d.hold) continue; // interrompido neste instante
    r.f[t].fired = true;
    impact(s, c, r, t);
  }
  return false;
}

function finish(
  s: MatchState,
  c: Ctx,
  r: DuelRun,
  ending: "ko" | "flee" | "submission",
  winner: TeamId,
): void {
  const d = r.d;
  d.stage = "outro";
  d.ending = ending;
  d.winner = winner;
  d.hold = null;
  r.stageT = 0;
  for (const t of [0, 1] as const) {
    const p = s.players[d.sides[t].player];
    d.sides[t].move = null;
    d.sides[t].technique = null;
    if (winner === t) {
      s.stats[t].duelsWon++;
      p.xpFight += ending === "flee" ? 8 : 15;
      p.stamina = Math.min(1, p.stamina + 0.35);
      cheer(p, ending === "flee" ? 0.25 : 0.4);
      wonFight(s, c, t, ending !== "flee");
      if (ending !== "flee") mark(s, p);
      setAction(p, "celebrate", 0);
    } else if (ending === "flee") {
      p.xpFight += 1;
      cheer(p, -0.5);
      drainFury(s, t);
      setAction(p, "flee", 0);
      emit(s, c, {
        type: "flee",
        team: t,
        player: p.id,
        target: d.sides[other(t)].player,
        pos: { ...p.pos },
      });
    } else {
      cheer(p, -0.3);
      // nocaute no duelo pode lesionar: pesa o dano levado e a resistência
      const taken = Math.min(1.2, r.f[t].taken);
      const risk = clamp(0.2 + taken * 0.45 - p.def.fightAttrs.resistencia / 500, 0.08, 0.75);
      let inj: InjurySeverity | null = null;
      if (c.rng() < risk * (r.side ? 0.45 : 1)) {
        const k = c.rng() + taken * 0.15;
        inj = k > 0.98 ? "grave" : k > 0.62 ? "moderada" : "leve";
      }
      // apanhou de alguém muito superior: sempre sai de maca
      const by = s.players[d.sides[other(t)].player];
      if (fightGap(by, p) >= SUPERIOR_GAP) inj = "grave";
      fighting.delete(p);
      knockOut(s, c, p, other(t), inj);
    }
  }
  const [a, b] = d.sides;
  delete s.anger[a.player * 22 + b.player];
  delete s.anger[b.player * 22 + a.player];
  emit(s, c, {
    type: "duelEnd",
    team: winner,
    player: d.sides[winner].player,
    target: d.sides[other(winner)].player,
    pos: { ...d.center },
  });
  if (!r.side) r.receiver = receiver(s, c, r);
}

/** quem sai com a bola: o vencedor ou o companheiro mais perto; no tempo, quem a tinha. */
function receiver(s: MatchState, c: Ctx, r: DuelRun): number | null {
  const w = r.d.winner,
    b = s.ball,
    holder = r.carrier !== null && !gone(s.players[r.carrier]) ? s.players[r.carrier] : null;
  if (holder && (w === null || holder.team === w)) return holder.id;
  const team = w ?? c.poss;
  if (team === null) return null;
  if (w !== null) {
    const p = s.players[r.d.sides[w].player];
    if (p.index !== 0 && distXZ(p.pos, b.pos) < 9) return p.id;
  }
  let best: number | null = null,
    bd = Infinity;
  for (const p of s.players) {
    if (p.team !== team || p.index === 0 || gone(p)) continue;
    const k = distXZ(p.pos, b.pos);
    if (k < bd) {
      bd = k;
      best = p.id;
    }
  }
  return best;
}

/** avança intro/luta/desfecho; true = acabou de vez. */
function advance(s: MatchState, c: Ctx, r: DuelRun, inputs: Inputs): boolean {
  const d = r.d,
    a = s.players[d.sides[0].player],
    b = s.players[d.sides[1].player];
  r.stageT += DT;
  if (d.stage === "intro") {
    // aproximam-se andando até a distância de luta
    const dx = b.pos.x - a.pos.x,
      dz = b.pos.z - a.pos.z,
      l = hyp(dx, dz) || 1,
      mx = clamp(((a.pos.x + b.pos.x) / 2 - d.center.x) * 1.5, -2, 2),
      mz = clamp(((a.pos.z + b.pos.z) / 2 - d.center.z) * 1.5, -2, 2),
      v = clamp((l - 1.5) * 2, -2, 3.5);
    a.vel = { x: (dx / l) * v - mx, y: 0, z: (dz / l) * v - mz };
    b.vel = { x: (-dx / l) * v - mx, y: 0, z: (-dz / l) * v - mz };
    a.facing = Math.atan2(dz, dx);
    b.facing = Math.atan2(-dz, -dx);
    if (r.stageT >= (r.side ? 0.4 : DUEL.intro)) {
      d.stage = "fight";
      r.stageT = 0;
    }
    return false;
  }
  if (d.stage === "fight") {
    d.t += DT;
    const slept = stepFight(s, c, r, inputs);
    const ko: [boolean, boolean] = [a.health <= 0, b.health <= 0];
    if (ko[0] && ko[1]) {
      // nocaute duplo: quem levou menos fica de pé
      const gap = r.f[0].taken - r.f[1].taken,
        up = gap === 0 ? (c.rng() < 0.5 ? 0 : 1) : gap < 0 ? 0 : 1;
      s.players[d.sides[up].player].health = 0.02;
      finish(s, c, r, "ko", up);
    } else if (ko[0] || ko[1]) finish(s, c, r, slept ? "submission" : "ko", ko[0] ? 1 : 0);
    else if (d.sides[0].flee >= 1 || d.sides[1].flee >= 1)
      finish(
        s,
        c,
        r,
        "flee",
        // fugiram juntos: sorteio, sem lado favorecido
        d.sides[0].flee >= 1 && (d.sides[1].flee < 1 || c.rng() < 0.5) ? 1 : 0,
      );
    for (const p of [a, b]) {
      // roda: ninguém sai do espaço da luta
      const dx = p.pos.x - d.center.x,
        dz = p.pos.z - d.center.z;
      if (hyp(dx, dz) > 3.4 && dx * p.vel.x + dz * p.vel.z > 0) p.vel.x = p.vel.z = 0;
    }
    return false;
  }
  for (const t of [0, 1] as const) {
    const p = s.players[d.sides[t].player];
    if (p.outTime > 0) continue;
    if (d.ending === "flee" && d.winner !== t && r.stageT < 1.6) {
      // quem fugiu se afasta correndo
      const dx = p.pos.x - d.center.x,
        dz = p.pos.z - d.center.z,
        l = hyp(dx, dz) || 1;
      p.vel.x += clamp((dx / l) * 5 - p.vel.x, -10 * DT, 10 * DT);
      p.vel.z += clamp((dz / l) * 5 - p.vel.z, -10 * DT, 10 * DT);
      p.facing = Math.atan2(p.vel.z, p.vel.x);
    } else {
      p.vel.x *= 0.9;
      p.vel.z *= 0.9;
    }
  }
  return r.stageT >= (r.side ? 0.4 : DUEL.outro);
}

function release(s: MatchState, r: DuelRun): void {
  for (const t of [0, 1] as const) {
    const p = s.players[r.d.sides[t].player];
    fighting.delete(p);
    p.strikeCooldown = Math.max(p.strikeCooldown, 1.5);
    if (p.outTime === 0 && !p.sentOff) setAction(p, "idle", 0);
  }
}

/** Duelo no canto do lance: o futebol segue. */
export function stepSide(s: MatchState, c: Ctx): void {
  const r = c.side;
  if (!r) return;
  if (s.phase === "fullTime") return; // acabou a partida
  if (advance(s, c, r, [null, null])) {
    release(s, r);
    c.side = null;
  }
}

/** Fase "duel": jogo parado, os outros abrem a roda andando. */
export function stepDuelPhase(s: MatchState, c: Ctx, inputs: Inputs): void {
  const r = c.duel!,
    d = r.d,
    b = s.ball;
  const done = advance(s, c, r, inputs);
  for (const p of s.players) {
    if (p.sentOff) continue;
    p.actionTime += DT;
    if (p.outTime > 0) {
      stepOut(s, p);
      continue;
    }
    if (p.id === d.sides[0].player || p.id === d.sides[1].player) continue;
    if (p.actionDur > 0 && p.actionTime >= p.actionDur) setAction(p, "idle", 0);
    const dx = p.pos.x - d.center.x,
      dz = p.pos.z - d.center.z,
      l = hyp(dx, dz) || 0.1,
      k = d.stage !== "outro" && l < DUEL.ring ? clamp((DUEL.ring - l) * 0.9, 0.35, 1) : 0;
    movePlayer(s, c, p, { moveX: (dx / l) * k, moveZ: (dz / l) * k, sprint: false });
    if (p.actionDur === 0) {
      if (!k) p.facing = Math.atan2(-dz, -dx);
      const a = hyp(p.vel.x, p.vel.z) > 0.4 ? "run" : "idle";
      if (a !== p.action) setAction(p, a, 0);
    }
  }
  integratePlayers(s);
  // bola: morre onde está; no desfecho rola até quem fica com ela
  if (d.stage === "outro" && r.receiver !== null) {
    const p = s.players[r.receiver],
      tx = p.pos.x + Math.cos(p.facing) * 0.55 - b.pos.x,
      tz = p.pos.z + Math.sin(p.facing) * 0.55 - b.pos.z,
      l = hyp(tx, tz),
      v = clamp(l * 3, 0, lerp(8, 16, clamp(l / 25, 0, 1)));
    b.vel.x = l > 0.02 ? (tx / l) * v : 0;
    b.vel.z = l > 0.02 ? (tz / l) * v : 0;
  } else {
    b.vel.x *= 0.93;
    b.vel.z *= 0.93;
  }
  // para antes de sair: o jogo estava interrompido
  if (Math.abs(b.pos.x) > PITCH.halfLength - 0.3) b.vel.x = -Math.sign(b.pos.x) * 1.5;
  if (Math.abs(b.pos.z) > PITCH.halfWidth - 0.3) b.vel.z = -Math.sign(b.pos.z) * 1.5;
  stepBall(b, DT, {});
  if (!done) return;
  const near = r.receiver !== null && distXZ(s.players[r.receiver].pos, b.pos) < 1.3;
  if (r.receiver !== null && !near && r.stageT < DUEL.outro + 1.5) return;
  release(s, r);
  c.duel = null;
  s.duel = null;
  s.phase = "play";
  s.phaseTime = 0;
  c.noTouch = null;
  c.kicker = null;
  if (r.receiver === null) return;
  const p = s.players[r.receiver];
  p.touchCooldown = 0;
  if (near) gainBall(s, c, p, false);
  for (const o of s.players)
    if (o.team !== p.team) {
      o.touchCooldown = Math.max(o.touchCooldown, 0.7);
      o.strikeCooldown = Math.max(o.strikeCooldown, 1);
    }
}
