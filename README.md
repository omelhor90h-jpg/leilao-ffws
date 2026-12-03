# Leilão FFWS online

Jogo de leilão de jogadores da FFWS-BR e FFWS-LATAM para jogar com amigos: cada técnico tem R$ 100, dá lances ao vivo
(com opção de **pular**), monta 4 titulares + 1 reserva + 1 analista + 1 coach e disputa um campeonato **4v4 (Clash Squad)**
em pontos corridos, mata-mata ou pontos corridos + mata-mata (estilo FFCM). Até 14 técnicos por sala; quem faltar vira bot.

## Rodar no seu computador
1. Instale o Node.js (versão LTS) em https://nodejs.org
2. No terminal, dentro desta pasta:
   ```
   npm ci
   npm start
   ```
3. Abra http://localhost:3000. Amigos na mesma rede Wi-Fi entram por `http://IP-DO-SEU-PC:3000`.

## Testar com amigos de fora, sem hospedar
Com o servidor rodando, use um túnel, por exemplo `npx ngrok http 3000` ou `cloudflared tunnel --url http://localhost:3000`.
Mande o endereço público que aparecer.

## Colocar no ar (exemplo: Render)
1. Crie uma conta no GitHub e suba esta pasta como um repositório (sem a pasta node_modules).
2. Em https://render.com, crie um **Web Service** e conecte o repositório.
3. Build Command: `npm ci`  |  Start Command: `npm start`  |  Runtime: Node.
4. Configure o login administrativo conforme a seção Administração.
5. Render entrega um endereço como `https://seu-leilao.onrender.com`. Mande para os amigos.
Railway e Fly.io funcionam de forma parecida. Planos e preços mudam, então confira as condições atuais. Em planos gratuitos o servidor
pode "dormir" sem uso e demorar alguns segundos para acordar. Importante: as salas ficam na memória, então reiniciar o servidor apaga as salas.


