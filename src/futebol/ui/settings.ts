// Preferências da partida, guardadas só neste navegador.
import type { Difficulty, FormationId } from "../sim/types.ts";
import { FORMATION_IDS } from "../sim/formations.ts";

export type QualityId = "auto" | "baixa" | "media" | "alta";
export interface MatchSettings {
  home: string;
  away: string;
  formations: [FormationId, FormationId];
  difficulty: Difficulty;
  adaptive: boolean;
  halfMinutes: number;
  quality: QualityId;
  volume: number;
  muted: boolean;
  /** "fight": o time joga sozinho e você comanda a luta. */
  humanMode: "fight" | "full";
  /** respingos, cortes e manchas de sangue. */
  blood: boolean;
}
const KEY = "monster-club-futebol:ajustes";
export const DEFAULTS: MatchSettings = {
  home: "",
  away: "",
  formations: ["4-4-2", "4-3-3"],
  difficulty: "normal",
  adaptive: true,
  halfMinutes: 4,
  quality: "auto",
  volume: 0.7,
  muted: false,
  humanMode: "fight",
  blood: true,
};
export const DIFFICULTIES: { id: Difficulty; label: string }[] = [
  { id: "facil", label: "Fácil" },
  { id: "normal", label: "Normal" },
  { id: "dificil", label: "Difícil" },
  { id: "lenda", label: "Lenda" },
];
export const QUALITIES: { id: QualityId; label: string }[] = [
  { id: "auto", label: "Automática" },
  { id: "baixa", label: "Baixa" },
  { id: "media", label: "Média" },
  { id: "alta", label: "Alta" },
];
export const HALVES = [2, 4, 6, 10];
export const MAIN_FORMATIONS: FormationId[] = ["4-4-2", "4-3-3", "3-5-2", "4-2-3-1"];

export function loadSettings(): MatchSettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<MatchSettings>,
      d = DEFAULTS;
    const form = (f: unknown, alt: FormationId) =>
      FORMATION_IDS.includes(f as FormationId) ? (f as FormationId) : alt;
    return {
      home: typeof s.home === "string" ? s.home : d.home,
      away: typeof s.away === "string" ? s.away : d.away,
      formations: [
        form(s.formations?.[0], d.formations[0]),
        form(s.formations?.[1], d.formations[1]),
      ],
      difficulty: DIFFICULTIES.some((x) => x.id === s.difficulty) ? s.difficulty! : d.difficulty,
      adaptive: s.adaptive ?? d.adaptive,
      halfMinutes: HALVES.includes(s.halfMinutes!) ? s.halfMinutes! : d.halfMinutes,
      quality: QUALITIES.some((x) => x.id === s.quality) ? s.quality! : d.quality,
      volume: typeof s.volume === "number" ? Math.max(0, Math.min(1, s.volume)) : d.volume,
      muted: !!s.muted,
      humanMode: s.humanMode === "full" ? "full" : "fight",
      blood: s.blood ?? d.blood,
    };
  } catch {
    return { ...DEFAULTS, formations: [...DEFAULTS.formations] };
  }
}
export function saveSettings(s: MatchSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* navegação privada: segue sem salvar */
  }
}
