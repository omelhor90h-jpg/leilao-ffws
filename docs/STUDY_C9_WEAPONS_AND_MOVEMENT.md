# Estudo Profundo — Winrate por Arma, Hábitos de Personagens (Base C9), Bolsinhas Rosas (`🎒`) e Movimentação no Endgame

**Data:** 2026-12-06  
**Escopo:** Investigação técnica e estatística sobre `C:\projeto\C9AnalyzerBackend\app\data\c9_official.json` (902 partidas, 43.595 linhas de jogadores, 10.890 linhas de times, 209.045 linhas de armas), `data/c9_profiles.json`, `tools/sync-c9-db.py`, `server.js` e `public/futury-mapstream.js`.  
**Status:** Somente estudo/diagnóstico (nenhum arquivo de código de produção alterado).

---

## 1. Resumo Executivo (Principais Descobertas)

1. **Gap crítico de catálogo de armas (`BR_WEAPONS` × Base C9):**  
   As armas mais letais do meta atual — **`Skorp`** (14.358 kills; **44,26%** das kills do *FFWS Global 2026* e **43,01%** da *LAFF*), **`M590`** (6.433 kills; **12,44%** das kills do *FFWS BR*), **`VSK94`** (3.112 kills), **`M7`** (2.922 kills; **8,54%** do *Global 2026*), **`Winchester`** (1.187), **`Gera Raio`** (754), **`Harpia`** (577), **`Granada Dragão`** (412) e **`RPK`** (325) — **não existem** em `BR_WEAPONS` (`server.js` L684-694). Por isso, `matchBrWeapon()` descarta silenciosamente **54,1%** das armas favoritas de `globals`, **50,8%** de `laff`, **53,5%** de `legends` e **27,5%** de `br` em `data/c9_profiles.json`.
2. **Armas não influenciam força nem loot hoje:**  
   Em `server.js` L1077-1078, `loadout(shooter, theme)` só é sorteado **no momento da primeira kill** do jogador e nunca muda. Todas as armas têm o mesmo peso na simulação de combate (`pw(team)` ignora completamente qual arma o jogador carrega).
3. **As "bolsinhas rosas" (`🎒`) são apenas um multiplicador genérico:**  
   Em `server.js` L956-962 e `public/futury-mapstream.js` L794-800, as 22 mochilas `🎒` no chão (`LOOT_REACH = 9%`) **não entregam armas nem itens por jogador**. Elas apenas somam `+1` ao inteiro `team.loot` (`+4%` de força coletiva por nível, até `LOOT_MAX = 10`).
4. **Hábitos reais de personagens/habilidades na Base C9:**  
   `c9_official.json` possui **43.062 linhas** com `character_active`, `character_passives` e `pet`. O meta real é dominado por **ativas**: `Oscar` (24,9%), `Chrono` (19,5%), `Skyler` (17,1%), `Morse` (10,4%), `A124` (8,7%), `Xtrema` (5,4%), `Kassie` (5,3%); e **passivas**: `Joseph` (44,7%), `Thiva` (42,3%), `Moco` (35,7%), `Nikita` (35,5%), `Suzy` (27,3%), `Maro` (20,9%), `Rafael` (18,1%), `Olivia` (16,6%), `Alvaro` (16,3%). Já `public/skills.json` lista apenas `Alok`, `Kenta`, `Tatsuya`, `Dimitri` e passivas legadas.
5. **Por que a movimentação do endgame fica confusa:**  
   Identificamos **6 causas raiz** acopladas entre `server.js` e `futury-mapstream.js`: `team.detour` oculto do cliente, `safeSpot()` encolhendo continuamente até `< 0,85%` do mapa, cascata de 5 forças conflitantes por frame (`houseNear` → `fight` → `keepApart` → `spreadOut` dependente do zoom dinâmico `worldPx` → clamp na borda `r - 1`), rotação contínua de `teamDir()` por `Math.sin(elapsed)`, e divergência entre `dist()` do servidor e posições renderizadas no cliente.

---

## 2. Estudo Completo de Winrate e Estatísticas por Arma (Base C9)

### 2.1 Metodologia e Cuidados Estatísticos

