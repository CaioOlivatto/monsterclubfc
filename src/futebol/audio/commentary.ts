// Narração em texto. Decide o que merece ser dito e escolhe a frase; quem mostra é o HUD.
import type { MatchEvent, MatchEventType, MatchState, TeamId } from "../sim/types.ts";

export interface Commentary {
  handle(events: MatchEvent[], state: MatchState): string | null;
}

/** Tamanho máximo de uma frase na tela. */
export const MAX_LINE = 70;

type Key =
  | "gol"
  | "golContra"
  | "golAssist"
  | "golVirada"
  | "golEmpate"
  | "golAbre"
  | "golAmplia"
  | "golDesconta"
  | "golFim"
  | "defesa"
  | "defesaFim"
  | "encaixe"
  | "trave"
  | "quase"
  | "chute"
  | "desarme"
  | "drible"
  | "falta"
  | "amarelo"
  | "vermelho"
  | "impedimento"
  | "escanteio"
  | "penalti"
  | "inicio"
  | "segundoTempo"
  | "intervalo"
  | "fimVitoria"
  | "fimEmpate";

// Os clubes trazem criaturas de qualquer gênero: nada de "expulso" ou "impedido" junto do nome.
// {j} jogador, {a} assistência, {t} time, {p} placar curto, {v} vencedor, {f} placar completo
const LINES: Record<Key, string[]> = {
  gol: [
    "GOOOL! {j} manda pra rede! {p}",
    "É gol! {j} não perdoa! {p}",
    "GOOOL de {j}! O estádio vem abaixo! {p}",
    "Tá lá dentro! {j} marca! {p}",
  ],
  golContra: [
    "Gol contra! {j} mandou na própria rede! {p}",
    "Que azar de {j}! Gol contra! {p}",
    "{j} tenta cortar e faz contra! {p}",
  ],
  golAssist: [
    "GOOOL! {a} serve e {j} guarda! {p}",
    "Que passe de {a}! {j} só completa! {p}",
    "{a} achou {j}, e é gol! {p}",
  ],
  golVirada: [
    "VIROU! {j} põe {t} na frente! {p}",
    "É a virada! {j} incendeia o jogo! {p}",
    "Que reação! {j} vira o placar! {p}",
  ],
  golEmpate: [
    "Tudo igual! {j} empata! {p}",
    "Empatou! {j} deixa tudo aberto! {p}",
    "GOOOL de {j}! Jogo empatado! {p}",
  ],
  golAbre: [
    "Abriu o placar! Gol de {j}! {p}",
    "GOOOL! {j} abre a contagem! {p}",
    "Saiu o primeiro! {j} balança a rede! {p}",
  ],
  golAmplia: [
    "Mais um! {j} amplia! {p}",
    "GOOOL! {j} aumenta a vantagem! {p}",
    "{j} faz mais um e respira {t}! {p}",
  ],
  golDesconta: [
    "{j} desconta! Ainda tem jogo! {p}",
    "GOOOL de {j}! A diferença caiu! {p}",
    "{j} diminui e acende a esperança! {p}",
  ],
  golFim: [
    "NO FINALZINHO! {j} marca! {p}",
    "Gol no apagar das luzes! {j}! {p}",
    "Inacreditável! {j} decide no fim! {p}",
  ],
  defesa: [
    "Que defesa de {j}!",
    "{j} voa e salva!",
    "Espalma {j}! Que reflexo!",
    "{j} evita o gol!",
    "Gigante, {j}! Defendeu!",
  ],
  defesaFim: [
    "{j} salva no fim do jogo!",
    "Defesa que vale ponto! Grande {j}!",
    "No sufoco, {j} segura o resultado!",
  ],
  encaixe: ["{j} encaixa firme.", "Tranquilo para {j}.", "Fica com {j}."],
  trave: [
    "NA TRAVE! Por muito pouco!",
    "Carimbou a trave!",
    "A trave salvou! Que lance!",
    "Explode na trave!",
  ],
  quase: [
    "Uuuh! {j} tirou tinta da trave!",
    "Quase! {j} passou perto!",
    "Por centímetros, {j}!",
    "{j} lamenta! Era o gol!",
  ],
  chute: ["{j} arrisca!", "{j} bate para o gol!", "Olha o chute de {j}!", "{j} solta o pé!"],
  desarme: [
    "{j} rouba a bola!",
    "Belo desarme de {j}!",
    "{j} chega firme e toma!",
    "Na bola! {j} recupera!",
  ],
  drible: [
    "{j} deixou o marcador para trás!",
    "Que drible de {j}!",
    "{j} passou como quis!",
    "Lindo lance de {j}!",
  ],
  falta: [
    "Falta de {j}.",
    "{j} chegou fora do tempo. Falta!",
    "O juiz marca falta de {j}.",
    "Pegou! Falta cometida por {j}.",
  ],
  amarelo: ["Cartão amarelo para {j}.", "Amarelo na conta de {j}!", "Amarelo! {j} exagerou."],
  vermelho: [
    "VERMELHO! {j} está fora do jogo!",
    "Expulsão! {j} deixa {t} com menos um!",
    "Cartão vermelho para {j}!",
  ],
  impedimento: [
    "Impedimento de {j}.",
    "{j} saiu antes da hora. Impedimento!",
    "Bandeira no alto para {j}.",
  ],
  escanteio: ["Escanteio para {t}.", "{t} tem escanteio.", "Bola na área! Escanteio de {t}."],
  penalti: [
    "PÊNALTI para {t}!",
    "É pênalti! Chance de ouro: {t}!",
    "O juiz aponta a marca! Pênalti para {t}!",
  ],
  inicio: ["Bola rolando!", "Começa o jogo!", "Apita o juiz: valendo!"],
  segundoTempo: [
    "Começa o segundo tempo!",
    "Bola rolando para a etapa final!",
    "Voltamos! Segundo tempo!",
  ],
  intervalo: ["Intervalo: {f}.", "Fim do primeiro tempo. {f}."],
  fimVitoria: ["Fim de jogo! {f}.", "Acabou! Vitória: {v}! {p}", "Apito final! {v} vence! {p}"],
  fimEmpate: ["Fim de jogo! {f}.", "Acabou empatado! {f}.", "Apito final! Tudo igual! {p}"],
};

