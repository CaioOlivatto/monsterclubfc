// Decisão com a bola: compara chutar, passar, enfiar, lançar, cruzar, driblar, conduzir, proteger e afastar.
import type { KickCommand, KickType, MatchState, PlayerCommand, PlayerState } from "./types.ts";
import { GOAL } from "./constants.ts";
import type { AIMemory } from "./ai-team.ts";
import { huntsFire, incoming } from "./ai-duel.ts";
import { FURY, strongFoot } from "./fury.ts";
import { gauss, rand } from "./ai-team.ts";
import {
  gone,
  HL,
  HW,
  clamp,
  hyp,
  isKeeper,
  lerp,
  lossCost,
  nearestOpp,
  passChance,
  pitchValue,
  shotChance,
  topSpeed,
} from "./ai-util.ts";

/** Força 0..1 do comando para cobrir a distância D (calibrada com kick.ts). */
export function powerFor(type: KickType, D: number): number {
  switch (type) {
    case "short":
      return clamp(D / 32, 0.12, 1);
    case "through":
      return 0.6;
    case "long":
      return clamp(D / 55, 0.2, 1);
    case "cross":
      return clamp(D / 40, 0.3, 1);
    default:
      return 0.8;
  }
}

/** Ponto mirado no gol: canto longe do goleiro, com erro de julgamento conforme o nível. */
export function shotCommand(
  s: MatchState,
  m: AIMemory,
  p: PlayerState,
  power: number,
  curve = 0,
): KickCommand {
  const dir = s.attackDir[p.team];
  const lvl = clamp(s.aiLevel[p.team], 0, 1);
  const gk = s.players[p.team === 0 ? 11 : 0];
  const w = GOAL.halfWidth - 0.45;
  const d = hyp(HL * dir - p.pos.x, p.pos.z);
  // sombra do goleiro projetada na linha do gol a partir da bola
  const gx = Math.abs(gk.pos.x - p.pos.x) || 1;
  const shade = clamp(p.pos.z + (gk.pos.z - p.pos.z) * (Math.abs(HL * dir - p.pos.x) / gx), -4, 4);
  let z = shade > 0 ? -w : w;
  if (Math.abs(shade) < 0.5) z = rand(m) < 0.5 ? -w : w;
  if (rand(m) > 0.55 + 0.45 * lvl) z *= rand(m) * 0.8 - 0.2;
  z += gauss(m) * lerp(2.1, 0.46, lvl);
  const y =
    d < 9 ? 0.3 + rand(m) * 0.5 : rand(m) < 0.55 ? 0.4 + rand(m) * 0.4 : 1.3 + rand(m) * 0.7;
  return {
    type: "shot",
    dirX: HL * dir - p.pos.x,
    dirZ: z - p.pos.z,
    power: clamp(power, 0.3, 1),
    curve,
    aim: { z: clamp(z, -4.6, 4.6), y },
  };
}

const DIRS = 12;

interface Carry {
  x: number;
  z: number;
  u: number;
  space: number;
  score: number;
}
/** Melhor direção para conduzir. */
function carry(s: MatchState, m: AIMemory, p: PlayerState): Carry {
  const dir = s.attackDir[p.team];
  const o0 = p.team === 0 ? 11 : 0;
  const P = m.p[p.id];
  const best: Carry = { x: dir, z: 0, u: 0, space: 0, score: -9 };
  const mine = topSpeed(p) * 0.82;
  for (let k = 0; k < DIRS; k++) {
    const a = (k / DIRS) * Math.PI * 2;
    const x = Math.cos(a),
      z = Math.sin(a);
    const ex = p.pos.x + x * 6,
      ez = p.pos.z + z * 6;
    if (Math.abs(ez) > HW - 1 || Math.abs(ex) > HL - 1) continue;
    let space = 12;
    for (let j = o0; j < o0 + 11; j++) {
      const o = s.players[j];
      if (gone(o)) continue;
      const rx = o.pos.x + o.vel.x * 0.25 - p.pos.x,
        rz = o.pos.z + o.vel.z * 0.25 - p.pos.z;
      const along = rx * x + rz * z;
      const d = hyp(rx, rz);
      if (along < -1.5 || d > 14) continue;
      const lat = Math.abs(rx * z - rz * x);
      // distância livre até ele fechar o caminho
      const free =
        along <= 0.5 ? d + 1 : Math.max(0, along - 0.5) * (mine / (mine + 4)) + lat * 0.9;
      if (free < space) space = free;
    }
    const u = ex * dir,
      v = ez * dir;
    let sc = pitchValue(u, v) * 1.6 + space * 0.0075 + x * dir * 0.022;
    if (space < 2) sc -= (2 - space) * 0.03;
    sc += (x * P.mvx + z * P.mvz) * 0.012; // sem zigue-zague
    sc += (x * Math.cos(p.facing) + z * Math.sin(p.facing)) * 0.006;
    if (Math.abs(v) > HW - 5) sc -= 0.01;
    if (sc > best.score) {
      best.x = x;
      best.z = z;
      best.space = space;
      best.score = sc;
      best.u = u;
    }
  }
  return best;
}

