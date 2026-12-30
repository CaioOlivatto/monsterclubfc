# PLANO: partida de futebol jogável do Monster Club FC

## Situação encontrada
O Monster Club FC é um jogo de **gestão** (React 19, TanStack Start, Supabase, Lovable). A partida existente é uma
simulação de texto: não há campo, bola nem controle de jogador. Falta exatamente o futebol jogável. Nada do que existe
será refeito; a partida entra como módulo novo e isolado.

## Decisão: Three.js/WebGL2 dentro do projeto, não Godot
A preferência por Godot valia para pasta vazia. Aqui já existe um jogo web:
- O módulo entra no mesmo site, com os mesmos times, escudos e identidade. Godot viraria um segundo projeto.
- Lovable publica TypeScript direto do GitHub; não compila Godot.
- Three.js é MIT, custo zero, e o Chrome já usa a GT 730. O gargalo de 60 fps será medido, não suposto.
- A simulação em TypeScript puro joga partidas inteiras sem tela, em segundos, o que permite testar regras em massa.
- O executável Windows (Fase 3) sai embalando o mesmo módulo, com ferramenta gratuita a escolher na fase.
Risco: se a medição na GT 730 não sustentar 60 fps, reduz-se geometria, sombra e resolução antes de reconsiderar.

## Encaixe das peças
`src/futebol/`
- `sim/` regras, física, controle, goleiro e IA. Sem DOM. Passo fixo de 1/60 s, determinística por semente.
  - `types.ts` é o contrato. Humano e IA agem só por `PlayerCommand`, então a IA não pode trapacear.
- `render/` cena 3D, jogadores, câmera, replay. Só lê `MatchState`.
- `audio/` som sintetizado em WebAudio a partir dos `MatchEvent`. Sem arquivos de terceiros.
- `data/` times fictícios. `ui/` menu, HUD, pausa, entrada de teclado e gamepad.
- Rota `/jogar`, pública, sem login e sem tocar no Supabase.
- `scripts/futebol/` testes. `qa/` provas do juiz.

## Interfaces
- `sim/match.ts`: `createMatch(config)`, `stepMatch(state, inputs)`, `drainEvents(state)`
- `sim/ai.ts`: `decide(state, playerId, mem)`, `createAIMemory(seed)`
- `render/scene.ts`: `createRenderer(canvas, state, quality)`
- `audio/audio.ts`: `createAudio()`

## Tarefas da Fase 1 (donos de arquivos separados)
| Tarefa | Agente | Arquivos |
| --- | --- | --- |
| Física, regras, controle, goleiro | gameplay | `sim/match.ts`, `ball.ts`, `rules.ts`, `control.ts`, `kick.ts`, `keeper.ts`, `scripts/futebol/sim-check.ts` |
| IA dos jogadores de linha | ia-adversaria | `sim/ai.ts`, `scripts/futebol/ia-check.ts` |
| 3D, câmera, replay, menu e HUD | interface-graficos | `render/*`, `ui/*`, `src/routes/jogar.tsx` |
| Som e times | som-conteudo | `audio/*`, `data/teams.ts` |
| Integração | arquiteto/orquestrador | tudo |
| Prova em Chrome real na GT 730 | juiz-qa | `scripts/futebol/qa-*.mjs`, `qa/` |

## Aceite
Os critérios são os da Fase 1 do pedido do Caio e estão item a item no `CHECKLIST.md`.

## Encaixe no Monster Club FC (pedido do Caio em 30/12/2026)
"o jogo tem q se encaixar no que ja tenho". Leitura adotada:
1. A partida recebe os times por parâmetro. `/jogar` usa os times prontos; dentro da conta, usa o clube, o escudo, a
   formação e as criaturas escaladas do jogador, com os atributos reais delas. Só leitura do banco.
2. Entrada pelo dashboard, com a mesma identidade visual.
3. Fazer o resultado jogado valer na liga (pontos, dinheiro, energia, moral) mexe em regras do banco e em proteção
   contra trapaça. Fica para depois da Fase 1, com aprovação do Caio.

