// Humano -> PlayerCommand: carga, buffer de primeira, assistência de recepção, marcação e troca.
import { predictPath } from "./ball.ts";
import { GOAL, PITCH } from "./constants.ts";
import { isRestart } from "./ctx.ts";
import type { Ctx, HumanCtl } from "./ctx.ts";
import { CALL_RANGE } from "./fight-styles.ts";
import { fieldStrike, isFallen } from "./fight.ts";
import { intercept, steer } from "./keeper.ts";
import { canReach, isWide, pickTarget } from "./kick.ts";
import { DT } from "./constants.ts";
import type {
  HumanInput,
  KickCommand,
  KickType,
  MatchState,
  PlayerCommand,
  PlayerState,
  TeamId,
} from "./types.ts";
import { gone, clamp, distXZ, hyp, ownGoalX } from "./util.ts";

const HL = PITCH.halfLength;
export const FULL_CHARGE = 0.85; // s segurando = força máxima
export const newHuman = (): HumanCtl => ({
  prev: { pass: false, lob: false, through: false, shoot: false },
  charging: null,
  buffer: null,
  tackle: null,
  switchLock: 0,
  lastPoss: null,
  helper: null,
  autoTackle: 0,
  sent: null,
  strike: 0,
  level: 1,
  fire: 0,
  wait: null,
  hunt: null,
  recent: [],
});

const men = (s: MatchState, t: TeamId) =>
  s.players.filter((p) => p.team === t && !gone(p) && p.index !== 0);

/** quão bom é cada jogador para defender o lance agora (menor = melhor). */
function defScore(s: MatchState, p: PlayerState): number {
  const b = s.ball,
    t = 0.35;
  const bx = b.pos.x + b.vel.x * t,
    bz = b.pos.z + b.vel.z * t;
  const gx = ownGoalX(s, p.team),
    d = hyp(p.pos.x - bx, p.pos.z - bz);
  const goalSide = hyp(p.pos.x - gx, p.pos.z) < hyp(bx - gx, bz);
  return d + (goalSide ? 0 : 3.5) + (p.action === "stumble" || p.action === "slide" ? 5 : 0);
}
function chaser(s: MatchState, t: TeamId): PlayerState | null {
  const path = predictPath(s.ball, 3, 0.1);
  let best: PlayerState | null = null,
    bt = Infinity;
  for (const p of men(s, t)) {
    const k = intercept(s, p, path).t;
    if (k < bt) {
      bt = k;
      best = p;
    }
  }
  return best;
}

/** troca automática (posse/receptor) e manual. */
export function updateSwitch(s: MatchState, c: Ctx, t: TeamId, input: HumanInput): void {
  const h = c.human[t],
    b = s.ball;
  let cur = s.controlled[t];
  if (cur !== null && gone(s.players[cur])) cur = null;
  h.switchLock = Math.max(0, h.switchLock - DT);
  const set = (id: number | null) => {
    if (id !== cur) {
      cur = id;
      h.tackle = null;
    }
  };
  const sp = s.setPiece;
  if (sp && isRestart(s.phase)) {
    if (sp.team === t) set(sp.taker);
    else if (cur === null || cur % 11 === 0 || input.switchPlayer)
      set(bestDef(s, t, input.switchPlayer ? cur : null));
  } else if (b.owner !== null && s.players[b.owner].team === t) set(b.owner);
  else if (s.phase === "play") {
    const ourPass = b.owner === null && c.pass !== null && c.pass.team === t;
    const target = ourPass ? c.pass!.target : null;
    if (input.switchPlayer) {
      set(b.owner === null && !ourPass ? cycle(s, t, cur) : bestDef(s, t, cur));
      h.switchLock = 1.3;
    } else if (target !== null && s.t - c.pass!.t < 0.05) set(target);
    else if (h.switchLock <= 0) {
      if (b.owner === null) {
        if (!ourPass || target === null || s.t - c.pass!.t > 2.2) {
          const k = chaser(s, t);
          if (
            k &&
            (cur === null ||
              cur % 11 === 0 ||
              (cur !== k.id && distXZ(s.players[cur].pos, b.pos) > distXZ(k.pos, b.pos) + 2.5))
          ) {
            set(k.id);
            h.switchLock = 0.6;
          }
        }
      } else {
        const turned = h.lastPoss !== s.players[b.owner].team;
        const k = bestDef(s, t, null);
        if (
          k !== null &&
          (cur === null ||
            cur % 11 === 0 ||
            defScore(s, s.players[k]) + (turned ? 1.5 : 7) < defScore(s, s.players[cur]))
        ) {
          set(k);
          h.switchLock = 0.7;
        }
      }
    }
  }
  if (b.owner !== null) h.lastPoss = s.players[b.owner].team;
  if (cur === null) cur = bestDef(s, t, null);
  s.controlled[t] = cur;
}
function bestDef(s: MatchState, t: TeamId, not: number | null): number | null {
  let best: number | null = null,
    bs = Infinity;
  for (const p of men(s, t)) {
    if (p.id === not) continue;
    const k = defScore(s, p);
    if (k < bs) {
      bs = k;
      best = p.id;
    }
  }
  return best;
}
const cycle = (s: MatchState, t: TeamId, cur: number | null) => bestDef(s, t, cur);

