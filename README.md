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
- Fim do leilão: se houver cartas e vagas para uma rodada extra, os técnicos têm até 30 segundos para votar em **Multileilão** ou **Trocas**. Maioria absoluta encerra a votação mais cedo. Empate ou ausência de votos leva a Trocas. O jogo distribui as cartas restantes automaticamente após a votação de Trocas ou ao final do Multileilão. O Multileilão tem só 3 rodadas de 4 cartas (12 no total), sorteadas entre as sobras e as cartas que não entraram no leilão; a carta marcada para troca vai para as sobras. Quando não há como realizar uma rodada extra, a tela dos elencos mostra o motivo.
- No Battle Royale, o killfeed mostra uma mensagem a cada 650 ms, incluindo a arma simulada de cada derrubada, os revives na loja e a eliminação do esquadrão. A simulação usa as 71 entradas únicas encontradas no [catálogo oficial do Free Fire](https://ff.garena.com/pt/weapons/). Reviver na loja custa 4 moedas pegas no chão (`REVIVE_COST`).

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

## Mapa ao vivo (MapStream 2D)

No modo **Battle Royale**, a tela do campeonato mostra um mapa 2D próprio, no visual do MapStream da FUTURY. O código fica em `public/futury-mapstream.js`.

- **Antes da queda (30s):** quando o líder inicia a queda, todos têm 30s (`PICK_MS`) para escolher no mapa onde o time cai (só uma vez) e a rotação: até `MAX_ROT` (5) pontos em ordem, com botão de desfazer. Quando todos os técnicos humanos clicam em **Pronto**, a queda começa na hora. Quem não escolher cai e rota num ponto aleatório. O time anda da queda por cada ponto da rotação e depois para a safe.
- **Recompensas:** o tópico "OVR e dinheiro" do Saiba mais explica o +1 de OVR (3 abates ou mais numa fase, até +5 na sala) e o saldo extra (+R$ 10/6/3) no próximo leilão.
- **Distância das kills:** só times a até `KILL_RANGE` (12% do mapa) trocam tiro, e quanto mais perto, mais chance (`FIGHT_RANGE`). Times a até `FORCE_RANGE` (6%) não passam direto: a próxima derrubada sai deles. A exceção é o time com 1 só jogador de pé, que tem `FLEE_CHANCE` (40%) de fugir e ganha `FLEE_REVIVE` (70%) de chance de salvar na loja. Se ninguém estiver no raio, briga o par mais próximo. Cada kill guarda a distância no evento (`d`).
- **Quebra de call:** times que caem a menos de `CALL_RADIUS` (9% do mapa) um do outro trocam tiro antes do resto da queda. Isso acontece no servidor (`queda()` em `server.js`) e muda o resultado. No killfeed aparece "Quebra de call".
- **Durante a queda:** cada jogador aparece com a logo do time e o nick, com a vida de 0 a 200. Derrubados e mortos somem do mapa; revividos voltam com parte da vida. A safe fecha em 5 fases e o relógio da partida corre em 4x. Na escolha de queda, a fase 1 da safe (70% do mapa, sempre inteira dentro dele) já aparece tracejada. Ela só começa a fechar e dar dano depois da fase 1, e o dano cresce a cada fase (baixo, médio, alto, máximo), mostrado ao lado do mapa.

- **Habilidades:** na escolha de queda, o técnico escolhe para cada titular 1 habilidade ativa (sem repetir no time; escolher a de um colega troca as duas) e 3 passivas (sem repetir no próprio jogador; a mesma passiva em jogadores diferentes soma o efeito, contando quem está de pé). Quem não escolher fica com as da queda anterior ou sorteadas. Ativas (com a foto do personagem, em `public/img/skills/`): Alok (time 6% mais forte), Chrono (escudo segura a primeira derrubada nele), Dimitri (se levanta sozinho uma vez), Wukong (camuflado), Skyler (8% mais forte atacando), Kenta (12% mais difícil de derrubar), Tatsuya (com 1 de pé foge muito mais) e Orion (10% mais forte de perto). Passivas, por jogador: Kelly (-25% de dano da safe), Hayato (+8% de força com 2 ou menos de pé), Moco (derrubado pelo time tem metade da chance de ser salvo), Maxim (+12% de chance de salvar na loja), Luqueta (4% mais difícil de derrubar), Jota (+1 moeda por abate, não soma), Laura (+5% de longe), Joseph (+8% de chance de fugir), Antonio (5% mais difícil de derrubar até a 2ª safe), D-Bee (+4% enquanto o time roda), Olivia (reviver custa 1 moeda a menos, não soma) e Shirou (+5% contra quem derrubou alguém do time). Os ícones aparecem ao lado do jogador na lista da queda.
- **Moedas por abate:** cada abate confirmado (quando o time derrubado é eliminado) dá 2 moedas a quem derrubou. Quando ela fecha, o mapa dá zoom nela (até 2,5x). O aviso de equipe eliminada mostra colocação, abates e pontos. Quem fica fora da safe pode ser derrubado por ela (sem abate para ninguém). Os times lootam onde caíram e depois andam pela rotação até a safe; só trocam tiro quem está perto (até 8% do mapa), e o mapa usa a mesma posição do servidor. Passar o mouse ou clicar numa linha do killfeed destaca no mapa quem atirou (amarelo) e quem caiu (vermelho); sem escolha, o mapa destaca o último abate.
- **Cura com kit:** a vida só volta com kit achado no chão (12% de chance por evento, até 3 por jogador; cada kit cura até 75). A lista mostra 🩹 com os kits de cada um.
- A vida é ilustrativa e calculada a partir dos eventos, então todos na sala veem o mesmo.
- **Revive só na loja (na última safe, só loja dentro dela) e com 4 moedas, 6 a partir da 2ª safe:** as moedas ficam no chão (`COINS` em `server.js`, tiradas dos mapas com moedas) e o time pega as que estão a até `COIN_REACH` (4% do mapa) do caminho; cada uma some depois de pega. Cada revive gasta 4 (`REVIVE_COST`). A lista de equipes mostra 🪙. Além disso, um aliado só revive o colega numa loja (🛒) a até `STORE_REACH` (16% do mapa) de onde o time está. As lojas de cada mapa ficam em `STORES` (`server.js`), em % da imagem. No mapa, o ajudante vai até a loja, ela acende, e quem foi revivido nasce lá.
- **Loot nas cidades:** cair dentro de uma cidade dá loot melhor. O nível vai de 0 a 3 pela distância da queda até a loja da cidade mais próxima (`LOOT_RINGS`: até 4%, 7% e 11% do mapa), e cada nível soma `LOOT_BONUS` (+7%) na força do time naquela queda. O nível aparece como 💰 na lista de equipes e o seu aparece na lateral antes da queda.
- **Over escondido no leilão:** a carta à venda (e as sobras do Multileilão) mostra "?" no over; o número aparece quando alguém compra.
- Rodízio de mapas: Bermuda, Kalahari, Nexterra, Purgatório e Solara. As imagens ficam em `public/maps/*.webp`. O 4v4 não usa o mapa.