Em Battle Royale (12 equipes por queda, baseline teórico de **8,33% de Booyah** e **25,0% de Top 3**), "winrate por arma" precisa ser lido com duas métricas complementares:

- **`WR_Any%` (Booyah Rate por Uso):** `%` de aparições de equipe-partida em que a arma registrou qualquer dano, acerto ou abate (`dmg > 0 || hits > 0 || kills > 0`) e o time venceu o Booyah.
- **`WR_Kill%` (Booyah Rate por Abate):** `%` de aparições de equipe-partida em que a arma converteu **≥ 1 abate** e o time venceu o Booyah.
- **`Top3_K%` / `AvgPl_K`:** Taxa de Top 3 e colocação média das equipes que abateram com aquela arma.
- **Viés de Sobrevivência / Late-Game (atenção):** Explosivos e armas de airdrop/barracão (`Bomba Congelante` 28,94% `WR_Kill%`, `Granada Dragão` 27,19%, `Granada` 26,66%, `M79` 22,92%, `M249` 22,73%, `Gera Raio` 21,48%) apresentam winrates muito acima da média em parte porque **só chegam a ser convertidas em abate por equipes que sobrevivem até as safes finais ou dominam recursos**. Por isso, é essencial comparar `WR_Any%` vs `WR_Kill%` e separar armas **primárias/de rotação** (alto volume) das armas **situacionais/de fechamento**.

### 2.2 Panorama Geral — Todas as 902 Partidas (77.070 kills registradas em `weapons`)

