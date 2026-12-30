# CHECKLIST: Monster Club FC, partida jogável

Legenda: [ ] falta, [~] feito mas ainda sem prova do juiz, [x] aprovado com prova apontada.

## Inventário (30/12/2026)
- Engine: site React 19 + TanStack Start + Vite 8 + Supabase, publicado pelo Lovable. Cerca de 33 mil linhas.
- Existe: login, carreira, elenco, escalação, mercado, construções, liga, copas, arena, ranking, loja, finanças.
- Partida existente: simulação em texto, minuto a minuto. **Não havia futebol jogável** (sem campo, bola ou controle).
- Rodado no PC: servidor local sobe e a tela de login abre. Telas internas não foram abertas (exigem o login do Caio).
- 8 testes do projeto passaram: balance, monetization, arena, journey, tactics, playtest, lineup, supabase.
- Já havia erros de TypeScript antes deste trabalho, em `SeasonTransitionProgress.tsx:27` e `career.functions.ts:352`.
- PC medido: GT 730 (driver 391.35), i7-7700, 24 GB, tela 1920x1080 a 60 Hz.
- Backup: `backups/antes-da-fase1-2026-12-30.bundle` (histórico git completo, verificado).

## Fase 1
- [x] Partida 11x11 completa: dois tempos, gol, saída, fim (juiz: 2 partidas por teclado, `qa/juiz/h-full.jpg`)
- [x] Lateral, escanteio, tiro de meta (`qa/juiz/regras-1.jpg`)
- [x] Falta, pênalti, impedimento (`qa/juiz/regras-2.jpg`)
- [x] Controle de um jogador com troca inteligente (21 ms de resposta mediana)
- [x] Passe curto, lançamento, enfiada, cruzamento
- [x] Chute com força e mira, drible, carrinho, pressão
- [x] Teclado
- [~] Controle (gamepad): só simulado, falta controle físico
- [ ] Física: REPROVADO, a bola atravessa quem chuta e companheiros
- [x] Goleiros posicionam, saem, espalmam e repõem
- [x] Câmera de transmissão
- [x] Replay do gol (`qa/juiz/lance-9001-replay.jpg`)
- [x] Placar, cronômetro, pausa e menu em português
- [x] 2 times fictícios completos
- [x] Formações 4-4-2, 4-3-3, 3-5-2
- [~] Torcida, apito, chute, rede: disparam; falta alguém ouvir
- [~] 60 fps na GT 730: 60,0 em 60 s sem janela; falta a medição com janela, combinada com o Caio
- [ ] Defesa da IA: REPROVADO, cede a quem só corre reto

## Futebol com luta (novo rumo, Caio 30/12/2026)
- [~] Arte marcial por jogador, com efeitos diferentes
- [~] Golpe em campo que tira a bola
- [ ] Vida e dano que pesam no desempenho
- [ ] Raiva abre duelo 1 contra 1
- [ ] No duelo: golpes, especial, defesa, fugir ou continuar
- [ ] Modo principal: time joga sozinho e o Caio comanda só a luta; futebol manual vira opção
- [~] Chamar para a briga, aceitar ou fugir; o rival da IA também decide
- [ ] Machucado por parte do corpo, visível e com efeito: olho roxo, sangue, braço machucado, mancar
- [ ] K.O. direto e maca quando o rival é muito superior na luta
- [~] Nocaute e ambulância
- [ ] Lesão de 1 ou 2 jogos que acompanha a criatura, ou jogar a 50%
- [ ] Jogador cresce no futebol e na luta
- [ ] IA que briga sem esquecer o futebol
- [ ] Animações, câmera e som de luta
- [ ] Faltas, cartões e carrinho da Fase 1 trocados pelas regras de vale-tudo

## Fases 2 e 3
Não começadas. Só abrem com a Fase 1 aprovada pelo juiz.

## Decisões tomadas sem o Caio
1. Three.js no projeto atual em vez de Godot. Motivos no `PLANO.md`.
2. Partida na rota nova `/jogar`, sem login, sem tocar no banco nem nas telas existentes.
3. Branch própria `claude/project-thread-4l0wzo`; a `main`, que o Lovable publica, não foi alterada.
4. Servidor local só em 127.0.0.1. O `npm run dev` original escuta também na rede local.
5. Times da Fase 1: Chamas Rubras e Marés Profundas, que já são do jogo, com os escudos existentes.
6. "Encaixar no que já tenho" (Caio, 30/12): a partida usará clube e escalação reais, só leitura. Valer pontos na liga exige aprovação.

## Encaixe no Monster Club FC
- [x] Partida aceita times de fora
- [x] Meu clube e minha escalação entram em campo
- [x] Acesso pelo dashboard (Caio testou com o Titãs de Pedra em 30/12)
7. Testes de navegador só escondidos (headless). As janelas atrapalharam o Caio em 30/12. Medição final de fps com janela visível: uma vez, combinada antes.

