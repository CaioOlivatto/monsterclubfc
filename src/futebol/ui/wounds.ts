// Partes do corpo na tela: cores da silhueta e nomes.
import type { BodyZone, PlayerState, Wounds } from "../sim/types.ts";
import { ZONES } from "../sim/wounds.ts";

/** Nível de luta de 0 a 100: média de golpe, resistência e técnica. */
export const fightLevel = (p: PlayerState) => {
  const v = Object.values(p.def.fightAttrs) as number[];
  return Math.round(v.reduce((a, b) => a + b, 0) / v.length);
};

export { ZONES };
export const ZONE_NAME: Record<BodyZone, string> = {
  face: "no rosto",
  armL: "no braço esquerdo",
  armR: "no braço direito",
  body: "no tronco",
  legL: "na perna esquerda",
  legR: "na perna direita",
};
export const woundColor = (v: number) =>
  v < 0.1
    ? "#64748b"
    : v < 0.35
      ? "#facc15"
      : v < 0.55
        ? "#fb923c"
        : v < 0.7
          ? "#f43f5e"
          : "#b91c1c";
export const worstZone = (w: Wounds | undefined): BodyZone | null => {
  if (!w) return null;
  const z = ZONES.reduce((a, b) => (w[b] > w[a] ? b : a));
  return w[z] >= 0.1 ? z : null;
};