| Arma | Kills | Share% | Dano Total | Dmg/Kill | Dmg/Hit | Times (Uso) | WR_Any% | Times (Kill) | WR_Kill% | Top3_K% | AvgPl_K | Em `BR_WEAPONS`? |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **Skorp** | 14.358 | 18,63% | 6.971.608 | 485,6 | 19,1 | 4.451 | 8,94% | 3.588 | 10,76% | 30,18% | 5,79 | **NÃO** |
| **AWM** | 6.823 | 8,85% | 6.988.392 | 1.024,2 | 198,9 | 5.876 | 12,47% | 3.310 | **17,55%** | 42,39% | 4,73 | Sim |
| **M590** | 6.433 | 8,35% | 3.717.058 | 577,8 | 139,3 | 4.288 | 12,71% | 2.669 | **17,83%** | 41,93% | 4,84 | **NÃO** |
| **Kar98k** | 4.185 | 5,43% | 3.683.414 | 880,1 | 132,1 | 5.002 | 8,94% | 2.371 | 11,35% | 33,78% | 5,40 | Sim |
| **Woodpecker** | 4.141 | 5,37% | 2.903.065 | 701,1 | 68,5 | 6.066 | 9,40% | 2.680 | 12,72% | 34,89% | 5,48 | Sim |
| **MAG-7** | 3.427 | 4,45% | 1.532.000 | 447,0 | 13,7 | 3.968 | 8,52% | 2.098 | 9,58% | 30,36% | 5,79 | Sim |
| **VSK94** | 3.112 | 4,04% | 2.571.854 | 826,4 | 150,2 | 4.122 | 8,27% | 1.898 | 10,17% | 31,45% | 5,62 | **NÃO** |
| **M82B** | 3.013 | 3,91% | 2.542.569 | 843,9 | 140,0 | 4.059 | 13,21% | 1.851 | **18,91%** | 45,06% | 4,50 | Sim |
| **AC80** | 2.955 | 3,83% | 2.196.934 | 743,5 | 80,9 | 4.628 | 9,87% | 1.913 | 13,43% | 35,28% | 5,35 | Sim |
| **M7** | 2.922 | 3,79% | 1.937.503 | 663,1 | 23,1 | 2.715 | 12,19% | 1.401 | **17,06%** | 43,25% | 4,73 | **NÃO** |
| **Trogon** | 1.630 | 2,11% | 705.364 | 432,7 | 12,1 | 2.427 | 9,52% | 1.105 | 12,31% | 33,48% | 5,53 | Sim |
| **MiniUZI** | 1.531 | 1,99% | 762.109 | 497,8 | 17,5 | 2.196 | 6,38% | 979 | 7,35% | 22,17% | 6,53 | Sim |
| **Bisão** | 1.404 | 1,82% | 721.093 | 513,6 | 22,8 | 2.476 | 7,67% | 1.025 | 10,93% | 27,71% | 5,99 | Sim |
| **DESERT EAGLE** | 1.308 | 1,70% | 837.217 | 640,1 | 99,1 | 1.482 | 7,69% | 755 | 9,01% | 23,58% | 6,64 | Sim |
| **Winchester** | 1.187 | 1,54% | 860.299 | 724,8 | 55,6 | 2.592 | 10,80% | 852 | **15,49%** | 40,14% | 4,99 | **NÃO** |
| **SKS** | 1.143 | 1,48% | 765.751 | 669,9 | 73,3 | 2.261 | 7,61% | 865 | 8,44% | 27,75% | 6,01 | Sim |
| **Kord** | 1.081 | 1,40% | 723.302 | 669,1 | 33,1 | 2.278 | 7,77% | 805 | 8,82% | 29,44% | 5,75 | Sim |
| **Granada** | 1.079 | 1,40% | 1.173.299 | 1.087,4 | 93,4 | 3.724 | 17,83% | 784 | **26,66%** | 58,42% | 3,74 | Sim |
| **MAC10** | 904 | 1,17% | 495.337 | 547,9 | 21,5 | 1.786 | 6,89% | 705 | 7,38% | 23,97% | 6,13 | Sim |
| **VSS** | 870 | 1,13% | 573.140 | 658,8 | 22,3 | 2.086 | 7,86% | 683 | 8,49% | 25,62% | 6,20 | Sim |
| **M79** | 815 | 1,06% | 570.276 | 699,7 | 135,6 | 1.421 | 17,03% | 554 | **22,92%** | 50,54% | 4,17 | Sim |
| **M24** | 811 | 1,05% | 622.646 | 767,8 | 140,5 | 1.646 | 7,96% | 608 | 9,54% | 28,62% | 5,84 | Sim |
| **Gera Raio** | 754 | 0,98% | 1.391.300 | 1.845,2 | 32,8 | 2.599 | 14,62% | 540 | **21,48%** | 47,96% | 4,34 | **NÃO** |
| **MP5** | 721 | 0,94% | 374.601 | 519,6 | 21,4 | 1.438 | 8,55% | 557 | 11,67% | 27,83% | 5,88 | Sim |
| **M1887** | 682 | 0,88% | 338.867 | 496,9 | 12,3 | 1.214 | 7,25% | 512 | 8,59% | 27,15% | 6,06 | Sim |
| **M1917** | 633 | 0,82% | 353.797 | 558,9 | 43,9 | 1.359 | 6,99% | 525 | 8,00% | 24,57% | 6,22 | Sim |
| **P90** | 629 | 0,82% | 348.851 | 554,6 | 25,1 | 1.352 | 6,36% | 490 | 5,10% | 24,69% | 6,30 | Sim |
| **Harpia** | 577 | 0,75% | 545.588 | 945,6 | 147,0 | 998 | 9,62% | 384 | 11,98% | 29,69% | 5,56 | **NÃO** |
| **Carga Extra** | 561 | 0,73% | 292.009 | 520,5 | 23,3 | 1.027 | 8,86% | 430 | 12,33% | 32,09% | 5,95 | Sim |
| **Arma de Escudo** | 542 | 0,70% | 340.723 | 628,6 | 28,0 | 1.297 | 8,71% | 416 | 9,38% | 27,16% | 6,04 | Sim |
| **M60** | 476 | 0,62% | 192.219 | 403,8 | 26,7 | 969 | 10,84% | 419 | **15,27%** | 33,89% | 5,48 | Sim |
| **SVD** | 473 | 0,61% | 390.151 | 824,8 | 75,1 | 883 | 12,57% | 331 | **15,11%** | 44,11% | 4,54 | Sim |
| **Granada Dragão** | 412 | 0,53% | 432.279 | 1.049,2 | — | 3.368 | 16,09% | 320 | **27,19%** | 55,31% | 3,93 | **NÃO** |
| **M249** | 398 | 0,52% | 292.547 | 735,0 | — | 791 | 13,65% | 264 | **22,73%** | 50,38% | 4,01 | Sim |
| **Bomba Congelante** | 385 | 0,50% | 328.095 | 852,2 | — | 3.273 | 15,61% | 311 | **28,94%** | 56,59% | 3,77 | Sim |

