# Estado Atual e Inventário de Resíduos — 2026-12-06

**EXTRAÍDO E MAPEADO EM:** `c:\leilao-ffws-site\` (a partir de `c:\Users\ffutu\Downloads\leilao-ffws-site.zip`, 1.283 entradas).

## Verificações realizadas na extração

- Todos os módulos Node.js (`server.js`, `futury-auth.js`, `traffic.js`, `tools/laff-ovr.js`) e front-end (`public/index.html`, `public/futury-mapstream.js`, `public/futury-cs.js`, `public/video/como-jogar.html`) estão presentes e legíveis.
- Os 5 temas em `data/themes.json` (`br`, `latam`, `globals`, `laff`, `legends`) e seus respectivos JSONs e diretórios de assets existem e correspondem às contagens documentadas em `docs/DATA.md` e `docs/ASSETS.md`.

## Anomalias / artefatos encontrados no ZIP original

1. **Arquivo com caractere inválido no Windows**:
   - Entrada original no zip: `de saldo, escudos do Mundial e Futurynho sem fundo\uf022` (2.308 bytes).
   - Na extração para `c:\leilao-ffws-site\`, o caractere `\uf022` foi sanitizado para `_` (`de saldo, escudos do Mundial e Futurynho sem fundo_`).
   - Conteúdo real: saída de `git show --stat` (28 arquivos alterados) salva acidentalmente na raiz. Não é usado em runtime.
2. **Pasta aninhada `leilao-ffws/` (298 arquivos)**:
   - Cópia antiga do projeto empacotada dentro do zip (`leilao-ffws/server.js`, `leilao-ffws/README.md`, `leilao-ffws/data/{br,latam,themes}.json`, `leilao-ffws/public/`).
   - Diferenças principais em relação à raiz ativa: tinha apenas BR e LATAM (sem `globals`, `laff`, `legends`, `futury-auth.js`, `traffic.js`, `futury-mapstream.js`, `futury-cs.js`, `tools/`), limite de até 14 técnicos (atual: 12), e `photos/latam` vazio no texto original.
   - Mantida intacta por preservação; **não editar `leilao-ffws/`** ao fazer alterações no site ativo.
3. **`data.json` na raiz (9.038 bytes)**:
   - Catálogo legado do tema BR (14 times, 69 jogadores, 14 coaches, 11 analistas). O servidor ativo lê `data/themes.json` e `data/<id>.json`.

## Pendências operacionais (se for rodar/publicar)

- `node_modules/` não vem no zip: executar `npm ci` antes de `npm start`.
- Para ativar o painel administrativo e contas FUTURY, definir `ADMIN_NICK`, `ADMIN_PASSWORD` e opcionalmente `FFWS_DATA_DIR`.

## Atualização IA e Base C9 por período — 2026-12-06

- Criado [tools/sync-c9-db.py](../tools/sync-c9-db.py) e gerado `data/c9_profiles.json` com estatísticas filtradas por período (`FFWS` para `br`, `FFWS GLOBAL 2026` para `globals`, `LAFF SÉRIE B` + `SHOWMATCH LAFF` para `laff`).
- Atualizado [server.js](../server.js):
  - **Anti-"passar direto"**: todos os pares dentro de `FORCE_RANGE` seguram movimentação (`engaged` / `holds`, inclusive com retenção parcial fora da safe); desvio tático (`team.detour`) para lojas (revive), corações e barracões; desvio de água (`isDead`/`onLand`) e uso real de `houseNear` para cobertura.
  - **Funções e perfis C9**: `pickShooter`/`pickVictim` ponderam `RUSHER`, `BOMBER`, `SUPPORT`/`SNIPER`, distância, cobertura, `kpm`/`fk`/`ff`/`gloo` do período, armas favoritas (`loadout`), personagem no draft 4v4 (`draftBot`), estilo do bot (`styleOf`) e taxa de vitória em quebra de call (`cwr`).
- Verificação: `node -c server.js`, `futury-auth.js`, `traffic.js` (exit 0).
