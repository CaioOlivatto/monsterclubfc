// As dez artes marciais. Números de equilíbrio ficam só aqui.
import type { DuelHold, FightStyle, StrikeLevel, TechniqueId } from "./types.ts";

export type FightEffect =
  | "grab" // prende o alvo
  | "takedown" // derruba
  | "combo" // vários acertos leves
  | "slow" // deixa lento
  | "push" // joga longe
  | "stun" // atordoa
  | "counter" // devolve golpe recebido
  | "crit" // chance de golpe perfeito
  | "sweep" // acerta todos em volta
  | "reach" // alcance longo
  | "blind"; // atrapalha a visão

export interface FightStyleDef {
  id: FightStyle;
  name: string;
  /** nome do golpe em campo e do especial, para HUD e narração. */
  strikeName: string;
  specialName: string;
  /** frase curta de menu. */
  hint: string;
  effect: FightEffect;
  /** metros, além da soma dos raios dos corpos. */ reach: number;
  /** meia abertura do cone, em radianos (PI = em volta). */ arc: number;
  /** dano base na vida (0..1), antes dos atributos. */ damage: number;
  /** segundos até o golpe pegar (dá para ver e desviar). */ windup: number;
  /** segundos exposto após bater. */ recovery: number;
  /** segundos até poder bater de novo. */ cooldown: number;
  /** chance de derrubar ao acertar, antes da resistência. */ knockdown: number;
  /** empurrão em m/s. */ push: number;
  /** segundos do efeito (prender, lentidão, tontura). */ effectTime: number;
  /** multiplica a chance de ser derrubado. */ stability: number;
  /** ajuste de dano no duelo, calibrado para nenhuma arte passar de 60%. */ duel: number;
}

/** alcance do chamado para a briga, em metros. */
export const CALL_RANGE = 6;

export const FIGHT_STYLES: Record<FightStyle, FightStyleDef> = {
  jiujitsu: {
    id: "jiujitsu",
    name: "Jiu-jitsu",
    strikeName: "Agarrão",
    specialName: "Finalização",
    hint: "Agarra e prende o rival",
    effect: "grab",
    reach: 0.6,
    arc: 0.8,
    damage: 0.07,
    windup: 0.16,
    recovery: 0.45,
    cooldown: 2.4,
    knockdown: 0.35,
    push: 0,
    effectTime: 1.1,
    stability: 0.85,
    duel: 1.1,
  },
  wrestling: {
    id: "wrestling",
    name: "Wrestling",
    strikeName: "Entrada nas pernas",
    specialName: "Suplex",
    hint: "Entra de longe e derruba",
    effect: "takedown",
    reach: 1.1,
    arc: 0.5,
    damage: 0.09,
    windup: 0.2,
    recovery: 0.55,
    cooldown: 2.6,
    knockdown: 0.85,
    push: 2,
    effectTime: 0,
    stability: 0.75,
    duel: 0.86,
  },
  kungfu: {
    id: "kungfu",
    name: "Kung fu",
    strikeName: "Sequência de mãos",
    specialName: "Punho do dragão",
    hint: "Golpes rápidos em sequência",
    effect: "combo",
    reach: 0.55,
    arc: 0.7,
    damage: 0.08,
    windup: 0.09,
    recovery: 0.2,
    cooldown: 1.2,
    knockdown: 0.15,
    push: 1.5,
    effectTime: 0,
    stability: 1,
    duel: 1.2,
  },
  muaythai: {
    id: "muaythai",
    name: "Muay thai",
    strikeName: "Chute baixo",
    specialName: "Joelhada voadora",
    hint: "Deixa o rival lento",
    effect: "slow",
    reach: 0.75,
    arc: 0.8,
    damage: 0.12,
    windup: 0.17,
    recovery: 0.35,
    cooldown: 1.9,
    knockdown: 0.25,
    push: 2,
    effectTime: 4,
    stability: 0.95,
    duel: 0.92,
  },
  sumo: {
    id: "sumo",
    name: "Sumô",
    strikeName: "Empurrão",
    specialName: "Terremoto",
    hint: "Joga longe e quase não cai",
    effect: "push",
    reach: 0.5,
    arc: 0.9,
    damage: 0.08,
    windup: 0.18,
    recovery: 0.35,
    cooldown: 1.9,
    knockdown: 0.4,
    push: 8,
    effectTime: 0,
    stability: 0.35,
    duel: 1,
  },
  boxe: {
    id: "boxe",
    name: "Boxe",
    strikeName: "Cruzado",
    specialName: "Gancho no queixo",
    hint: "Soco curto que atordoa",
    effect: "stun",
    reach: 0.45,
    arc: 0.6,
    damage: 0.14,
    windup: 0.11,
    recovery: 0.3,
    cooldown: 1.7,
    knockdown: 0.25,
    push: 2,
    effectTime: 0.9,
    stability: 1,
    duel: 1.12,
  },
  judo: {
    id: "judo",
    name: "Judô",
    strikeName: "Projeção",
    specialName: "Ippon",
    hint: "Devolve o golpe que recebe",
    effect: "counter",
    reach: 0.45,
    arc: 0.8,
    damage: 0.09,
    windup: 0.18,
    recovery: 0.4,
    cooldown: 2.2,
    knockdown: 0.7,
    push: 3,
    effectTime: 0,
    stability: 0.6,
    duel: 1.13,
  },
  karate: {
    id: "karate",
    name: "Karatê",
    strikeName: "Soco direto",
    specialName: "Golpe perfeito",
    hint: "Preciso, pode sair perfeito",
    effect: "crit",
    reach: 0.7,
    arc: 0.4,
    damage: 0.11,
    windup: 0.13,
    recovery: 0.35,
    cooldown: 1.8,
    knockdown: 0.25,
    push: 3,
    effectTime: 0,
    stability: 1,
    duel: 1.04,
  },
  capoeira: {
    id: "capoeira",
    name: "Capoeira",
    strikeName: "Meia-lua",
    specialName: "Armada dupla",
    hint: "Gira e acerta todos em volta",
    effect: "sweep",
    reach: 0.85,
    arc: Math.PI,
    damage: 0.09,
    windup: 0.22,
    recovery: 0.4,
    cooldown: 2.3,
    knockdown: 0.35,
    push: 3,
    effectTime: 0,
    stability: 1.05,
    duel: 1.24,
  },
  taekwondo: {
    id: "taekwondo",
    name: "Taekwondo",
    strikeName: "Chute lateral",
    specialName: "Chute giratório",
    hint: "Alcança de mais longe",
    effect: "reach",
    reach: 1.3,
    arc: 0.45,
    damage: 0.12,
    windup: 0.24,
    recovery: 0.45,
    cooldown: 2.1,
    knockdown: 0.35,
    push: 4,
    effectTime: 0,
    stability: 1.1,
    duel: 1.06,
  },
  kravmaga: {
    id: "kravmaga",
    name: "Krav maga",
    strikeName: "Palma da mão",
    specialName: "Golpe na garganta",
    hint: "Atrapalha a visão e pode apagar",
    effect: "blind",
    reach: 0.5,
    arc: 0.7,
    damage: 0.1,
    windup: 0.12,
    recovery: 0.32,
    cooldown: 1.8,
    knockdown: 0.2,
    push: 2,
    effectTime: 2.5,
    stability: 1,
    duel: 0.85,
  },
};
export const FIGHT_STYLE_IDS = Object.keys(FIGHT_STYLES) as FightStyle[];