### 2.3 Comparativo por Período / Tema do Site

Os dados mostram uma **mudança drástica de meta** entre agosto–outubro de 2026 (`FFWS` BR) e novembro–dezembro de 2026 (`FFWS GLOBAL 2026` e `LAFF`):

#### A) Tema `br` — `FFWS` (133 partidas, 9.840 kills, 2026-08-01 a 2026-10-11)

| Top Armas | Kills | Share% | WR_Any% | WR_Kill% | Top3_K% | AvgPl_K |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **M590** | 1.224 | **12,44%** | 12,67% | **17,93%** | 41,04% | 4,93 |
| **AWM** | 868 | 8,82% | 12,87% | **18,00%** | 42,13% | 4,85 |
| **Woodpecker** | 692 | 7,03% | 8,60% | 13,32% | 32,73% | 5,76 |
| **MAG-7** | 678 | 6,89% | 6,33% | 7,13% | 28,27% | 6,01 |
| **Kar98k** | 592 | 6,02% | 7,59% | 10,50% | 31,78% | 5,56 |
| **AC80** | 513 | 5,21% | 10,08% | 14,41% | 33,03% | 5,54 |
| **M82B** | 509 | 5,17% | 14,22% | **17,25%** | 41,53% | 4,79 |
| **VSK94** | 490 | 4,98% | 6,39% | 7,05% | 24,36% | 6,24 |
| **Skorp** | 471 | 4,79% | 9,96% | 12,50% | 30,98% | 5,71 |
| **Trogon** | 316 | 3,21% | 7,59% | 11,79% | 28,30% | 5,83 |
| **Winchester** | 269 | 2,73% | 11,21% | 15,93% | 38,46% | 5,10 |
| **Granada** | 229 | 2,33% | 15,83% | **23,75%** | 52,50% | 4,06 |
| **M79** | 177 | 1,80% | 19,47% | **24,56%** | 53,51% | 4,02 |
| **Gera Raio** | 161 | 1,64% | 12,99% | 15,93% | 41,59% | 4,79 |

#### B) Tema `globals` — `FFWS GLOBAL 2026` (116 partidas, 9.620 kills, 2026-11-06 a 2026-11-28)

| Top Armas | Kills | Share% | WR_Any% | WR_Kill% | Top3_K% | AvgPl_K |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Skorp** | 4.258 | **44,26%** | 8,80% | 10,55% | 29,51% | 5,85 |
| **M7** | 822 | **8,54%** | 12,57% | **18,18%** | 45,95% | 4,63 |
| **AWM** | 800 | 8,32% | 11,45% | **15,85%** | 41,22% | 4,93 |
| **Kar98k** | 511 | 5,31% | 8,85% | 11,63% | 32,56% | 5,58 |
| **Woodpecker** | 290 | 3,01% | 9,31% | 11,16% | 31,25% | 5,66 |
| **MiniUZI** | 286 | 2,97% | 4,72% | 5,68% | 18,75% | 6,70 |
| **M82B** | 256 | 2,66% | 11,88% | 13,90% | 42,78% | 4,84 |
| **VSK94** | 212 | 2,20% | 7,29% | 7,48% | 29,25% | 5,73 |
| **Harpia** | 195 | 2,03% | 8,77% | 13,64% | 34,09% | 5,34 |
| **AC80** | 189 | 1,96% | 8,97% | 9,42% | 28,99% | 5,82 |
| **Granada** | 127 | 1,32% | 16,19% | **26,44%** | 59,77% | 3,62 |
| **M79** | 96 | 1,00% | 16,77% | **17,74%** | 53,23% | 4,26 |
| **Gera Raio** | 92 | 0,96% | 14,57% | **18,84%** | 46,38% | 4,32 |

#### C) Tema `laff` — `LAFF SÉRIE B` + `SHOWMATCH LAFF` (14 partidas, 1.344 kills) + Meta Recente Nov–Dez (25.545 kills)

