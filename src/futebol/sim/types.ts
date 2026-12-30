// CONTRATO entre simulação, IA, gráficos e som. Mudança aqui é decisão do arquiteto.
// Unidades: metros, segundos, radianos. Eixos: x = comprimento, z = largura, y = altura.
// A simulação é TypeScript puro (sem DOM/three), determinística e roda em passo fixo DT.

export type TeamId = 0 | 1;
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Role = "GOL" | "ZAG" | "LAT" | "VOL" | "MEI" | "PON" | "ATA";
export type FormationId =
  | "4-4-2"
  | "4-3-3"
  | "3-5-2"
  | "4-2-3-1"
  | "4-1-4-1"
  | "4-4-1-1"
  | "4-5-1"
  | "4-2-4"
  | "4-3-2-1"
  | "4-1-2-1-2"
  | "3-4-3"
  | "3-6-1"
  | "3-4-2-1"
  | "5-3-2"
  | "5-4-1"
  | "5-2-3"; // as 16 do jogo de gestão
export type Difficulty = "facil" | "normal" | "dificil" | "lenda";

/** Atributos 1..99. */
export interface Attrs {
  velocidade: number;
  aceleracao: number;
  passe: number;
  chute: number;
  drible: number;
  defesa: number;
  fisico: number;
  goleiro: number;
}
export interface PlayerDef {
  name: string;
  number: number;
  role: Role;
  attrs: Attrs;
}
export interface TeamStyle {
  /** 0..1: linha de pressão alta. */ pressao: number;
  /** 0..1: altura da linha defensiva. */ linha: number;
  /** 0..1: verticalidade (passe direto x posse). */ verticalidade: number;
}
export interface TeamDef {
  id: string;
  name: string;
  short: string; // short: 3 letras do placar
  crest: string; // caminho público da imagem do escudo
  colors: {
    shirt: string;
    shirtAlt: string;
    shorts: string;
    socks: string;
    number: string;
    keeper: string;
    skin: string;
  };
  style: TeamStyle;
  /** 11 titulares, índice 0 = goleiro. A ordem 1..10 é encaixada nas vagas da formação pelo papel. */
  players: PlayerDef[];
}

export type PlayerAction =
  | "idle"
  | "run"
  | "kick"
  | "pass"
  | "tackle"
  | "slide"
  | "stumble"
  | "header"
  | "dive"
  | "catch"
  | "hold"
  | "throw"
  | "celebrate";

export interface PlayerState {
  id: number; // 0..21 (0..10 = time 0; 11..21 = time 1; 0 e 11 goleiros)
  team: TeamId;
  index: number; // 0..10 dentro do time
  def: PlayerDef;
  role: Role; // papel na formação atual
  slot: { x: number; z: number }; // posição-base normalizada (-1..1) com o time atacando +x
  pos: Vec3;
  vel: Vec3;
  facing: number; // atan2(dirZ, dirX)
  stamina: number; // 0..1
  action: PlayerAction;
  actionTime: number; // segundos desde o começo da ação
  actionDur: number; // duração total (0 = contínua)
  actionDir: Vec3; // direção do mergulho/chute/carrinho (y = altura do mergulho em m)
  sentOff: boolean;
  yellows: number;
  /** segundos até poder tocar na bola de novo (após chutar/ser desarmado). */
  touchCooldown: number;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  spin: Vec3; // rad/s; eixo y = curva lateral (Magnus)
  owner: number | null; // jogador conduzindo / goleiro segurando
  held: boolean; // true quando está nas mãos (goleiro ou lateral)
  lastTouch: number | null;
}

export type Phase =
  | "kickoff"
  | "play"
  | "throwIn"
  | "corner"
  | "goalKick"
  | "freeKick"
  | "penalty"
  | "goal"
  | "halfTime"
  | "fullTime";

export type KickType = "short" | "long" | "through" | "cross" | "shot" | "clear";
export interface KickCommand {
  type: KickType;
  /** direção desejada no plano (não precisa estar normalizada). */
  dirX: number;
  dirZ: number;
  /** 0..1 */ power: number;
  /** alvo pretendido; a simulação antecipa a corrida dele. */ targetId?: number;
  /** -1..1 efeito lateral. */ curve?: number;
  /** só para "shot": ponto mirado no gol. z em metros, y em metros. */
  aim?: { z: number; y: number };
}
/** ÚNICA forma de agir em campo, igual para humano e IA: a IA não tem como trapacear. */
export interface PlayerCommand {
  moveX: number;
  moveZ: number; // vetor no mundo, |v| <= 1
  sprint: boolean;
  /** conduzir curto e de corpo entre a bola e o rival. */ shield?: boolean;
  kick?: KickCommand;
  tackle?: "stand" | "slide";
  /** drible: toque de lado/arrancada para passar pelo marcador. */
  skill?: { dirX: number; dirZ: number };
  /** só goleiro: ponto (z,y) na linha para onde mergulhar. */
  dive?: { z: number; y: number };
}