function attackContext(s: MatchState, c: Ctx, p: PlayerState): boolean {
  const b = s.ball;
  if (s.setPiece) return s.setPiece.taker === p.id;
  if (b.owner !== null) return s.players[b.owner].team === p.team;
  if (c.pass && c.pass.team === p.team) return true;
  const d = distXZ(p.pos, b.pos);
  if (d > 7) return false;
  return !s.players.some((o) => o.team !== p.team && !gone(o) && distXZ(o.pos, b.pos) < d - 0.4);
}

function buildKick(
  s: MatchState,
  p: PlayerState,
  type: KickType,
  power: number,
  sx: number,
  sz: number,
): KickCommand {
  const dir = s.attackDir[p.team],
    stick = hyp(sx, sz) > 0.15;
  const dx = stick ? sx : Math.cos(p.facing),
    dz = stick ? sz : Math.sin(p.facing);
  if (type === "shot") {
    const gx = dir * HL,
      d = hyp(gx - p.pos.x, p.pos.z);
    // de costas ou de muito longe vira chutão na direção; senão, o direcional escolhe o canto
    if (!s.setPiece && (dx * dir < -0.6 || d > 48))
      return { type: "clear", dirX: dx, dirZ: dz, power };
    const z = stick
      ? clamp(sz * 1.25, -1, 1) * (GOAL.halfWidth - 0.45)
      : clamp(p.pos.z * -0.12, -1.5, 1.5);
    return {
      type: "shot",
      dirX: gx - p.pos.x,
      dirZ: z - p.pos.z,
      power,
      aim: { z, y: 0.3 + power * power * 1.75 },
      curve: clamp((z - p.pos.z) * 0.03 * dir, -0.35, 0.35),
    };
  }
  if (
    type === "long" &&
    !s.ball.held &&
    s.phase !== "goalKick" &&
    (isWide(s, p) || s.phase === "corner")
  )
    return { type: "cross", dirX: dx, dirZ: dz, power };
  return { type, dirX: dx, dirZ: dz, power };
}

