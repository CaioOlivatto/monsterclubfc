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