- Na **LAFF**, `Skorp` responde por **43,01%** das kills (578/1.344), seguida de `M7` (9,15%, 14,75% `WR_Kill%`), `AWM` (5,73%, 14,29%), `MiniUZI` (3,35%) e `Harpia` (3,27%).
- No bloco **Recente Nov–Dez** (`GLOBAL 2026`, `TITAN LEAGUE PRO S3`, `SMASH SUNBURST`, `GWL QUALIFIERS`, `FFICC S2`, `LAFF`), `Skorp` soma **41,84%** de todas as kills (10.689/25.545), `M7` **9,46%** (17,06% `WR_Kill%`), `AWM` **8,19%** (16,80% `WR_Kill%`), enquanto armas de early/pistola como `MiniUZI` (6,44% `WR_Kill%`, `AvgPl_K = 6,60`) e `MAC10` (2,75% no `FFWS BR`, `AvgPl_K = 6,74`) indicam times que caíram cedo antes de fechar o loadout.

### 2.4 Impacto do Gap de Catálogo em `data/c9_profiles.json`

Ao auditar `data/c9_profiles.json` contra `BR_WEAPONS` (`server.js` L684-694):

| Tema | Jogadores C9 | Top-3 Armas (`w`) | Não reconhecidas por `matchBrWeapon()` | Jogadores com **0** armas reconhecidas |
| :--- | ---: | ---: | ---: | ---: |
| `br` | 68 | 204 | **56 (27,5%)** (`M590`: 30, `VSK94`: 9, `Skorp`: 9, `Winchester`: 5, `Gera Raio`: 3) | 0 |
| `globals` | 112 | 333 | **180 (54,1%)** (`Skorp`: 98, `M7`: 55, `VSK94`: 8, `Harpia`: 6, `Gera Raio`: 6, `RPK`: 4) | **9** |
| `laff` | 63 | 189 | **96 (50,8%)** (`Skorp`: 51, `M7`: 27, `Harpia`: 6, `M590`: 6, `Gera Raio`: 2) | **5** |
| `latam` | 0 | 0 | — (`THEME_EVENTS["latam"]` vazio em `sync-c9-db.py`) | — |
| `legends` | 38 | 114 | **61 (53,5%)** (`Skorp`: 27, `M7`: 11, `M590`: 9, `Gera Raio`: 4) | **6** |

> **Conclusão:** Hoje, mais da metade das armas reais dos jogadores do Mundial e da LAFF são descartadas antes mesmo de entrar no `loadout()` do simulador.

---

## 3. Hábitos de Personagens e Habilidades por Jogador (Sem Sistema de Habilidades Ativo)

`c9_official.json` registra `character_active`, `character_passives` (`1..3`) e `pet` em **43.062 de 43.595** linhas de jogadores (98,8% de cobertura). Abaixo estão os hábitos reais observados:

### 3.1 Distribuição Geral e por Período

| Categoria | Geral (`ALL`, n=43.062) | `BR_FFWS` (n=6.384) | `GLOBAL_2026` (n=5.568) | `LAFF` (n=672) |
| :--- | :--- | :--- | :--- | :--- |
| **Ativas Top 5** | `Oscar` (24,9%), `Chrono` (19,5%), `Skyler` (17,1%), `Morse` (10,4%), `A124` (8,7%) | `Oscar` (25,0%), `Skyler` (19,4%), `Chrono` (19,3%), `A124` (11,7%), `Morse` (8,5%) | `Oscar` (25,0%), `Chrono` (22,3%), `Skyler` (18,3%), `Kassie` (10,7%), `Morse` (7,7%) | `Oscar` (25,3%), `Chrono` (22,8%), `Skyler` (13,1%), `Morse` (10,1%), `Kassie` (9,1%) |
| **Passivas Top 6** | `Joseph` (44,7%), `Thiva` (42,3%), `Moco` (35,7%), `Nikita` (35,5%), `Suzy` (27,3%), `Maro` (20,9%) | `Joseph` (47,3%), `Nikita` (47,3%), `Thiva` (38,6%), `Suzy` (37,7%), `Moco` (36,6%), `Maro` (21,4%) | `Joseph` (53,2%), `Moco` (38,1%), `Thiva` (38,1%), `Suzy` (25,7%), `Olivia` (23,9%), `Luna` (21,1%) | `Thiva` (49,4%), `Joseph` (40,6%), `Luna` (33,0%), `Moco` (29,2%), `Suzy` (26,9%), `J.Biebs` (19,9%) |
| **Pets Top 3** | `Avron` (25.649), `Brabuíno` (8.923), `Drakinho` (7.861) | `Avron` (3.381), `Brabuíno` (1.540), `Drakinho` (1.329) | `Avron` (3.473), `Brabuíno` (1.245), `Drakinho` (849) | `Avron` (434), `Drakinho` (131), `Brabuíno` (99) |

