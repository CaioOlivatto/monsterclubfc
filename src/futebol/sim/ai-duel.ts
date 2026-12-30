// Cabeça de lutador: temperamento, chance de vencer, chamar, aceitar ou fugir, golpe em campo e duelo.
// Só decide; as regras e o dano são da simulação. Dificuldade = reação e leitura, nunca força.
import type { AIMemory } from "./ai-team.ts";
import { gauss, rand } from "./ai-team.ts";
import { FIGHT_STYLES, duelReach, techniqueOf } from "./fight-styles.ts";
import type { DuelMove, FightStyle, MatchState, PlayerCommand, PlayerState, Role, StrikeLevel, TeamId } from "./types.ts";
import { fightGap, SUPERIOR_GAP } from "./fight.ts";
import { HL, badArm, clamp, gone, hyp, isKeeper, lerp, limp, logistic } from "./ai-util.ts";

/** gosto pela briga de cada arte e de cada papel. */
const STYLE_HEAT: Record<FightStyle, number> = {
  sumo: 0.9, wrestling: 0.9, boxe: 0.75, muaythai: 0.72, kungfu: 0.6,
  kravmaga: 0.8, jiujitsu: 0.62, capoeira: 0.5, taekwondo: 0.5, karate: 0.48, judo: 0.45,
};
const ROLE_HEAT: Record<Role, number> = { GOL: 0.3, ZAG: 1.15, LAT: 0.85, VOL: 1.1, MEI: 0.45, PON: 0.5, ATA: 0.7 };