export function humanCommand(s: MatchState, c: Ctx, t: TeamId, i: HumanInput): PlayerCommand {
  const h = c.human[t],
    p = s.players[s.controlled[t]!],
    b = s.ball;
  let mx = Number.isFinite(i.moveX) ? i.moveX : 0,
    mz = Number.isFinite(i.moveZ) ? i.moveZ : 0;
  const l = hyp(mx, mz);
  if (l > 1) {
    mx /= l;
    mz /= l;
  }
  const cmd: PlayerCommand = { moveX: mx, moveZ: mz, sprint: i.sprint };
  const press = {
    pass: i.passDown && !h.prev.pass,
    lob: i.lobDown && !h.prev.lob,
    through: i.throughDown && !h.prev.through,
    shoot: i.shootDown && !h.prev.shoot,
  };
  h.prev = { pass: i.passDown, lob: i.lobDown, through: i.throughDown, shoot: i.shootDown };
  h.helper = null;
  const att = attackContext(s, c, p),
    mine = b.owner === p.id;

  if (att) {
    h.tackle = null;
    const tap: [boolean, boolean, boolean, KickType][] = [
      [press.pass, i.passUp, i.passDown, "short"],
      [press.lob, i.lobUp, i.lobDown, "long"],
      [press.through, i.throughUp, i.throughDown, "through"],
      [press.shoot, i.shootUp, i.shootDown, "shot"],
    ];
    for (const [edge, up, down, type] of tap) {
      if (edge) {
        h.charging = { type, t: 0 };
        h.buffer = null;
      }
      if (h.charging?.type === type) {
        if (down) h.charging.t += DT;
        if (up || (!down && !edge)) {
          h.buffer = {
            type,
            power: clamp(h.charging.t / FULL_CHARGE, 0.08, 1),
            dirX: mx,
            dirZ: mz,
            until: s.t + (s.setPiece ? 9 : 1.1),
          };
          h.charging = null;
        }
      } else if (up && !down && !h.charging && !h.buffer) {
        // aperto e soltura no mesmo quadro
        h.buffer = { type, power: 0.1, dirX: mx, dirZ: mz, until: s.t + (s.setPiece ? 9 : 1.1) };
      }
    }
  } else {
    h.charging = null;
    h.buffer = null;
    if (press.shoot) h.tackle = { kind: "stand", until: s.t + 0.25 };
    if (press.lob) h.tackle = { kind: "slide", until: s.t + 0.1 };
  }
  if (h.buffer && h.buffer.until < s.t) h.buffer = null;

  const ready = s.setPiece
    ? s.setPiece.taker === p.id && s.setPiece.wait <= 0 && mine
    : mine || canReach(s, p);
  if (h.buffer && ready && !c.pending[p.id]) {
    const f = h.buffer,
      stick = hyp(mx, mz) > 0.15; // a direção de agora vale mais que a de quando soltou
    cmd.kick = buildKick(s, p, f.type, f.power, stick ? mx : f.dirX, stick ? mz : f.dirZ);
    h.buffer = null;
  }
  if (i.strike) {
    h.strike = s.t + 0.2;
    h.level = i.strikeLevel ?? 1;
  }
  if (h.strike > s.t && p.strikeCooldown <= 0 && s.phase === "play") {
    cmd.strike = true;
    cmd.strikeLevel = h.level;
    h.strike = 0;
  }
  if (i.skill && mine) cmd.skill = { dirX: mx, dirZ: mz };
  s.charge[t] = h.charging
    ? { type: h.charging.type, value: clamp(h.charging.t / FULL_CHARGE, 0, 1) }
    : null;
  s.passTarget[t] = null;
  if (mine || (att && h.charging)) {
    const ty = h.charging?.type ?? "short";
    if (ty !== "shot")
      s.passTarget[t] = pickTarget(
        s,
        p,
        mx,
        mz,
        ty,
        h.charging ? clamp(h.charging.t / FULL_CHARGE, 0.08, 1) : 0.1,
      );
  } else if (b.owner === null && c.pass?.team === t) s.passTarget[t] = c.pass.target;
  if (s.setPiece) {
    if (s.setPiece.taker === p.id) {
      if (hyp(mx, mz) > 0.15 && mine) p.facing = Math.atan2(mz, mx);
    }
    return cmd;
  }

  if (s.phase === "play" && !mine) {
    if (b.owner === null && (att || i.passDown)) {
      // vai ao encontro da bola sem tirar o comando
      const k = intercept(s, p, predictPath(b, 3, 0.1), 1.4);
      const mineToGet = c.pass?.target === p.id;
      if (mineToGet && h.sent?.by !== c.flight) h.sent = { x: mx, z: mz, by: c.flight };
      // enfiada/lançamento: corre para o ponto do passe, não de volta para a bola
      const aim = mineToGet && distXZ(p.pos, b.pos) > 3.5 ? c.pass!.aim : null;
      const go = aim ? steer(p, aim.x, aim.z, true) : steer(p, k.x, k.z, true),
        stick = hyp(mx, mz);
      // a tecla manda: ajuda só se concorda com ela; mantida desde o passe, apenas segura o passo
      const same = mineToGet && h.sent !== null && hyp(mx - h.sent.x, mz - h.sent.z) < 0.5;
      const gl = hyp(go.moveX, go.moveZ),
        agree = stick > 0 && gl > 0.05 ? (go.moveX * mx + go.moveZ * mz) / (gl * stick) : 0;
      if (stick < 0.15) {
        cmd.moveX = go.moveX;
        cmd.moveZ = go.moveZ;
        cmd.sprint = i.sprint || go.sprint;
      } else if (same) {
        // a tecla ainda é a da mira do passe: vai à bola, mas nunca no sentido contrário dela
        const back = Math.min(0, (go.moveX * mx + go.moveZ * mz) / (stick * stick));
        cmd.moveX = go.moveX - back * mx;
        cmd.moveZ = go.moveZ - back * mz;
        cmd.sprint = go.sprint;
      } else if (agree > 0.6) {
        cmd.moveX = go.moveX * 0.6 + mx * 0.4;
        cmd.moveZ = go.moveZ * 0.6 + mz * 0.4;
        cmd.sprint = i.sprint || (mineToGet && c.pass?.type === "through");
      }
    } else if (b.owner !== null && !att) {
      const o = s.players[b.owner];
      if (i.passDown) {
        // pressiona: cola no portador e dá o bote quando a bola abre
        const gx = ownGoalX(s, t),
          d = distXZ(p.pos, b.pos),
          ga = Math.atan2(-o.pos.z, gx - o.pos.x),
          gap = d > 3 ? 0.9 : 0.1;
        const la = clamp(d / 8, 0, 0.6);
        const go = steer(
          p,
          b.pos.x + o.vel.x * la + Math.cos(ga) * gap,
          b.pos.z + o.vel.z * la + Math.sin(ga) * gap,
          true,
        );
        const w = hyp(mx, mz) < 0.15 ? 1 : 0.75;
        cmd.moveX = go.moveX * w + mx * (1 - w);
        cmd.moveZ = go.moveZ * w + mz * (1 - w);
        cmd.sprint = i.sprint || d > 4;
        h.autoTackle -= DT;
        if (d < 1.05 && h.autoTackle <= 0 && !b.held) {
          cmd.tackle = "stand";
          h.autoTackle = 1.3;
        }
      }
      if (i.throughDown) {
        let best: PlayerState | null = null,
          bs = Infinity;
        for (const q of men(s, t)) {
          if (q.id === p.id) continue;
          const k = defScore(s, q);
          if (k < bs) {
            bs = k;
            best = q;
          }
        }
        h.helper = best ? best.id : null;
      }
    }
    if (h.tackle) {
      if (h.tackle.until < s.t) h.tackle = null;
      else {
        cmd.tackle = h.tackle.kind;
        if (p.action === "tackle" || p.action === "slide") {
          h.tackle = null;
          delete cmd.tackle;
        }
      }
    }
  }
  return cmd;
}