const move = (P: {
  mvx: number;
  mvz: number;
  sprint: boolean;
  shield: boolean;
}): PlayerCommand => ({ moveX: P.mvx, moveZ: P.mvz, sprint: P.sprint, shield: P.shield });

export function withBall(s: MatchState, m: AIMemory, p: PlayerState): PlayerCommand {
  const P = m.p[p.id];
  const team = p.team,
    dir = s.attackDir[team];
  const lvl = clamp(s.aiLevel[team], 0, 1);
  const at = p.def.attrs;
  const press = nearestOpp(s, team, p.pos.x, p.pos.z);

  if (P.ownSince !== m.ownerSince) {
    // acabou de dominar
    P.ownSince = m.ownerSince;
    P.mvx = 0;
    P.mvz = 0;
    P.decideAt = s.t + lerp(0.5, 0.16, lvl) * (press < 2.5 ? 0.7 : 1) + rand(m) * 0.15;
    const c = carry(s, m, p);
    P.mvx = c.x * 0.75;
    P.mvz = c.z * 0.75;
    P.sprint = false;
    P.shield = press < 1.6;
    return move(P);
  }
  // golpe vindo: sai de lado, ou antecipa a decisão para soltar o passe
  const foe = incoming(s, p);
  if (foe && s.t > P.dodgeAt) {
    P.dodgeAt = s.t + 0.5;
    const ex = p.pos.x - foe.pos.x,
      ez = p.pos.z - foe.pos.z,
      e = hyp(ex, ez) || 1;
    P.mvx = ex / e;
    P.mvz = ez / e;
    P.sprint = true;
    P.shield = false;
    P.decideAt = Math.min(P.decideAt, s.t + 0.08);
  }
  if (s.t < P.decideAt) return move(P);
  P.decideAt = s.t + lerp(0.42, 0.16, lvl) + rand(m) * 0.08;

  const u = p.pos.x * dir,
    v = p.pos.z * dir;
  const style = s.config.teams[team].style;
  const held = s.t - P.ownSince;
  const late = s.half === 2 && s.clock > 4800 && s.score[team] < s.score[team === 0 ? 1 : 0];
  const vert = clamp(style.verticalidade + (late ? 0.3 : 0), 0, 1);
  const noise = lerp(0.016, 0.003, lvl);
  const patience = clamp((s.t - m.possSince - 3) / 9, 0, 1); // posse longa e estéril pede verticalidade
  const push = lerp(0.032, 0.072, vert) * (1 + patience);

  let bestU = -9;
  let act: "carry" | "kick" | "skill" = "carry";
  let kick: KickCommand | null = null;
  let to = -1;

  // ---- conduzir
  const c = carry(s, m, p);
  const keep = clamp(
    (1 / (1 + Math.exp(-(c.space - 2.4) * 1.1))) * lerp(0.86, 1, at.drible / 99),
    0,
    0.96,
  );
  const here = lossCost(u, v);
  let inBox = 0;
  if (u > 22)
    for (let i = team * 11 + 1; i < team * 11 + 11; i++)
      if (i !== p.id && s.players[i].pos.x * dir > HL - 17 && Math.abs(s.players[i].pos.z) < 14)
        inBox++;
  const cv = p.pos.z + c.z * 6;
  bestU =
    keep *
      (pitchValue(c.u, cv * dir) +
        clamp((c.u - u) / 30, -0.2, 0.2) * push * clamp(c.space / 5, 0.5, 1.8) +
        0.008) -
    (1 - keep) * here -
    Math.max(0, held - 1.2) * 0.007;
  // na ponta, com espaço, espera a área encher ou busca a linha de fundo
  if (Math.abs(v) > 12 && u > 20 && c.space > 2.5 && (inBox < 2 || u < 36) && held < 4)
    bestU += 0.11;

  // ---- chutar
  const d = hyp(HL - u, v);
  // barra cheia: quem chuta forte leva a bola até a distância do chute de fogo; os outros procuram um deles
  const hunt = huntsFire(s, team),
    mine = hunt && strongFoot(s, p);
  if (mine && u > -5 && c.u > u) bestU += 0.05;
  if (d < 33 && u < HL - 0.8) {
    let block = 1,
      gkOff = 1;
    const o0 = team === 0 ? 11 : 0;
    const gx = HL * dir - p.pos.x,
      gz = -p.pos.z;
    for (let j = o0; j < o0 + 11; j++) {
      const o = s.players[j];
      if (gone(o)) continue;
      const rx = o.pos.x - p.pos.x,
        rz = o.pos.z - p.pos.z;
      const k = (rx * gx + rz * gz) / (d * d);
      if (k < 0.02 || k > 1) continue;
      const lat = Math.abs(rx * gz - rz * gx) / d;
      if (isKeeper(j)) {
        if (lat > 1.8 + 2.5 * k || k < 0.4) gkOff = 1.5;
        continue;
      }
      const halfCone = 0.5 + GOAL.halfWidth * k * 0.75;
      if (lat < halfCone) block *= lerp(0.45, 0.72, clamp(k * 1.4, 0, 1));
    }
    const xg = shotChance(u, v) * lerp(0.6, 1.2, at.chute / 99) * block * gkOff;
    // perto do gol sem ângulo para melhorar, o chute ganha
    let us = Math.min(xg, 0.9) * 1.5 + 0.018 + gauss(m) * noise * 1.6;
    if (d > 24) us -= 0.02;
    if (hunt && d > 12) us -= 0.06; // guarda para o chute de fogo
    if (us > bestU && xg > 0.024) {
      bestU = us;
      act = "kick";
      to = -1;
      const power = clamp(0.5 + d / 55 + (rand(m) - 0.5) * 0.12, 0.45, 0.86);
      const curve = d > 14 && at.chute > 65 ? -Math.sign(v || 1) * dir * 0.3 : 0;
      kick = shotCommand(s, m, p, power, curve);
    }
  }

  // ---- passar
  const line = m.team[team].oppLine;
  const b0 = team === 0 ? 0 : 11;
  const wide = Math.abs(v) > 13 && u > 27;
  const passAttr = lerp(0.82, 1, at.passe / 99);
  for (let i = b0; i < b0 + 11; i++) {
    if (i === p.id) continue;
    const q = s.players[i];
    if (gone(q)) continue;
    const gk = isKeeper(i);
    if (gk && press > 4) continue;
    // visão de jogo: em nível baixo nem sempre enxerga a opção
    if (rand(m) > lerp(0.55, 1, lvl)) continue;
    const qu = q.pos.x * dir;
    const off = qu > line + gauss(m) * lerp(0.7, 0.1, lvl) - 1 && qu > 0;
    if (off) continue;
    const running = q.vel.x * dir > 3.4 && qu > line - 7;
    const D0 = hyp(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
    if (D0 < 4.5 || D0 > 52) continue;
    const back = m.lastPasser === i ? 0.004 : 0;
    const fire =
      hunt && !mine && !gk && hyp(HL - qu, q.pos.z) < FURY.range + 8 && strongFoot(s, q) ? 0.05 : 0;

    const consider = (
      type: KickType,
      x: number,
      z: number,
      mateT: number,
      speed: number,
      lofted: boolean,
      bonus: number,
      mult = 1,
    ): void => {
      if (Math.abs(x) > HL - 1.5 || Math.abs(z) > HW - 1) return;
      const D = hyp(x - p.pos.x, z - p.pos.z);
      let pr = passChance(s, team, p.pos.x, p.pos.z, x, z, speed, lofted, mateT) * passAttr * mult;
      pr *= 1 - D * (lofted ? 0.006 : 0.003);
      const xu = x * dir,
        xv = z * dir;
      const near = nearestOpp(s, team, x, z),
        open = Math.min(near, 8) / 8;
      // cruzamento é disputa aérea: marcado de perto ainda vale a tentativa
      if (type === "cross")
        pr =
          clamp(0.2 + near * 0.1, 0.2, 0.62) *
          passAttr *
          (press < 1.4 ? 0.75 : 1) *
          (Math.abs(HL - xu) < 5 ? 0.7 : 1);
      let val = pitchValue(xu, xv) * (0.8 + 0.4 * open);
      if (xu > 34 && Math.abs(xv) < 12) val += shotChance(xu, xv) * 0.3 * (0.4 + open);
      const prog = clamp((xu - u) / 30, -1, 1);
      // time vertical valoriza progresso; time de posse valoriza segurança
      val += prog * push + 0.006 - patience * 0.002;
      const mu = (u + xu) / 2,
        mv = (v + xv) / 2;
      const cost =
        lossCost(lofted ? xu : mu, lofted ? xv : mv) * lerp(2, 1.2, vert) * (1 - 0.3 * patience);
      const ut = pr * val - (1 - pr) * cost + bonus + fire * pr - back + gauss(m) * noise;
      if (ut > bestU) {
        bestU = ut;
        act = "kick";
        to = i;
        kick = {
          type,
          dirX: x - p.pos.x,
          dirZ: z - p.pos.z,
          power:
            type === "through"
              ? clamp((hyp(x - q.pos.x, z - q.pos.z) - 5) / 10, 0, 1)
              : powerFor(type, D),
          targetId: i,
        };
      }
    };

    const lead = clamp(D0 / 16, 0.2, 1.1);
    const lx = q.pos.x + q.vel.x * lead * 0.8,
      lz = q.pos.z + q.vel.z * lead * 0.8;
    if (D0 < 32)
      consider("short", lx, lz, 0.1, 10 + D0 * 0.1, false, gk ? -0.008 : press < 3 ? 0.004 : 0);
    if (!gk && D0 > 22) consider("long", lx, lz, 0.2, 17, true, -0.006 + vert * 0.004);
    if (!gk && (running || qu > line - 3) && qu > u - 4 && D0 < 34 && qu < HL - 9) {
      const ahead = clamp(6 + (HL - qu) * 0.18, 6, 13);
      const x = q.pos.x + dir * ahead,
        z = q.pos.z + clamp(q.vel.z, -3, 3) * 0.8 - q.pos.z * 0.06;
      const mateT = hyp(x - q.pos.x, z - q.pos.z) / (topSpeed(q) * (running ? 0.98 : 0.78));
      if (lvl > 0.3 || rand(m) < 0.4)
        consider("through", x, z, mateT, 11.5, false, 0.004 * vert, 0.75);
    }
    if (wide && qu > 37 && Math.abs(q.pos.z) < 11) {
      consider("cross", q.pos.x + q.vel.x * 0.4, q.pos.z + q.vel.z * 0.4, 0.3, 17, true, 0.08, 1);
    }
  }

  // ---- afastar: último recurso
  if (u < -20 && press < 2.6 && bestU < -here * 0.35) {
    act = "kick";
    to = -1;
    const sz = Math.abs(p.pos.z) > 6 ? Math.sign(p.pos.z) : rand(m) < 0.5 ? 1 : -1;
    kick = { type: "clear", dirX: dir, dirZ: sz * 0.55, power: 0.85 };
  }

  // ---- apertado perto da própria linha de fundo, de costas para o campo: cede o escanteio
  if (
    u < -30 &&
    Math.abs(v) > 5.5 &&
    press < 3 &&
    (Math.cos(p.facing) * dir < 0.35 || u < -45) &&
    bestU < 0.02
  ) {
    act = "kick";
    to = -1;
    kick = { type: "clear", dirX: -dir, dirZ: Math.sign(p.pos.z) * 0.35, power: 0.25 };
  }

  // ---- drible no mano a mano
  if (act === "carry" && s.t > P.skillAt && press < 2.6 && press > 0.9) {
    const o0 = team === 0 ? 11 : 0;
    let o: PlayerState | null = null,
      od = 9;
    for (let j = o0; j < o0 + 11; j++) {
      const q = s.players[j];
      if (gone(q)) continue;
      const e = hyp(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
      if (e < od) {
        od = e;
        o = q;
      }
    }
    if (
      o &&
      (o.pos.x - p.pos.x) * dir > 0.4 &&
      u > -15 &&
      rand(m) < lerp(0.25, 0.8, at.drible / 99) * lerp(0.6, 1, lvl)
    ) {
      P.skillAt = s.t + 2 + rand(m) * 2;
      const sd = p.pos.z - o.pos.z + o.vel.z * -0.3 >= 0 ? 1 : -1;
      const safe = Math.abs(p.pos.z + sd * 3) < HW - 1 ? sd : -sd;
      const sx = dir * 0.65,
        sz = safe * 0.76;
      P.mvx = sx;
      P.mvz = sz;
      P.sprint = true;
      P.shield = false;
      return { moveX: sx, moveZ: sz, sprint: true, skill: { dirX: sx, dirZ: sz } };
    }
  }

  if (act === "kick" && kick) {
    const k = kick as KickCommand;
    m.pass = to >= 0 ? { to, from: p.id, t: s.t } : null;
    const n = hyp(k.dirX, k.dirZ) || 1;
    P.decideAt = s.t + 0.12; // se a simulação recusar, tenta de novo
    return { moveX: (k.dirX / n) * 0.6, moveZ: (k.dirZ / n) * 0.6, sprint: false, kick: k };
  }

  P.mvx = c.x;
  P.mvz = c.z;
  P.shield = press < 1.7 && c.space < 3;
  P.sprint =
    !P.shield &&
    c.space > 5.5 &&
    c.x * dir > 0.2 &&
    p.stamina > 0.2 &&
    (press > 1.5 || c.space > 8);
  // sem pressão, conduz com calma e atrai a marcação
  if (press > 9 && u < 5 && vert < 0.7) {
    P.mvx *= 0.6;
    P.mvz *= 0.6;
    P.sprint = false;
  }
  return move(P);
}
