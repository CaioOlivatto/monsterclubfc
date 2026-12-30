// Estado interno da simulação (não faz parte do contrato), preso ao MatchState por WeakMap.
import type { AIMemory } from "./ai.ts";
import type {
  BodyZone,
  DuelMove,
  DuelState,
  KickCommand,
  KickType,
  MatchEvent,
  MatchState,
  Phase,
  PlayerCommand,
  PlayerState,
  StrikeLevel,
  TeamId,
  Vec3,
} from "./types.ts";

export interface HumanCtl {
  prev: { pass: boolean; lob: boolean; through: boolean; shoot: boolean };
  /** botão sendo carregado em contexto de ataque. */
  charging: { type: KickType; t: number } | null;
  buffer: { type: KickType; power: number; dirX: number; dirZ: number; until: number } | null;
  tackle: { kind: "stand" | "slide"; until: number } | null;
  switchLock: number;
  lastPoss: TeamId | null;
  helper: number | null;
  autoTackle: number;
  /** golpe pedido há pouco (controle completo) */ strike: number;
  level: StrikeLevel;
  /** chute de fogo pedido há pouco */ fire: number;
  /** quem espera o humano pedir o chute de fogo, e desde quando */ wait: {
    id: number;
    t: number;
  } | null;
  /** modo luta: indo até o rival para bater ou chamar */ hunt: {
    kind: "strike" | "call";
    target: number;
    until: number;
    level: StrikeLevel;
  } | null;
  /** últimos lutadores escolhidos, para a troca não ficar em dois */ recent: number[];
  /** direção do direcional quando o passe saiu: mantida, não atrapalha a recepção. */ sent: {
    x: number;
    z: number;
    by: number;
  } | null;
}
export interface KeeperMem {
  flight: number;
  since: number;
  errZ: number;
  errY: number;
  react: number;
  holdT: number;
  plan: number;
}
export interface Fighter {
  /** já conectou/errou o golpe atual */ fired: boolean;
  charge: number;
  stun: number;
  down: number;
  slow: number;
  /** aberto a contragolpe */ expose: number;
  prev: { quick: boolean; heavy: boolean; special: boolean; block: boolean };
  blind: number;
  /** não pode ser agarrado de novo logo após escapar */ noHold: number;
  /** instante do último puxão contado */ pressAt: number;
  /** golpe repetido fica previsível: último tipo e quantas vezes seguidas */ last: DuelMove | null;
  same: number;
  /** pedido guardado por instantes, para não perder o toque */ want: {
    move: DuelMove;
    until: number;
    born: number;
  } | null;
  /** soma de dano levado no duelo */ taken: number;
}
export interface DuelRun {
  d: DuelState;
  f: [Fighter, Fighter];
  stageT: number;
  side: boolean;
  /** quem tinha a bola */ carrier: number | null;
  receiver: number | null;
}
export interface Ctx {
  rng: () => number;
  events: MatchEvent[];
  mem: AIMemory;
  cmds: PlayerCommand[];
  pending: ({ cmd: KickCommand; at: number } | null)[];
  skillCd: number[];
  skillUntil: number[];
  tackleCd: number[];
  rolled: boolean[];
  triedUntil: number[];
  /** muda a cada chute/desvio. */ flight: number;
  flightT: number;
  triedFlight: number[];
  kicker: number | null;
  kickerUntil: number;
  noTouch: number | null;
  noTouchUntil: number;
  pass: {
    by: number;
    team: TeamId;
    target: number | null;
    t: number;
    type: KickType;
    aim: { x: number; z: number } | null;
  } | null;
  shot: { by: number; team: TeamId; t: number; counted: boolean; danger: number } | null;
  offside: boolean[] | null;
  offsidePos: Vec3[];
  assist: { by: number; to: number } | null;
  poss: TeamId | null;
  touchT: number;
  human: [HumanCtl, HumanCtl];
  keeper: [KeeperMem, KeeperMem];
  stops: number;
  overtime: number;
  kickoffTeam: TeamId;
  firstKickoff: TeamId;
  placed: boolean;
  /** acertos já resolvidos do golpe em andamento. */ struck: number[];
  /** força do golpe em andamento */ level: StrikeLevel[];
  /** o juiz muda o olhar neste instante */ lookUntil: number;
  /** o juiz fica de olho neste jogador até o instante */ watch: {
    id: number;
    until: number;
  } | null;
  /** golpes seguidos por dupla (agressor*22+alvo): quantos e quando foi o último */ beat: Record<
    number,
    { n: number; t: number }
  >;
  /** protegido de novas pancadas até o instante */ guard: Float64Array;
  /** pancadas de campo levadas na partida */ taken: number[];
  /** revides já dados, por dupla de quem revida */ paid: Record<number, number>;
  /** cena do cartão: fase a retomar, força do golpe e último golpe no juiz */ cardBack: Phase;
  cardLevel: StrikeLevel;
  cardHitAt: number;
  /** segundos com a bola solta e parada em jogo */ idle: number;
  /** o goleiro vai segurar este chute de fogo */ fireSave: boolean;
  /** instante do último acerto, agressor*22+alvo. */ hitAt: Float64Array;
  /** segundos até poder abrir outro chamado */ duelCd: number;
  /** última parte atingida de cada jogador, para nocaute e lesão. */ lastZone: BodyZone[];
  /** chamado aceito esperando o lance permitir */ accepted: boolean;
  duel: DuelRun | null;
  /** duelo IA x IA no canto do lance (s.duel fica null). */ side: DuelRun | null;
}
const store = new WeakMap<MatchState, Ctx>();
export const setCtx = (s: MatchState, c: Ctx) => {
  store.set(s, c);
};
export function getCtx(s: MatchState): Ctx {
  const c = store.get(s);
  if (!c) throw new Error("MatchState não criado por createMatch");
  return c;
}
export function emit(s: MatchState, c: Ctx, e: Omit<MatchEvent, "t">) {
  c.events.push({ ...e, t: s.t });
  if (c.events.length > 400) c.events.splice(0, 200); // ninguém drenando
}
const LOCKED_ACTIONS = new Set<PlayerState["action"]>([
  "stumble",
  "slide",
  "dive",
  "hit",
  "down",
  "getup",
  "grabbed",
  "ko",
  "stretcher",
  "stance",
  "block",
  "heavy",
  "special",
  "flee",
]);
export const LOCKED = (p: PlayerState) => LOCKED_ACTIONS.has(p.action);
export function setAction(p: PlayerState, action: PlayerState["action"], dur: number, dir?: Vec3) {
  p.action = action;
  p.actionTime = 0;
  p.actionDur = dur;
  p.actionDir = dir ?? { x: Math.cos(p.facing), y: 0, z: Math.sin(p.facing) };
}
export const RESTART: Phase[] = ["kickoff", "throwIn", "corner", "goalKick", "freeKick", "penalty"];
export const isRestart = (p: Phase) => RESTART.includes(p);