/** Entrada humana já traduzida para o mundo. *Down = segurando; *Up = soltou neste passo. */
export interface HumanInput {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  passDown: boolean;
  passUp: boolean; // passe curto / (defesa) pressionar com o controlado
  lobDown: boolean;
  lobUp: boolean; // lançamento; na ponta vira cruzamento / (defesa) carrinho
  throughDown: boolean;
  throughUp: boolean; // enfiada / (defesa) 2º marcador pressiona
  shootDown: boolean;
  shootUp: boolean; // chute com força / (defesa) desarme em pé
  skill: boolean; // drible (borda)
  switchPlayer: boolean; // troca (borda)
}

export type MatchEventType =
  | "whistle"
  | "kick"
  | "pass"
  | "shot"
  | "bounce"
  | "post"
  | "net"
  | "goal"
  | "save"
  | "catch"
  | "tackle"
  | "foul"
  | "yellow"
  | "red"
  | "offside"
  | "throwIn"
  | "corner"
  | "goalKick"
  | "freeKick"
  | "penalty"
  | "halfTime"
  | "fullTime"
  | "kickoff"
  | "nearMiss"
  | "skill";
export interface MatchEvent {
  type: MatchEventType;
  t: number; // tempo de simulação
  team?: TeamId;
  player?: number; // autor (em goal: quem marcou; team = quem ganhou o gol)
  ownGoal?: boolean;
  assist?: number;
  /** intensidade 0..1 (som) */ power?: number;
  /** apito: curto, longo ou final */ whistle?: "short" | "long" | "final";
  pos?: Vec3;
}

export interface TeamStats {
  goals: number;
  shots: number;
  shotsOnTarget: number;
  possession: number; // segundos de posse
  passes: number;
  passesOk: number;
  fouls: number;
  corners: number;
  offsides: number;
  yellows: number;
  reds: number;
  saves: number;
  tackles: number;
}

export interface MatchConfig {
  teams: [TeamDef, TeamDef];
  formations: [FormationId, FormationId];
  difficulty: Difficulty;
  /** dificuldade se ajusta ao desempenho do humano, só em decisão/reação. */ adaptive: boolean;
  /** minutos REAIS por tempo (1..15). */ halfMinutes: number;
  /** quem é humano por time; [true,false] = padrão. [false,false] = IA x IA (testes). */
  human: [boolean, boolean];
  seed: number;
}

export interface SetPiece {
  phase: Phase;
  team: TeamId;
  pos: Vec3;
  taker: number;
  /** segundos até liberar a cobrança (jogadores se posicionam). */ wait: number;
}

export interface MatchState {
  config: MatchConfig;
  t: number; // tempo de simulação (s)
  phase: Phase;
  phaseTime: number;
  half: 1 | 2;
  /** relógio de jogo em segundos (0..5400+), já convertido. */ clock: number;
  /** acréscimo do tempo atual em minutos de jogo, definido perto do fim. */ stoppage: number;
  /** sentido de ataque de cada time em x; troca no 2º tempo. */ attackDir: [1 | -1, 1 | -1];
  players: PlayerState[]; // 22, sempre nesta ordem
  ball: BallState;
  score: [number, number];
  setPiece: SetPiece | null;
  /** jogador controlado por humano em cada time (ou null). */ controlled: [
    number | null,
    number | null,
  ];
  /** 0..1 barra de força do humano e tipo carregando. */
  charge: [{ type: KickType; value: number } | null, { type: KickType; value: number } | null];
  /** alvo de passe previsto, para o HUD destacar. */ passTarget: [number | null, number | null];
  stats: [TeamStats, TeamStats];
  scorers: { team: TeamId; player: number; minute: number; ownGoal: boolean }[];
  /** nível efetivo da IA 0..1 (dificuldade + adaptação). */ aiLevel: [number, number];
}