/** 2º marcador chamado pelo humano. */
export function helperCommand(s: MatchState, c: Ctx, p: PlayerState): PlayerCommand {
  const b = s.ball,
    d = distXZ(p.pos, b.pos),
    la = clamp(d / 8, 0, 0.6);
  const go = steer(p, b.pos.x + b.vel.x * la, b.pos.z + b.vel.z * la, true);
  if (d < 1.05 && !b.held && c.tackleCd[p.id] <= 0 && c.rng() < 0.06) go.tackle = "stand";
  return go;
}

/** o humano conduz o jogador no futebol? No modo "fight" a IA joga e ele só comanda a luta. */
export const manual = (s: MatchState, t: TeamId): boolean =>
  s.config.human[t] && s.config.humanMode !== "fight";

/** rival marcado: o mais perto do lutador, ou o mais perto na direção apontada. */
function markTarget(
  s: MatchState,
  p: PlayerState,
  old: number | null,
  mx: number,
  mz: number,
): number | null {
  const stick = hyp(mx, mz);
  let best: number | null = null,
    bs = Infinity;
  for (const o of s.players) {
    if (o.team === p.team || gone(o)) continue;
    const dx = o.pos.x - p.pos.x,
      dz = o.pos.z - p.pos.z,
      d = hyp(dx, dz) || 0.01;
    let k = d - (o.id === old ? 1.8 : 0) + (isFallen(o) ? 3 : 0);
    if (stick > 0.3) k += (1 - (dx * mx + dz * mz) / (d * stick)) * 9;
    if (k < bs) {
      bs = k;
      best = o.id;
    }
  }
  return best;
}