## Recursos
- Temas **FFWS-BR** e **FFWS-LATAM**, claro/escuro, idiomas PT/EN/ES e bandeiras dos jogadores.
- Lobby com sala **aberta** (aparece na lista da tela inicial) ou **privada**, e botão **Pronto** (com início forçado disponível quando a maioria confirma).
- Leilão com atalhos: `1` = +1, `2` = +5, `3` = +10, `T` = tudo (reserva R$ 1 por vaga que falta), `P` = pular, além de campo para outro valor.
- Opção de **esconder o over**. Coach ou analista do mesmo time dá **+2** no over do jogador.
- **Meu time**: clique na foto de um jogador e depois em outro para trocar as posições (também entre as quedas).
- Fim do leilão: se houver cartas e vagas para uma rodada extra, os técnicos têm até 30 segundos para votar em **Multileilão** ou **Trocas**. Maioria absoluta encerra a votação mais cedo. Empate ou ausência de votos leva a Trocas. O jogo distribui as cartas restantes automaticamente após a votação de Trocas ou ao final do Multileilão. Quando não há como realizar uma rodada extra, a tela dos elencos mostra o motivo.
- No Battle Royale, o killfeed mostra uma mensagem a cada 650 ms, incluindo a arma simulada de cada derrubada, os revives por aliados ainda de pé e a eliminação do esquadrão. A simulação usa as 71 entradas únicas encontradas no [catálogo oficial do Free Fire](https://ff.garena.com/pt/weapons/). Cada equipe pode realizar até um revive por queda.

## Modos de campeonato
**4v4 (Clash Squad)**: 11 rounds por mapa (vence quem fizer 6). Formatos: pontos corridos, mata-mata ou pontos corridos + mata-mata (estilo FFCM; com 8 técnicos usa a chave oficial upper/lower).

**Mapa aberto (battle royale)**: pontuação por queda: kill = 1 ponto; booyah 12; 2º 9; 3º 8; 4º 7; 5º 6; 6º 5; 7º 4; 8º 3; 9º 2; 10º 1; 11º e 12º 0.
- *Pontos corridos*: número fixo de quedas (4, 6, 8 ou 12). Vence quem somar mais pontos (desempate: booyahs, depois abates).
- *Champion Rush*: quedas sem limite. Com 110 pontos o time ativa o Champion Rush, e só vence se der booyah em uma queda **depois** da queda em que ativou (ativou na queda 7, só pode vencer da queda 8 em diante).

O líder pode simular fase por fase ou clicar em **Simular até o fim**. A tela final inclui o ranking individual de MVP por abates. No Battle Royale, os revives desempatarão o ranking. No 4v4, os abates individuais são simulados por rodada.

## Como jogar
1. Uma pessoa escolhe nome e escudo e clica em **Criar sala**. Copie o link e mande no grupo.
2. Os amigos abrem o link, escolhem nome e escudo e entram. O líder define o total de técnicos e começa o leilão.
3. No leilão, use +1, +2, +5, +10 ou **Pular**. Se todos os outros pularem, o jogador é vendido na hora.
4. No esquadrão, troque titular e reserva. O líder escolhe o formato e simula as fases.

## Fotos e dados
- Fotos: ficam em `public/photos/<tema>/{jogadores,coaches,analistas}`. Use `NOME.webp` ou `NOME.png` na pasta certa (veja `public/photos/LEIA-ME.txt`).
- Jogadores, times, coaches e analistas ficam em `data/br.json` e `data/latam.json` (campo `r` = over). As notas do BR vêm do desempenho do Split 2; **as do LATAM são provisórias** (sem estatísticas).
- Novo tema: crie `data/<id>.json`, registre em `data/themes.json` e coloque as imagens em `public/img/themes/<id>` (bg.jpg, white.webp, black.webp) e `public/img/logos/<id>`. Times sem logo aparecem com um escudo de iniciais.


## Fonte
O jogo usa a fonte **GFF Latin** (pasta `public/fonts`). É a fonte do Free Fire, que pertence à Garena: ótima para uso entre amigos, mas
para um site público confira a licença de uso.

## Observações
- O servidor valida tudo (lances, saldo, vagas), então não dá para trapacear pelo navegador.
- Se alguém sair no meio da partida, o time dele vira bot e o jogo continua.
- Logos, artes da FFWS e fotos de jogadores pertencem aos respectivos donos. Para uso público, peça autorização.

## Idiomas

O seletor **PT / EN / ES** traduz os controles, mensagens do sistema, votação, trocas, painel administrativo e killfeed. O navegador lembra a escolha. Avisos publicados, feedbacks, nomes e mensagens de jogadores aparecem no idioma em que foram escritos.

## Administração

Defina `ADMIN_NICK` e `ADMIN_PASSWORD` no ambiente do processo. No Render, use **Environment** nas configurações do serviço. Para testar localmente, defina as mesmas variáveis no terminal antes de executar `npm start`. O login fica desativado até que ambas estejam definidas.

O painel permite publicar uma enquete com duas a cinco opções e duração de 1 a 10.080 minutos. A tela inicial mostra os totais e o tempo restante. O encerramento é automático, e o admin pode encerrar antes. O voto usa um identificador salvo no navegador. O painel também permite publicar e remover um aviso global com título e descrição, ajustar o OVR dos jogadores de Brasil e LATAM (inteiros de 1 a 100) e ler os mil feedbacks mais recentes enviados pelo site. As alterações de OVR valem a partir dos próximos leilões.

O servidor grava avisos, enquetes, feedbacks e ajustes de OVR em `var/site.json`. Para manter esses dados entre implantações no Render, monte um disco persistente e defina `FFWS_DATA_DIR` com o caminho do disco. Mantenha uma instância por serviço, pois as salas ficam na memória desse processo.

## Nick e início do leilão

- O navegador lembra o nick do técnico e o preenche na próxima visita. O campo pode ser editado a qualquer momento.
- O líder pode iniciar normalmente quando todos os técnicos estiverem prontos. O botão **Forçar início** libera o leilão quando mais da metade dos técnicos estiver pronta. Bots e espectadores ficam fora da contagem. Técnicos que ainda estão reconectando conservam a vaga e contam como pendentes.

## Salas em andamento

- Com o código ou link da sala, **Entrar** assume uma equipe disponível controlada por bot e mantém seu elenco e saldo. **Assistir** abre o modo espectador. Se todas as equipes já tiverem técnico, o site oferece a opção de assistir.
- A reconexão automática conserva a vaga por cinco minutos após a desconexão, inclusive ao fechar e reabrir o site no mesmo navegador. **Sair da sala** libera a vaga na hora. Se o líder sair ou perder a conexão, a liderança passa ao próximo técnico conectado, quando houver.
- Ao completar o elenco, o jogo usa as cartas restantes e preenche as vagas que sobrarem com integrantes fictícios. O OVR fictício é a média arredondada das cartas já presentes (ou a média dos jogadores da região, se a equipe não recebeu cartas).

## Trocas

Na fase de trocas, o menu de cartas inclui jogadores, coach e analista. A carta oferecida define as opções da outra equipe: jogador por jogador, coach por coach e analista por analista. Um bot aceita se receber uma carta com OVR igual ou superior.

## Créditos

pedroW · [Instagram @pedro.analyst](https://www.instagram.com/pedro.analyst/) · [X @pedroo7w](https://x.com/pedroo7w)
## FUTURY no Railway

Instale com npm ci e inicie com npm start. Use uma única réplica para preservar o estado das salas em memória.
Monte um volume persistente no Railway e configure FFWS_DATA_DIR para o caminho de montagem.
Se houver um site.json existente, preserve esse arquivo e configure FFWS_DATA_DIR para o volume
que já o contém. As contas e os hashes das sessões são gravados junto com os dados anteriores.
ADMIN_NICK e ADMIN_PASSWORD continuam sendo definidos nas variáveis privadas da hospedagem.
Para ativar a conta de um integrante, abra Gerenciar FUTURY no painel e gere o código.
Compartilhe o código individual por um canal privado. Gerar outro código revoga as sessões da conta.

## Mapa ao vivo (FUTURY MapStream)

No modo **Mapa aberto (battle royale)**, a tela da partida mostra o widget MapStream da FUTURY logo abaixo do campeonato.
O código fica em `public/futury-mapstream.js` e é carregado no fim do `public/index.html`.

- O widget é carregado de `https://futuryesports.com/mapstream-widget.js` com o mapa da queda (`data-map`). A cada queda o mapa muda, então o `<script>` é recriado.
- Eventos enviados, no mesmo ritmo do killfeed (650 ms por evento):
  - `match_start` quando a queda começa, com as equipes (`id` = `ffws-team-<id interno>`, cor fixa por equipe, 4 jogadores).
  - `kill` a cada jogador eliminado, com nome e equipe de quem matou e de quem morreu. Derrubada que termina em revive não conta, nem derrubada do time que deu booyah (mesma regra de pontuação do servidor).
  - `match_end` no booyah, com a equipe vencedora.
- O widget recebe todas as equipes da sala, até 12 (constante `MAX_TEAMS`). A documentação da FUTURY cita até 8; confirme com eles que 12 funciona.
- O 4v4 (Clash Squad) não usa o widget.
- O arquivo do widget tem cache de 1 hora. Ao testar mudanças do lado da FUTURY, use aba anônima ou Ctrl+Shift+R.