### 3.2 Hábitos por Função (`role` na Base C9)

- **`RUSH` (n=4.220):** Ativas: **`Oscar` (46,7%)**, `Chrono` (20,6%), `Xtrema` (13,0%), `Orion` (7,2%). Passivas dominantes: `Nikita` (90,9%), `Joseph` (79,1%), `Thiva` (48,0%), `Olivia` (20,2%).
- **`SUPORTE` / Sniper (n=2.037):** Ativas: **`Skyler` (64,9%)**, `Morse` (17,8%), `Chrono` (7,0%), `Kassie` (5,6%). Passivas dominantes: `Moco` (81,0%), `Maro` (69,2%), `Suzy` (50,4%), `Rafael` (47,8%).
- **`GRANADEIRO` / Bomber (n=1.773):** Ativas: **`A124` (38,0%)**, `Chrono` (31,6%), `Morse` (13,3%), `Kassie` (11,2%). Passivas dominantes: `Alvaro` (82,9%), `Suzy` (73,4%), `Moco` (49,7%), `Thiva` (33,2%).

### 3.3 Como aproveitar sem criar um sistema de habilidades agora

- `data/c9_profiles.json` já guarda `ch` (ativa mais usada), mas **não guarda** as passivas frequentes nem o perfil comportamental implícito (ex.: `Alvaro` + `A124` reforça dano explosivo/granada; `Skyler` + `Moco`/`Maro`/`Rafael` reforça dano à distância e quebra de gelo; `Thiva` + `Olivia` reforça velocidade/recuperação de revive; `Suzy` gera economia de moedas por kill).
- Sem implementar UI/mecânica de escolha de habilidades no BR, podemos usar `ch` + passivas apenas como **afinidade estatística/armamento** (e corrigir `sync-c9-db.py` para armazenar as top-3 passivas se desejado), mantendo a regra de **não ativar sistema de habilidades nesta etapa**.

---

## 4. Funcionamento Atual das Bolsinhas Rosas (`🎒`) e Armas

### 4.1 Como funciona hoje no código

1. **Geração (`server.js` L875-883):**  
   `GROUND_LOOT = 22` pontos sorteados aleatoriamente perto de `COINS[map]` (±2% de jitter).
2. **Coleta (`server.js` L816, L956-962):**  
   `LOOT_REACH = 9` (9% do mapa!). Em `collect(team)`, chamado no pouso (L1043) e a cada iteração do loop (L1150), o time mais próximo de uma `🎒` dentro de 9% a coleta:
   ```js
   if (team.loot < LOOT_MAX) { team.loot++; lootUps.push([ev.length, team.t.id, team.loot]); }
   ```
3. **Efeito em combate (`server.js` L1026-1029, L1077-1078):**  
   - `team.loot` dá apenas um bônus linear de `+4%` por nível em `pw(team)` (`LOOT_BONUS = 0.04`, até `+40%` no nível 10).
   - As armas individuais (`weapons.set(shooter, loadout(shooter, theme))`) **nunca são alteradas pelas `🎒`**, são sorteadas apenas na primeira kill de cada jogador e **não alteram `pw(team)` nem a probabilidade de kill**.
4. **Renderização (`public/futury-mapstream.js` L86, L794-800):**  
   `drawGround` desenha `<span class="ms-loot">🎒</span>` (que no Windows/Segoe UI Emoji aparece como mochila rosa com glow amarelo) e remove o ícone quando `lootPicks` registra `[i, teamId, idx]` para `i <= due`.

### 4.2 Problemas e Desenho Recomendado para `🎒` → Armas por Jogador

