# Arquitetura do Sistema — Leilão FFWS Online

## Visão geral

Aplicação monolítica Node.js (`server.js`) servindo arquivos estáticos de `public/` via Express e
comunicação em tempo real via Socket.IO. Não há banco de dados externo: o estado das salas vive
em memória (`rooms`) e os dados persistentes do site (enquetes, avisos, feedbacks, overrides de OVR,
rankings, recordes, picos diários e contas FUTURY) são gravados atomicamente em `${FFWS_DATA_DIR}/site.json`
(padrão `var/site.json`).

## Organização de pastas e arquivos

```text
c:\leilao-ffws-site\
  server.js                    núcleo do servidor HTTP, Socket.IO, leilão, 4v4 e Battle Royale (1813 linhas)
  futury-auth.js               módulo de autenticação FUTURY (bcrypt, SHA-256 tokens, sessões 7 dias)
  traffic.js                   instrumentação de tráfego HTTP e pacotes Engine.IO/Socket.IO
  package.json                 Node >= 18; deps: express ^4.19.2, socket.io ^4.7.5, bcryptjs ^3.0.3
  package-lock.json            lockfile npm
  README.md                    documentação original do projeto (151 linhas)
  AGENTS.md                    contrato de continuidade e mapa geral
  data.json                    snapshot legado de dados BR na raiz (não carregado por server.js)
  de saldo, escudos..._        saída de `git show --stat` salva por engano na raiz do zip
  data/
    themes.json                registro dos 5 temas ativos (br, latam, globals, laff, legends)
    br.json                    FFWS-BR (14 times, 69 jogadores, 14 coaches, 11 analistas)
    latam.json                 FFWS-LATAM (24 times, 129 jogadores, 16 coaches, 8 analistas)
    globals.json               FFWS Global Finals (24 times, 120 jogadores, 20 coaches, 5 analistas)
    laff.json                  LAFF 2026 Split 2 (24 times, 127 jogadores, 22 coaches, 26 analistas)
    legends.json               FFWS Legends (82 times, 143 jogadores, 38 coaches, 16 analistas)
    overs/                     planilhas CSV, JSON e metodologias de cálculo de OVR (BR e LATAM)
  tools/
    laff-ovr.js                script CLI para recalcular OVR da LAFF a partir de geral.csv e stats.csv
  public/
    index.html                 cliente SPA completo (CSS, HTML, modais, i18n PT/EN/ES e lógica Socket.IO)
    futury-mapstream.js        renderizador 2D ao vivo do Battle Royale (#ftMapstream)
    futury-cs.js               renderizador 2D ao vivo do 4v4 Clash Squad (#ftCS)
    skills.json                catálogo de habilidades ativas/passivas de personagens
    laff/teams.json            dados brutos estruturados dos elencos da LAFF
    maps/terrain.json          grade 100x100 de terreno dos mapas BR (~ água/fora, h casa, . chão)
    video/como-jogar.html      gerador/player em Canvas do vídeo tutorial "Como jogar" (9:16 e 4:5)
    fonts/                     4 pesos da fonte GFF Latin (.ttf)
    futury/                    fotos de membros FUTURY, banners e mascotes
    globals/                   fotos extras de jogadores e coaches do Global Finals
    img/                       bandeiras, personagens CS, ícones, logos por tema e fundos de tema
    laff/                      logos e fotos de jogadores/staff da LAFF
    maps/                      imagens dos mapas BR e mapas CS (public/maps/cs/)
    photos/                    fotos de jogadores, coaches e analistas por tema (br, globals, latam + raiz)
  docs/                        documentação estruturada no padrão C9 Analyzer
  leilao-ffws/                 cópia antiga do projeto empacotada dentro do zip (ver STATUS.md)
```

## Fluxo de estados da sala (`r.st`)

1. **`lobby`**: criação/entrada na sala, escolha de escudo (`badge`), configuração (`total`, `theme`, `mode`, `fmt`, `hideOver`, `open`), chat e botão `ready`.
2. **`auction`**: leilão sequencial de cartas (`11` cartas por técnico; se o tema tiver `igl`, reserva `ceil(N * 1.5)` IGLs). Timer de 10 s por carta (estendido para 4 s mínimos após lance).
3. **`sobras`**: votação pós-leilão de até 30 s entre **Multileilão** (`auction`: até 5 rodadas de 4 cartas simultâneas em 15 s fixos) e **Trocas** (`trade`). Empate ou ausência de votos vai para Multileilão.
4. **`squad`**: preenchimento automático das vagas restantes com cartas sobrando ou fictícias, ajustes de formação/estilo/prioridade de moedas, trocas entre técnicos (se `postMode === "trade"`) e início do campeonato.
5. **`champ`**: execução do campeonato em **4v4** (com fase opcional de `draft` de personagens) ou **BR** (com fase `pick` de 30 s para drop e rotações no mapa, seguida de simulação determinística por seed `quedaSeeded` com ações ao vivo de rádio/barracão). Ao fim, bônus de orçamento (`10`, `5`, `3`) para os 3 primeiros no próximo leilão e gravação de rankings/recordes em `site.json`.

## Segurança, limites e cache

- **Rate limiting HTTP** (`server.js` L13-L22): 180 req/min em `/api/*` e 2400 req/min para assets por IP (`x-forwarded-for` quando `RENDER` está definido).
- **Rate limiting Socket.IO**: 80 eventos a cada 5 s por conexão; 12 eventos/min por IP no `futury-auth.js`; 8 tentativas/min no `adminLogin`; 60 feedbacks/min por IP.
- **Cache HTTP**: imagens e fontes com `public, max-age=86400`; `.js`, `.html`, `.css` com `no-cache`; `/api/data` com `no-cache` e cache em memória `catalogJson`.
- **Reconexão**: janela de graça de 5 minutos (`5 * 60 * 1000` ms) após `disconnect` antes de remover o técnico da sala e devolver o time a bot.
