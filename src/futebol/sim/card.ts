// Cena do cartão: jogo parado, o juiz chega, mostra (ou dá a bronca), o jogador reage; depois do cartão dá
// para brigar com o juiz, e isso custa expulsão e gancho. Só com IA em campo a cena dura um instante.
import { wantsRefFight } from "./ai.ts";
import { stepBall } from "./ball.ts";
import { DT } from "./constants.ts";
import { emit, setAction } from "./ctx.ts";
import type { Ctx } from "./ctx.ts";
import { stepOut } from "./fight.ts";
import { integratePlayers, movePlayer } from "./players.ts";
import { canExpel, sendOff, showRed } from "./referee.ts";
import type { CardScene, HumanInput, MatchState, StrikeLevel } from "./types.ts";
import { clamp, gone, hyp } from "./util.ts";

export const CARD = {
  arrive: 2.2,
  /** começa a cena no máximo a esta distância */ far: 14,
  show: 1.3,
  react: 1,
  /** tempo para escolher; sem resposta, aceita */ choice: 4,
  brawl: 3.2,
  leave: 0.9,
  /** apertar antes disto não pula a cena sem querer */ skip: 0.35,
  /** só IA */ quick: 0.3,
  games: { rush: 4, hit: 5 },
} as const;

/** traz o juiz para no máximo `max` metros do jogador, na mesma direção. */
function nearer(s: MatchState, id: number, max: number): void {
  const r = s.referee!.pos,
    p = s.players[id].pos,
    d = hyp(r.x - p.x, r.z - p.z);
  if (d <= max) return;
  r.x = p.x + ((r.x - p.x) / d) * max;
  r.z = p.z + ((r.z - p.z) / d) * max;
}

/** Para o jogo e abre a cena. A cobrança já marcada recomeça no fim. */
export function openCard(
  s: MatchState,
  c: Ctx,
  player: number,
  card: CardScene["card"],
  second: boolean,
  level: StrikeLevel,
): void {
  const p = s.players[player];
  nearer(s, player, CARD.far); // muito longe não chegaria a tempo; a câmera já está no jogador
  c.cardBack = s.phase;
  c.cardLevel = level;
  c.cardHitAt = 0;
  s.phase = "card";
  s.phaseTime = 0;
  s.challenge = null;
  s.card = { player, card, second, stage: "arrive", t: 0, human: s.config.human[p.team], hits: 0 };
}

const go = (k: CardScene, stage: CardScene["stage"]) => {
  k.stage = stage;
  k.t = 0;
};

