# Inventário de Assets — `public/`

Todos os assets estáticos ficam em `public/` e são servidos diretamente pelo Express.
Imagens e fontes recebem cabeçalho `Cache-Control: public, max-age=86400`.

## Resumo quantitativo (raiz `public/`)

| Pasta | Arquivos | Formatos | Uso principal |
| :--- | ---: | :--- | :--- |
| `public/fonts/` | 4 | `.ttf` | Fonte `GFF Latin` (regular, medium, bold, black) |
| `public/futury/` | 23 | `.jpg`, `.png` | Fotos da equipe FUTURY, banners (`desktop.jpg`, `mobile.jpg`), logo e mascotes |
| `public/globals/` | 49 | `.webp` | `coaches/` (19) e `players/` (30) do Global Finals |
| `public/img/` | 3 | `.jpg`, `.png`, `.webp` | Imagens gerais na raiz de `img/` |
| `public/img/chars/` | 24 | `.webp` | Ícones dos 24 personagens ativos do 4v4 Clash Squad |
| `public/img/flags/` | 29 | `.webp` | Bandeiras de países dos jogadores e times |
| `public/img/icons/` | 5 | `.webp` | Ícones de interface |
| `public/img/logos/` | 14 | `.webp` | Logos na raiz (legado BR) |
| `public/img/logos/br/` | 17 | `.webp`, `.png` | Escudos dos times FFWS-BR |
| `public/img/logos/globals/` | 24 | `.png` | Escudos dos times FFWS Global Finals |
| `public/img/logos/latam/` | 26 | `.webp` | Escudos dos times FFWS-LATAM |
| `public/img/logos/legends/` | 5 | `.webp` | Escudos na raiz de Legends |
| `public/img/logos/legends/laff/` | 21 | `.webp` | Escudos de times Legends/LAFF |
| `public/img/themes/` | 12 | `.jpg`, `.webp` | 4 subpastas (`inicio`, `br`, `latam`, `legends`), cada uma com `bg.jpg`, `black.webp`, `white.webp` |
| `public/laff/` | 3 img + 1 json | `.png`, `.json` | Logo LAFF, imagens gerais e `teams.json` |
| `public/laff/logos/` | 24 | `.png` | Escudos da LAFF (`K9.png` recebe inversão de cor no MapStream) |
| `public/laff/photos/` | 117 | `.png` | Fotos dos jogadores da LAFF |
| `public/maps/` | 5 img + 1 json | `.webp`, `.json` | Mapas BR (`bermuda`, `kalahari`, `nexterra`, `purgatorio`, `solara`) + `terrain.json` |
| `public/maps/cs/` | 4 | `.webp` | Mapas limpos para 4v4 (`bermuda`, `kalahari`, `nexterra`, `solara`) |
| `public/photos/` | 1 txt + subpastas | `.txt`, `.webp`, `.png`, `.jpg` | Fotos indexadas por `/api/data` |
| `public/video/` | 1 | `.html` | Player/gerador Canvas `como-jogar.html` |

## Detalhamento de `public/photos/`

O endpoint `GET /api/data` varre `public/photos/<tema>/{jogadores,coaches,analistas}` e normaliza o nome do arquivo (`nz(name)`) para associar automaticamente à carta correspondente:

- `public/photos/br/`: `jogadores/` (69 `.webp`), `coaches/` (14 `.webp`), `analistas/` (11 `.webp`).
- `public/photos/latam/`: `jogadores/` (134 `.webp`), `coaches/` (16 `.webp`), `analistas/` (8 `.webp`).
- `public/photos/globals/`: `jogadores/` (120: 119 `.png`, 1 `.jpg`), `analistas/` (2 `.webp`).
- `public/photos/` (raiz legado): `jogadores/` (69 `.webp`), `coaches/` (14 `.webp`), `analistas/` (11 `.webp`).
- `public/photos/LEIA-ME.txt`: instruções originais de nomenclatura (`NOME.png`/`.jpg`/`.webp`, ~300×300 px).

## Licenciamento e observações

- **Fonte GFF Latin** (`public/fonts/`): propriedade da Garena (Free Fire). Conferir licença antes de publicação comercial.
- **Logos, fotos de jogadores e artes FFWS**: pertencem aos respectivos titulares/organizações.
- **Vídeos e animações**: `public/video/como-jogar.html` usa apenas assets locais (`/futury/*`, `/img/themes/*`, `/maps/bermuda.webp`, `/photos/br/*`, `/img/logos/br/*`, `/fonts/*`) e renderiza em `<canvas>` com suporte a gravação MP4 no navegador.
