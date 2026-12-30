// Uniforme final de cada time, resolvendo cores parecidas (o visitante troca).
import type { TeamDef } from "../sim/types.ts";

export interface Kit {
  shirt: string;
  alt: string;
  shorts: string;
  socks: string;
  number: string;
  keeper: string;
  keeperAlt: string;
  skin: string;
  accent: string;
  horn: string;
  /** 0 lisa, 1 listras verticais, 2 aros, 3 faixa diagonal, 4 metades */ pattern: number;
}

type RGB = [number, number, number];
export function rgb(c: string): RGB {
  let s = c.trim().replace("#", "");
  if (s.length === 3) s = s.replace(/./g, "$&$&");
  const n = parseInt(s.slice(0, 6), 16);
  return Number.isFinite(n) && s.length >= 6
    ? [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    : [128, 128, 128];
}
export const hex = (c: RGB) =>
  "#" +
  c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
export const mix = (a: string, b: string, t: number) => {
  const x = rgb(a),
    y = rgb(b);
  return hex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
};
const luma = (c: string) => {
  const [r, g, b] = rgb(c);
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
};
/** Distância perceptiva aproximada ("redmean"), 0..~765. */
export function colorDistance(a: string, b: string) {
  const x = rgb(a),
    y = rgb(b),
    m = (x[0] + y[0]) / 2;
  const d = [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  return Math.sqrt((2 + m / 256) * d[0] ** 2 + 4 * d[1] ** 2 + (2 + (255 - m) / 256) * d[2] ** 2);
}
export function hashText(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const CLASH = 210;
const readable = (bg: string, want: string) =>
  Math.abs(luma(bg) - luma(want)) > 0.3 ? want : luma(bg) > 0.5 ? "#101426" : "#ffffff";

function base(t: TeamDef): Kit {
  const c = t.colors;
  return {
    shirt: c.shirt,
    alt: c.shirtAlt,
    shorts: c.shorts,
    socks: c.socks,
    number: readable(c.shirt, c.number),
    keeper: c.keeper,
    keeperAlt: mix(c.keeper, luma(c.keeper) > 0.5 ? "#000000" : "#ffffff", 0.35),
    skin: c.skin,
    accent: mix(c.skin, c.shirt, 0.55),
    horn: "#e9dfc4",
    pattern: [0, 3, 2, 4, 1][hashText(t.id) % 5],
  };
}

export function resolveKits(teams: readonly [TeamDef, TeamDef]): [Kit, Kit] {
  const home = base(teams[0]),
    away = base(teams[1]);
  if (colorDistance(home.shirt, away.shirt) < CLASH) {
    const options = [teams[1].colors.shirtAlt, "#f4f6fb", "#171b30", "#facc15"];
    const pick = options.find((o) => colorDistance(o, home.shirt) >= CLASH) ?? "#f4f6fb";
    away.alt = teams[1].colors.shirt;
    away.shirt = pick;
    away.number = readable(pick, teams[1].colors.shirt);
    away.pattern = 0; // reserva sempre lisa: a cor do conflito fica só nos detalhes
    if (colorDistance(home.shorts, away.shorts) < 90) away.shorts = pick;
    if (colorDistance(home.socks, away.socks) < 90) away.socks = pick;
  }
  const used = [home.shirt, away.shirt];
  for (const k of [home, away]) {
    const options = [k.keeper, "#a3e635", "#fb923c", "#22d3ee", "#f472b6", "#facc15"];
    k.keeper = options.find((o) => used.every((u) => colorDistance(o, u) >= 190)) ?? k.keeper;
    k.keeperAlt = mix(k.keeper, luma(k.keeper) > 0.5 ? "#000000" : "#ffffff", 0.35);
    used.push(k.keeper);
  }
  return [home, away];
}

/** Cor da arbitragem: a primeira que não se confunde com nenhum uniforme nem goleiro. */
export function refereeColor(kits: readonly [Kit, Kit]): string {
  const used = kits.flatMap((k) => [k.shirt, k.keeper]),
    options = ["#1c1f2e", "#f5d90a", "#f97316", "#d4d4d8", "#14b8a6"];
  return options.find((o) => used.every((u) => colorDistance(o, u) >= 170)) ?? options[0];
}
