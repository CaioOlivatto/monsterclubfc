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
/** Arte marcial de cada jogador. Efeitos em sim/fight-styles.ts. */
export type FightStyle =
  | "jiujitsu"
  | "wrestling"
  | "kungfu"
  | "muaythai"
  | "sumo"
  | "boxe"
  | "judo"
  | "karate"
  | "capoeira"
  | "taekwondo"
  | "kravmaga";
/** Atributos de luta 1..99, crescem separados dos de futebol. */
export interface FightAttrs {
  golpe: number;
  resistencia: number;
  tecnica: number;
}
export type InjurySeverity = "leve" | "moderada" | "grave";

export interface PlayerDef {
  /** id da criatura no clube, quando houver. */
  sourceId?: string;
  fight: FightStyle;
  fightAttrs: FightAttrs;
  /** já entrou lesionado: joga a 50%. */
  injured?: boolean;
  /** parte já machucada de quem entra lesionado; ausente = sorteada pela seed. */
  injuredZone?: BodyZone;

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
  | "celebrate"
  // luta
  | "strike" // golpe em campo ou rápido no duelo (arte em def.fight)
  | "heavy" // golpe forte do duelo
  | "special" // especial da arte
  | "hit" // levou e cambaleou
  | "down" // caído
  | "getup"
  | "block"
  | "grabbed" // preso por agarrão
  | "stance" // guarda no duelo
  | "flee"
  | "ko"
  | "stretcher"; // saindo de ambulância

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
  /** 0..1. Machucado corre, passa e chuta pior. */
  health: number;
  /** segundos até poder bater de novo. */
  strikeCooldown: number;
  /** segundos restantes de lentidão / tontura. */
  slow: number;
  /** segundos fora de campo por nocaute; Infinity = não volta. 0 = em jogo. */
  outTime: number;
  knockouts: number;
  injury: InjurySeverity | null;
  /** machucados por parte do corpo, 0..1; só sobem durante a partida. Ausente = ileso. */
  wounds?: Wounds;
  /** parte do corpo da lesão desta partida. */
  injuryZone?: BodyZone;
  /** experiência ganha nesta partida, nos dois caminhos. */
  xpFootball: number;
  xpFight: number;
  /** -1..1: fugir da briga derruba, vencer levanta; mexe em resistência e golpe até o fim da partida. Ausente = 0. */
  morale?: number;
  /** jogos de gancho por ter brigado com o juiz: 0, 4 ou 5. */
  suspension?: number;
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
  | "duel"
  | "card" // cena do cartão, jogo parado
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
  /** golpe da arte marcial em quem estiver à frente. */
  strike?: boolean;
  /** força do golpe em campo; ausente = 1. */
  strikeLevel?: StrikeLevel;
  /** soltar o chute de fogo, se FuryState deixar. */
  fireShot?: boolean;
  /** chama este rival (índice 0..21) para a briga. */
  challenge?: number;
  /** resposta de quem foi chamado. */
  answer?: "accept" | "flee";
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
  strike: boolean; // golpe (borda)
  strikeLevel?: StrikeLevel; // vale quando strike é true; ausente = 1
  challenge?: boolean; // chamar o rival marcado para a briga (borda)
  fire?: boolean; // pedir o chute de fogo (borda)
  accept?: boolean; // aceitar a briga (borda)
  flee?: boolean; // recusar o chamado / fugir do duelo (segurando)
  switchPlayer: boolean; // troca (borda)
}