/** temperamento fixo do jogador na partida, -1 (medroso) a 1 (brigão). */
export function temper(s: MatchState, id: number): number {
  let h = (s.config.seed ^ Math.imul(id + 1, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * 2 - 1;
}
/** 0..~1,2: vontade de partir para a pancada. */
export function heat(s: MatchState, p: PlayerState): number {
  return STYLE_HEAT[p.def.fight] * ROLE_HEAT[p.role] * (1 + 0.3 * temper(s, p.id)) * (p.health < 0.35 ? 0.45 : 1);
}

/** o que os machucados tiram na luta: braço bate e defende, perna desloca, tronco respira, cara enxerga. */
const hurt = (p: PlayerState): number =>
  2 * badArm(p) + 1.4 * limp(p) + 0.8 * (p.wounds?.body ?? 0) + 0.5 * (p.wounds?.face ?? 0);
/** 0..1: quanto `b` é superior a `a` a ponto de poder tirá-lo de maca. */
const outclassed = (a: PlayerState, b: PlayerState): number => clamp((fightGap(b, a) - SUPERIOR_GAP + 5) / 5, 0, 1);

/** Chance estimada de `a` vencer `b` no duelo, pelo que qualquer um vê: vida, luta, arte e fôlego. */
export function winChance(a: PlayerState, b: PlayerState): number {
  const f = (p: PlayerState): number =>
    p.def.fightAttrs.golpe * 0.4 + p.def.fightAttrs.resistencia * 0.35 + p.def.fightAttrs.tecnica * 0.25;
  const art = (p: PlayerState): number => {
    const t = FIGHT_STYLES[p.def.fight];
    return (t.damage / 0.1 + (1 - t.stability) * 0.6 + t.reach * 0.25) * 0.5;
  };
  const x = 4.2 * (a.health - b.health) + (f(a) - f(b)) / 16 + (art(a) - art(b)) * 0.8 + 0.8 * (a.stamina - b.stamina) + hurt(b) - hurt(a) + 0.7 * ((a.morale ?? 0) - (b.morale ?? 0));
  return clamp(logistic(x), 0.03, 0.97);
}

/** Probabilidade de aceitar o chamado. */
export function acceptChance(s: MatchState, me: PlayerState, foe: PlayerState, seenWin: number): number {
  const diff = s.score[me.team] - s.score[me.team === 0 ? 1 : 0];
  let x = 6.5 * (seenWin - 0.44) + temper(s, me.id) * 0.8;
  if (s.ball.owner === me.id) x += 0.5; // fugir entrega a bola
  if (diff < 0) x += 0.25;
  if (diff > 0 && s.clock > 4200) x -= 0.5; // ganhando no fim: não se arrisca
  if (me.role === "MEI" && s.players[foe.id].role === "ZAG") x -= 0.3;
  if (me.def.injured || me.injury) x -= 0.8;
  if (isKeeper(me.id)) x -= 0.8;
  // orgulho: contra alguém bem melhor, inteiro, ainda encara perto de 1 em 3; raiva e placar pesam
  if (fightGap(foe, me) > 5) {
    const grudge = s.anger[foe.id * 22 + me.id] ?? 0;
    const pride = -1.05 + 1.7 * temper(s, me.id) + 1.2 * grudge + (diff < 0 ? 0.35 : 0) - 4 * (1 - me.health) - hurt(me) - (isKeeper(me.id) ? 0.8 : 0);
    x = Math.max(x, pride);
  }
  return clamp(logistic(x), 0.03, 0.96);
}

/** Resposta de quem foi chamado, depois de um tempo humano de pensar. */
export function answerChallenge(s: MatchState, m: AIMemory, id: number): "accept" | "flee" | undefined {
  const c = s.challenge;
  if (!c || c.to !== id) return undefined;
  if (s.config.human[teamOf(id)] && s.controlled[teamOf(id)] === id) return undefined; // resposta é do humano
  const me = s.players[id], foe = s.players[c.from];
  const lvl = clamp(s.aiLevel[me.team], 0, 1);
  if (!m.answer || m.answer.from !== c.from || m.answer.to !== id || s.t - m.answer.last > 0.5) {
    const seen = clamp(winChance(me, foe) + gauss(m) * lerp(0.11, 0.04, lvl), 0, 1);
    let chance = acceptChance(s, me, foe, seen);
    // chamado do humano entre parelhos: ninguém arrega três vezes seguidas
    const caio = s.config.human[teamOf(c.from)];
    if (caio && me.health > 0.35 && fightGap(foe, me) < 10) {
      if (m.refused >= 2) chance = 1;
      else if (m.refused === 1) chance = Math.max(chance, 0.65);
    }
    const yes = rand(m) < chance;
    if (caio) m.refused = yes ? 0 : m.refused + 1;
    m.answer = { from: c.from, to: id, last: s.t, at: s.t + lerp(1.1, 0.6, lvl) + rand(m) * 0.9, yes };
  }
  m.answer.last = s.t;
  return s.t >= m.answer.at ? (m.answer.yes ? "accept" : "flee") : undefined;
}
const teamOf = (id: number): TeamId => (id < 11 ? 0 : 1);

/** A IA chama alguém para a briga? Uma avaliação por time a cada segundo. */
export function pickChallenge(s: MatchState, m: AIMemory, p: PlayerState): number | undefined {
  const F = m.fight[p.team];
  if (s.challenge && s.players[s.challenge.from].team === p.team && F.nextCall < s.t + 50)
    F.nextCall = s.t + 130 + rand(m) * 80;
  if (s.phase !== "play" || s.challenge || s.duel || isKeeper(p.id)) return undefined;
  if (s.config.human[p.team] && s.controlled[p.team] === p.id) return undefined;
  if (s.t < F.nextCall || s.t < m.p[p.id].callAt || s.ball.owner === p.id) return undefined;
  m.p[p.id].callAt = s.t + 1;
  const dir = s.attackDir[p.team], o0 = p.team === 0 ? 11 : 0;
  // último homem com o gol em perigo tem mais o que fazer
  if (p.pos.x * dir < -HL + 18 && s.ball.pos.x * dir < -HL + 30) return undefined;
  for (let j = o0 + 1; j < o0 + 11; j++) {
    const o = s.players[j];
    if (gone(o) || o.action === "down" || o.action === "getup") continue;
    if (hyp(o.pos.x - p.pos.x, o.pos.z - p.pos.z) > 3) continue;
    const win = clamp(winChance(p, o) + gauss(m) * 0.06, 0, 1);
    const grudge = s.anger[j * 22 + p.id] ?? 0;
    let want = (win - 0.42) * 1.1 + grudge * 0.4 + (heat(s, p) - 0.5) * 0.5 + (s.ball.owner === j ? 0.12 : 0) + (o.role === "MEI" || o.role === "ATA" ? 0.05 : 0);
    want -= 0.9 * limp(p) + 0.4 * badArm(p); // mancando não procura briga
    // só o orgulhoso ou o que está com raiva chama quem pode tirá-lo de maca
    want -= outclassed(p, o) * (grudge > 0.5 || temper(s, p.id) > 0.5 ? 0.1 : 0.8);
    // o muito superior não caça os fracos: procura menos
    if (want > 0.1 && rand(m) < want * 0.2 * (1 - 0.8 * outclassed(o, p))) {
      F.nextCall = s.t + 5; // se o chamado abrir, o intervalo vira bem maior
      return j;
    }
  }
  return undefined;
}

/** Risco de o juiz ver, 0..1, como um jogador percebe: distância e para onde ele está virado. */
export function refRisk(s: MatchState, p: PlayerState): number {
  const R = s.referee;
  if (!R) return 0.5;
  const dx = p.pos.x - R.pos.x, dz = p.pos.z - R.pos.z, d = hyp(dx, dz) || 0.01;
  const front = (dx * Math.cos(R.facing) + dz * Math.sin(R.facing)) / d; // 1 = de frente, -1 = de costas
  const near = clamp(1.15 - Math.max(0, d - 8) / 32, 0.15, 1);
  return clamp((front + 0.25) / 0.75, 0, 1) * near * (R.look === "away" ? 0.25 : R.look === "watch" ? 1 : 0.8);
}

/** motivos para se cuidar, 0..~1: amarelo, advertência, nocaute já dado, companheiro expulso. */
function caution(s: MatchState, p: PlayerState): number {
  const R = s.referee;
  if (!R) return 0;
  return (p.yellows > 0 ? 0.4 : 0) + (R.marked?.[p.id] ? 0.35 : 0) + (R.warned[p.id] ? 0.08 : 0) + R.heat[p.id] * 0.2 + (R.sentOff[p.team] > 0 ? 0.25 : 0) + (huntsFire(s, p.team) ? 0.35 : 0); // cartão esvazia a barra cheia
}
/** `foe` começou: por alguns segundos `p` revida sem culpa. */
export const mayHitBack = (s: MatchState, p: PlayerState, foe: number): boolean =>
  foe >= 0 && (s.referee?.provoked?.[foe * 22 + p.id] ?? 0) > 0.1;

/** Força do golpe pelo risco percebido, com erro humano e cabeça quente. Quem já tem amarelo ou está marcado se
 *  cuida; quem está revidando no prazo bate sem medo do juiz. */
export function pickLevel(s: MatchState, m: AIMemory, p: PlayerState, foe = -1): StrikeLevel {
  if (mayHitBack(s, p, foe)) return rand(m) < 0.25 + 0.2 * temper(s, p.id) ? 3 : rand(m) < 0.8 ? 2 : 1;
  const lvl = clamp(s.aiLevel[p.team], 0, 1), care = caution(s, p), H = heat(s, p);
  const k = refRisk(s, p) + gauss(m) * lerp(0.38, 0.14, lvl) + care - 0.15 * (H - 0.5);
  if (k < 0.18) return rand(m) < 0.4 ? 3 : 2;
  // cabeça quente: esquece do juiz e paga por isso
  const hot = clamp(H, 0.3, 1.2) * Math.max(0, 1 - care * 2.2), r = rand(m);
  if (k < 0.45) return r < 0.4 * hot ? 3 : r < 0.4 * hot + 0.4 ? 2 : 1;
  return r < 0.4 * hot ? 3 : r < 0.8 * hot ? 2 : 1;
}

/** Brigar com o juiz depois do vermelho? Raro: só esquentado, já expulso, e com 8 ou mais companheiros em campo.
 *  Mesma resposta a cada chamada: depende só da partida e do jogador. O time do humano nunca decide aqui. */
export function wantsRefFight(s: MatchState, id: number): boolean {
  const p = s.players[id];
  if (!p || isKeeper(id) || s.card?.card !== "red" || s.card.player !== id || s.config.human[p.team]) return false;
  let left = 0;
  for (const q of s.players) if (q.team === p.team && q.id !== id && !q.sentOff && q.outTime !== Infinity) left++;
  if (left < 8 || temper(s, id) < 0.3 || STYLE_HEAT[p.def.fight] * ROLE_HEAT[p.role] < 0.4) return false;
  return temper(s, id + 97) > 0.5; // um em cada quatro dos esquentados
}

/** Vale bater agora? `asCarrier`: abre caminho com a bola no pé. */
export function wantStrike(s: MatchState, m: AIMemory, p: PlayerState, asCarrier = false): boolean {
  const P = m.p[p.id];
  if (p.strikeCooldown > 0 || s.t < P.strikeAt || s.phase !== "play") return false;
  if (p.action !== "idle" && p.action !== "run") return false;
  if (s.config.human[p.team] && s.controlled[p.team] === p.id) return false;
  const st = FIGHT_STYLES[p.def.fight], R = st.reach + 0.7;
  const lvl = clamp(s.aiLevel[p.team], 0, 1), dir = s.attackDir[p.team];
  const b = s.ball, o0 = p.team === 0 ? 11 : 0;
  // quem está ao alcance (a mira do golpe pega o mais próximo)
  let o: PlayerState | null = null, od = R + 1.2;
  for (let j = o0; j < o0 + 11; j++) {
    const q = s.players[j];
    if (gone(q)) continue;
    const d = hyp(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
    if (d < od) { od = d; o = q; }
  }
  if (!o) return false;
  if (isKeeper(o.id) || o.action === "down" || o.action === "getup") return false;
  // capoeira gira: não pode ter caído por perto
  const w = st.windup;
  const slow = st.effect === "takedown" ? 1 : 0.45;
  const ix = o.pos.x + o.vel.x * w - p.pos.x - p.vel.x * w * slow, iz = o.pos.z + o.vel.z * w - p.pos.z - p.vel.z * w * slow;
  const reach = hyp(ix, iz) + Math.abs(gauss(m)) * lerp(0.25, 0.04, lvl) - (st.effect === "takedown" ? 0.6 : 0);
  if (reach > R * 0.93) return false;
  P.strikeAt = s.t + lerp(0.4, 0.2, lvl);

  const H = heat(s, p), ou = o.pos.x * dir;
  const hit = s.anger[p.id * 22 + o.id] ?? 0, got = s.anger[o.id * 22 + p.id] ?? 0;
  const human = s.config.human[p.team] && s.config.humanMode !== "fight";
  let want = 0;
  if (b.owner === o.id && !b.held) {
    const danger = ou < -HL + 30 ? 1 : 0;
    const T = m.team[p.team];
    want = 0.1 + H * 0.16 + danger * 0.35 + (T.driving ? 0.3 * lerp(0.6, 1, lvl) : 0);
    if (human && !danger) want = 0;
  } else if (!human) {
    const db = hyp(o.pos.x - b.pos.x, o.pos.z - b.pos.z);
    const c = b.owner !== null ? s.players[b.owner] : null;
    if (asCarrier) {
      const ahead = (o.pos.x - p.pos.x) * dir > 0.2;
      want = ahead && w < 0.2 && od < R ? 0.16 * H : 0;
    } else if (c && c.team === p.team && db < 3 && (o.pos.x - c.pos.x) * dir > 0) want = 0.22 * H; // abre caminho
    else if (got > 0.2 && db < 22) want = 0.2 * H * got; // revida
    else if (db < 9 && H > 0.85) want = 0.012 * H;
  }
  // a terceira pancada abre a briga: só quem quer brigar chega lá
  if (hit > 0.55 && winChance(p, o) < 0.55 - 0.12 * temper(s, p.id)) want *= 0.3;
  // não fica batendo no mesmo: já acertou, procura o jogo. Só insiste quem está devolvendo
  let team = 0;
  for (let j = p.team * 11; j < p.team * 11 + 11; j++) team += s.anger[j * 22 + o.id] ?? 0;
  if (hit > got) want *= hit > 0.5 ? 0.08 : hit > 0.2 ? 0.35 : 1;
  if (team > 0.7 && got < 0.2) want *= 0.35; // nem vira surra coletiva
  // nem fica provocando o lutador do humano só para ele revidar
  if (s.config.human[o.team] && s.controlled[o.team] === o.id && team > 0.15 && got < 0.2) want *= 0.4;
  // apanhou repetido e resolveu devolver
  const back = P.beat.mode === "hit" && P.beat.from === o.id && s.t < P.beat.until && s.t >= P.beat.at;
  if (back) want = Math.max(want, 1.6);
  P.strikeTo = o.id;
  if (human && hit > 0.45) want *= 0.2;
  // juiz: olhando, segura a mão; distraído, aproveita às vezes
  if (s.referee && !mayHitBack(s, p, o.id)) {
    const risk = refRisk(s, p);
    want *= lerp(1.25, 0.65, risk);
    want *= Math.max(0.12, 1 - caution(s, p) * lerp(0.6, 1.3, risk));
  }
  return rand(m) < want * 0.55;
}

/** Barra cheia e ainda não usada: o time da IA procura a posição do chute de fogo. */
export const huntsFire = (s: MatchState, t: TeamId): boolean =>
  !!s.fury && !s.config.human[t] && s.fury.bar[t] >= 1 && !s.fury.used[t] && !s.fury.active;

/** Soltar o chute de fogo agora? As condições são da simulação (FuryState); aqui só se vale a pena.
 *  O time do humano nunca solta sozinho. */
export function wantFire(s: MatchState, m: AIMemory, p: PlayerState): boolean {
  const F = s.fury;
  if (!F || s.config.human[p.team] || F.used[p.team] || F.active || F.shooter[p.team] !== p.id) return false;
  if (s.phase !== "play" || s.ball.owner !== p.id || s.ball.held) return false;
  const lvl = clamp(s.aiLevel[p.team], 0, 1), dir = s.attackDir[p.team];
  if (s.t - m.ownerSince < lerp(0.4, 0.2, lvl)) return false; // domina e percebe
  const gx = HL * dir - p.pos.x, d = hyp(gx, p.pos.z) || 1;
  // a onda de calor abre o caminho: gente na frente não impede; só o ângulo fechado
  if (Math.abs(gx) / d < 0.4) return false;
  const other: TeamId = p.team === 0 ? 1 : 0;
  if (s.score[p.team] - s.score[other] >= 3) return false; // jogo resolvido: não gasta
  return true;
}

/** O que faz quem apanha repetido: sai de perto, devolve ou chama para a briga. */
export interface Beaten {
  from: number;
  /** raiva já contada, para reagir só a pancada nova. */
  seen: number;
  mode: "away" | "hit" | "call" | null;
  at: number;
  until: number;
}
export const newBeaten = (): Beaten => ({ from: -1, seen: 0, mode: null, at: 0, until: -1 });

/** Reação a pancada repetida do mesmo rival; muda o comando já decidido. Vale contra IA e contra o humano. */
export function reactBeating(s: MatchState, m: AIMemory, p: PlayerState, cmd: PlayerCommand): void {
  if (s.phase !== "play" || isKeeper(p.id)) return;
  if (s.config.human[p.team] && (s.controlled[p.team] === p.id || s.config.humanMode !== "fight")) return;
  const P = m.p[p.id], B = P.beat, lvl = clamp(s.aiLevel[p.team], 0, 1), o0 = p.team === 0 ? 11 : 0;
  let foe = -1, got = 0;
  for (let j = o0; j < o0 + 11; j++) {
    const g = s.anger[j * 22 + p.id] ?? 0;
    if (g > got) { got = g; foe = j; }
  }
  if (foe !== B.from) { B.from = foe; B.seen = 0; B.mode = null; }
  if (foe < 0) return;
  const o = s.players[foe];
  if (gone(o)) { B.mode = null; return; }
  // pancada nova e já não é a primeira
  if (got > B.seen + 0.1 && got > 0.36) {
    const win = clamp(winChance(p, o) + gauss(m) * 0.08, 0, 1), T = temper(s, p.id);
    const free = mayHitBack(s, p, foe), weak = p.health < 0.35 ? 0.4 : 0;
    const hit = Math.max(0.05, 0.45 * win + 0.25 * T + (free ? 0.4 : 0.15 - caution(s, p) * 0.5) - weak * 0.5 - 0.3 * limp(p));
    const call = got > 0.55 || win > 0.6 ? Math.max(0.03, 0.5 * win + 0.15 * T - weak * 0.5) : 0;
    const away = Math.max(0.1, 0.2 + 0.8 * (1 - win) - 0.2 * T + weak);
    const k = rand(m) * (hit + call + away);
    B.mode = k < hit ? "hit" : k < hit + call ? "call" : "away";
    B.at = s.t + lerp(0.5, 0.25, lvl) + rand(m) * 0.2; // tempo de gente para reagir
    B.until = B.at + 1.8 + rand(m) * 1.2;
  }
  B.seen = got;
  if (!B.mode || s.t < B.at) return;
  if (s.t > B.until) { B.mode = null; return; }
  const dx = o.pos.x - p.pos.x, dz = o.pos.z - p.pos.z, d = hyp(dx, dz) || 0.01;
  if (B.mode === "call") {
    if (s.challenge || s.duel) B.mode = null;
    else if (d < 5.5 && s.t < B.at + 0.4) cmd.challenge = foe;
    else B.mode = winChance(p, o) > 0.5 ? "hit" : "away"; // o jogo não deixou abrir a briga
    return;
  }
  if (s.ball.owner === p.id || cmd.kick) return; // com a bola, solta ou protege pelo caminho normal
  if (o.action === "down" || o.action === "getup") { B.mode = null; return; }
  if (B.mode === "away") {
    if (d > 5.5) return;
    const k = clamp((6 - d) / 3, 0.3, 1);
    const x = (-dx / d) * k + cmd.moveX * (1 - k), z = (-dz / d) * k + cmd.moveZ * (1 - k), n = Math.max(1, hyp(x, z));
    cmd.moveX = x / n;
    cmd.moveZ = z / n;
    cmd.sprint = d < 4;
    delete cmd.tackle;
  } else if (d < 5) {
    cmd.moveX = dx / d;
    cmd.moveZ = dz / d;
    cmd.sprint = d > 2;
  }
}

/** Rival preparando golpe que alcança o portador, já visto por ele (com atraso humano). */
export function incoming(s: MatchState, p: PlayerState): PlayerState | null {
  const see = Math.max(0.18, lerp(0.34, 0.18, clamp(s.aiLevel[p.team], 0, 1))) - 0.1; // o corpo avisa antes do golpe
  const o0 = p.team === 0 ? 11 : 0;
  for (let j = o0; j < o0 + 11; j++) {
    const o = s.players[j];
    if (o.action !== "strike" || gone(o)) continue;
    const st = FIGHT_STYLES[o.def.fight];
    if (o.actionTime < see || o.actionTime > st.windup) continue;
    if (hyp(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < st.reach + 1.3) return o;
  }
  return null;
}

// ---------------------------------------------------------------- duelo
// Rápido interrompe forte, forte quebra defesa, defesa pune rápido. O rápido sai em 0,17 s, abaixo de
// qualquer reação permitida aqui: contra ele só vale antecipar pelo hábito do rival, como uma pessoa.

export interface DuelBrain {
  key: number;
  last: number;
  nextAt: number;
  /** golpe do rival já percebido e a resposta a ele. */
  seen: DuelMove | null;
  act: "block" | "back" | "quick" | null;
  actUntil: number;
  /** hábito do rival: rápidos, fortes e defesas vistos. */
  habit: [number, number, number];
  opMove: DuelMove | null;
  fleeing: boolean;
  /** vida ao entrar na briga. */
  h0: number;
  fleeCheck: number;
  strafe: number;
  /** último golpe e quantas vezes seguidas: repetir perde força. */
  mine: DuelMove | null;
  same: number;
}
export const newDuelBrain = (): DuelBrain => ({
  key: -1, last: -9, nextAt: 0, seen: null, act: null, actUntil: -1, habit: [1, 1, 1], opMove: null,
  fleeing: false, h0: 1, fleeCheck: 0, strafe: 1, mine: null, same: 0,
});
type Blow = "quick" | "heavy" | "special";
const isBlow = (m: DuelMove | null): m is Blow => m === "quick" || m === "heavy" || m === "special";
const duelRange = (p: PlayerState, m: Blow): number => duelReach(p.def.fight, m);
/** tempo mínimo de reação da IA no duelo (s). */
export const DUEL_REACT = { slow: 0.42, fast: 0.2 } as const;

/** jeito de lutar de cada arte: distância preferida (m além do alcance do rápido; negativo = colado),
 *  peso do forte, gosto pelo especial, quanto avança e quanto gira. */
const PLAN: Record<FightStyle, { gap: number; heavy: number; special: number; push: number; spin: number }> = {
  sumo: { gap: -0.5, heavy: 0.5, special: 0.8, push: 1, spin: 0.1 }, // empurra para a borda
  jiujitsu: { gap: -0.35, heavy: 0.55, special: 0.9, push: 0.8, spin: 0.25 }, // busca o chão
  wrestling: { gap: -0.2, heavy: 0.5, special: 0.8, push: 0.9, spin: 0.25 },
  judo: { gap: -0.3, heavy: 0.45, special: 0.8, push: 0.5, spin: 0.35 }, // espera e derruba
  muaythai: { gap: -0.45, heavy: 0.35, special: 0.85, push: 0.9, spin: 0.2 }, // cola
  boxe: { gap: -0.25, heavy: 0.25, special: 0.6, push: 0.6, spin: 0.55 },
  kungfu: { gap: -0.2, heavy: 0.2, special: 0.6, push: 0.7, spin: 0.5 },
  karate: { gap: 0.05, heavy: 0.35, special: 0.55, push: 0.35, spin: 0.35 },
  capoeira: { gap: 0.1, heavy: 0.35, special: 0.6, push: 0.3, spin: 0.9 }, // ginga
  taekwondo: { gap: 0.25, heavy: 0.45, special: 0.6, push: 0.2, spin: 0.5 }, // mantém distância
  kravmaga: { gap: -0.15, heavy: 0.45, special: 0.9, push: 0.85, spin: 0.25 },
};

/** Nocaute perto? A briga só acaba em nocaute ou fuga e fugir custa moral: só pensa nisso no fim, pelo temperamento. */
export function wantsOut(s: MatchState, p: PlayerState, o: PlayerState, h0 = 1, quick = 0): boolean {
  const a = p.def.attrs, value = (a.passe + a.chute + a.drible) / 297; // craque se poupa
  const nerve = 0.06 + quick + 0.07 * value - 0.12 * temper(s, p.id) - 0.05 * STYLE_HEAT[p.def.fight]
    + 0.05 * outclassed(p, o) + 0.05 * Math.max(limp(p), badArm(p));
  return p.health < Math.min(nerve, h0 - 0.1) && o.health > p.health + 0.12;
}

/** Ritmo entre ataques (s), do nível 0 ao 1: fácil e normal deixam o humano jogar; difícil e lenda apertam. */
const PACE = [1.9, 1.45, 0.76, 0.56, 0.36] as const;
export function duelPace(lvl: number): number {
  const k = Math.min(3, Math.floor(clamp(lvl, 0, 1) * 4));
  return lerp(PACE[k], PACE[k + 1], lvl * 4 - k);
}

export function decideDuel(state: MatchState, team: TeamId, mem: AIMemory): { move: DuelMove | null; moveX: number; moveZ: number } {
  const D = state.duel;
  if (!D || D.stage !== "fight") return { move: null, moveX: 0, moveZ: 0 };
  const me = D.sides[team], op = D.sides[team === 0 ? 1 : 0];
  const p = state.players[me.player], o = state.players[op.player];
  const lvl = clamp(state.aiLevel[team], 0, 1), t = D.t;
  const sharp = clamp((lvl - 0.5) * 2, 0, 1); // 0 até o normal, 1 na lenda
  const B = mem.duel[team], plan = PLAN[p.def.fight];
  const key = me.player * 22 + op.player;
  if (B.key !== key || t < B.last)
    Object.assign(B, newDuelBrain(), {
      key, h0: p.health, nextAt: t + lerp(1.4, 0.3, lvl) * (0.6 + rand(mem) * 0.8), fleeCheck: t + 0.8, strafe: rand(mem) < 0.5 ? 1 : -1,
    });
  B.last = t;

  const dx = o.pos.x - p.pos.x, dz = o.pos.z - p.pos.z, d = hyp(dx, dz) || 0.01, nx = dx / d, nz = dz / d;
  const act = (move: DuelMove | null, f = 0, side = 0): { move: DuelMove | null; moveX: number; moveZ: number } => ({
    move, moveX: nx * f - nz * side * B.strafe, moveZ: nz * f + nx * side * B.strafe,
  });

  // ---- agarrado ou no chão: aperta em ritmo de gente, com pausas; quanto pior o nível, mais devagar
  if (D.hold) {
    B.act = null;
    if (t < B.nextAt) return act(null);
    if (D.hold.by === team) return act(null); // quem agarra não precisa apertar
    const beat = lerp(0.5, 0.21, lvl); // de 2 a 4,7 toques por segundo
    B.nextAt = t + beat * (0.75 + rand(mem) * 0.6);
    return act("quick", -0.6);
  }

  if (t >= B.fleeCheck) {
    // nem sempre percebe a tempo. A briga paralela (IA x IA) é curta: olha mais vezes
    const quiet = !D.sides[0].human && !D.sides[1].human;
    B.fleeCheck = t + (quiet ? 0.15 : 0.5);
    if (!B.fleeing && wantsOut(state, p, o, B.h0, quiet ? 0.22 : 0) && rand(mem) < lerp(0.14, 0.07, lvl)) B.fleeing = true;
  }
  if (B.fleeing) return act("flee", -1);

  // ---- ler o golpe do rival com atraso humano
  if (op.move !== B.opMove) {
    const h = op.move === "quick" ? 0 : op.move === "heavy" ? 1 : op.move === "block" ? 2 : -1;
    if (h >= 0) { for (let i = 0; i < 3; i++) B.habit[i as 0] *= 0.82; B.habit[h as 0] += 1; }
    B.opMove = op.move;
    B.seen = null;
  }
  const react = Math.max(0.18, lerp(DUEL_REACT.slow, DUEL_REACT.fast, lvl));
  const blow = isBlow(op.move) ? op.move : null;
  const reach = duelRange(o, blow ?? "quick"), prep = blow ? techniqueOf(o.def.fight, blow).windup : 0;
  if ((op.move === "heavy" || op.move === "special") && B.seen === null && op.moveTime >= react) {
    B.seen = op.move;
    B.act = null;
    if (rand(mem) < lerp(0.05, 0.85, lvl * lvl) && d < reach + 0.4) {
      const left = prep - op.moveTime;
      // dá tempo de interromper o forte com um rápido? senão, sai do alcance ou absorve o especial
      B.act = op.move === "heavy" && left > techniqueOf(p.def.fight, "quick").windup && d < duelRange(p, "quick") && me.wind > 0.12 ? "quick" : op.move === "special" && d < reach - 0.5 ? "block" : "back";
      B.actUntil = t + left + 0.12;
    }
  }
  const total = B.habit[0] + B.habit[1] + B.habit[2];
  if (me.move === "quick" || me.move === "heavy" || me.move === "special") return act(null, 0.2);
  // o rápido dele morreu na guarda: larga a defesa e cobra
  if (B.act === "block" && sharp > 0 && op.move === "quick" && op.moveTime > prep + react * 0.5) { B.act = null; B.nextAt = Math.min(B.nextAt, t); }
  if (B.act && t < B.actUntil) {
    if (B.act === "quick") { B.act = null; return act("quick", 0.6); }
    return B.act === "block" ? act("block") : act(null, -1, 0.35);
  }

  const rq = duelRange(p, "quick");
  const inQuick = d < rq - 0.05, inHeavy = d < duelRange(p, "heavy") - 0.05;
  const attackOver = (op.move === "quick" && op.moveTime >= react) || ((op.move === "heavy" || op.move === "special") && op.moveTime > prep + 0.04 + react * 0.5);
  const open = attackOver || o.action === "hit" || op.wind < 0.1;
  if (o.action === "down") return act(null, d < 1.6 ? -0.4 : 0); // espera levantar e respira
  // cobrar a abertura é coisa de difícil para cima
  if (sharp > 0 && open && inHeavy && t >= B.nextAt - 0.5 * sharp && rand(mem) < 0.35 * sharp) {
    B.nextAt = t + lerp(0.8, 0.3, sharp);
    if (me.special >= 1) return act("special", 1);
    if (me.wind > 0.4 && rand(mem) < 0.3 + 0.4 * plan.heavy) return act("heavy", 1);
    if (inQuick && me.wind > 0.12) return act("quick", 1);
  }
  // ---- fôlego curto: abre distância e respira
  if (me.wind < lerp(0.12, 0.24, lvl)) return act(null, d < 2.3 ? -0.8 * sharp : 0, 0.4);
  if (rand(mem) < 0.008) B.strafe = -B.strafe;

  // guarda vista de pé: quebra com o forte
  if (sharp > 0 && op.move === "block" && op.moveTime >= react && inHeavy && t >= B.nextAt - 0.3 && rand(mem) < 0.12 * sharp) {
    B.nextAt = t + lerp(1, 0.4, sharp);
    if (me.special >= 1) return act("special", 1);
    if (me.wind > 0.3) return act("heavy", 1);
  }
  if (t >= B.nextAt && !(op.move === "block" && op.moveTime >= react && sharp > 0)) {
    // chega ao alcance antes de bater; nível baixo às vezes solta de longe e fura
    const whiff = !inQuick && d < rq + 0.6 && rand(mem) < 0.03 * (1 - lvl);
    if (!inQuick && !whiff) return act(null, 0.9, 0.15);
    B.nextAt = t + duelPace(lvl) * (0.7 + rand(mem) * 0.7);
    if (me.special >= 1 && rand(mem) < plan.special * lerp(0.5, 1, lvl)) return act("special", 1);
    const mix = rand(mem), spam = lerp(0.33, B.habit[0] / total, 0.75 * sharp), guard = lerp(0.33, B.habit[2] / total, 0.75 * sharp);
    if (mix < spam * lerp(0.1, 1, lvl)) { B.act = "block"; B.actUntil = t + 0.35 + rand(mem) * 0.4; return act("block"); }
    // varia: o mesmo golpe três vezes perde força
    let hit: DuelMove = me.wind > 0.35 && mix > 1 - (plan.heavy * 0.7 + guard * 0.35) ? "heavy" : "quick";
    if (B.mine === hit && B.same >= 2 && me.wind > 0.35 && rand(mem) < lerp(0.3, 0.9, lvl)) hit = hit === "quick" ? "heavy" : "quick";
    B.same = B.mine === hit ? B.same + 1 : 1;
    B.mine = hit;
    return act(hit, 0.6);
  }
  // entre ataques: distância e passos da arte; até o normal fica de guarda baixa, à mercê
  const want = rq + plan.gap - 0.05;
  const f = clamp((d - want) * 1.6, -0.5, 1) * (d > want ? lerp(0.5, 1, plan.push) : 1 - plan.push * 0.7);
  return act(null, f, plan.spin * lerp(0.6, 1, lvl));
}
