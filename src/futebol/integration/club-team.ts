// Converte o clube real do Monster Club FC em um time da partida. Puro: não lê nem grava nada.
import { FORMATIONS } from "../sim/formations.ts";
import type {
  Attrs,
  FightAttrs,
  FightStyle,
  FormationId,
  PlayerDef,
  Role,
  TeamDef,
} from "../sim/types.ts";

export type ClubElement = "fogo" | "agua" | "terra" | "ar" | "gelo";

/** Só as colunas de `creatures` que a partida usa. */
export interface ClubCreature {
  id: string;
  name: string;
  overall: number;
  suggested_position: string | null;
  attr_defender: number;
  attr_passar: number;
  attr_atacar: number;
  attr_tecnica: number;
  attr_forca: number;
  attr_pique: number;
  attr_maos: number;
  attr_concentracao: number;
  attr_elasticidade: number;
  element?: string | null;
  injury_matches_remaining: number | null;
  injury_severity?: string | null;
  retired: boolean;
}
export interface ClubIdentity {
  id: string;
  name: string;
  starterKey?: string | null;
  element?: string | null;
  primary?: string | null;
  secondary?: string | null;
  strategy?: string | null;
}
export interface ClubStarter {
  slot: number;
  role: string;
  creature_id: string | null;
}

const CREST: Record<string, string> = {
  titas_pedra: "titas",
  furacoes_vento: "furacoes",
  chamas_rubras: "chamas",
  mares_profundas: "mares",
  laminas_gelo: "laminas",
  guardioes_mistos: "guardioes",
  terra: "titas",
  ar: "furacoes",
  fogo: "chamas",
  agua: "mares",
  gelo: "laminas",
  mesclado: "guardioes",
};
const PALETTE: Record<string, { primary: string; secondary: string; skin: string }> = {
  fogo: { primary: "#E01B24", secondary: "#FF9A1F", skin: "#9A4B2C" },
  agua: { primary: "#2F9BFF", secondary: "#0B2A6B", skin: "#7FD6CF" },
  terra: { primary: "#B4692B", secondary: "#F2C879", skin: "#8C7A5B" },
  ar: { primary: "#A78BFA", secondary: "#F5F3FF", skin: "#C9BDEB" },
  gelo: { primary: "#67E8F9", secondary: "#0E4A66", skin: "#BFE3F2" },
  mesclado: { primary: "#10B981", secondary: "#FACC15", skin: "#8FBF7A" },
};
const KEY_ELEMENT: Record<string, string> = {
  titas_pedra: "terra",
  furacoes_vento: "ar",
  chamas_rubras: "fogo",
  mares_profundas: "agua",
  laminas_gelo: "gelo",
  guardioes_mistos: "mesclado",
};
const HEX = /^#[0-9a-f]{6}$/i;

const clamp = (v: number) => Math.max(1, Math.min(99, Math.round(Number.isFinite(v) ? v : 40)));

/** Atributos do jogo de gestão para os da partida. Goleiros usam mãos, elasticidade e concentração. */
export function creatureAttrs(c: ClubCreature, keeper: boolean): Attrs {
  return {
    velocidade: clamp(c.attr_pique),
    aceleracao: clamp(c.attr_pique * 0.75 + c.attr_tecnica * 0.25),
    passe: clamp(c.attr_passar),
    chute: clamp(c.attr_atacar),
    drible: clamp(c.attr_tecnica),
    defesa: clamp(c.attr_defender),
    fisico: clamp(c.attr_forca),
    goleiro: keeper
      ? clamp(c.attr_maos * 0.4 + c.attr_elasticidade * 0.35 + c.attr_concentracao * 0.25)
      : 5,
  };
}

