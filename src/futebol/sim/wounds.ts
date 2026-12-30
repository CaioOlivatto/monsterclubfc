// Machucados por parte do corpo: onde cada arte pega e quanto cada parte atrapalha.
// O machucado só sobe durante a partida. Perda máxima de 35%, já somada ao efeito da vida.
import type { BodyZone, FightStyle, PlayerDef, PlayerState, Wounds } from "./types.ts";
import { clamp, fitness, mulberry } from "./util.ts";

export const ZONES: readonly BodyZone[] = ["face", "armL", "armR", "body", "legL", "legR"];
/** o que sobra, no mínimo, de qualquer capacidade de quem está machucado. */
export const WOUND_FLOOR = 0.65;
/** machucado por ponto de vida perdido. */
const GAIN = 1.6;
/** de onde parte a parte lesionada, por gravidade. */
const INJURY_WOUND = { leve: 0.4, moderada: 0.6, grave: 0.85 } as const;

export const noWounds = (): Wounds => ({ face: 0, armL: 0, armR: 0, body: 0, legL: 0, legR: 0 });

export type HitKind = "field" | "quick" | "heavy" | "special";
/** peso de [cara, braço, tronco, perna] por arte e tipo de golpe. */
type W = readonly [number, number, number, number];
const AIM: Record<FightStyle, Record<HitKind, W>> = {
  jiujitsu: {
    field: [0, 7, 2, 1],
    quick: [2, 5, 2, 1],
    heavy: [0, 7, 1, 2],
    special: [0, 10, 0, 0],
  },
  wrestling: {
    field: [0, 1, 3, 6],
    quick: [2, 2, 4, 2],
    heavy: [1, 1, 5, 3],
    special: [2, 2, 6, 0],
  },
  kungfu: { field: [4, 2, 4, 0], quick: [4, 3, 3, 0], heavy: [4, 1, 5, 0], special: [3, 0, 7, 0] },
  muaythai: {
    field: [0, 0, 1, 9],
    quick: [1, 1, 1, 7],
    heavy: [1, 0, 3, 6],
    special: [6, 0, 4, 0],
  },
  sumo: { field: [2, 1, 7, 0], quick: [4, 1, 5, 0], heavy: [2, 1, 7, 0], special: [1, 1, 6, 2] },
  boxe: { field: [8, 0, 2, 0], quick: [7, 1, 2, 0], heavy: [7, 0, 3, 0], special: [10, 0, 0, 0] },
  judo: { field: [0, 4, 5, 1], quick: [1, 5, 3, 1], heavy: [0, 4, 5, 1], special: [1, 3, 6, 0] },
  karate: { field: [3, 1, 6, 0], quick: [3, 1, 5, 1], heavy: [4, 0, 6, 0], special: [6, 0, 4, 0] },
  capoeira: {
    field: [6, 1, 2, 1],
    quick: [3, 1, 2, 4],
    heavy: [6, 1, 3, 0],
    special: [8, 0, 2, 0],
  },
  taekwondo: {
    field: [3, 1, 6, 0],
    quick: [1, 1, 5, 3],
    heavy: [6, 0, 4, 0],
    special: [8, 0, 2, 0],
  },
  kravmaga: {
    field: [6, 1, 3, 0],
    quick: [7, 1, 2, 0],
    heavy: [10, 0, 0, 0],
    special: [10, 0, 0, 0],
  },
};

/** a mão forte de quem bate pega mais o lado esquerdo de quem apanha. */
const limb = (rng: () => number, k: "arm" | "leg"): BodyZone => (rng() < 0.6 ? `${k}L` : `${k}R`);
export const armZone = (rng: () => number): BodyZone => limb(rng, "arm");

/** parte atingida, sorteada pela seed. */
export function pickZone(rng: () => number, style: FightStyle, kind: HitKind): BodyZone {
  const [face, arm, body, leg] = AIM[style][kind];
  let k = rng() * (face + arm + body + leg);
  if ((k -= face) < 0) return "face";
  if ((k -= arm) < 0) return limb(rng, "arm");
  if ((k -= body) < 0) return "body";
  return leg > 0 ? limb(rng, "leg") : "body";
}

export function wound(p: PlayerState, zone: BodyZone, damage: number): void {
  const w = (p.wounds ??= noWounds());
  w[zone] = clamp(w[zone] + Math.max(0, damage) * GAIN, w[zone], 1);
}
/** a parte lesionada fica marcada pelo menos conforme a gravidade. */
export function injure(p: PlayerState, zone: BodyZone, severity: keyof typeof INJURY_WOUND): void {
  const w = (p.wounds ??= noWounds());
  p.injuryZone = zone;
  w[zone] = Math.max(w[zone], INJURY_WOUND[severity]);
}
/** lesão trazida de outra partida: já entra com uma parte machucada. */
export function inherited(def: PlayerDef, seed: number, id: number): Wounds {
  const w = noWounds();
  if (def.injured) {
    // sorteio à parte: não mexe na sequência da partida
    const r = mulberry((seed ^ Math.imul(id + 1, 0x9e3779b1)) >>> 0);
    w[def.injuredZone ?? ZONES[Math.floor(r() * ZONES.length)]] = 0.5;
  }
  return w;
}

/** duas partes iguais: a pior manda, a outra soma um pouco. */
const pair = (a: number, b: number) => Math.max(a, b) * 0.75 + Math.min(a, b) * 0.25;
const cut = (loss: number, base = 1) => Math.max(WOUND_FLOOR, base * (1 - loss));

/** cara: pontaria de passe e chute. */
export const aimOf = (p: PlayerState) => cut(0.3 * (p.wounds?.face ?? 0), fitness(p));
/** perna: corrida, já com a vida. */
export const paceOf = (p: PlayerState) =>
  cut(p.wounds ? 0.28 * pair(p.wounds.legL, p.wounds.legR) : 0, fitness(p));
/** perna: altura do salto e alcance do mergulho. */
export const springOf = (p: PlayerState) =>
  cut(p.wounds ? 0.35 * pair(p.wounds.legL, p.wounds.legR) : 0);
/** moral: até 12% a menos para quem fugiu, até 8% a mais para quem venceu. */
const spirit = (p: PlayerState) => {
  const m = clamp(p.morale ?? 0, -1, 1);
  return m < 0 ? 1 + 0.12 * m : 1 + 0.08 * m;
};
export function cheer(p: PlayerState, d: number): void {
  p.morale = clamp((p.morale ?? 0) + d, -1, 1);
}
/** resistência: quanto aguenta, só pela moral. */
export const gritOf = (p: PlayerState) => spirit(p);
/** braço: força do golpe, desarme e guarda. */
export const armOf = (p: PlayerState) =>
  cut(p.wounds ? 0.35 * pair(p.wounds.armL, p.wounds.armR) : 0, spirit(p));
/** tronco: recuperação do fôlego. */
export const breathOf = (p: PlayerState) => cut(0.35 * (p.wounds?.body ?? 0), spirit(p));

/** corpo do jogador para o resumo final. */
export const bodySummary = (
  p: PlayerState,
): { wounds: Wounds; injuryZone: BodyZone | null; suspension: number } => ({
  /** jogos de gancho por brigar com o juiz: 0, 4 ou 5 */ suspension: p.suspension ?? 0,
  wounds: { ...(p.wounds ?? noWounds()) },
  injuryZone: p.injuryZone ?? null,
});
