# Licenças: partida de futebol

Conferido em 30/12/2026 no campo `license` de cada `node_modules/<pacote>/package.json` instalado.

## Bibliotecas usadas pela partida

| Pacote | Versão | Licença | Origem |
| --- | --- | --- | --- |
| three | 0.187.0 | MIT | https://github.com/mrdoob/three.js |
| react | 19.2.5 | MIT | https://github.com/facebook/react |
| react-dom | 19.2.5 | MIT | https://github.com/facebook/react |
| @tanstack/react-router | 1.170.16 | MIT | https://github.com/TanStack/router |
| @tanstack/react-start | 1.168.26 | MIT | https://github.com/TanStack/router |
| @tanstack/react-query | 5.101.1 | MIT | https://github.com/TanStack/query |
| tailwindcss | 4.2.4 | MIT | https://github.com/tailwindlabs/tailwindcss |
| lucide-react (ícones do site) | 0.575.0 | ISC | https://github.com/lucide-icons/lucide |

As licenças MIT e ISC permitem uso comercial, desde que o aviso de direitos autorais acompanhe a distribuição.
Isso precisa entrar nos créditos e no executável da Fase 3.

## Só para desenvolver e testar (não vão para o jogador)

| Pacote | Versão | Licença | Origem |
| --- | --- | --- | --- |
| playwright-core | 1.66.1 | Apache-2.0 | https://github.com/microsoft/playwright |
| typescript | 5.9.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| vite | 8.0.16 | MIT | https://github.com/vitejs/vite |
| @types/three | 0.187.0 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |

## Conteúdo criado para este jogo

| Item | Arquivo | Origem |
| --- | --- | --- |
| Torcida, apito, chute, trave, rede, golpes, sino, nocaute, sirene e demais sons | `src/futebol/audio/synth.ts`, `audio.ts` | Sintetizados por código; nenhuma gravação ou amostra |
| Narração em texto | `src/futebol/audio/commentary.ts` | Escrita para o jogo |
| Regras, golpes e textos das onze artes | `src/futebol/sim/fight-styles.ts` | Escritos para o jogo; os nomes das artes são termos comuns de esporte |
| Nomes, atributos, artes e cores dos jogadores | `src/futebol/data/teams.ts` | Inventados para o jogo; sem busca formal de marcas |
| Nomes dos times Chamas Rubras e Marés Profundas | `src/lib/starter-teams.ts` | Já existiam no Monster Club FC |

## Arte que já estava no repositório

| Arquivo | Situação |
| --- | --- |
| `public/assets/crest-chamas.webp` | arte já existente no projeto, origem a confirmar com o Caio |
| `public/assets/crest-mares.webp` | arte já existente no projeto, origem a confirmar com o Caio |
| `public/assets/monster-club-logo.webp` | arte já existente no projeto, origem a confirmar com o Caio |
| `public/assets/monster-stadium.webp` | arte já existente no projeto, origem a confirmar com o Caio |

O repositório não registra quem fez essas imagens, com qual ferramenta nem sob qual licença.

Esta lista cobre o que estava previsto quando foi escrita. Quem acrescentar biblioteca, fonte, textura ou modelo
à partida acrescenta aqui a origem e a licença.