# MUDANÇA DE RUMO (Caio, 30/12/2026): FUTEBOL COM LUTA

Pedido: "fazer um jogo de futebol com luta". Cada **jogador** tem uma arte marcial. O objetivo continua sendo o gol, mas
no caminho "pode descer a pancada". Bater muito no mesmo rival abre uma luta só entre os dois, como no hóquei. A luta
danifica a pessoa. Dá para fugir ou continuar.

A partida 11x11 pronta é a base: física, IA, câmera, HUD e o encaixe no Monster Club FC continuam.

## Regras propostas (P = padrão nosso, fácil de mudar)
1. **Vida** por jogador, de 0 a 100. Dano deixa mais lento e com passe e chute piores, até 25% a menos. (P)
2. **Golpe em campo**: um botão, com ou sem a bola. Acerta quem está perto e à frente. Quem leva perde a bola, cambaleia
   ou cai, conforme a arte. Errar o golpe deixa quem bateu exposto por um instante. (P)
3. **Vale-tudo**: golpe, carrinho e desarme não são falta. Só é falta bater no goleiro com a bola nas mãos ou em quem já
   está caído. Impedimento, lateral, escanteio e tiro de meta continuam. Não há cartões. (P)
4. **Raiva**: cada golpe no mesmo rival enche a raiva da dupla, que esfria com o tempo. No terceiro golpe seguido abre o
   **duelo**. (P)
5. **Duelo**: o jogo para, os outros abrem uma roda, a câmera fecha nos dois. Golpe rápido, golpe forte, especial da arte,
   defesa e **fugir**. Termina por nocaute, fuga ou tempo (20 s). (P)
   - Vencer dá a bola ao time e fôlego ao vencedor. Fugir entrega a bola, mas preserva a vida.
   - Duelo entre dois jogadores da IA acontece no canto do lance, sem parar o jogo.
   - Intervalo mínimo entre duelos, para o futebol continuar sendo o centro.
6. **Nocaute**: fica no chão e sai por um tempo; volta com pouca vida. No segundo, não volta. O time segue com um a menos,
   com mínimo de 7 em campo. (P)
7. **Artes**, cada uma com golpe, alcance, dano e efeito próprios:
   | Arte | Marca |
   | --- | --- |
   | Jiu-jitsu | agarra e prende; no duelo, finaliza |
   | Wrestling | entra de longe e derruba |
   | Kung fu | sequência rápida, dano baixo |
   | Muay thai | joelhada e chute baixo que deixam lento |
   | Sumô | empurrão que joga longe; difícil de derrubar |
   | Boxe | soco curto e forte que atordoa |
   | Judô | devolve o golpe com projeção |
   | Karatê | golpe preciso, com chance de crítico |
   | Capoeira | giro que acerta todos em volta |
   | Taekwondo | chute de longo alcance, mais lento |
8. **Arte da criatura**: fixa, calculada pelo elemento, posição e id, sem gravar no banco. (P)
8b. **Lesão acompanha o jogador** (decisão do Caio, 30/12/2026):
   - Duelo perdido por nocaute ou vida muito baixa pode lesionar. Fugir evita. Lesão grave no meio: entra a ambulância e o
     jogador não volta naquela partida.
   - Depois da partida: leve = 1 jogo, moderada = 2 jogos (P). O Caio pode escalar o lesionado mesmo assim, a **50%**.
   - Reaproveita `injury_severity` e `injury_matches_remaining`, que o banco já tem, e o Centro Médico.
   - A partida devolve a lista de lesões em `MatchResult`. A gravação fica pronta em arquivo, **sem aplicar**, até o Caio
     ver o que muda no banco.
8c. **Crescimento em dois caminhos** (Caio, 30/12/2026: "crescer tanto no futebol quanto na parte de luta"):
   - Cada jogador tem atributos de luta (golpe, resistência, técnica) além dos de futebol.
   - A partida soma experiência de **futebol** (passe certo, desarme, gol, defesa) e de **luta** (golpe certo, duelo
     vencido, sobreviver), por jogador, e devolve em `MatchResult`. A tela final mostra os dois. (P: valores)
   - Os atributos de luta e a experiência são colunas novas no banco: proposta em arquivo, sem aplicar, para o Caio ver.