export type AttackKind = "quick" | "heavy" | "special";
/** Golpe com movimento e números próprios no duelo. Tempos em s, dano na vida 0..1. */
export interface Technique {
  id: TechniqueId;
  name: string;
  windup: number;
  dur: number;
  /** fôlego gasto */ cost: number;
  damage: number;
  /** alcance extra em metros */ reach: number;
  stun: number;
  push: number;
  /** segundos no chão */ down: number;
  /** prende o rival desta forma */ hold?: DuelHold["kind"];
  /** fôlego que tira do rival */ drain?: number;
  slow?: number;
  blind?: number;
  crit?: boolean;
  /** a defesa não segura */ unblockable?: boolean;
  /** pode desmaiar na hora */ faint?: boolean;
}
const BASE = {
  quick: {
    windup: 0.17,
    dur: 0.44,
    cost: 0.1,
    damage: 0.055,
    reach: 0,
    stun: 0.2,
    push: 0.6,
    down: 0,
  },
  heavy: {
    windup: 0.42,
    dur: 0.85,
    cost: 0.2,
    damage: 0.14,
    reach: 0.12,
    stun: 0.45,
    push: 2.2,
    down: 0,
  },
  special: {
    windup: 0.34,
    dur: 0.9,
    cost: 0.1,
    damage: 0.2,
    reach: 0.3,
    stun: 0.6,
    push: 2.2,
    down: 0,
  },
} as const;
const tec = (
  k: AttackKind,
  id: TechniqueId,
  name: string,
  o: Partial<Technique> = {},
): Technique => ({ ...BASE[k], id, name, ...o });
type Trio = readonly [quick: Technique, heavy: Technique, special: Technique];
/** Três golpes por arte: rápido, forte e especial. No campo são os níveis 1, 2 e 3. */
export const TECHNIQUES: Record<FightStyle, Trio> = {
  jiujitsu: [
    tec("quick", "pegada", "Pegada", { damage: 0.045, stun: 0.3, drain: 0.06 }),
    tec("heavy", "queda", "Queda", { damage: 0.08, reach: 0.2, hold: "ground" }),
    tec("special", "mata_leao", "Mata-leão", { damage: 0.05, hold: "choke" }),
  ],
  wrestling: [
    tec("quick", "gola", "Pegada na gola", { damage: 0.05, stun: 0.25 }),
    tec("heavy", "entrada_pernas", "Entrada nas pernas", {
      damage: 0.1,
      reach: 0.35,
      hold: "ground",
    }),
    tec("special", "suplex", "Suplex", { damage: 0.24, down: 1.2 }),
  ],
  kungfu: [
    tec("quick", "socos_corrente", "Socos em corrente", {
      windup: 0.11,
      dur: 0.3,
      cost: 0.07,
      damage: 0.038,
      stun: 0.16,
    }),
    tec("heavy", "chute_rapido", "Chute rápido", {
      windup: 0.3,
      dur: 0.66,
      cost: 0.16,
      damage: 0.11,
    }),
    tec("special", "chute_voador", "Chute voador", { reach: 0.6, push: 4 }),
  ],
  muaythai: [
    tec("quick", "cotovelada", "Cotovelada", { damage: 0.06 }),
    tec("heavy", "canelada", "Canelada na perna", { damage: 0.13, slow: 4 }),
    tec("special", "joelhada", "Joelhada no clinch", { damage: 0.08, hold: "clinch" }),
  ],
  sumo: [
    tec("quick", "tapas", "Tapas de mão aberta", { push: 1.4 }),
    tec("heavy", "agarra_empurra", "Agarra e empurra", { damage: 0.05, hold: "push" }),
    tec("special", "empurrao", "Empurrão para fora da roda", { damage: 0.1, hold: "push" }),
  ],
  boxe: [
    tec("quick", "jab", "Jab", { windup: 0.13, dur: 0.38, damage: 0.05 }),
    tec("heavy", "cruzado", "Cruzado", { damage: 0.15 }),
    tec("special", "gancho", "Gancho", { stun: 1.1 }),
  ],
  judo: [
    tec("quick", "puxao", "Puxão que desequilibra", { damage: 0.045, stun: 0.34 }),
    tec("heavy", "ceifada", "Ceifada na perna", { damage: 0.12, down: 0.75 }),
    tec("special", "projecao", "Projeção por cima do ombro", { damage: 0.22, down: 1.15 }),
  ],
  karate: [
    tec("quick", "soco_reto", "Soco reto", { damage: 0.06 }),
    tec("heavy", "chute_frontal", "Chute frontal", { push: 3 }),
    tec("special", "chute_lateral", "Chute lateral", { crit: true, reach: 0.35 }),
  ],
  capoeira: [
    tec("quick", "bencao", "Bênção", { push: 1.2 }),
    tec("heavy", "rasteira", "Rasteira", { damage: 0.11, down: 0.7 }),
    tec("special", "meia_lua", "Meia-lua", { damage: 0.19, down: 0.6, unblockable: true }),
  ],
  taekwondo: [
    tec("quick", "chute_estalado", "Chute estalado", { damage: 0.05, reach: 0.2 }),
    tec("heavy", "chute_alto", "Chute alto", { reach: 0.25 }),
    tec("special", "chute_giratorio", "Chute giratório", {
      damage: 0.21,
      reach: 0.45,
      push: 4,
      stun: 0.75,
    }),
  ],
  kravmaga: [
    tec("quick", "palma", "Palma da mão"),
    tec("heavy", "dedo_no_olho", "Dedo no olho", { damage: 0.09, blind: 4 }),
    tec("special", "golpe_garganta", "Golpe na garganta", {
      damage: 0.15,
      drain: 0.4,
      faint: true,
    }),
  ],
};
const KIND: Record<AttackKind, 0 | 1 | 2> = { quick: 0, heavy: 1, special: 2 };
export const techniqueOf = (style: FightStyle, kind: AttackKind): Technique =>
  TECHNIQUES[style][KIND[kind]];
/** distância até onde o golpe do duelo pega, de centro a centro. */
export const duelReach = (style: FightStyle, kind: AttackKind): number =>
  1.12 + FIGHT_STYLES[style].reach * 0.45 + techniqueOf(style, kind).reach;

/** Golpe em campo por força: multiplica os números da arte. */
export const STRIKE_LEVELS: Record<
  StrikeLevel,
  {
    damage: number;
    windup: number;
    recovery: number;
    cooldown: number;
    reach: number;
    knockdown: number;
    push: number;
    effect: number;
  }
> = {
  1: {
    damage: 0.45,
    windup: 0.8,
    recovery: 0.7,
    cooldown: 0.7,
    reach: -0.05,
    knockdown: 0,
    push: 0.5,
    effect: 0,
  },
  2: {
    damage: 1,
    windup: 1,
    recovery: 1,
    cooldown: 1,
    reach: 0,
    knockdown: 0.8,
    push: 1,
    effect: 1,
  },
  3: {
    damage: 1.7,
    windup: 1.7,
    recovery: 1.4,
    cooldown: 1.6,
    reach: 0.1,
    knockdown: 9,
    push: 1.1,
    effect: 1,
  },
};
