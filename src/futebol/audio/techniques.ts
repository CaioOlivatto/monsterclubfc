// Descobre qual golpe da arte está saindo, para som e narração falarem da mesma coisa.
import type { FightStyle, MatchEvent, MatchState, StrikeLevel, TechniqueId } from "../sim/types.ts";

/** Os três golpes de cada arte: rápido, forte e especial (no campo, níveis 1, 2 e 3). */
export const ART_TECHNIQUES: Record<FightStyle, [TechniqueId, TechniqueId, TechniqueId]> = {
  jiujitsu: ["pegada", "queda", "mata_leao"],
  wrestling: ["gola", "entrada_pernas", "suplex"],
  kungfu: ["socos_corrente", "chute_rapido", "chute_voador"],
  muaythai: ["cotovelada", "canelada", "joelhada"],
  sumo: ["tapas", "agarra_empurra", "empurrao"],
  boxe: ["jab", "cruzado", "gancho"],
  judo: ["puxao", "ceifada", "projecao"],
  karate: ["soco_reto", "chute_frontal", "chute_lateral"],
  capoeira: ["bencao", "rasteira", "meia_lua"],
  taekwondo: ["chute_estalado", "chute_alto", "chute_giratorio"],
  kravmaga: ["palma", "dedo_no_olho", "golpe_garganta"],
};

/** Peso do golpe: o nível de campo quando vem no evento; no duelo, pelo tipo de golpe. */
export function strikeTier(e: MatchEvent, state: MatchState): StrikeLevel {
  if (e.level) return e.level;
  const action = e.player === undefined ? undefined : state.players[e.player]?.action;
  return action === "special" ? 3 : e.heavy || action === "heavy" ? 2 : 1;
}

export function techniqueOf(e: MatchEvent, state: MatchState): TechniqueId {
  const side = state.duel?.sides.find((d) => d.player === e.player);
  if (side?.technique) return side.technique;
  const art = e.fight ?? (e.player === undefined ? undefined : state.players[e.player]?.def?.fight);
  return ART_TECHNIQUES[art ?? "boxe"][strikeTier(e, state) - 1];
}