## Bloqueio externo (30/12/2026)
- RESOLVIDO: o Supabase tinha saído do ar e o Caio restaurou em 30/12.

## Atualização de segurança (aprovada pelo Caio em 30/12/2026)
- [x] TanStack Start 1.168.60 corrige a GHSA-qx66-fv34-fjm8. Build, 8 testes e login real ok (Caio, 30/12: painel, Escalação, Mercado e partida com o clube). Enviado à main (f49236c) em 30/12 com a liberação do Caio; PUBLICADO pelo Caio em 30/12, e ele entrou com a conta dele no site no ar: o Lovable informa f49236c no ar. Site conferido sem login: abre, e painel, Escalação e Mercado mandam para o login.
- Ainda há 46 avisos em dependências (3 críticos: vite exposto na rede, shell-quote e cross-spawn, ferramentas de desenvolvimento).

## Rodada 2 da luta (Caio jogou em 30/12/2026 e aprovou a linha)
- [ ] Duelo mais fácil e solto, movimentos humanos
- [ ] 11 artes com três golpes próprios, chão e estrangulamento; krav maga nova
- [ ] Três golpes no campo (leve, médio, forte) com risco de cartão conforme o olhar do juiz
- [ ] Briga aceita vai até nocaute ou fuga, sem juiz; fuga derruba moral, vitória levanta
- [ ] Barra e chute de fogo (sem compra por enquanto)
- [ ] Compra com gemas: só depois, com o Caio vendo a mudança no banco

## Estado da luta (30/12/2026, para retomar)
- Regras no sim prontas; relato da gameplay: luta-check 57/57, sim-check 75/75, 3,0 gols e 2,9 duelos por partida. Ainda sem o juiz.
- Som e narração prontos e medidos; falta alguém ouvir (`qa/som/`).
- Em andamento: IA do duelo e do chamado; telas, câmera e animações.
- Resta de física em 24 partidas: 11 toques de bola no dono, 8 saltos de bola, 2 dentro de rival, 139 passos com jogadores sobrepostos.

## Retomada da rodada 2 (30/12/2026, 18:50)
- Versão jogável liberada ao Caio em 8081 (cópia do estado das 18:32, fora desta pasta). Duas partidas curtas completas, sem erro, 59,6 fps sem janela.
- IA entregue: ia-check OK; 2,5 gols, 10,8 chutes, 2,5 duelos, 0,1 amarelo e 0,03 expulso por partida IA x IA. Relato do agente; ainda sem o juiz-qa.
- Abertos: placares altos em algumas sementes, chute de fogo possivelmente raro, poucos cartões da IA, duelo no difícil muito duro.
- Em andamento: gameplay (equilíbrio, fogo) e telas (33 golpes, celular). Tudo sem commit.

## Rodada 3 (retorno do Caio, 30/12/2026)
- [x] Bem claro quem é o jogador dele, no campo e na briga (Caio aprovou em 30/12: "melhorou muito")
- [ ] Nocaute no campo mais difícil e arriscado; golpe repetido não compensa (dificuldade geral fica igual)
- [ ] Nocaute no campo é evento: partida para, maca, bronca do juiz
- [ ] Juiz persegue quem deu nocaute
- [~] Cena do cartão, com reação do jogador
- [~] Brigar com o juiz, gancho de 4 ou 5 jogos
- [ ] Proposta de banco com lesão, evolução e suspensão, para o Caio ver
- [ ] Quem começa leva a culpa; quem revida fica livre, dos dois lados
- 19:22: cópia com "VOCÊ" liberada em 8082 (telas da rodada 3 + regras das 18:32). Regras da rodada 3 prontas no sim; faltam as cenas na tela.
- [~] Expulsão com torcida xingando; ambulância em campo (Caio jogou: "ficou mtoooo top"; falta partida completa e celular)
- Física: em 48 partidas, bola atravessando jogador 1 -> 0, saltos 15 -> 2, corpos sobrepostos 647 -> 0 (`qa/provas/fisica-*.txt`). Relato da gameplay; o juiz-qa decide sobre os 7 achados restantes, sem afrouxar o teste por conta própria.
- 20:05: na cópia 8082 (código das 19:55), partida curta até o apito com 2 amarelos que viraram expulsão por brigar com o juiz, 1 amarelo, 1 advertência e macas: 60 fps, 0 erro (`qa/provas/r3-cenas-juiz.png`). Sem ambulância nessa partida.
- Checagens: sim 75/75, luta 134/134 (--rapido), ia OK, som OK, clube OK, build OK; tsc só com os 4 erros antigos. Pendente: formatação e 7 avisos de lint em `futebol/`, as 8 checagens antigas do projeto, juiz-qa.
