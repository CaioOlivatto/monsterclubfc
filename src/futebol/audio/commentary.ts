// Narração em texto. Decide o que merece ser dito e escolhe a frase; quem mostra é o HUD.
import type {
  BodyZone,
  MatchEvent,
  MatchEventType,
  MatchState,
  TeamId,
  TechniqueId,
} from "../sim/types.ts";
import { strikeTier, techniqueOf } from "./techniques.ts";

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
  | "impedimento"
  | "escanteio"
  | "penalti"
  | "inicio"
  | "segundoTempo"
  | "intervalo"
  | "fimVitoria"
  | "fimEmpate"
  | "golpe"
  | "golpeForte"
  | "bloqueio"
  | "queda"
  | "dueloAbre"
  | "dueloVence"
  | "dueloSemVencedor"
  | "crescimento"
  | "apagou"
  | "foraDaRoda"
  | "maca"
  | "bronca"
  | "naMira"
  | "amareloNaMira"
  | "reclama"
  | "saiBravo"
  | "torcidaRevolta"
  | "atacaJuiz"
  | "gancho"
  | "revide"
  | "soDevolveu"
  | "culpaDeQuemComecou"
  | "amareloDeQuemComecou"
  | "juizFingiu"
  | "juizDeCostas"
  | "juizAdverte"
  | "juizPara"
  | "amarelo"
  | "segundoAmarelo"
  | "vermelho"
  | "barraCheia"
  | "chuteDeFogo"
  | "fogoNoGol"
  | "golDeFogo"
  | "fogoDefendido"
  | "fuga"
  | "nocaute"
  | "lesaoLeve"
  | "lesaoSeria"
  | "ambulancia"
  | "chamado"
  | "chamadoAceito"
  | "chamadoRecusado"
  | "caraMarcada"
  | "caraGrave"
  | "bracoMarcado"
  | "bracoGrave"
  | "pernaMarcada"
  | "pernaGrave"
  | "troncoMarcado"
  | "troncoGrave";