export type MatchEventType =
  | "strike" // tentou o golpe
  | "hit" // acertou: player = quem bateu, target = quem levou, power = dano 0..1
  | "block"
  | "down"
  | "ko"
  | "challenge" // player chamou target para a briga
  | "challengeAccept" // player aceitou
  | "challengeRefuse" // player fugiu do chamado
  | "refIgnore" // o juiz fingiu que não viu
  | "refWarn" // advertência a player
  | "refStop" // o juiz separou a briga ou parou o lance
  | "refSendOff" // player expulso
  | "refAttack" // player partiu para cima do juiz
  | "suspension" // gancho definido; power = jogos / 5
  | "furyReady" // barra do time cheia
  | "fireShot" // player soltou o chute de fogo
  | "fireGoal" // a bola afundou o goleiro no gol
  | "fireSaved" // o goleiro segurou
  | "duelStart"
  | "duelEnd"
  | "flee"
  | "injury"
  | "ambulance"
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
export type BodyZone = "face" | "armL" | "armR" | "body" | "legL" | "legR";
/** 0 = ileso; >= 0.35 marca visível (olho roxo, corte, braço ralado); >= 0.7 grave (sangue, braço caído, manca). */
export type Wounds = Record<BodyZone, number>;

export interface MatchEvent {
  /** parte atingida, nos eventos hit, block, ko e injury. */
  zone?: BodyZone;
  /** força do golpe, nos eventos strike, hit, refIgnore, yellow e red. */
  level?: StrikeLevel;
  /** revide de quem apanhou primeiro: o juiz culpa quem começou. */
  retaliation?: boolean;
  type: MatchEventType;
  t: number; // tempo de simulação
  team?: TeamId;
  player?: number; // autor (em goal: quem marcou; team = quem ganhou o gol)
  target?: number;
  fight?: FightStyle;
  heavy?: boolean;
  injury?: InjurySeverity;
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
  strikes: number;
  strikesHit: number;
  duelsWon: number;
  knockouts: number;
}

export interface MatchConfig {
  teams: [TeamDef, TeamDef];
  formations: [FormationId, FormationId];
  difficulty: Difficulty;
  /** dificuldade se ajusta ao desempenho do humano, só em decisão/reação. */ adaptive: boolean;
  /** minutos REAIS por tempo (1..15). */ halfMinutes: number;
  /** quem é humano por time; [true,false] = padrão. [false,false] = IA x IA (testes). */
  human: [boolean, boolean];
  /** "fight": o time joga sozinho e o humano só comanda a luta. "full" (ou ausente): controle manual completo. */
  humanMode?: "fight" | "full";
  /** barra do chute de fogo com que cada time começa, 0..1 (compra futura). Ausente = 0. */
  furyStart?: [number, number];
  seed: number;
}

export interface SetPiece {
  phase: Phase;
  team: TeamId;
  pos: Vec3;
  taker: number;
  /** segundos até liberar a cobrança (jogadores se posicionam). */ wait: number;
}

/** Golpe com movimento próprio: três por arte (rápido, forte, especial), na ordem de TECHNIQUES. */
export type TechniqueId =
  | "pegada"
  | "queda"
  | "mata_leao" // jiu-jitsu
  | "gola"
  | "entrada_pernas"
  | "suplex" // wrestling
  | "socos_corrente"
  | "chute_rapido"
  | "chute_voador" // kung fu
  | "cotovelada"
  | "canelada"
  | "joelhada" // muay thai
  | "tapas"
  | "agarra_empurra"
  | "empurrao" // sumô
  | "jab"
  | "cruzado"
  | "gancho" // boxe
  | "puxao"
  | "ceifada"
  | "projecao" // judô
  | "soco_reto"
  | "chute_frontal"
  | "chute_lateral" // karatê
  | "bencao"
  | "rasteira"
  | "meia_lua" // capoeira
  | "chute_estalado"
  | "chute_alto"
  | "chute_giratorio" // taekwondo
  | "palma"
  | "dedo_no_olho"
  | "golpe_garganta"; // krav maga

export interface DuelHold {
  /** quem domina. */
  by: TeamId;
  /** clinch e push em pé; ground e choke no chão. */
  kind: "clinch" | "push" | "ground" | "choke";
  t: number;
  /** 0..1 até apagar, cair fora da roda ou soltar. */
  progress: number;
  /** 0..1 até quem está preso escapar. */
  escape: number;
}