9. Violência de desenho animado: sem sangue.

REGRA ANTI-MARRETA atualizada: é futebol com luta. Se ninguém mais jogar bola, ou se a luta for só enfeite, volta.
Medida: o jogo ainda sai com 2 a 6 gols e 10 ou mais chutes, e tem de 1 a 4 duelos por partida.

## Modo principal: você comanda a luta (Caio, 30/12/2026)
Pedido: não precisar jogar com o time; interagir na luta, dar soco, chamar o rival para a briga ou fugir quando chamado.
O rival também aceita ou foge, "se ele vê que vai tomar um pau". Medo dele: ficar pesado. O time jogar sozinho é a nossa
leitura, avisada a ele; o futebol manual continua como opção.
- `humanMode: "fight"` é o padrão das telas. O time joga pela IA, e o Caio troca de lutador, bate, chama, aceita e foge.
- **Bater**: o lutador vai até o rival marcado e golpeia. (P)
- **Chamar**: abre um chamado de 3 s com o jogo correndo. Aceito, vira duelo. Sem resposta, conta como fuga. (P)
- **Raiva cheia** não abre mais o duelo direto: vira um chamado, que também pode ser recusado. (P)
- **Fugir do chamado**: quem foge solta a bola, se estiver com ela, e não se machuca. (P)
- **Rival da IA** decide comparando vida, atributos, arte e placar, com variação por jogador e sem ler o botão do Caio.
- Intervalo mínimo entre chamados, para o futebol continuar andando. (P)
- **Câmera** (Caio, 30/12/2026): só aproxima quando os dois aceitam a briga, como no hóquei, mostrando os golpes da arte de cada um.

## Machucados visíveis (Caio, 30/12/2026)
Pedido: "não quero que seja simples [...] que machuque a cara, machuque o braço, que tenha sangue [...] fique com o olho roxo,
fique manco. Tudo isso você precisa simular aí."
- Dano por parte do corpo: cara, braço esquerdo e direito, tronco, perna esquerda e direita. A arte e o golpe definem onde pega.
- **Cara**: olho roxo e inchado, corte e sangue; passe e chute menos precisos. **Braço**: ralado, roxo e depois caído; golpe
  mais fraco e defesa pior. **Perna**: manca, corre e pula menos. **Tronco**: fôlego recupera mais devagar. (P)
- O machucado se acumula, fica até o fim da partida e aparece no campo, no duelo, no replay e no fim de jogo.
- Sangue: respingo no golpe forte, escorrido no rosto, mancha na camisa e no gramado, com limite fixo de peças. Estilo do
  jogo, sem mutilação. Opção "Sangue" no menu, ligada por padrão. (P)
- Os efeitos se somam ao da vida, com teto de 35% a menos, para o jogador machucado ainda conseguir jogar. (P)
- A lesão depois da partida diz a parte do corpo. Gravar isso no banco depende da aprovação do Caio.
- Peso: medir quadros por segundo com 22 jogadores machucados e sangue ligado.

## K.O. e maca (Caio, 30/12/2026)
Pedido: "na parte mais grave o jogador leva um K.O e sai de maca, quando o jogador for mto superior na luta no nivel".
- Muito superior = 15 pontos ou mais na média de golpe, resistência e técnica. (P)
- Ele pode dar K.O. direto com golpe forte ou especial bem encaixado. O K.O. contra um muito superior é sempre grave: sai de
  maca e não volta. Em luta equilibrada, vale a regra 6. (P)
- Continua o mínimo de 7 por time. O aviso do chamado mostra o nível dos dois e o risco de K.O. (P)

# RODADA 2 (Caio jogou em 30/12/2026: "ficou sensacional", "tem que seguir nessa linha")

