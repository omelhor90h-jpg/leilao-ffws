# Dados, Metodologia de OVR e Ferramentas — `data/` e `tools/`

## Temas registrados em `data/themes.json`

| ID | Nome exibido | Times | Jogadores | IGLs | Coaches | Analistas | Arquivo |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `br` | FFWS-BR | 14 | 69 | 17 | 14 | 11 | `data/br.json` |
| `latam` | FFWS-LATAM | 24 | 129 | 20 | 16 | 8 | `data/latam.json` |
| `globals` | FFWS Global Finals | 24 | 120 | 27 | 20 | 5 | `data/globals.json` |
| `ewc` | EWC 2026 | 24 | 120 | 0 | 15 | 4 | `data/ewc.json` |
| `laff` | LAFF 2026 Split 2 | 24 | 127 | 25 | 22 | 26 | `data/laff.json` |
| `legends` | FFWS Legends | 82 | 143 | 10 | 38 | 16 | `data/legends.json` |

> `data.json` na raiz possui estrutura idêntica ao tema BR legado (14 times, 69 jogadores, 14 coaches, 11 analistas), mas não é carregado pelo `server.js` atual (que lê `data/themes.json` e `data/<id>.json`).

## Estrutura das cartas nos JSONs de tema

Cada arquivo `data/<id>.json` contém `{ teams, players, coaches, analysts }`:
- `teams`: `{ n, s, logo }` (`n` = nome completo, `s` = tag oficial, `logo` = caminho em `/img/logos/...` ou `/laff/logos/...`).
- `players`: `{ n, team, role, r, fl?, photo?, igl?, iglAlt?, alt?, note? }` (`r` = OVR inteiro; `alt` = função improvisada, ex.: `BOMBER/RUSHER`; `igl: 1` ativa obrigatoriedade de IGL no tema).
- `coaches` e `analysts`: `{ n, team, r, fl?, photo?, note? }`.

## EWC 2026

O catálogo usa os elencos e resultados da [Central Free Fire](https://centralfreefire.com.br/index.html#ewc-stats), com confirmação de vagas e fases pela [Liquipedia](https://liquipedia.net/freefire/Esports_World_Cup/2026). Jogadores identificados no catálogo de FFWS Global Finals reaproveitam país e função. As correções manuais de elenco têm prioridade sobre as fontes.

O OVR individual combina percentis de abates (35%), dano (25%) e assistências (10%) por queda com o desempenho coletivo (30%). As taxas individuais usam 12 quedas na média do torneio como referência. O coletivo usa 60% da campanha anterior à final e 40% da final, com pontos por queda (55%), Booyahs por queda (20%) e posição média (25%) em cada recorte. A parcela da final vale zero para equipes eliminadas. O OVR da comissão vem integralmente do coletivo.

Jogadores que disputaram a repescagem e ultrapassaram 19 quedas recebem um desconto de um ponto. Jogadores sem quedas disputadas recebem OVR 80. O tema usa retratos da galeria oficial, fotos do Global Finals e a silhueta do jogo, nessa ordem de prioridade.

O preset Battle Royale usa dois grupos de 12, com seis quedas por grupo em cada um dos dois dias. As quatro melhores equipes de cada grupo avançam à final. Do 5º ao 10º lugar, as equipes jogam dez quedas na repescagem, que classifica as quatro melhores. Na final, atingir 90 pontos habilita a equipe a vencer com um Booyah em uma queda posterior.

## Pasta `data/overs/` — Base de cálculo e auditoria

| Arquivo | Tamanho | Conteúdo |
| :--- | ---: | :--- |
| `auditoria.csv` | 11.738 B | Auditoria de correspondência de nicks e equipes |
| `br_players.csv` | 10.286 B | Estatísticas e OVRs dos jogadores BR |
| `br_equipes.csv` | 1.098 B | Métricas coletivas das equipes BR |
| `br_comissao.csv` | 738 B | Notas de coaches e analistas BR |
| `metodologia_br.txt` | 728 B | Escala 65–98: percentis de abates (35%), dano (25%), assistências (10%), coletivo (30%; 60% geral + 40% final) |
| `latam_players.csv` | 19.075 B | Estatísticas e OVRs dos jogadores LATAM |
| `latam_comissao.csv` | 527 B | Notas de comissão técnica LATAM |
| `latam_overs.json` | 61.936 B | Snapshot JSON de cálculos LATAM |
| `latam_metodologia.txt` | 735 B | Escala 65–98: abates (35%), dano (25%), headshots (10%) por mapa + coletivo (30%); padrão 80 sem mapas |

## Ferramenta CLI `tools/laff-ovr.js`

Recalcula automaticamente os OVRs de `data/laff.json` a partir dos CSVs da planilha oficial (`geral.csv` e `stats.csv`):

```powershell
node tools/laff-ovr.js . <pasta-dos-csvs>        # apenas simula e gera <pasta>/changes.json
node tools/laff-ovr.js . <pasta-dos-csvs> apply  # aplica as novas notas em data/laff.json
```

- Fórmula aplicada:
  - Jogador com partidas: `round(min(97, 70 + 21 * kn^0.8 + 10 * tn))` (onde `kn` usa abates por queda suavizados por +2 quedas na média geral, e `tn` é o `ppq` normalizado da equipe).
  - Elenco sem partidas em time ativo: `80`.
  - Coach/Analista de time ativo: `round(74 + 21 * tn)`.

## Sincronização com o Banco de Dados do C9 Analyzer (`tools/sync-c9-db.py` → `data/c9_profiles.json`)

Compila perfis individuais e de equipe a partir de `C:\projeto\C9AnalyzerBackend\app\data\c9_official.json` e `quebra_corpus/quebras.json`, **filtrando estritamente pelo período/evento de cada tema**:

| Tema | Eventos filtrados | Cobertura atual |
| :--- | :--- | :--- |
| `br` | `FFWS` (2026-08-01 .. 2026-10-11) | 68/69 jogadores, 14/14 times |
| `globals` | `FFWS GLOBAL 2026` (2026-11-06 .. 2026-11-28) | 112/120 jogadores, 20/24 times |
| `laff` | `LAFF SÉRIE B`, `SHOWMATCH LAFF` | 63/127 jogadores, 14/24 times |
| `legends` | `FFWS`, `FFWS GLOBAL 2026` | 38/143 jogadores, 31/82 times |

Execução: `python tools/sync-c9-db.py` (gera `data/c9_profiles.json`, 54 KB, com `kpm`, `dpm`, `hsPct`, `surv`, `fk`, `ff`, `rev`, `gloo`, `heal`, `w`, `ch` por jogador e `sty`, `cwr` por time).

## Arquivos auxiliares em `public/`

- `public/maps/terrain.json`: grade `100x100` (1% do mapa por célula) usada por `server.js` para identificar água/zona morta (`~`), cobertura de casa (`h`) e chão (`.`).
- `public/skills.json`: catálogo de habilidades ativas (`Alok`, `Kenta`, `Tatsuya`, `Dimitri`) e passivas (`Kelly`, `Hayato`, `Andrew`, `Thiva`, `Jota`, `Shiro`).
- `public/laff/teams.json`: dados detalhados dos elencos da LAFF (titulares, reserva, coach, analista e `extraAnalysts`).