// Os clubes trazem criaturas de qualquer gênero: nada de "expulso" ou "impedido" junto do nome.
// Nos golpes: {g} nome do golpe, {x} quem levou (ou o rival). Pancada de desenho animado, sem crueldade.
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
  golpe: [
    "{g}! {j} carimba {x}!",
    "{j} manda lembranças para {x}: {g}!",
    "{x} viu passarinho! {g}!",
    "{g}! {x} perdeu o rumo!",
    "{j} pede passagem: {g}!",
    "Olha a saudação de {j}: {g}!",
  ],
  golpeForte: [
    "Essa fez eco! {g}, e {x} balança!",
    "PÁ! {j} caprichou em {x}!",
    "{x} vai anotar a placa! {g}!",
    "Que pancada de {j}! {x} viu estrelas!",
  ],
  bloqueio: [
    "{j} fecha a porta!",
    "Hoje não! {j} bloqueia!",
    "{j} leu o golpe e segurou!",
    "Bateu no muro! Boa guarda de {j}!",
  ],
  queda: [
    "{j} foi conferir o gramado!",
    "{j} beija a grama!",
    "Chão! {j} levanta já, já!",
    "{j} resolveu deitar um pouquinho!",
  ],
  dueloAbre: [
    "FECHOU O TEMPO! {j} contra {x}!",
    "Abriu a roda! {j} e {x} vão se entender!",
    "Toca o sino! {j} x {x}!",
    "Bola parada, luta rolando: {j} x {x}!",
  ],
  dueloVence: [
    "{j} vence o duelo!",
    "Acabou a conversa! Deu {j}!",
    "{j} leva a luta e a bola!",
    "O duelo é de {j}! A roda aplaude!",
    "{j} vence e cresce no jogo!",
  ],
  dueloSemVencedor: [
    "A roda se desfez, sem vencedor!",
    "Ninguém ganhou essa briga! Volta o futebol!",
    "Os dois cansaram! Segue o jogo!",
  ],
  crescimento: [
    "{j} ficou na roda e cresceu no jogo!",
    "Moral lá em cima! {j} estufa o peito!",
    "Quem fica, manda! {j} ganha confiança!",
    "{j} sai maior do que entrou!",
  ],
  apagou: [
    "{j} apagou no aperto de {x}!",
    "{j} dormiu no abraço de {x}!",
    "Finalizou! {j} foi tirar uma soneca!",
  ],
  foraDaRoda: ["{j} foi parar fora da roda! Deu {x}!", "Empurrão de {x}! {j} saiu da roda!"],
  maca: [
    "Entra a maca! O estádio aplaude {j}!",
    "Jogo parado. {j} sai de maca. Melhoras!",
    "Silêncio no estádio: a maca leva {j}!",
  ],
  // O juiz não viu o nocaute, mas sabe quem foi.
  bronca: [
    'O juiz chama {j}: "Que isso? Na próxima é cartão!"',
    'Bronca feia! "Mais uma e você sai, {j}!"',
    '"Eu sei que foi você, {j}!" O juiz está uma fera!',
  ],
  naMira: [
    "O juiz não desgruda de {j}!",
    "{j} está na mira do juiz desde o nocaute!",
    "Aonde {j} vai, o juiz vai atrás!",
  ],
  amareloNaMira: [
    "O juiz avisou! Amarelo para {j}!",
    "Estava na mira! Amarelo para {j}!",
    "Promessa cumprida: amarelo para {j}!",
  ],
  reclama: [
    "{j} abre os braços: eu, juiz?",
    "{j} jura que nem encostou!",
    "{j} reclama, mas o cartão já está no caderno!",
  ],
  saiBravo: [
    "{j} sai bufando de raiva!",
    "{j} sai chutando o vento!",
    "{j} vai embora reclamando até do gramado!",
    "{j} aponta para o juiz e sai aos berros!",
    "{j} sai debaixo de vaia, sem olhar para trás!",
  ],
  // Provocação de arquibancada: só com o juiz e o lance, nunca com um grupo de pessoas.
  torcidaRevolta: [
    '"Fora! Fora!" A torcida de {t} quer outro juiz!',
    '"Compra uns óculos, juiz!" {t} em fúria!',
    '"Vai apitar pelada!" A torcida de {t} explodiu!',
    "A torcida de {t} vaia até o apito do juiz!",
    '"Tá maluco, juiz?" {t} não se conforma!',
    "Que vaia! A torcida de {t} está revoltada!",
  ],
  atacaJuiz: [
    "QUE É ISSO? {j} partiu para cima do juiz!",
    "{j} perdeu a cabeça! Briga com o juiz!",
    "No juiz não, {j}! Chamem os seguranças!",
  ],
  gancho: [
    "Gancho para {j}: {n} jogos fora!",
    "{n} jogos de gancho! Saiu caro, {j}!",
    "Seguranças levam {j}: {n} jogos sem jogar!",
  ],
  revide: [
    "Levou e devolveu! {j} deu o troco em {x}!",
    "{x} começou, {j} respondeu!",
    "O troco veio rápido! {j} acertou {x}!",
  ],
  soDevolveu: [
    "{j} só devolveu, e o juiz deixou passar!",
    "O juiz entendeu: {j} só deu o troco!",
    "Quem começou não foi {j}! Segue o jogo!",
  ],
  culpaDeQuemComecou: [
    "O juiz viu quem começou: foi {j}!",
    "Começou, pagou! A culpa é de {j}!",
    "Não adianta apontar, {j}! Você começou!",
  ],
  amareloDeQuemComecou: [
    "Amarelo para {j}, que começou tudo!",
    "Quem começa paga! Amarelo para {j}!",
    "{j} começou a confusão e levou amarelo!",
  ],
  juizFingiu: [
    "O juiz fingiu que não viu a de {j}!",
    "O juiz achou a grama muito interessante!",
    "Ô, juiz! {j} bateu na sua frente!",
    "O juiz assobia e olha para o céu!",
  ],
  juizDeCostas: [
    "O juiz estava de costas! {j} escapou!",
    "Ninguém viu? {j} aproveitou o juiz de costas!",
    "Cadê o juiz? {j} bateu e saiu de mansinho!",
  ],
  juizAdverte: [
    "O juiz chama {j} para uma conversinha!",
    "Última forma, {j}! O juiz está de olho!",
    "Bronca do juiz em {j}!",
  ],
  juizPara: [
    "O juiz para tudo! Calma, gente!",
    "Apita o juiz e separa a confusão!",
    "Chega! O juiz parou o lance!",
  ],
  amarelo: [
    "Cartão amarelo para {j}!",
    "Dessa vez o juiz viu! Amarelo para {j}!",
    "Amarelo! {j} vai ter que se segurar!",
  ],
  segundoAmarelo: [
    "Segundo amarelo! {j} vai para o chuveiro!",
    "Amarelo com amarelo dá vermelho! Tchau, {j}!",
    "Outro amarelo! {j} está fora do jogo!",
    "Dois amarelos, um vermelho: rua, {j}!",
  ],
  vermelho: [
    "VERMELHO! {j} está fora do jogo!",
    "Expulsão! {j} deixa {t} com menos um!",
    "Vermelho direto! {j} passou da conta!",
    "RUA! Vermelho para {j}! Banho mais cedo!",
    "Vermelho na cara de {j}! O estádio ferve!",
    "Acabou o jogo para {j}! É VERMELHO!",
  ],
  barraCheia: [
    "{t}: barra cheia! Vem fogo aí!",
    "Esquentou! {t} pode soltar o chute de fogo!",
    "Cheiro de fumaça no ar! É a vez de {t}!",
  ],
  chuteDeFogo: [
    "CHUTE DE FOGO! {j} incendiou a bola!",
    "A BOLA PEGOU FOGO! É de {j}!",
    "Sai da frente! {j} soltou o chute de fogo!",
  ],
  fogoNoGol: [
    "Levou {x} junto com a bola!",
    "{x} afundou na rede com bola e tudo!",
    "Nem {x} segurou esse foguete!",
  ],
  golDeFogo: [
    "GOL DE FOGO! {j} afundou o goleiro! {p}",
    "GOOOL! {j} queimou até a rede! {p}",
    "Bola, goleiro e tudo! Gol de {j}! {p}",
  ],
  fogoDefendido: [
    "INACREDITÁVEL! {x} segurou o chute de fogo!",
    "{x} apagou o incêndio com as mãos!",
    "Defesa histórica! {x} parou o fogo!",
  ],
  fuga: [
    "{j} lembrou que deixou o fogão ligado! Moral no chão!",
    "Pernas, para que te quero! {j} murchou!",
    "{j} sai de fininho, e a confiança fica!",
    "{j} salvou a pele, mas perdeu a moral!",
  ],
  chamado: [
    "{j} chama {x} para a briga!",
    "{j} aponta para {x}: vem cá!",
    "Ih! {j} quer acertar as contas com {x}!",
    "{j} arregaça as mangas. E aí, {x}?",
    "Desafio no ar: {j} chamou {x}!",
  ],
  chamadoAceito: [
    "{j} topou! Vai ter briga com {x}!",
    "ACEITOU! {j} contra {x}!",
    "{j} não leva desaforo: vem, {x}!",
    "Abre a roda! {j} encara {x}!",
  ],
  chamadoRecusado: [
    "{j} disse não, obrigado! E a torcida vaia!",
    "{j} tinha hora no dentista! Sem briga!",
    "Hoje não! {j} deixa {x} falando com o vento!",
    "{j} deu meia-volta e apertou o passo!",
  ],
  nocaute: [
    "NOCAUTE! {j} foi contar carneirinhos!",
    "Boa noite, {j}! Nocaute!",
    "NOCAUTE! {j} tirou um cochilo!",
    "Apagou a luz de {j}! Nocaute!",
  ],
  lesaoLeve: [
    "{j} saiu mancando. Lesão leve.",
    "{j} sentiu. É coisa leve!",
    "Gelo para {j}! Lesão leve.",
  ],
  lesaoSeria: [
    "{j} se machucou. O médico já vem!",
    "Lesão de {j}! Melhoras!",
    "{j} vai precisar de descanso. Lesão!",
  ],
  // Machucados: {m} é o lado. Sem a palavra "sangue", que o jogador pode desligar no menu.
  caraMarcada: [
    "Olho roxo para {j}! Vai render foto!",
    "{j} ganhou um olho roxo de lembrança!",
    "A cara de {j} já mostra a briga!",
  ],
  caraGrave: [
    "{j} mal abre o olho! A mira vai sofrer!",
    "Corte feio no rosto de {j}!",
    "O rosto de {j} está todo inchado!",
  ],
  bracoMarcado: [
    "{j} sentiu o braço {m}!",
    "Braço {m} ralado: {j} faz careta!",
    "{j} sacode o braço {m}. Doeu!",
  ],
  bracoGrave: [
    "{j} não levanta mais o braço {m}!",
    "Braço {m} caído! {j} bate com o que sobrou!",
    "O braço {m} de {j} pediu folga!",
  ],
  pernaMarcada: [
    "{j} começou a mancar!",
    "{j} sentiu a perna {m}!",
    "Pegou na perna {m}! {j} diminui o passo!",
  ],
  pernaGrave: [
    "{j} se arrasta em campo! Perna {m} ruim!",
    "{j} está mancando feio!",
    "A perna {m} de {j} não responde mais!",
  ],
  troncoMarcado: [
    "{j} levou a mão às costelas!",
    "Essa tirou o ar de {j}!",
    "{j} sentiu as costelas!",
  ],
  troncoGrave: [
    "{j} respira com dificuldade!",
    "As costelas de {j} pedem água!",
    "{j} se curva de dor! Que castigo!",
  ],
  ambulancia: [
    "Sirene no estádio! A ambulância vem buscar {j}!",
    "A ambulância entrou em campo! Força, {j}!",
    "Abre caminho! A ambulância leva {j}!",
    "Lesão grave. {j} sai de ambulância. Melhoras!",
  ],
};