## Briga mais maleável
"A hora que aproxima a câmera ficou muito difícil de jogar, tem que ser mais maleável, de acordo com a característica de cada um."
"Não pode ficar tão engessado [...] Movimentos humanizados." "Não muito elaborado, mas que fique bem legal."
- Três botões: rápido, forte, especial. Mais defender e fugir. Direção relativa à câmera. (P)
- O lutador se vira e dá o passo até o alcance sozinho; golpe apertado cedo sai assim que puder; defender cancela o preparo. (P)
- Movimento com peso: transição entre poses, desequilíbrio, recuo e reação de quem apanha. No futebol também.

## Golpes por arte (palavras do Caio e técnicas reais)
| Arte | Rápido | Forte | Especial |
| --- | --- | --- | --- |
| Jiu-jitsu | pegada | queda, vai para o chão | mata-leão: apaga se não escapar |
| Wrestling | pegada na gola | entrada nas pernas, joga no chão | suplex |
| Kung fu | socos em corrente, muito rápidos | chute rápido | chute voador |
| Muay thai | cotovelada | canelada na perna | joelhada no clinch |
| Sumô | tapas de mão aberta | agarra e empurra | empurrão para fora da roda: queda com dano grande |
| Boxe | jab | cruzado | gancho |
| Judô | puxão que desequilibra | ceifada na perna | projeção por cima do ombro |
| Karatê | soco reto | chute frontal | chute lateral |
| Capoeira | bênção, saindo da ginga | rasteira | meia-lua |
| Taekwondo | chute estalado | chute alto | chute giratório |
| Krav maga (nova) | palma da mão | dedo no olho: rival enxerga mal | golpe na garganta: pode desmaiar |
- Preso ou no chão: apertar rápido para escapar, com medidor na tela. Nada depende de apertar com velocidade sobre-humana. (P)
- Sem nome nem imagem de lutador real. Nada copiado de vídeo.

## Juiz e os três golpes no campo
"O juiz ele pode interromper [...] e até expulsar. [...] Mas também o juiz tem que fingir que ele tá que não tá vendo em alguns
momentos." "3 golpes cada um [...] um intermediário que pode dar amarelo. E um fodão que pode derrubar o cara ou gerar uma briga
e dar amarelo ou vermelho [...] se o juiz vê, se tiver de costas."
| Golpe | Dano | Se o juiz vir |
| --- | --- | --- |
| 1 leve | pouco | quase nunca percebe; no máximo adverte |
| 2 médio | médio | falta, às vezes amarelo |
| 3 forte | derruba ou abre chamado para a briga | amarelo ou vermelho |
- O juiz corre pelo campo, com posição e olhar. De costas ou longe, não vê. Às vezes finge que não viu.
- Sinal na tela antes de bater: verde não vê, amarelo perto, vermelho olhando.
- Dois amarelos expulsam. As mesmas regras para a IA. Paciência por jogador sobe com pancada vista e desce com o tempo.
- Meta: 0 a 1 expulso por partida em jogo normal; no máximo 2 por time; nunca menos de 7 em campo. (P)
- Mesmos três botões no campo e no duelo: F, Espaço, E.

## Briga aceita: o juiz não interfere (Caio, 30/12/2026)
"Aí o juiz não interfere. [...] O cara aceitou lutar, vai até dar nocaute ou a pessoa fugir." "Vai cair a moral dela [...] a
resistência, etc. E o outro que ganhou, pum, cresce. Mas aí, se ele for tomar nocaute, ele pode fugir antes."
- O duelo só acaba em nocaute (inclui apagar no estrangulamento) ou fuga. Sem limite de tempo e sem cartão pelo que ocorre nele.
- Para não arrastar, o cansaço cresce e os golpes pesam mais depois de uns 20 s. (P)
- Sair da roda empurrado pelo sumô não encerra: joga no chão com dano grande. (P)
- Fugir: possível a qualquer momento; derruba a moral e a resistência de quem foge até o fim da partida. Quem fica cresce.
- Moral também sobe ao vencer por nocaute e cai ao ser nocauteado. (P)