export function stepCard(
  s: MatchState,
  c: Ctx,
  inputs: [HumanInput | null, HumanInput | null],
): void {
  const k = s.card!,
    r = s.referee!,
    p = s.players[k.player],
    live = s.config.human[0] || s.config.human[1],
    mine = k.human ? inputs[p.team] : null,
    skip = k.t > CARD.skip && inputs.some((i) => i?.accept);
  k.t += DT;
  const dx = p.pos.x - r.pos.x,
    dz = p.pos.z - r.pos.z,
    d = hyp(dx, dz) || 0.01,
    face = Math.atan2(dz, dx);
  const show = () => {
    nearer(s, k.player, 1.6); // pulou ou acabou o tempo: mostra o cartão de perto
    go(k, "show");
    const by = { level: c.cardLevel, team: p.team, player: p.id, pos: { ...p.pos } };
    if (k.card === "warning") emit(s, c, { type: "refWarn", ...by });
    else {
      if (k.card === "yellow" || k.second) {
        p.yellows++;
        s.stats[p.team].yellows++;
        emit(s, c, { type: "yellow", ...by });
      }
      if (k.card === "red") showRed(s, c, p, c.cardLevel);
    }
  };
  r.vel = { x: 0, y: 0, z: 0 };
  r.facing = face;
  r.look = "watch";
  r.sight = [0, 0];
  let run = 0; // o jogador parte para o juiz
  if (k.stage === "arrive") {
    // vem correndo; de muito longe, aperta o passo
    const v = d > 1.7 ? clamp((d - 1.5) / Math.max(0.15, CARD.arrive - k.t), 3, 12) : 0;
    r.vel = { x: (dx / d) * v, y: 0, z: (dz / d) * v };
    if (d <= 1.7 || k.t >= (live ? CARD.arrive : CARD.quick) || skip) show();
  } else if (k.stage === "show") {
    if (k.t >= (live ? CARD.show : CARD.quick) || skip)
      go(k, k.card === "warning" ? "leave" : "react");
  } else if (k.stage === "react") {
    if (k.t >= (live ? CARD.react : 0.1) || skip) {
      // sem vaga para perder mais um, o vermelho por briga não é oferecido
      const may = k.card === "red" || canExpel(s, p);
      if (k.human && may) go(k, "choice");
      else if (!k.human && may && wantsRefFight(s, p.id)) attack(s, c, k);
      else go(k, "leave");
    }
  } else if (k.stage === "choice") {
    if (mine?.challenge) attack(s, c, k);
    else if ((k.t > CARD.skip && mine?.accept) || k.t >= CARD.choice) go(k, "leave");
  } else if (k.stage === "brawl") {
    run = d > 1.1 ? 1 : 0;
    const wants = k.human ? !!mine?.strike : c.rng() < 0.05;
    if (wants && d < 1.6 && s.t - c.cardHitAt > 0.45) {
      c.cardHitAt = s.t;
      k.hits++;
      setAction(p, "strike", 0.4);
      r.pos.x += (-dx / d) * 0.25;
      r.pos.z += (-dz / d) * 0.25;
      emit(s, c, { type: "refAttack", team: p.team, player: p.id, power: 1, pos: { ...r.pos } });
    }
    if (k.t >= (live ? CARD.brawl : 1.2)) {
      // a segurança separa
      p.suspension = k.hits > 0 ? CARD.games.hit : CARD.games.rush;
      emit(s, c, {
        type: "suspension",
        team: p.team,
        player: p.id,
        power: p.suspension / 5,
        pos: { ...p.pos },
      });
      if (k.card !== "red") {
        k.card = "red";
        showRed(s, c, p, c.cardLevel);
      }
      go(k, "leave");
    }
  }
  r.pos.x += r.vel.x * DT;
  r.pos.z += r.vel.z * DT;

  for (const o of s.players) {
    if (o.sentOff) continue;
    o.actionTime += DT;
    if (o.outTime > 0) {
      stepOut(s, o);
      continue;
    }
    if (gone(o)) continue;
    if (o.actionDur > 0 && o.actionTime >= o.actionDur)
      setAction(o, o.action === "down" ? "getup" : "idle", o.action === "down" ? 0.45 : 0);
    const me = o.id === p.id,
      m = me ? run : 0;
    movePlayer(s, c, o, { moveX: (-dx / d) * m, moveZ: (-dz / d) * m, sprint: false });
    if (me && !m && k.stage !== "leave") o.facing = Math.atan2(-dz, -dx);
    if (o.actionDur === 0) {
      const a = hyp(o.vel.x, o.vel.z) > 0.4 ? "run" : "idle";
      if (a !== o.action) setAction(o, a, 0);
    }
  }
  integratePlayers(s);
  s.ball.vel.x *= 0.93;
  s.ball.vel.z *= 0.93;
  stepBall(s.ball, DT, {});

  if (k.stage === "leave" && k.t >= (live ? CARD.leave : 0.1)) {
    if (k.card === "red") sendOff(s, c, p, c.cardLevel);
    s.card = null;
    s.phase = c.cardBack;
    s.phaseTime = 0;
    c.placed = false;
  }
}

function attack(s: MatchState, c: Ctx, k: CardScene): void {
  const p = s.players[k.player];
  go(k, "brawl");
  emit(s, c, { type: "refAttack", team: p.team, player: p.id, power: 0.4, pos: { ...p.pos } });
}