/** Como o golpe se chama e o que se diz dele. */
const TECHNIQUES: Record<TechniqueId, { name: string; line: string }> = {
  pegada: { name: "Pegada", line: "{j} grudou em {x}!" },
  queda: { name: "Queda", line: "{j} levou {x} para o chão!" },
  mata_leao: { name: "Mata-leão", line: "MATA-LEÃO! {j} não solta {x}!" },
  gola: { name: "Pegada na gola", line: "{j} pegou {x} pela gola!" },
  entrada_pernas: { name: "Entrada nas pernas", line: "{j} entrou nas pernas e plantou {x}!" },
  suplex: { name: "Suplex", line: "SUPLEX! {x} viu o estádio de ponta-cabeça!" },
  socos_corrente: { name: "Socos em corrente", line: "Tá-tá-tá-tá! {j} metralha {x}!" },
  chute_rapido: { name: "Chute rápido", line: "Piscou, perdeu! Chute rápido de {j}!" },
  chute_voador: { name: "Chute voador", line: "{j} voou! E {x} foi junto!" },
  cotovelada: { name: "Cotovelada", line: "Olha o cotovelo de {j} em {x}!" },
  canelada: { name: "Canelada", line: "Canela na perna! {x} sentiu!" },
  joelhada: { name: "Joelhada", line: "{j} agarra {x} e sobe o joelho!" },
  tapas: { name: "Tapas de sumô", line: "Chuva de tapas de {j} em {x}!" },
  agarra_empurra: { name: "Agarra e empurra", line: "{j} agarrou {x} e saiu empurrando!" },
  empurrao: { name: "Empurrão", line: "{x} decolou! Que empurrão de {j}!" },
  jab: { name: "Jab", line: "Jab de {j}! {x} pisca duas vezes!" },
  cruzado: { name: "Cruzado", line: "Cruzado de {j}! {x} balançou!" },
  gancho: { name: "Gancho", line: "GANCHO de {j}! {x} olhou para a lua!" },
  puxao: { name: "Puxão", line: "{j} puxa, e {x} perde o equilíbrio!" },
  ceifada: { name: "Ceifada", line: "{j} ceifou! {x} perdeu o chão!" },
  projecao: { name: "Projeção", line: "{j} jogou {x} por cima do ombro!" },
  soco_reto: { name: "Soco reto", line: "Reto e direto! {j} acerta {x}!" },
  chute_frontal: { name: "Chute frontal", line: "Pé no peito! {j} afasta {x}!" },
  chute_lateral: { name: "Chute lateral", line: "Chute lateral de {j}! {x} dobrou!" },
  bencao: { name: "Bênção", line: "{j} deu a bênção em {x}!" },
  rasteira: { name: "Rasteira", line: "Rasteira de {j}! {x} foi ao chão!" },
  meia_lua: { name: "Meia-lua", line: "MEIA-LUA! {j} girou e {x} rodou!" },
  chute_estalado: { name: "Chute estalado", line: "Estalou! {j} pega {x} de jeito!" },
  chute_alto: { name: "Chute alto", line: "Lá em cima! Chute alto de {j}!" },
  chute_giratorio: { name: "Chute giratório", line: "{j} girou, e {x} viu tudo rodar!" },
  palma: { name: "Palma da mão", line: "Mão espalmada de {j} em {x}!" },
  dedo_no_olho: { name: "Dedo no olho", line: "Dedo no olho! {x} procura o caminho!" },
  golpe_garganta: { name: "Golpe na garganta", line: "{j} acertou a garganta! {x} perdeu a voz!" },
};

