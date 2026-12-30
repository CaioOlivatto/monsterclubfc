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
- [ ] Arte marcial por jogador, com efeitos diferentes
- [ ] Golpe em campo que tira a bola
- [ ] Vida e dano que pesam no desempenho
- [ ] Raiva abre duelo 1 contra 1
- [ ] No duelo: golpes, especial, defesa, fugir ou continuar
- [ ] Nocaute e ambulância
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
- [ ] Partida aceita times de fora
- [ ] Meu clube e minha escalação entram em campo
- [ ] Acesso pelo dashboard
7. Testes de navegador só escondidos (headless). As janelas atrapalharam o Caio em 30/12. Medição final de fps com janela visível: uma vez, combinada antes.

## Bloqueio externo (30/12/2026)
- O endereço do Supabase do jogo (`gwqvninbrmrsabuseqbx.supabase.co`) não existe no DNS. Login e telas internas não funcionam até o Caio restaurar o projeto no painel.
- Depende disso: teste com login real, "Entrar em campo" com o clube dele e teste final da atualização de segurança.

## Atualização de segurança (aprovada pelo Caio em 30/12/2026)
- [~] TanStack Start 1.168.60 corrige a GHSA-qx66-fv34-fjm8. Build e 8 testes ok; falta o teste de login. Não publicada.
- Ainda há 46 avisos em dependências (3 críticos: vite exposto na rede, shell-quote e cross-spawn, ferramentas de desenvolvimento).
