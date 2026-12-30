// Humano -> PlayerCommand: carga, buffer de primeira, assistência de recepção, marcação e troca.
import { predictPath } from "./ball.ts";
import { GOAL, PITCH } from "./constants.ts";
import { isRestart } from "./ctx.ts";
import type { Ctx, HumanCtl } from "./ctx.ts";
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
import { clamp, distXZ, hyp, ownGoalX } from "./util.ts";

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
});

const men = (s: MatchState, t: TeamId) =>
  s.players.filter((p) => p.team === t && !p.sentOff && p.index !== 0);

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
  if (cur !== null && s.players[cur].sentOff) cur = null;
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
  return !s.players.some((o) => o.team !== p.team && !o.sentOff && distXZ(o.pos, b.pos) < d - 0.4);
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
      const same = mineToGet && h.sent !== null && hyp(mx - h.sent.x, mz - h.sent.z) < 0.5;
      const w = stick < 0.15 || same ? 1 : mineToGet ? 0.6 : 0.45;
      cmd.moveX = go.moveX * w + mx * (1 - w);
      cmd.moveZ = go.moveZ * w + mz * (1 - w);
      cmd.sprint = i.sprint || (w === 1 && go.sprint) || c.pass?.type === "through";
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