/** 1 leve: juiz quase não percebe, pouco dano. 2 médio: pode dar amarelo. 3 forte: derruba ou abre a briga, amarelo ou vermelho. */
export type StrikeLevel = 1 | 2 | 3;

/** Cena do cartão: o juiz vem, mostra, o jogador reage; o humano escolhe aceitar ou brigar com o juiz. */
export interface CardScene {
  player: number;
  /** warning = só a bronca: nocaute que o juiz não viu. */
  card: "yellow" | "red" | "warning";
  /** vermelho por segundo amarelo. */
  second: boolean;
  stage: "arrive" | "show" | "react" | "choice" | "brawl" | "leave";
  t: number;
  human: boolean;
  /** golpes que acertou no juiz. */
  hits: number;
}

export interface RefereeState {
  pos: Vec3;
  vel: Vec3;
  /** para onde olha, atan2(dirZ, dirX). */
  facing: number;
  /** risco para o lutador de cada time: 0 não vê (verde), 1 perto (amarelo), 2 olhando (vermelho). */
  sight: [0 | 1 | 2, 0 | 1 | 2];
  /** por jogador: deu nocaute e não foi expulso, então o juiz o persegue. */
  marked?: boolean[];
  /** quem começou, por dupla: chave agressor*22+alvo, valor = segundos restantes em que o alvo pode revidar sem culpa. */
  provoked?: Record<number, number>;
  /** 0..1 por jogador (22): paciência gasta; sobe a cada pancada vista, desce com o tempo. */
  heat: number[];
  warned: boolean[];
  /** por time. */
  sentOff: [number, number];
  /** away = fingindo que não vê. */
  look: "watch" | "calm" | "away";
}

export interface FuryState {
  /** 0..1 por time. */
  bar: [number, number];
  used: [boolean, boolean];
  /** todas as condições valem agora: quem pode soltar, ou null. */
  shooter: [number | null, number | null];
  active: { team: TeamId; player: number; stage: "charge" | "flight" | "impact"; t: number } | null;
}

export type DuelMove = "quick" | "heavy" | "special" | "block" | "flee";
export interface DuelSide {
  /** golpe em curso, para a animação; null = nenhum. */
  technique?: TechniqueId | null;
  player: number;
  /** 0..1 fôlego: golpes gastam, parar e defender recupera. */
  wind: number;
  /** 0..1 enche batendo e apanhando; cheio libera o especial. */
  special: number;
  move: DuelMove | null;
  moveTime: number;
  /** 0..1 progresso da fuga (segurar o botão). */
  flee: number;
  /** segundos restantes com a visão atrapalhada (dedo no olho). Ausente = enxerga. */
  blind?: number;
  human: boolean;
  hits: number;
}
export interface DuelState {
  sides: [DuelSide, DuelSide]; // índice = time
  t: number;
  limit: number; // s
  center: Vec3;
  /** preparação, luta, desfecho */
  stage: "intro" | "fight" | "outro";
  winner: TeamId | null;
  ending: "ko" | "flee" | "time" | "submission" | "ringout" | "referee" | null;
  /** agarrados em pé ou no chão; null ou ausente = soltos. */
  hold?: DuelHold | null;
}

/** Chamado para a briga, à espera da resposta; o jogo segue correndo. */
export interface ChallengeState {
  from: number;
  to: number;
  t: number;
  /** s para responder; sem resposta conta como fuga. */
  limit: number;
}

export interface MatchState {
  referee?: RefereeState;
  fury?: FuryState;
  card?: CardScene | null;
  /** chamado em aberto; null ou ausente = nenhum. */
  challenge?: ChallengeState | null;
  /** rival marcado como alvo do lutador de cada time humano. */
  fightTarget?: [number | null, number | null];
  /** fase "duel": luta 1 contra 1, jogo parado. */
  duel: DuelState | null;
  /** raiva por dupla: chave agressor*22+alvo, valor 0..1; 1 abre o duelo. */
  anger: Record<number, number>;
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