// Cada elemento puxa para artes que combinam com ele; a escolha é fixa por criatura.
const ELEMENT_STYLES: Record<string, FightStyle[]> = {
  fogo: ["boxe", "muaythai", "karate", "kungfu"],
  agua: ["jiujitsu", "judo", "capoeira", "kungfu"],
  terra: ["sumo", "wrestling", "judo", "boxe"],
  ar: ["taekwondo", "capoeira", "kungfu", "karate"],
  gelo: ["karate", "taekwondo", "jiujitsu", "wrestling"],
};
const KEEPER_STYLES: FightStyle[] = ["sumo", "judo", "jiujitsu", "wrestling"];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** Arte marcial da criatura: sempre a mesma para o mesmo id, sem depender do banco. */
export function creatureFightStyle(
  id: string,
  element: string | null | undefined,
  keeper: boolean,
): FightStyle {
  // 11ª arte: um em cada nove, sem mexer na arte dos outros
  if (!keeper && hash(id + ":krav") % 9 === 0) return "kravmaga";
  const options = keeper
    ? KEEPER_STYLES
    : (ELEMENT_STYLES[element ?? ""] ?? Object.values(ELEMENT_STYLES).flat());
  return options[hash(id) % options.length];
}
function fightAttrsFrom(
  forca: number,
  ataque: number,
  defesa: number,
  tecnica: number,
  pique: number,
): FightAttrs {
  return {
    golpe: clamp(forca * 0.7 + ataque * 0.3),
    resistencia: clamp(forca * 0.75 + defesa * 0.25),
    tecnica: clamp(tecnica * 0.5 + pique * 0.3 + defesa * 0.2),
  };
}

const lineOf = (r: Role) =>
  r === "GOL"
    ? "GOL"
    : r === "ZAG" || r === "LAT"
      ? "DEF"
      : r === "ATA" || r === "PON"
        ? "ATA"
        : "MEI";
const naturalLine = (p: string | null) =>
  p === "Goleiro" ? "GOL" : p === "Zagueiro" ? "DEF" : p === "Atacante" ? "ATA" : "MEI";

function shortName(name: string): string {
  const letters = name
    .normalize("NFD")
    .replace(/[^A-Za-z]/g, "")
    .toUpperCase();
  return (letters + "XXX").slice(0, 3);
}
function displayName(name: string): string {
  const first = name.trim().split(/[\s,]+/)[0] || "Criatura";
  return first.slice(0, 14);
}

function identity(club: ClubIdentity) {
  const element = KEY_ELEMENT[club.starterKey ?? ""] ?? club.element ?? "mesclado";
  const base = PALETTE[element] ?? PALETTE.mesclado;
  const shirt = club.primary && HEX.test(club.primary) ? club.primary : base.primary;
  const shirtAlt = club.secondary && HEX.test(club.secondary) ? club.secondary : base.secondary;
  return {
    crest: `/assets/crest-${CREST[club.starterKey ?? ""] ?? CREST[element] ?? "guardioes"}.webp`,
    colors: {
      shirt,
      shirtAlt,
      shorts: "#14121F",
      socks: shirt,
      number: "#FFFFFF",
      keeper: "#FFD21F",
      skin: base.skin,
    },
    style:
      club.strategy === "ofensiva"
        ? { pressao: 0.8, linha: 0.7, verticalidade: 0.65 }
        : club.strategy === "defensiva"
          ? { pressao: 0.3, linha: 0.3, verticalidade: 0.7 }
          : { pressao: 0.55, linha: 0.5, verticalidade: 0.5 },
  };
}

export const isInjured = (c: ClubCreature) => Number(c.injury_matches_remaining) > 0;

/** Titulares escalados que estão lesionados: o treinador decide se poupa ou joga a 50%. */
export function injuredStarters(starters: ClubStarter[], roster: ClubCreature[]): ClubCreature[] {
  const ids = new Set(starters.map((s) => s.creature_id));
  return roster.filter((c) => ids.has(c.id) && !c.retired && isInjured(c));
}