- **Raio excessivo:** `LOOT_REACH = 9` (quase o dobro de `COIN_REACH = 5`) faz times aspirarem várias `🎒` sem passar por cima delas. Reduzir para `4.5–5.5%` deixa o loot mais fiel à rota escolhida.
- **Desconexão total com armas:** As `🎒` devem **equipar e evoluir o arsenal individual de cada jogador** (slot primário `a` + secundário `b` + tier/nível de equipamento), usando:
  1. **Catálogo atualizado (`BR_WEAPONS` + C9):** incluir `Skorp`, `M590`, `VSK94`, `M7`, `Winchester`, `Gera Raio`, `Harpia`, `Granada Dragão`, `RPK`.
  2. **Progressão por `🎒` + cidade + barracão:**
     - **Pouso:** jogador começa com arma básica/secundária (ou arma de entrada conforme `lootLevel` da cidade onde caiu).
     - **Cada `🎒` coletada:** entrega ou promove a arma de **1 ou mais jogadores do squad** puxando preferencialmente das armas reais C9 do jogador (`c9.w`) compatíveis com sua função (`RUSHER`, `BOMBER`, `SNIPER`), ou do pool da função.
     - **Barracão (`BARRACKS`):** garante armas de tier alto/airdrop (`AWM`, `M82B`, `M79`, `M249`, `Gera Raio`, `Groza`, `Granada`) para o squad.
  3. **Impacto real nas kills e poder:** cada arma passa a ter **perfil de poder por faixa de distância** (curta `< 3%`, média `3–6%`, longa `>= 6%`) derivado dos dados C9 (`WR_Kill%`, `Dmg/Kill`, `Share%`), e `pickShooter` + `pw(team)` + `killWeapon` usam o **arsenal real que o jogador carregava naquele instante** (inclusive exibindo o armamento evoluído no painel/killfeed).

---

## 5. Diagnóstico da Confusão de Movimentação no Endgame

Ao cruzar `server.js` (L768-776, L918-937, L1133-1215) com `public/futury-mapstream.js` (L415-545, L580-640), identificamos **6 problemas estruturais** que explicam por que o endgame fica caótico:

### Causa 1 — `team.detour` existe no servidor, mas não é enviado ao cliente
- `server.js` L932-935 altera `posAt(team)` quando `team.detour` está ativo (desvio para loja, coração ou barracão).
- Porém `queda()` (L1234) **não inclui `detours` no payload retornado**. O cliente (`teamSpot` em `futury-mapstream.js` L423-433) continua desenhando o time na linha reta da rotação enquanto o servidor calcula combates, gás e coletas a partir da posição desviada.

### Causa 2 — `safeSpot()` encolhe continuamente após o fim da rotação
- Em `server.js` L773-776 e `futury-mapstream.js` L416-419:
  ```js
  m = SAFE_DIA(p, zone.d) / 2 * (SAFE_SPOT[sty] ?? .55) * (p > .75 ? Math.max(.5, 1 - (p - .75) / .2 * .5) : 1)
  ```
- Mesmo depois que `travel(team)` atinge `1.0` (entre `p = 0.42` e `p = 0.65`), `safeSpot()` é recalculado a cada lance com `p` crescendo até `1.6`.
- Na Safe 6/7 (`dia = 6`), o raio alvo vira `3 * 0.55 * 0.5 = 0.825%` do mapa! Todos os 4 a 8 times vivos recebem praticamente a **mesma coordenada central**.

### Causa 3 — Cascata de 5 forças conflitantes por frame no cliente (`renderLive` L610-640)
A cada 200 ms (`tick()`), cada jogador passa por esta sequência:
1. `playerSpot()` (L469-475) aplica um wobble senoidal (`Math.sin(elapsed / ...)`) mesmo com tudo parado.
2. `houseNear(..., 2)` (L616) puxa cada jogador **independentemente** 55% para a casa mais próxima — quebrando a formação do time e atraindo inimigos diferentes para a mesma célula.
3. `fight` (L626-632) puxa o atirador na direção da vítima por `±1.6` eventos ao redor de cada abate, causando avanços e recuos bruscos.
4. `keepApart()` (L482-516) empurra times inteiros (`MIN` = `2.4..5%`) e depois jogadores individuais (`P` = `1.8 -> 0.6`), e em seguida **prende** quem estava na safe para dentro de `r - 0.8`.
5. `spreadOut()` (L517-545) roda logo depois para `zp >= 0.6` usando `nx = 40 / worldPx * 100 * ramp * fit`:
   - Como `cam.zs` (zoom da câmera, L673) sofre easing suave a cada frame, `worldPx` muda continuamente → `nx/ny` mudam a cada frame → o solver de 10 iterações nunca estabiliza, fazendo os times **tremerem/deslizarem**.
   - Pior: `spreadOut` empurra **o time inteiro como bloco rígido**, mas o clamp final (`r - 1`) atua **jogador por jogador**! Com `dia = 6` (`r = 3`), `r - 1 = 2` esmaga todos os times em um anel fino, fazendo-os girar e trocar de lugar constantemente.