/** Importância do evento; acima de 80 fura a pausa entre falas. */
const WEIGHT: Partial<Record<MatchEventType, number>> = {
  goal: 100,
  fullTime: 98,
  fireGoal: 97,
  fireSaved: 96,
  fireShot: 95,
  halfTime: 95,
  red: 94,
  refSendOff: 94,
  refAttack: 93.5,
  ko: 93,
  ambulance: 92,
  suspension: 91,
  penalty: 90,
  challengeAccept: 89,
  duelStart: 88,
  challengeRefuse: 85,
  challenge: 83,
  injury: 86,
  flee: 85,
  duelEnd: 84,
  yellow: 82, // para a partida: nunca se perde
  furyReady: 62,
  refStop: 60,
  refWarn: 58,
  refIgnore: 56,
  kickoff: 40,
  save: 75,
  post: 78,
  nearMiss: 70,
  offside: 50,
  foul: 45,
  corner: 35,
  shot: 30,
  skill: 22,
  tackle: 18,
  catch: 16,
  down: 20,
  hit: 19,
  block: 12,
};
/** Pancada comum: assunto que cede a vez logo para o futebol. */
const CHATTER = 20;
/** Machucado por parte: a partir de quanto aparece e de quanto é grave (contrato em sim/types.ts). */
const VISIBLE = 0.35;
const SEVERE = 0.7;
const WOUND_LINES: Record<BodyZone, [Key, Key, string]> = {
  face: ["caraMarcada", "caraGrave", ""],
  armL: ["bracoMarcado", "bracoGrave", "esquerdo"],
  armR: ["bracoMarcado", "bracoGrave", "direito"],
  body: ["troncoMarcado", "troncoGrave", ""],
  legL: ["pernaMarcada", "pernaGrave", "esquerda"],
  legR: ["pernaMarcada", "pernaGrave", "direita"],
};
const BODY_ZONES = Object.keys(WOUND_LINES) as BodyZone[];
interface Bruise {
  id: number;
  zone: BodyZone;
  level: 1 | 2;
  since: number;
}
/** A bronca pelo nocaute é evento, não advertência comum. */
const SCOLD = 87;
/** Lances que esperam a vez: validade, e a do que não pode se perder na fila. */
const EXPIRY = 5;
const PATIENT = 10;
const MAX_QUEUE = 3;
/** Por quanto tempo depois do revide o juiz ainda pune quem começou. */
const BLAME_TIME = 6;
interface Queued {
  e: MatchEvent;
  since: number;
}
/** Espera entre dois lances grandes, para dar tempo de ler. */
const READ_TIME = 1.6;
/** Chance de comentar lances corriqueiros, para o narrador respirar. */
const CHANCE: Partial<Record<MatchEventType, number>> = {
  shot: 0.6,
  skill: 0.5,
  tackle: 0.3,
  catch: 0.4,
  corner: 0.8,
  down: 0.3,
  block: 0.15,
};
/** Golpe só vira assunto às vezes: quanto mais forte, mais; durante o duelo, um pouco mais. */
function hitChance(e: MatchEvent, state: MatchState): number {
  return [0.1, 0.35, 0.8][strikeTier(e, state) - 1] * (state.phase === "duel" ? 1.6 : 1);
}

