// Times fictícios da partida. Nomes de criaturas inventados para este jogo.
import type { Attrs, FightStyle, PlayerDef, Role, TeamDef } from "../sim/types.ts";

const ARTS: Record<string, FightStyle> = {
  Fornalho: "sumo",
  Chispeco: "taekwondo",
  Brasudo: "wrestling",
  Fuligor: "muaythai",
  Faiscol: "capoeira",
  Cinzeco: "kravmaga",
  Tiçudo: "karate",
  Crepito: "kungfu",
  Ardelico: "taekwondo",
  Labaruco: "boxe",
  Queimor: "capoeira",
  Concharro: "judo",
  Escamil: "kungfu",
  Ancorudo: "sumo",
  Recifor: "jiujitsu",
  Espumeco: "capoeira",
  Lodaque: "wrestling",
  Salgor: "kravmaga",
  Nadirol: "karate",
  Ondrico: "taekwondo",
  Baiacor: "sumo",
  Marulho: "muaythai",
};

function p(
  name: string,
  number: number,
  role: Role,
  velocidade: number,
  aceleracao: number,
  passe: number,
  chute: number,
  drible: number,
  defesa: number,
  fisico: number,
  goleiro: number,
): PlayerDef {
  const attrs: Attrs = { velocidade, aceleracao, passe, chute, drible, defesa, fisico, goleiro };
  // Quem é forte bate e aguenta mais; quem dribla bem tem mais técnica de luta.
  const c = (v: number) => Math.max(1, Math.min(99, Math.round(v)));
  const fightAttrs = {
    golpe: c(fisico * 0.7 + chute * 0.3),
    resistencia: c(fisico * 0.75 + defesa * 0.25),
    tecnica: c(drible * 0.5 + aceleracao * 0.3 + defesa * 0.2),
  };
  return { name, number, role, attrs, fight: ARTS[name] ?? "boxe", fightAttrs };
}

/** Rápido, intenso e finalizador; paga com passe e defesa um pouco piores. */
const CHAMAS: TeamDef = {
  id: "chamas_rubras",
  name: "Chamas Rubras",
  short: "CHA",
  crest: "/assets/crest-chamas.webp",
  colors: {
    shirt: "#E01B24",
    shirtAlt: "#FF9A1F",
    shorts: "#15110F",
    socks: "#15110F",
    number: "#FFF3D6",
    keeper: "#FFD21F",
    skin: "#9A4B2C",
  },
  style: { pressao: 0.82, linha: 0.68, verticalidade: 0.62 },
  players: [
    //                         vel ace pas chu dri def fis gol
    p("Fornalho", 1, "GOL", 54, 60, 58, 30, 34, 38, 74, 76),
    p("Chispeco", 2, "LAT", 82, 83, 66, 54, 68, 67, 68, 8),
    p("Brasudo", 3, "ZAG", 66, 64, 58, 44, 44, 78, 85, 9),
    p("Fuligor", 4, "ZAG", 71, 69, 63, 42, 50, 76, 78, 7),
    p("Faiscol", 6, "LAT", 84, 81, 68, 56, 70, 65, 66, 6),
    p("Cinzeco", 5, "VOL", 73, 74, 71, 60, 63, 75, 81, 8),
    p("Tiçudo", 8, "VOL", 75, 76, 74, 69, 70, 70, 78, 6),
    p("Crepito", 10, "MEI", 77, 81, 78, 75, 80, 50, 62, 5),
    p("Ardelico", 7, "PON", 88, 87, 69, 73, 81, 41, 60, 5),
    p("Labaruco", 9, "ATA", 80, 79, 63, 84, 73, 34, 80, 6),
    p("Queimor", 11, "PON", 86, 88, 67, 76, 79, 43, 63, 7),
  ],
};

/** Passe, marcação e organização; espera e sai em contra-ataque com dois atacantes velozes. */
const MARES: TeamDef = {
  id: "mares_profundas",
  name: "Marés Profundas",
  short: "MAR",
  crest: "/assets/crest-mares.webp",
  colors: {
    shirt: "#2F9BFF",
    shirtAlt: "#0B2A6B",
    shorts: "#F4F9FF",
    socks: "#F4F9FF",
    number: "#FFFFFF",
    keeper: "#D94BE0",
    skin: "#7FD6CF",
  },
  style: { pressao: 0.42, linha: 0.4, verticalidade: 0.74 },
  players: [
    p("Concharro", 1, "GOL", 52, 58, 66, 28, 36, 40, 76, 80),
    p("Escamil", 2, "LAT", 78, 77, 72, 52, 66, 72, 68, 7),
    p("Ancorudo", 3, "ZAG", 63, 61, 64, 45, 43, 82, 87, 9),
    p("Recifor", 4, "ZAG", 68, 67, 70, 41, 51, 80, 79, 8),
    p("Espumeco", 6, "LAT", 79, 80, 74, 55, 69, 69, 65, 6),
    p("Lodaque", 5, "VOL", 67, 66, 75, 56, 58, 80, 82, 8),
    p("Salgor", 8, "VOL", 71, 70, 79, 66, 67, 74, 75, 7),
    p("Nadirol", 10, "MEI", 73, 76, 86, 74, 81, 52, 61, 5),
    p("Ondrico", 7, "PON", 85, 84, 74, 71, 80, 48, 60, 5),
    p("Baiacor", 9, "ATA", 76, 74, 68, 81, 70, 38, 82, 6),
    p("Marulho", 11, "ATA", 87, 86, 70, 77, 77, 39, 64, 7),
  ],
};

export const TEAMS: TeamDef[] = [CHAMAS, MARES];
