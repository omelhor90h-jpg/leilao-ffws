# Leilão FFWS Online — contrato de continuidade e mapa do repositório

Mapeado em 2026-12-06 a partir de `leilao-ffws-site.zip`.

## O que é esta pasta

Aplicação web multiplayer em Node.js + Express + Socket.IO (**Leilão FFWS Online**, por pedroW / FUTURY):
leilão ao vivo de jogadores, coaches e analistas da FFWS (BR, LATAM, Global Finals, LAFF e Legends),
montagem de elenco (4 titulares + 1 reserva + 1 coach + 1 analista) e simulação de campeonatos
em **4v4 (Clash Squad)** e **Mapa Aberto (Battle Royale)** com MapStream 2D em tempo real.

## Mapa de pastas e documentos

- `README.md` — guia original de uso, hospedagem (Render/Railway), regras resumidas e créditos.
- `docs/ARCHITECTURE.md` — arquitetura completa, mapa de pastas, máquina de estados e módulos (`server.js`, `futury-auth.js`, `traffic.js`, `public/`).
- `docs/INTEGRATION.md` — endpoints HTTP (`/api/*`), eventos Socket.IO, autenticação FUTURY, painel admin e persistência (`var/site.json`).
- `docs/REQUIREMENTS.md` — regras de negócio detalhadas: leilão, Multileilão, trocas, formações, IGL obrigatório, 4v4 Clash Squad e Battle Royale.
- `docs/DATA.md` — inventário de `data/`, `data/overs/`, `tools/laff-ovr.js`, `public/maps/terrain.json`, `public/skills.json` e `public/laff/teams.json`.
- `docs/ASSETS.md` — inventário completo de imagens, logos, fotos, mapas e fontes em `public/`.
- `docs/STATUS.md` — estado atual da extração, artefatos legados/residuais encontrados no zip (`leilao-ffws/`, `data.json`, arquivo `git show --stat`).
- `docs/HANDOFF.md` — instruções rápidas para rodar, administrar, atualizar OVRs e manter o projeto.

## Estrutura principal

```text
c:\leilao-ffws-site\
  server.js                 servidor Express + Socket.IO + motor de leilão, 4v4 e BR (1813 linhas)
  futury-auth.js            autenticação, sessões, tokens e selos FUTURY (110 linhas)
  traffic.js                telemetria HTTP e Socket.IO em JSON por minuto (42 linhas)
  package.json              dependências (express, socket.io, bcryptjs) e script start
  data.json                 catálogo legado raiz (BR: 14 times, 69 jogadores)
  data/                     temas oficiais (br, latam, globals, laff, legends, themes.json) e data/overs/
  public/                   SPA estática (index.html), MapStream BR/4v4, vídeo tutorial e assets
  tools/                    utilitário CLI (laff-ovr.js) para recalcular OVRs da LAFF via CSV
  docs/                     documentação estruturada do projeto
  leilao-ffws/              cópia/snapshot legado contido dentro do zip original (ver docs/STATUS.md)
```

## Segurança e ambiente

- O servidor lê variáveis de ambiente `PORT` (padrão `3000`), `ADMIN_NICK`, `ADMIN_PASSWORD`, `FFWS_DATA_DIR` (padrão `./var`) e `RENDER`.
- Sem `ADMIN_NICK` e `ADMIN_PASSWORD`, o login administrativo fica desativado.
- Salas de jogo ficam **em memória** (`rooms`); avisos, enquetes, feedbacks, rankings, recordes, overrides de OVR, picos e contas FUTURY ficam em `${FFWS_DATA_DIR}/site.json`.
- Não alterar `leilao-ffws/` pensando que é a raiz ativa: o servidor ativo roda na raiz (`server.js`).

## Executar localmente

```powershell
cd c:\leilao-ffws-site
npm ci
npm start
```

Abrir `http://localhost:3000`.