/** random pode ser trocado em teste para resultado repetível. */
export function createCommentary(random: () => number = Math.random): Commentary {
  const bags = new Map<Key, number[]>();
  let lastLine = "",
    lastAt = -99,
    lastWeight = 0,
    lastT = -1;
  let queue: Queued[] = [];
  /** cartão já marcado, à espera de o juiz mostrar. */
  let held: Queued[] = [];
  let stage: string | null = null,
    aside: Key | null = null, // fala curta da cena do cartão
    asideFor = 0,
    asideAt = -99;
  let attacker: number | undefined, // brigou com o juiz: a expulsão já está contada
    attackAt = -99;
  let redFor: number | undefined, // vermelho já contado: a saída de campo não repete
    redAt = -99;
  let starter: number | undefined, // começou e levou o troco
    starterAt = -99;
  const scolded = new Set<number>(),
    carried = new Set<number>(),
    fieldKo = new Set<number>();
  let answeredAt = -99,
    fledAt = -99,
    fireAt = -99;
  let shooter: number | undefined;
  /** nível já anotado por jogador e parte; null = partida ainda não vista. */
  let woundLevel: Uint8Array | null = null;
  let bruises: Bruise[] = [];
  let trailed: [boolean, boolean] = [false, false];
  let known: [number, number] = [0, 0];

  function reset() {
    bags.clear();
    lastLine = "";
    lastAt = -99;
    lastWeight = 0;
    trailed = [false, false];
    known = [0, 0];
    queue = [];
    held = [];
    stage = aside = null;
    attacker = starter = undefined;
    redFor = undefined;
    attackAt = starterAt = redAt = -99;
    scolded.clear();
    carried.clear();
    fieldKo.clear();
    answeredAt = -99;
    fledAt = -99;
    fireAt = -99;
    shooter = undefined;
    woundLevel = null;
    bruises = [];
  }

  /** Anota cada parte que acabou de passar de um limite. Quem já entrou machucado não é novidade. */
  function watchWounds(state: MatchState) {
    const first = woundLevel === null;
    const levels = (woundLevel ??= new Uint8Array(state.players.length * BODY_ZONES.length));
    for (const p of state.players) {
      if (!p.wounds) continue;
      for (let z = 0; z < BODY_ZONES.length; z++) {
        const zone = BODY_ZONES[z],
          v = p.wounds[zone] ?? 0,
          level = v >= SEVERE ? 2 : v >= VISIBLE ? 1 : 0,
          slot = p.id * BODY_ZONES.length + z;
        if (level === 0 || level <= levels[slot]) continue;
        levels[slot] = level;
        if (first) continue;
        // O grave toma o lugar do aviso leve que ainda não foi dito.
        bruises = bruises.filter((b) => b.id !== p.id || b.zone !== zone);
        bruises.push({ id: p.id, zone, level, since: state.t });
      }
    }
    bruises = bruises.filter((b) => state.t - b.since < 6);
  }

  /** Machucado novo passa na frente de golpe comum, nunca de chute perigoso, gol ou nocaute. */
  function sayBruise(state: MatchState, rival: number): string | null {
    const b = bruises.find((x) => x.level === 2) ?? bruises[0];
    if (!b) return null;
    const weight = b.level === 2 ? 64 : 40,
      since = state.t - lastAt;
    const gap = b.level === 1 ? 4 : lastWeight <= CHATTER ? 1 : 2.5;
    if (rival >= weight || since < gap) return null;
    bruises = bruises.filter((x) => x !== b);
    const [mild, severe, side] = WOUND_LINES[b.zone];
    const line = say(b.level === 2 ? severe : mild, {
      j: state.players[b.id].def.name,
      m: side,
    });
    lastLine = line;
    lastAt = state.t;
    lastWeight = weight;
    return line;
  }

  const isMarked = (e: MatchEvent, state: MatchState) =>
    e.player !== undefined && !!state.referee?.marked?.[e.player];
  /** Primeira bronca depois do nocaute; as seguintes são advertência de quem está na mira. */
  const isScold = (e: MatchEvent, state: MatchState) =>
    e.type === "refWarn" &&
    !e.retaliation &&
    (state.card?.card === "warning" || (isMarked(e, state) && !scolded.has(e.player!)));
  /** Devolveu em quem começou, pelo evento ou pela conta que o juiz guarda por dupla. */
  const isRevenge = (e: MatchEvent, state: MatchState) =>
    !!e.retaliation ||
    (state.phase !== "duel" &&
      (state.referee?.provoked?.[(e.target ?? -1) * 22 + (e.player ?? -1)] ?? 0) > 0);
  const weigh = (e: MatchEvent, state: MatchState) =>
    isScold(e, state) ? SCOLD : (WEIGHT[e.type] ?? 0);
  const isCard = (e: MatchEvent) =>
    e.type === "yellow" || e.type === "red" || e.type === "refSendOff";

  /** Cena do cartão: uma fala curta de reação, só às vezes no amarelo. */
  function watchCard(state: MatchState) {
    const now = state.card?.stage ?? null;
    if (now === stage) return;
    stage = now;
    const red = state.card?.card === "red";
    // No vermelho a reação sobrevive à cena, que é curta; no amarelo morre com ela.
    if (!state.card) {
      if (aside === "reclama") aside = null;
      return;
    }
    if (state.card.player === attacker) {
      aside = null;
      return;
    }
    let next: Key | null = null;
    if (now === "react") next = red ? "torcidaRevolta" : random() < 0.4 ? "reclama" : null;
    // Quem ainda não ouviu a torcida ouve a torcida.
    if (now === "leave" && red && aside === null && random() < 0.5) next = "saiBravo";
    if (now === "arrive") aside = null;
    if (!next) return;
    aside = next;
    asideFor = state.card.player;
    asideAt = state.t;
  }

  /** Quem sai na maca é notícia uma vez, venha ou não o evento da ambulância. */
  function watchStretcher(state: MatchState): MatchEvent[] {
    const out: MatchEvent[] = [];
    for (const p of state.players)
      if (p.action !== "stretcher" && p.action !== "ko") {
        carried.delete(p.id); // voltou ao jogo: pode sair de novo
        fieldKo.delete(p.id);
      } else if (
        !carried.has(p.id) &&
        (p.action === "stretcher" || (fieldKo.has(p.id) && p.actionTime > 0.8))
      ) {
        carried.add(p.id);
        out.push({ type: "ambulance", t: state.t, team: p.team, player: p.id });
      }
    return out;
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

  /** O golpe próprio da arte tem fala própria; a cada tanto, uma genérica com o nome dele. */
  function describeHit(e: MatchEvent, state: MatchState, vars: Record<string, string>): string {
    const tier = strikeTier(e, state),
      { name, line } = TECHNIQUES[techniqueOf(e, state)];
    const own = line.replace(/\{(\w)\}/g, (_, k: string) => vars[k] ?? "");
    if (random() < [0.5, 0.65, 0.85][tier - 1] && own !== lastLine && own.length <= MAX_LINE)
      return own;
    return say(tier === 1 ? "golpe" : "golpeForte", { ...vars, g: name });
  }

  /** Quem chutou o fogo e o goleiro que estava na frente. */
  function firePair(e: MatchEvent, state: MatchState) {
    const isKeeper = (id?: number) => id !== undefined && state.players[id]?.index === 0;
    const byEvent = [e.player, e.target].find((id) => id !== undefined && !isKeeper(id));
    const kicker = byEvent ?? shooter ?? state.fury?.active?.player;
    if (kicker === undefined) return null;
    const keeper = state.players[state.players[kicker].team === 0 ? 11 : 0];
    return { j: state.players[kicker].def.name, x: keeper.def.name };
  }
  function sayFire(key: Key, e: MatchEvent, state: MatchState): string | null {
    const pair = firePair(e, state);
    return pair && say(key, pair);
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
    const blamed =
      e.player !== undefined && e.player === starter && state.t - starterAt < BLAME_TIME;
    const rival = e.target === undefined ? undefined : state.players[e.target];
    vars.x = rival?.def.name ?? "";
    // Em nocaute, queda e lesão importa quem sofreu. O estado diz quem foi; na dúvida, é o target.
    const victim = (key: Key) => {
      const hurt = (p: typeof author) =>
        !!p && (p.action === "ko" || p.action === "down" || p.outTime > 0 || p.injury != null);
      const who = hurt(author) && !hurt(rival) ? author : (rival ?? author);
      return who ? say(key, { ...vars, j: who.def.name }) : null;
    };

    /** Apagar no estrangulamento ou sair da roda tem nome próprio. */
    const duelOut = () => {
      const d = state.duel;
      if (!d || d.winner === null || (d.ending !== "submission" && d.ending !== "ringout"))
        return null;
      const won = state.players[d.sides[d.winner].player],
        lost = state.players[d.sides[d.winner === 0 ? 1 : 0].player];
      return say(d.ending === "submission" ? "apagou" : "foraDaRoda", {
        j: lost.def.name,
        x: won.def.name,
      });
    };

    switch (e.type) {
      case "goal": {
        const who = e.team ?? 0,
          mine = state.score[who],
          other = state.score[who === 0 ? 1 : 0];
        if (!author) return `GOOOL! ${teams[who].name}! ${vars.p}`;
        vars.t = teams[who].name;
        if (e.ownGoal) return say("golContra", vars);
        if (state.t - fireAt < 4) return say("golDeFogo", vars);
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
      case "hit":
        if (!author || !rival) return null;
        if (isRevenge(e, state) && random() < 0.7) return say("revide", vars);
        return describeHit(e, state, vars);
      case "block":
        return named("bloqueio");
      case "down":
        return victim("queda");
      case "ko":
        return duelOut() ?? victim("nocaute");
      case "injury":
        return victim((e.injury ?? "leve") === "leve" ? "lesaoLeve" : "lesaoSeria");
      case "ambulance":
        return victim(
          state.players.some(
            (p) => p.outTime === Infinity && (p.id === e.player || p.id === e.target),
          )
            ? "ambulancia"
            : "maca",
        );
      case "flee":
        return named("fuga");
      case "challenge":
        return author && rival ? say("chamado", vars) : null;
      case "challengeAccept":
        return author && rival ? say("chamadoAceito", vars) : null;
      case "challengeRefuse":
        return author && rival ? say("chamadoRecusado", vars) : null;
      case "duelStart":
        return author && rival ? say("dueloAbre", vars) : null;
      case "duelEnd": {
        const d = state.duel;
        const winner = d && d.winner !== null ? state.players[d.sides[d.winner].player] : author;
        if (!winner) return say("dueloSemVencedor", vars);
        const fled = d?.ending === "flee" || state.t - fledAt < 5;
        return say(fled ? "crescimento" : "dueloVence", { ...vars, j: winner.def.name });
      }
      case "yellow":
        if (blamed) return named("amareloDeQuemComecou");
        return named(isMarked(e, state) ? "amareloNaMira" : "amarelo");
      case "red":
      case "refSendOff":
        return named(author && author.yellows >= 2 ? "segundoAmarelo" : "vermelho");
      case "refAttack":
        return named("atacaJuiz");
      case "suspension": {
        const games = author?.suspension || Math.round((e.power ?? 0) * 5);
        return author && games > 0 ? say("gancho", { ...vars, n: String(games) }) : null;
      }
      case "refIgnore":
        if (e.retaliation) return named("soDevolveu");
        return named(
          state.referee && state.referee.look !== "away" ? "juizDeCostas" : "juizFingiu",
        );
      case "refWarn":
        if (isScold(e, state)) {
          scolded.add(e.player!);
          return named("bronca");
        }
        // Quem revidou só ouve; o culpado é o outro.
        if (e.retaliation && rival) return say("culpaDeQuemComecou", { ...vars, j: vars.x });
        if (blamed) return named("culpaDeQuemComecou");
        return named(isMarked(e, state) ? "naMira" : "juizAdverte");
      case "refStop":
        if (blamed) return named("culpaDeQuemComecou");
        return isMarked(e, state) ? named("naMira") : say("juizPara", vars);
      case "furyReady":
        return team === undefined ? null : say("barraCheia", vars);
      case "fireShot":
        return sayFire("chuteDeFogo", e, state);
      case "fireGoal":
        return sayFire("fogoNoGol", e, state);
      case "fireSaved":
        return sayFire("fogoDefendido", e, state);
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
      // Lance grande que ficou na fila (lesão logo após nocaute, por exemplo); velho demais, cai.
      const answer = events.find(
        (e) => e.type === "challengeAccept" || e.type === "challengeRefuse",
      );
      if (answer) {
        answeredAt = state.t;
        queue = queue.filter((q) => q.e.type !== "challenge"); // já respondido
      }
      const has = (type: MatchEventType) => events.some((e) => e.type === type);
      const again = new Set<MatchEvent>();
      for (const e of events) {
        if (e.type === "flee") fledAt = state.t;
        if (e.type === "fireGoal") fireAt = state.t;
        if (e.type === "fireShot") shooter = e.player;
        const answer = e.type === "refWarn" || e.type === "refIgnore" ? e.retaliation : false;
        if (answer || (e.type === "hit" && isRevenge(e, state))) {
          starter = e.target;
          starterAt = state.t;
        }
        if (e.type === "refAttack") {
          // Cada soco no juiz repete o evento; a notícia é uma só.
          if (attacker === e.player && state.t - attackAt < 30) again.add(e);
          attacker = e.player;
          attackAt = state.t;
        }
        if (e.type === "ko" && !state.duel && e.player !== undefined)
          if (state.players[e.player].index !== 0) fieldKo.add(e.player);
        if (e.type === "ambulance" && e.player !== undefined) carried.add(e.player);
      }
      // O aceite já anuncia a luta e a recusa já conta a fuga: não repete.
      const answered = state.t - answeredAt < 3;
      watchCard(state);
      // O cartão só é narrado quando o juiz mostra: até lá, silêncio.
      const arriving = state.card?.stage === "arrive";
      const carding = arriving && events.some(isCard);
      if (carding)
        for (const e of events)
          if (isCard(e) && !has("refAttack")) held.push({ e, since: state.t });
      const shown = arriving ? [] : held.filter((q) => state.t - q.since < PATIENT).map((q) => q.e);
      if (!arriving) held = [];
      const fresh = [
        ...shown,
        ...events.filter(
          (e) =>
            !arriving ||
            !(
              (isCard(e) && carding) ||
              e.type === "refStop" ||
              e.type === "refWarn" ||
              e.type === "foul"
            ),
        ),
        ...watchStretcher(state),
      ];
      const red = fresh.some((e) => e.type === "red"),
        sentOff = fresh.some((e) => e.type === "refSendOff");
      const since0 = new Map(queue.map((q) => [q.e, q.since]));
      const lasting = (e: MatchEvent) =>
        e.type === "refWarn" || e.type === "suspension" || e.type === "ambulance";
      const queued = queue
        .filter((q) => state.t - q.since < (lasting(q.e) ? PATIENT : EXPIRY))
        .map((q) => q.e);
      queue = [];
      const ranked = [...queued, ...fresh]
        .filter((e) => WEIGHT[e.type] !== undefined)
        .sort((x, y) => weigh(y, state) - weigh(x, state));
      // Sair de maca já diz que se machucou.
      const leaving = ranked.some((e) => e.type === "ambulance");
      watchWounds(state);
      let line = sayBruise(state, ranked.length ? weigh(ranked[0], state) : 0);
      for (const e of ranked) {
        const w = weigh(e, state),
          since = state.t - lastAt;
        // Lance grande interrompe o pequeno; o corriqueiro espera um silêncio maior.
        if (answered && (e.type === "duelStart" || (e.type === "flee" && answer))) continue;
        // Um fato, uma fala: o vermelho engole o amarelo que o causou, e o gol de fogo, o fogo.
        if ((e.type === "yellow" || e.type === "refSendOff") && red) continue;
        if (e.type === "yellow" && sentOff) continue;
        // Brigar com o juiz já é a expulsão; depois só falta o gancho.
        if (isCard(e) && e.player === attacker && state.t - attackAt < 30) continue;
        if (again.has(e)) continue;
        if (e.type === "refSendOff" && e.player === redFor && state.t - redAt < 30) continue;
        if (e.type === "red") {
          redFor = e.player;
          redAt = state.t;
        }
        if (e.type === "injury" && leaving) continue;
        if (e.type === "fireGoal" && has("goal")) continue;
        // A resposta ao chamado entra na hora; os outros esperam a fala anterior ser lida.
        // O resgate congela o jogo 0,9 s depois da queda, já em câmera lenta: a fala entra antes disso.
        const wait = e.type === "ambulance" ? 0.8 : READ_TIME;
        const hold = e !== answer && lastWeight > 80 && since < wait;
        if (w > 80 && w < 95 && (line || hold)) {
          if (queue.length < MAX_QUEUE) queue.push({ e, since: since0.get(e) ?? state.t });
          continue;
        }
        if (line) continue;
        const gap =
          w > 80
            ? 0
            : lastWeight <= CHATTER && w > lastWeight
              ? 1
              : w >= 60
                ? lastWeight > 80
                  ? 4
                  : w > lastWeight
                    ? 0.5
                    : 2.5
                : lastWeight > 80
                  ? 5
                  : 4;
        if (
          since < gap ||
          random() > (e.type === "hit" ? hitChance(e, state) : (CHANCE[e.type] ?? 1))
        )
          continue;
        line = describe(e, state);
        if (line) {
          lastLine = line;
          lastAt = state.t;
          lastWeight = w;
        }
      }
      if (line && lastWeight >= 95) {
        queue = [];
        bruises = [];
      } // depois do gol, a briga é notícia velha
      if (aside && state.t - asideAt > 5) aside = null;
      if (!line && aside && !queue.length && state.t - lastAt >= READ_TIME) {
        const p = state.players[asideFor];
        line = say(aside, { j: p.def.name, t: state.config.teams[p.team].name });
        aside = null;
        lastLine = line;
        lastAt = state.t;
        lastWeight = CHATTER;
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