/** Os 11 da Escalação, na ordem das vagas. Lesionados, aposentados e vagas vazias são trocados pelo melhor disponível. */
export function clubToTeam(
  club: ClubIdentity,
  formation: string | null | undefined,
  starters: ClubStarter[],
  roster: ClubCreature[],
  /** lesionados que o treinador mandou jogar assim mesmo, a 50%. */
  playInjured: ReadonlySet<string> = new Set(),
): { team: TeamDef; formation: FormationId; replaced: number } {
  const id: FormationId =
    formation && formation in FORMATIONS ? (formation as FormationId) : "4-4-2";
  const slots = FORMATIONS[id];
  const fit = roster.filter((c) => !c.retired && (!isInjured(c) || playInjured.has(c.id)));
  const byId = new Map(fit.map((c) => [c.id, c]));
  if (fit.length < 11)
    throw new Error("Seu clube precisa de pelo menos 11 criaturas disponíveis para jogar.");
  const used = new Set<string>();
  const chosen: (ClubCreature | null)[] = slots.map((_, i) => {
    const wanted = starters.find((s) => Number(s.slot) === i)?.creature_id;
    const c = wanted ? byId.get(wanted) : undefined;
    if (!c || used.has(c.id)) return null;
    used.add(c.id);
    return c;
  });
  let replaced = 0;
  slots.forEach((slot, i) => {
    if (chosen[i]) return;
    replaced++;
    const free = fit.filter((c) => !used.has(c.id)).sort((a, b) => b.overall - a.overall);
    const c = free.find((x) => naturalLine(x.suggested_position) === lineOf(slot.role)) ?? free[0];
    used.add(c.id);
    chosen[i] = c;
  });
  const players: PlayerDef[] = slots.map((slot, i) => {
    const c = chosen[i]!;
    return {
      sourceId: c.id,
      name: displayName(c.name),
      number: i + 1,
      role: slot.role,
      attrs: creatureAttrs(c, i === 0),
      fight: creatureFightStyle(c.id, c.element, i === 0),
      fightAttrs: fightAttrsFrom(
        c.attr_forca,
        c.attr_atacar,
        c.attr_defender,
        c.attr_tecnica,
        c.attr_pique,
      ),
      injured: isInjured(c),
    };
  });
  return {
    team: { id: club.id, name: club.name, short: shortName(club.name), ...identity(club), players },
    formation: id,
    replaced,
  };
}

const RIVAL_NAMES = [
  "Garrão",
  "Tufonho",
  "Musgor",
  "Espinaldo",
  "Trovico",
  "Lascudo",
  "Névolo",
  "Raizeco",
  "Pedrisco",
  "Uivante",
  "Centelho",
];
const BIAS: Record<Role, Partial<Attrs>> = {
  GOL: { goleiro: 6, chute: -25, drible: -20 },
  ZAG: { defesa: 9, fisico: 8, velocidade: -5, chute: -18 },
  LAT: { velocidade: 7, aceleracao: 6, defesa: 3, chute: -10 },
  VOL: { defesa: 6, passe: 4, chute: -6 },
  MEI: { passe: 8, drible: 5, defesa: -10 },
  PON: { velocidade: 9, aceleracao: 8, drible: 7, defesa: -18 },
  ATA: { chute: 10, fisico: 4, defesa: -22 },
};
/** Adversário da CPU sem elenco legível: nomes nossos e atributos em torno da força real do time. */
export function cpuTeam(
  club: ClubIdentity,
  strength: number,
  formation: FormationId = "4-4-2",
): TeamDef {
  const s = clamp(strength);
  const styles = Object.values(ELEMENT_STYLES).flat();
  const own = ELEMENT_STYLES[KEY_ELEMENT[club.starterKey ?? ""] ?? club.element ?? ""] ?? styles;
  const players = FORMATIONS[formation].map((slot, i): PlayerDef => {
    const wobble = ((i * 37) % 7) - 3;
    const v = (k: keyof Attrs) => clamp(s + wobble + (BIAS[slot.role][k] ?? 0));
    return {
      name: RIVAL_NAMES[i],
      number: i + 1,
      role: slot.role,
      attrs: {
        velocidade: v("velocidade"),
        aceleracao: v("aceleracao"),
        passe: v("passe"),
        chute: v("chute"),
        drible: v("drible"),
        defesa: v("defesa"),
        fisico: v("fisico"),
        goleiro: slot.role === "GOL" ? v("goleiro") : 5,
      },
      // metade do time luta na arte do elemento; o resto varia
      fight:
        i === 0
          ? KEEPER_STYLES[hash(club.id) % KEEPER_STYLES.length]
          : i % 2
            ? own[(hash(club.id) + i) % own.length]
            : styles[(hash(club.id) + i * 7) % styles.length],
      fightAttrs: fightAttrsFrom(
        v("fisico"),
        v("chute"),
        v("defesa"),
        v("drible"),
        v("velocidade"),
      ),
    };
  });
  return { id: club.id, name: club.name, short: shortName(club.name), ...identity(club), players };
}
