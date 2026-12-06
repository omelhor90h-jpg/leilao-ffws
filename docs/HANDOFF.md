# Handoff — Leilão FFWS Online

## Retomar em 2 minutos

1. Abra a pasta `c:\leilao-ffws-site`.
2. Instale dependências (se `node_modules` ainda não existir) e inicie o servidor:
   ```powershell
   cd c:\leilao-ffws-site
   npm ci
   npm start
   ```
3. Acesse `http://localhost:3000`.
4. Para habilitar o painel administrativo localmente no PowerShell:
   ```powershell
   $env:ADMIN_NICK = "admin"
   $env:ADMIN_PASSWORD = "sua-senha"
   npm start
   ```

## Pontos de manutenção frequente

- **Atualizar OVR da LAFF**: baixar `geral.csv` e `stats.csv` da planilha oficial para uma pasta e rodar:
  ```powershell
  node tools/laff-ovr.js . C:\caminho\dos\csvs apply
  ```
- **Adicionar fotos de jogadores/staff**: colocar `<NOME>.webp` (ou `.png`/`.jpg`) em `public/photos/<tema>/{jogadores,coaches,analistas}/` e reiniciar o servidor para reconstruir o cache de `/api/data`.
- **Adicionar novo tema**: criar `data/<id>.json`, registrar em `data/themes.json`, adicionar artes em `public/img/themes/<id>/` (`bg.jpg`, `white.webp`, `black.webp`) e escudos em `public/img/logos/<id>/`.
- **Hospedagem (Render / Railway)**: usar `npm ci` e `npm start`, **1 única réplica** (salas em memória) e montar disco persistente apontando `FFWS_DATA_DIR` para preservar `site.json`.

## Documentação de referência

- Visão geral e regras de continuidade: [AGENTS.md](../AGENTS.md)
- Arquitetura e módulos: [ARCHITECTURE.md](ARCHITECTURE.md)
- Endpoints, Socket.IO e FUTURY Auth: [INTEGRATION.md](INTEGRATION.md)
- Regras de jogo (Leilão, 4v4, BR): [REQUIREMENTS.md](REQUIREMENTS.md)
- Dados, CSVs e `laff-ovr.js`: [DATA.md](DATA.md)
- Assets em `public/`: [ASSETS.md](ASSETS.md)
- Estado da extração e arquivos legados: [STATUS.md](STATUS.md)