### Causa 4 — `teamDir()` gira a formação do squad no endgame
- Em `futury-mapstream.js` L458-467, `teamDir` combina um ângulo oscilante (`Math.sin(elapsed / 15000 + h) * .5`) com o vetor `teamSpot(tNow + .8) - teamSpot(tNow)`. Quando o time está quase parado na safe pequena (`md` pequeno), pequenas variações de `safeSpot` fazem a direção do squad girar, rotacionando os 4 jogadores em volta do centro.

### Causa 5 — Servidor e cliente discordam sobre onde os times estão no endgame
- O servidor **não roda** `keepApart` nem `spreadOut`. Para o servidor (`posAt`), todos os times no endgame estão a `0.5–1.5%` uns dos outros; para o cliente, eles foram empurrados para a borda (`~2–3%`). Isso gera linhas de tiro e distâncias visuais incoerentes com o evento registrado.

### Causa 6 — Loop de `FORCE_RANGE = 6` na Safe 6/7 (`server.js` L1200-1214)
- Quando `dia <= 12` (`r <= 6`), quase todos os pares vivos ficam a `d <= 6` (`FORCE_RANGE`). Todos entram em `engaged` e acumulam `holds` simultaneamente. Se algum time ainda estava completando `travel < 1` ou `rotCut`, `hold` o trava fora da safe enquanto `safeDamage()` continua aplicando dano de gás.

---

## 6. Recomendações para Versão de Testes (Sem Alterar Produção)

Para validar todas as mudanças com segurança antes de ir para produção:

1. **Ambiente de Testes Isolado (Sandbox / Staging):**
   - Criar uma **branch ou cópia de teste** (ou flag de ambiente `FFWS_SANDBOX=1` / rota de teste) rodando em porta separada (ex.: `PORT=3001`) com `FFWS_DATA_DIR=./var_test` para nunca tocar em `var/site.json` de produção.
2. **Simulador Headless / CLI de Validação (`tools/sim-bench.js`):**
   - Rodar `N = 500..2000` quedas automatizadas com `quedaSeeded` e emitir relatório automático comparando:
     - Distribuição de kills por arma vs. tabela C9 real (`Skorp`, `M590`, `AWM`, `M7`, `Kar98k`, `Woodpecker`, etc.);
     - `WR_Kill%` por arma e por função (`RUSHER`, `BOMBER`, `SNIPER`);
     - Taxa de coleta de `🎒`, tempo médio de partida, sobreposição média de times no endgame (`zp >= 0.8`) e número de vezes que um time é jogado/travado no gás.
3. **Ordem sugerida de implementação na versão de testes:**
   - **Passo 1 (Base C9 + Catálogo):** atualizar `BR_WEAPONS` + `tools/sync-c9-db.py` (incluindo `latam` se aplicável e passivas principais apenas como metadado de perfil, sem sistema de skills).
   - **Passo 2 (`🎒` → Armas por Jogador):** transformar `GROUND_LOOT` em drops reais que equipam/evoluem armas individuais do jogador (com peso de arma por distância no combate).
   - **Passo 3 (Estabilização do Endgame):** substituir a cascata `keepApart + spreadOut` por **slots angulares determinísticos por time** dentro da safe (setores estáveis baseados no ângulo de entrada de cada equipe, sem depender de `worldPx`), reduzir `houseNear` no endgame (`zp > 0.7`), suavizar `fight` e alinhar `team.detour` entre servidor e cliente.
   - **Passo 4 (Simulação jogável pelo usuário):** testar uma partida completa na versão de testes com o usuário jogando e definindo queda + rotação ao vivo no Mapstream 2D.