/** Comandos de luta do humano por cima do que o jogador já faria: bater, chamar, aceitar, fugir. */
export function fightOverlay(s: MatchState, c: Ctx, t: TeamId, i: HumanInput): void {
  const h = c.human[t],
    auto = !manual(s, t),
    ch = s.challenge;
  const mine = ch && s.players[ch.to].team === t ? ch : null;
  if (auto) {
    let cur = s.controlled[t];
    if (cur !== null && gone(s.players[cur])) cur = null;
    if (mine)
      cur = mine.to; // quem foi chamado aparece como o lutador
    else if (cur === null || i.switchPlayer) {
      // próximo lutador: perto da bola e sem repetir os últimos
      if (cur !== null) h.recent = [cur, ...h.recent.filter((q) => q !== cur)].slice(0, 3);
      const pool = men(s, t).sort((a, b) => distXZ(a.pos, s.ball.pos) - distXZ(b.pos, s.ball.pos));
      cur = (pool.find((q) => q.id !== cur && !h.recent.includes(q.id)) ?? pool[0])?.id ?? null;
      h.hunt = null;
    }
    s.controlled[t] = cur;
  }
  // a IA não chama ninguém para a briga em nome do humano
  for (let q = t * 11; q < t * 11 + 11; q++) delete c.cmds[q].challenge;
  // chute de fogo: vale para quem estiver com a bola, mesmo no modo luta
  const F = s.fury;
  // com a barra cheia o pedido fica armado até alguém poder soltar
  if (i.fire) h.fire = s.t + (F && F.bar[t] >= 1 && !F.used[t] ? 5 : 0.35);
  const shooter = s.fury?.shooter[t] ?? null;
  if (h.wait && s.ball.owner !== h.wait.id) h.wait = null;
  if (auto && shooter !== null) {
    // o companheiro segura a bola um instante, uma vez por posse, para dar tempo de apertar
    h.wait ??= { id: shooter, t: s.t };
    if (s.t - h.wait.t < 1.8 && !c.pending[shooter]) {
      delete c.cmds[shooter].kick;
      delete c.cmds[shooter].skill;
      c.cmds[shooter].shield = true;
      c.cmds[shooter].sprint = false;
    }
  }
  if (h.fire > s.t && shooter !== null) {
    c.cmds[shooter].fireShot = true;
    h.fire = 0;
  }
  const id = s.controlled[t],
    marks = (s.fightTarget ??= [null, null]);
  if (mine) {
    // responde o chamado sem depender de quem está sendo controlado
    const cmd = c.cmds[mine.to];
    if (i.accept) cmd.answer = "accept";
    else if (i.flee) cmd.answer = "flee";
    else delete cmd.answer;
  }
  if (id === null || gone(s.players[id])) {
    marks[t] = null;
    h.hunt = null;
    return;
  }
  const p = s.players[id];
  if (!h.hunt || gone(s.players[h.hunt.target]))
    marks[t] = markTarget(s, p, marks[t], i.moveX || 0, i.moveZ || 0);
  const target = marks[t];
  if (target === null) return;
  const cmd = c.cmds[id],
    o = s.players[target],
    d = distXZ(p.pos, o.pos);
  if (!auto) {
    if (i.challenge) cmd.challenge = target;
    return;
  }
  delete cmd.strike; // no modo luta quem decide bater com o lutador é o humano
  delete cmd.challenge;
  if (i.strike) h.hunt = { kind: "strike", target, until: s.t + 3.5, level: i.strikeLevel ?? 1 };
  if (i.challenge) h.hunt = { kind: "call", target, until: s.t + 3.5, level: 1 };
  const hunt = h.hunt;
  if (!hunt) return;
  if (hunt.until < s.t || s.phase !== "play") {
    h.hunt = null;
    return;
  }
  if (hunt.kind === "call" && d < CALL_RANGE - 0.5) {
    cmd.challenge = target;
    if (s.challenge || c.duelCd <= 0) h.hunt = null;
    return;
  }
  const st = fieldStrike(p, hunt.level),
    lead = clamp(d / 8, 0, 0.6) + st.windup * 0.5;
  const go = steer(p, o.pos.x + o.vel.x * lead, o.pos.z + o.vel.z * lead, true);
  cmd.moveX = go.moveX;
  cmd.moveZ = go.moveZ;
  cmd.sprint = d > 2;
  delete cmd.skill;
  delete cmd.tackle;
  if (
    hunt.kind === "strike" &&
    d < st.reach + 0.6 &&
    !isFallen(o) &&
    p.strikeCooldown <= 0 &&
    !(s.ball.held && s.ball.owner === o.id)
  ) {
    delete cmd.kick;
    cmd.strike = true;
    cmd.strikeLevel = hunt.level;
    h.hunt = null;
  }
}
