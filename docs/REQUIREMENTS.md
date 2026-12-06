# Regras de Negócio e Mecânicas — Leilão FFWS

## 1. Leilão e Orçamento

- **Orçamento inicial**: `R$ 100` por técnico (+ bônus de `10`, `5`, `3` para 1º, 2º e 3º do campeonato anterior na mesma sala).
- **Composição do elenco**: `5` jogadores (`4` titulares + `1` reserva) + `1` coach + `1` analista (`7` vagas).
- **Reserva mínima (`maxBid`)**: `budget - (6 - filled(t))` no leilão principal (garante `R$ 1` por vaga restante).
- **Baralho**: `11` cartas por técnico (`ceil(N * 1.5)` coaches e analistas, restante jogadores).
- **IGL obrigatório** (em temas com `igl: 1`, como `laff`, `br`, `latam`, `globals`, `legends`): se chegar a `4` jogadores sem IGL, a 5ª vaga só aceita IGL. Ficar sem IGL entre os titulares aplica penalidade `FORM_NOIGL = 5%`.
- **Bônus de entrosamento (`bonus`)**: `+2` de OVR para cada coach ou analista do mesmo time do jogador; `+1` se houver IGL do mesmo time no elenco.
- **Pós-leilão (`sobras`)**: votação de 30 s entre **Multileilão** (5 rodadas × 4 cartas simultâneas em `15 s` fixos, podendo marcar carta do próprio time para saída via `sobOut`) e **Trocas** (empate ou sem votos vai para Multileilão; bots só aceitam troca de OVR ≥ ao entregue).

## 2. Formações, Estilos e Moedas

- **Formações (`FORMS`)**: `4r`, `3r1b`, `3r1s`, `2r1s1b` (padrão automático), `2r2s`, `1r1b2s`.
  - Titular fora de função: `-4%` (`FORM_OFF`); improvisando na função (`alt`): `-1,5%` (`FORM_ALT`).
- **Estilos de jogo (`STYLES`)**: `misto` (padrão), `adiantado`, `atrasado`, `agressivo`.
- **Prioridade de moedas (`COIN_PRIOS`)**: `equilibrado`, `salvar` (chance `0.55` de andar à loja para reviver), `recursos` (alcance `1.4x` para abrir barracão).

## 3. Modo 4v4 (Clash Squad — regras FFCM)

- **Formatos**: `liga` (pontos corridos), `copa` (mata-mata) ou `misto` (grupos + mata-mata; com 8 técnicos usa chave upper/lower).
- **Mapas**: `Bermuda`, `Nexterra`, `Kalahari`, `Solara` (`public/maps/cs/`), cada um com 7 POIs e loja própria de 20 armas (`CS_PRICES` de `400` a `3500`).
- **Partida**: melhor de 11 rounds (vence quem fizer 6), troca de lado a cada 3 rounds, economia por round (`CS_INCOME`), bônus de vitória (`600`), derrota (`300/1000/2300`), abate (`300`) e drop evolutivo (`300`).
- **Draft de personagens**: 24 personagens ativos (`CS_CHARS`), ordem `DRAFT_ORDER` (2 bans + 8 picks), `20 s` por escolha para humanos e `1.2 s` para bots.

## 4. Modo Mapa Aberto (Battle Royale)

- **Formatos**: `pc` (Pontos Corridos: 4, 6, 8, 12 ou até 24 quedas) ou `cr` (Champion Rush: ativa com 110 pontos e vence com Booyah em queda posterior).
- **Pontuação**: abate = `1` pt; colocação `[12, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0]`.
- **Fase de Drop (`pick`, 30 s)**: técnicos escolhem ponto de queda (não permitido em zona morta `~` de `terrain.json`) e até 10 pontos de rotação (`MAX_ROT`).
- **Simulação (`quedaSeeded`)**: determinística por seed, com 71 armas oficiais (`BR_WEAPONS`), quebra de call (`CALL_RADIUS = 9%`), moedas no chão (`COIN_REACH = 5%`), lojas (`REVIVE_COST = 4`), barracão automático ao passar por cima, rádio (`2` moedas, até `2` por queda) e MapStream 2D em `4x` (`975 ms`) ou `6x` (`650 ms`).