/** Importância do evento; acima de 80 fura a pausa entre falas. */
const WEIGHT: Partial<Record<MatchEventType, number>> = {
  goal: 100,
  fullTime: 98,
  halfTime: 95,
  red: 92,
  penalty: 90,
  kickoff: 40,
  save: 75,
  post: 78,
  nearMiss: 70,
  yellow: 65,
  offside: 50,
  foul: 45,
  corner: 35,
  shot: 30,
  skill: 22,
  tackle: 18,
  catch: 16,
};
/** Chance de comentar lances corriqueiros, para o narrador respirar. */
const CHANCE: Partial<Record<MatchEventType, number>> = {
  shot: 0.6,
  skill: 0.5,
  tackle: 0.3,
  catch: 0.4,
  corner: 0.8,
};

/** random pode ser trocado em teste para resultado repetível. */
export function createCommentary(random: () => number = Math.random): Commentary {
  const bags = new Map<Key, number[]>();
  let lastLine = "",
    lastAt = -99,
    lastWeight = 0,
    lastT = -1;
  let trailed: [boolean, boolean] = [false, false];
  let known: [number, number] = [0, 0];

  function reset() {
    bags.clear();
    lastLine = "";
    lastAt = -99;
    lastWeight = 0;
    trailed = [false, false];
    known = [0, 0];
  }

  function say(key: Key, vars: Record<string, string>): string {
    const lines = LINES[key];
    let bag = bags.get(key);
    if (!bag?.length) {
      bag = lines.map((_, i) => i);
      for (let i = bag.length - 1; i > 0; i--) {
        const k = Math.floor(random() * (i + 1));
        [bag[i], bag[k]] = [bag[k], bag[i]];
      }
      bags.set(key, bag);
    }
    const fill = (i: number) => lines[i].replace(/\{(\w)\}/g, (_, k: string) => vars[k] ?? "");
    const pick = bag.findIndex((i) => {
      const s = fill(i);
      return s.length <= MAX_LINE && s !== lastLine;
    });
    if (pick >= 0) return fill(bag.splice(pick, 1)[0]);
    bags.delete(key);
    // Tudo que restava era longo ou repetido: usa a mais curta que não repita.
    return lines
      .map((_, i) => fill(i))
      .filter((s) => s !== lastLine)
      .sort((a, b) => a.length - b.length)[0];
  }

  function describe(e: MatchEvent, state: MatchState): string | null {
    const { teams } = state.config;
    const [a, b] = state.score;
    const late = state.half === 2 && state.clock >= 87 * 60;
    const id =
      e.player ?? (e.type === "nearMiss" || e.type === "shot" ? state.ball.lastTouch : null);
    const author = id === null ? undefined : state.players[id];
    const team: TeamId | undefined = e.team ?? author?.team;
    const vars: Record<string, string> = {
      j: author?.def.name ?? "",
      t: team === undefined ? "" : teams[team].name,
      p: `${a} a ${b}`,
      f: `${teams[0].name} ${a} x ${b} ${teams[1].name}`,
    };
    const named = (key: Key) => (author ? say(key, vars) : null);

    switch (e.type) {
      case "goal": {
        const who = e.team ?? 0,
          mine = state.score[who],
          other = state.score[who === 0 ? 1 : 0];
        if (!author) return `GOOOL! ${teams[who].name}! ${vars.p}`;
        vars.t = teams[who].name;
        if (e.ownGoal) return say("golContra", vars);
        if (mine === other + 1 && trailed[who]) return say("golVirada", vars);
        if (late && Math.abs(mine - other) <= 1 && mine >= other) return say("golFim", vars);
        if (mine === other) return say("golEmpate", vars);
        if (mine + other === 1) return say("golAbre", vars);
        if (mine < other) return say("golDesconta", vars);
        const helper = e.assist === undefined ? undefined : state.players[e.assist];
        if (helper && helper.id !== author.id)
          return say("golAssist", { ...vars, a: helper.def.name });
        return say(random() < 0.5 && mine > other + 1 ? "golAmplia" : "gol", vars);
      }
      case "fullTime":
        if (a === b) return say("fimEmpate", vars);
        return say("fimVitoria", { ...vars, v: teams[a > b ? 0 : 1].name });
      case "halfTime":
        return say("intervalo", vars);
      case "kickoff":
        // Também há saída de bola depois de gol; só o começo de cada tempo é narrado.
        if (state.half === 1 && state.clock < 60 && a + b === 0) return say("inicio", vars);
        if (state.half === 2 && state.clock < 46 * 60) return say("segundoTempo", vars);
        return null;
      case "red":
        return named("vermelho");
      case "yellow":
        return named("amarelo");
      case "penalty":
        return team === undefined ? null : say("penalti", vars);
      case "corner":
        return team === undefined ? null : say("escanteio", vars);
      case "save":
        return named(late && Math.abs(a - b) <= 1 ? "defesaFim" : "defesa");
      case "post":
        return say("trave", vars);
      case "nearMiss":
        return named("quase");
      case "offside":
        return named("impedimento");
      case "foul":
        return named("falta");
      case "shot":
        return named("chute");
      case "skill":
        return named("drible");
      case "tackle":
        return named("desarme");
      case "catch":
        return named("encaixe");
      default:
        return null;
    }
  }

  return {
    handle(events, state) {
      if (state.t < lastT) reset(); // partida nova com o mesmo narrador
      lastT = state.t;
      const ranked = events
        .filter((e) => WEIGHT[e.type] !== undefined)
        .sort((x, y) => WEIGHT[y.type]! - WEIGHT[x.type]!);
      let line: string | null = null;
      for (const e of ranked) {
        const w = WEIGHT[e.type]!,
          since = state.t - lastAt;
        // Lance grande interrompe o pequeno; o corriqueiro espera um silêncio maior.
        const gap =
          w > 80
            ? 0
            : w >= 60
              ? lastWeight > 80
                ? 4
                : w > lastWeight
                  ? 0.5
                  : 2.5
              : lastWeight > 80
                ? 5
                : 4;
        if (since < gap || random() > (CHANCE[e.type] ?? 1)) continue;
        line = describe(e, state);
        if (line) {
          lastLine = line;
          lastAt = state.t;
          lastWeight = w;
          break;
        }
      }
      // Quem já esteve atrás no placar pode virar; atualiza depois de narrar.
      if (state.score[0] !== known[0] || state.score[1] !== known[1]) {
        known = [state.score[0], state.score[1]];
        if (known[0] < known[1]) trailed[0] = true;
        if (known[1] < known[0]) trailed[1] = true;
      }
      return line;
    },
  };
}