## Chute de fogo (condições aceitas pelo Caio: "Vamos fazer isso")
- A barra do time enche ao bater sem o juiz punir e ao ganhar a briga. Esvazia se o juiz punir o time ou se fugir da briga.
- Só solta com a barra cheia, jogador de chute forte e perto do gol, no máximo uma vez por partida por time.
- A bola pega fogo e afunda o goleiro no gol. Goleiro muito forte tem chance pequena de segurar. O rival da IA também tem.
- `furyStart` deixa pronto para começar com meia barra. A compra com gemas, fora da Arena PvP, vem depois: mexe no banco e o
  Caio precisa ver antes. Não construir loja, pagamento nem gasto de gemas agora.

# RODADA 3 (Caio jogou de novo em 30/12/2026: "muito top, legal pra caramba")
1. **Quem sou eu**: "tô com um pouco de dificuldade de saber quem eu sou. Então tem que ficar bem claro." É a prioridade.
   - Campo: marcador "VOCÊ" que não se confunde com nenhum outro, visível em grupo, na borda da tela e no radar.
   - Briga: você sempre do lado esquerdo da tela e do painel, com "VOCÊ"; o outro com "RIVAL". (P)
2. **Um pouco mais difícil**: subir um degrau no normal, sem voltar a deixar os comandos difíceis. (P)
3. **Juiz persegue quem deu nocaute** e não foi expulso: olha mais para ele, com menos paciência e cartão mais fácil até o fim.
4. **Cartão para a partida**: "aparecer o juiz dando cartão amarelo. Dando cartão vermelho. E ele pode sair puto e tudo mais."
   - Cena curta: juiz chega, mostra o cartão, o jogador reage. Dá para pular. No vermelho, sai bravo. (P)
5. **Brigar com o juiz**: opção depois do cartão. Quem briga é expulso e pega gancho de 4 ou 5 jogos. (Caio)
   - Briga curta, seguranças separam. 5 jogos se acertar golpes, 4 se só partir para cima. A tela avisa o preço antes. (P)
   - A IA faz isso raramente. Continua o mínimo de 7 em campo. (P)
   - Gravar o gancho entre partidas depende da aprovação do Caio, junto com lesão e evolução.

**Correção do Caio (30/12/2026, substitui o item 2 da rodada 3):** a dificuldade geral NÃO sobe, "a jogabilidade do jogo em si tá legal".
O problema: "fiquei dando várias cotoveladas [...] dei nocaute nele, ele saiu do jogo", sem consequência.
- Golpe repetido no mesmo rival, no campo, perde efeito e chama o juiz. Só com golpe leve não há nocaute no campo. (P)
- Nocaute no campo para a partida e vira evento: maca entra e leva o jogador.
- O juiz pune se viu. Se não viu, dá a bronca ("próxima você tá ferrado") e fica de marcação no agressor.
- **Quem começa leva a culpa** (Caio, 30/12/2026): "se eu ficar batendo muito no jogador, ele revida [...] não vai ser nada pro cara,
  vai ser mais pra mim que comecei. Então, sempre quem começa que vai estar pior." Vale para os dois lados: se o rival começar,
  o Caio pode revidar sem culpa por alguns segundos. Revide exagerado, depois do tempo ou em outro jogador, volta a contar. (P)
- **Expulsão e ambulância** (Caio, 30/12/2026, depois de aprovar o "VOCÊ"): "não vi sair de ambulância" e o cartão vermelho "tinha que
  ser uma coisa mais, expulso, a galera xingando". Vermelho é o momento mais forte da cena do juiz, com torcida revoltada. Lesão
  grave traz a ambulância para dentro do campo. Textos nossos, sem ofensa a grupos.

# PRÓXIMA RODADA, NÃO COMEÇAR AINDA (Caio, 30/12/2026)
"Depois de terminar quero apenas melhorar MUITO o gráfico, sem pesar. Mas para próxima."
- Só abre depois de fechar a rodada 3 com o juiz-qa. Limite: continuar em 60 quadros por segundo na GT 730.
- Antes de começar, mostrar a ele duas ou três direções visuais em imagem do próprio jogo. (P)
