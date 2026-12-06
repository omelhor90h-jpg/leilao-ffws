# Integração, APIs, Socket.IO e Autenticação FUTURY

## Endpoints HTTP (`server.js`)

| Rota | Cache | Retorno |
| :--- | :--- | :--- |
| `GET /api/data` | `no-cache` (memória `catalogJson`) | `{ themes, teams, photos, catalog }` com todas as cartas e fotos normalizadas |
| `GET /api/futury` | `public, max-age=60` | `{ players, staff, stats }` da equipe FUTURY na LAFF + ranking de técnicos FUTURY |
| `GET /api/player-ranking` | `no-store` | Lista de jogadores em `site.playerRanking` filtrada pelos elencos ativos (`inRoster`) |
| `GET /api/coach-ranking` | `no-store` | Lista de técnicos em `site.coachRanking` com selos `futury` e `badges` |
| `GET /api/records` | `no-store` | Recordes de partida (`playerKills`, `teamKills`) + recordes de carreira (`coachTitles`, `coachKills`, `coachBooyahs`, `playerTotal`) |

## Eventos Socket.IO — Sala e Leilão

### Cliente → Servidor
- **Lobby e sala**: `create`, `join`, `resume`, `leaveRoom`, `list`, `takeSeat`, `kick`, `lead`, `chat`, `cfg`, `badge`, `hideMoney`, `ready`, `start`.
- **Leilão e pós-leilão**: `bid`, `pass`, `sobOut` (marca carta de saída no Multileilão), `postAuctionVote` (`"auction"` | `"trade"`), `swap`, `formation`, `style`, `coinPrio`, `trade`, `tradeans`.
- **Campeonato**: `champ`, `play`, `speed` (`4` | `6`), `draft`, `liveAct` (`{ kind: "radio" }` ou `"barr"`), `drop` (ponto de queda, rota `rot`, `rotUndo`, `ready`), `auto`, `pauseAuto`, `again`.
- **Site / Admin**: `adminLogin`, `adminLogout`, `pollSubscribe`, `pollVote`, `adminPublishPoll`, `adminClosePoll`, `adminNotice`, `adminOvr`, `feedback`.

### Servidor → Cliente
- **Estado**: `state` (visão filtrada por jogador via `view(r, m)`), `bidUpdate` (otimização quando `auth.bidUpdates === true`), `rooms`, `session`, `resumeFailed`, `leftRoom`, `kicked`, `joinAsSpectator`, `err`.
- **Tempo real**: `feed` (eventos de partida BR/4v4), `matchChat`, `notice`, `sitePoll`, `pollSelection`, `pollVoteResult`.
- **Admin**: `adminResult`, `adminData`, `adminPlayers`, `adminFeedback`, `adminSaved`, `adminPollResult`, `feedbackResult`.

## Autenticação FUTURY (`futury-auth.js`)

Módulo plugado em cada socket (`install(socket, read, save, members, limited, onIdentity)`):
- Contas pré-registradas em `futuryMembers` (`server.js` L1372-L1386: `DAV`, `LUCAS9`, `pedroW`, elenco FUTURY da LAFF, `BAN`, `TN`, `GABINO`, `FIXA`, `BABALU`, `PAOLLO`, `PSI WESLEY`, `Jotaa`) + contas criadas via painel (`custom: true`).
- **Eventos**: `ftAccounts`, `ftCreate`, `ftAdmin` (`reset`, `disable`, `revoke`, `badge`), `ftLogin`, `ftSession`, `ftPassword`, `ftRename`, `ftLogout`.
- **Segurança**: senhas com `bcryptjs` (custo 10, mínimo 12 chars, máximo 72 bytes); tokens aleatórios de 32 bytes armazenados como hash SHA-256 com validade de 7 dias (máx. 8 sessões por conta).
- **Senha temporária inicial**: `CEO` (`pedroW`), `Colaborador` (`DAV`), `Idealizador` (`LUCAS9`), ou `NICK-TAG` (sem tag, `NICK-FT`), exigindo código de ativação gerado pelo admin.

## Persistência (`var/site.json` / `FFWS_DATA_DIR`)

Gravação atômica (`site.json.tmp` → `renameSync` com modo `0o600`):
- `notice`, `poll`, `overrides` (OVR por `tema:indice`), `feedback` (últimos 1000), `peaks` (picos diários dos últimos 90 dias no fuso `America/Sao_Paulo`), `playerRanking`, `coachRanking`, `records`, `futuryAccounts`.

## Telemetria (`traffic.js`)

Emite log JSON `event: "ffws_traffic"` a cada 60 segundos com contadores de HTTP (`images`, `catalog`, `html`, `other`, `notModified`, `httpLimited`), conexões Engine.IO, bytes de entrada e contagem/bytes por evento Socket.IO.
