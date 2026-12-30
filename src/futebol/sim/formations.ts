import type { FormationId, Role } from "./types.ts";
export interface Slot {
  role: Role;
  x: number;
  z: number;
}
/** Time atacando +x: x -1 = próprio gol, z -1..1 = largura. Índice 0 = goleiro. */
const BASE: Partial<Record<FormationId, Slot[]>> = {
  "4-4-2": [
    { role: "GOL", x: -0.95, z: 0 },
    { role: "LAT", x: -0.6, z: -0.7 },
    { role: "ZAG", x: -0.68, z: -0.24 },
    { role: "ZAG", x: -0.68, z: 0.24 },
    { role: "LAT", x: -0.6, z: 0.7 },
    { role: "MEI", x: -0.18, z: -0.72 },
    { role: "VOL", x: -0.3, z: -0.22 },
    { role: "VOL", x: -0.3, z: 0.22 },
    { role: "MEI", x: -0.18, z: 0.72 },
    { role: "ATA", x: 0.2, z: -0.2 },
    { role: "ATA", x: 0.2, z: 0.2 },
  ],
  "4-3-3": [
    { role: "GOL", x: -0.95, z: 0 },
    { role: "LAT", x: -0.6, z: -0.7 },
    { role: "ZAG", x: -0.68, z: -0.24 },
    { role: "ZAG", x: -0.68, z: 0.24 },
    { role: "LAT", x: -0.6, z: 0.7 },
    { role: "VOL", x: -0.36, z: 0 },
    { role: "MEI", x: -0.16, z: -0.34 },
    { role: "MEI", x: -0.16, z: 0.34 },
    { role: "PON", x: 0.16, z: -0.72 },
    { role: "ATA", x: 0.26, z: 0 },
    { role: "PON", x: 0.16, z: 0.72 },
  ],
  "3-5-2": [
    { role: "GOL", x: -0.95, z: 0 },
    { role: "ZAG", x: -0.66, z: -0.42 },
    { role: "ZAG", x: -0.7, z: 0 },
    { role: "ZAG", x: -0.66, z: 0.42 },
    { role: "LAT", x: -0.24, z: -0.82 },
    { role: "VOL", x: -0.36, z: -0.2 },
    { role: "VOL", x: -0.36, z: 0.2 },
    { role: "LAT", x: -0.24, z: 0.82 },
    { role: "MEI", x: -0.04, z: 0 },
    { role: "ATA", x: 0.22, z: -0.22 },
    { role: "ATA", x: 0.22, z: 0.22 },
  ],
  "4-2-3-1": [
    { role: "GOL", x: -0.95, z: 0 },
    { role: "LAT", x: -0.6, z: -0.7 },
    { role: "ZAG", x: -0.68, z: -0.24 },
    { role: "ZAG", x: -0.68, z: 0.24 },
    { role: "LAT", x: -0.6, z: 0.7 },
    { role: "VOL", x: -0.36, z: -0.2 },
    { role: "VOL", x: -0.36, z: 0.2 },
    { role: "PON", x: 0.02, z: -0.68 },
    { role: "MEI", x: -0.02, z: 0 },
    { role: "PON", x: 0.02, z: 0.68 },
    { role: "ATA", x: 0.26, z: 0 },
  ],
};

/** Todas as formações que a Escalação do Monster Club oferece. */
export const FORMATION_IDS: FormationId[] = [
  "4-4-2",
  "4-3-3",
  "3-5-2",
  "4-2-3-1",
  "4-1-4-1",
  "4-4-1-1",
  "4-5-1",
  "4-2-4",
  "4-3-2-1",
  "4-1-2-1-2",
  "3-4-3",
  "3-6-1",
  "3-4-2-1",
  "5-3-2",
  "5-4-1",
  "5-2-3",
];

/** Monta as vagas a partir das linhas do nome (ex.: "4-1-4-1"), da defesa para o ataque. */
function build(id: FormationId): Slot[] {
  const lines = id.split("-").map(Number);
  const slots: Slot[] = [{ role: "GOL", x: -0.95, z: 0 }];
  const last = lines.length - 1;
  lines.forEach((n, line) => {
    const x =
      line === 0
        ? -0.67
        : line === last
          ? 0.24
          : -0.36 + ((line - 1) * 0.36) / Math.max(1, last - 2) + (last === 2 ? 0.12 : 0);
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      const spread =
        n >= 5
          ? 0.82
          : n === 4
            ? 0.72
            : n === 3
              ? line === 0
                ? 0.42
                : line === last
                  ? 0.72
                  : 0.36
              : 0.22;
      const wide = Math.abs(u) > 0.9 && n >= 4;
      let role: Role;
      if (line === 0) role = wide ? "LAT" : "ZAG";
      else if (line === last) role = n >= 3 && Math.abs(u) > 0.9 ? "PON" : "ATA";
      else role = line === 1 && !wide && last > 2 ? "VOL" : "MEI";
      slots.push({ role, x: line === 0 && wide ? x + 0.07 : x, z: u * spread });
    }
  });
  return slots;
}

export const FORMATIONS = Object.fromEntries(
  FORMATION_IDS.map((id) => [id, BASE[id] ?? build(id)]),
) as Record<FormationId, Slot[]>;
