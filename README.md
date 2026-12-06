# Leilão FFWS online

Jogo de leilão de jogadores da FFWS-BR e FFWS-LATAM para jogar com amigos: cada técnico tem R$ 100, dá lances ao vivo
(com opção de **pular**), monta 4 titulares + 1 reserva + 1 analista + 1 coach e disputa um campeonato **4v4 (Clash Squad)**
em pontos corridos, mata-mata ou pontos corridos + mata-mata (estilo FFCM). Até 12 técnicos por sala; quem faltar vira bot.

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
- Temas **FFWS-BR** e **FFWS-LATAM**, claro/escuro, idiomas PT/EN/ES e bandeiras dos jogadores. No **FFWS Global Finals** (mundial) a bandeira é a do país do time (Blue Cheese, xProjekt e ParadoX Gaming ficam sem, porque só têm região: LATAM, MEA e África).
- Lobby com sala **aberta** (aparece na lista da tela inicial) ou **privada**, e botão **Pronto** (com início forçado disponível quando a maioria confirma).
- Leilão com atalhos: `1` = +1, `2` = +5, `3` = +10, `T` = tudo (reserva R$ 1 por vaga que falta), `P` = pular, além de campo para outro valor.
- Opção de **esconder o over**. Coach ou analista do mesmo time dá **+2** no over do jogador, e o capitão (IGL) do mesmo time no elenco dá **+1** para os outros jogadores desse time.
- **Meu time**: clique na foto de um jogador e depois em outro para trocar as posições (também entre as quedas).
- Fim do leilão: se houver cartas e vagas para uma rodada extra, os técnicos têm até 30 segundos para votar em **Multileilão** ou **Trocas**. Maioria absoluta encerra a votação mais cedo. Empate ou ausência de votos leva a Trocas. O jogo distribui as cartas restantes automaticamente após a votação de Trocas ou ao final do Multileilão. O Multileilão tem 5 rodadas de 4 cartas (20 no total), sorteadas entre as sobras e as cartas que não entraram no leilão. **As 4 cartas da rodada ficam à venda ao mesmo tempo, num painel horizontal (lado a lado, rolando no celular), por 15 s fixos** (`SOB_MS`; lance não aumenta o tempo), e cada técnico digita o lance (campo em cada carta, Enter para enviar) na que quiser, até em mais de uma, desde que tenha vaga e dinheiro para todas que estiver ganhando (`lotRoom`). No fim dos 15 s as 4 são entregues juntas; a carta marcada para troca vai para as sobras. Quando não há como realizar uma rodada extra, a tela dos elencos mostra o motivo.
- No Battle Royale, o killfeed mostra uma mensagem a cada 650 ms, incluindo a arma simulada de cada derrubada, os revives na loja e a eliminação do esquadrão. A simulação usa as 71 entradas únicas encontradas no [catálogo oficial do Free Fire](https://ff.garena.com/pt/weapons/). Reviver na loja custa 4 moedas pegas no chão (`REVIVE_COST`).

## Modos de campeonato
**4v4 (Clash Squad)**: 11 rounds por mapa (vence quem fizer 6). Formatos: pontos corridos, mata-mata ou pontos corridos + mata-mata (estilo FFCM; com 8 técnicos usa a chave oficial upper/lower).

**Mapa aberto (battle royale)**: pontuação por queda: kill = 1 ponto; booyah 12; 2º 9; 3º 8; 4º 7; 5º 6; 6º 5; 7º 4; 8º 3; 9º 2; 10º 1; 11º e 12º 0.
- *Pontos corridos*: número fixo de quedas (4, 6, 8 ou 12). Vence quem somar mais pontos (desempate: booyahs, depois abates).
- *Formato*: modo, formato, rodadas (dias), quedas por dia e tipo da final são escolhidos só no lobby; depois do leilão não dá mais para mudar.
- *Rodadas (dias)*: o anfitrião escolhe de 1 a 10 dias (até 14 na Classificatória + Final). No mapa aberto cada dia tem o número de quedas escolhido ("Dia 1 · Queda 1"...); no 4v4 as etapas do campeonato são divididas entre os dias. Quando um dia acaba, o histórico mostra o resumo do dia.
- *Champion Rush*: quedas sem limite. Com 110 pontos o time ativa o Champion Rush, e só vence se der booyah em uma queda **depois** da queda em que ativou (ativou na queda 7, só pode vencer da queda 8 em diante).
- *Classificatória + Final* (mapa aberto, até 24 times): no máximo 12 jogam cada queda. De 13 a 18 times, um rodízio sorteado faz os que sobram folgarem em cada dia (FFWS BR: 14 times, 2 folgam). De 19 a 24, os times são sorteados em 4 grupos que jogam em pares (AxB, CxD, AxC, BxD, AxD, BxC), como no Mundial. Os 12 primeiros vão para a final, que começa do zero: *FFWS BR* (6 quedas no 1º dia e Champion Rush de 160 pontos no 2º; quem já passou de 160 entra habilitado), *Champion Rush* direto de 110 pontos (Mundial e LATAM) ou pontos corridos.
- *Vagas na final*: 12 primeiros direto, ou *6 direto + repescagem* (regulamento da LAFF 2026): da 7ª à 18ª jogam a repescagem (6 quedas, começa do zero) e as 6 melhores completam a final. No tema LAFF, escolher Classificatória + Final já monta o regulamento oficial: 24 times, 4 grupos de 6 (sorteio em 2 potes, distribuição A→B→C→D), 6 dias de 6 quedas (AxB, CxD, AxC, BxD, AxD, BxC), repescagem e final de 6 quedas + Champion Rush de 160.
- *Mundial (FFWS Global Finals 2026)*: fase 1 com 24 times em 4 grupos (6 dias de 12 quedas). Fase 2 em 4 dias de 6 quedas: o Pote 1 (12 primeiros) joga, 2 vão à final e os outros 10 seguem; nos dias seguintes entram o Pote 2 (13º-14º), o Pote 3 (15º-16º) e o Pote 4 (17º-18º). Os 10 que sobram + 19º-20º jogam a Last Chance (10 quedas, 4 vagas). Final de 12 em Champion Rush (110).
- *LATAM (FFWS LATAM 2026 Split 2)*: fase regular de 18 times em rodízio (16 dias de 6 quedas). 4 primeiros direto na final; playoffs com 5º a 16º (o 15º e o 16º no lugar dos campeões das Opens), 6 quedas, 4 vagas; repescagem com os 8 restantes + 17º-18º, 6 quedas, 4 vagas. Final em Champion Rush de 110. Escolher Classificatória + Final nos temas LAFF, Global Finals, LATAM e FFWS-BR já monta o formato oficial (dá para mudar depois no lobby).
- *Trocar jogador*: no campeonato dá para trocar a qualquer momento; durante a escolha ou a queda, a troca vale na próxima queda.

O líder pode simular fase por fase ou clicar em **Simular até o fim**. A tela final inclui o ranking individual de MVP por abates. No Battle Royale, os revives desempatarão o ranking. No 4v4, os abates individuais são simulados por rodada.

## Como jogar
1. Uma pessoa escolhe nome e escudo e clica em **Criar sala**. Copie o link e mande no grupo.
2. Os amigos abrem o link, escolhem nome e escudo e entram. O líder define o total de técnicos e começa o leilão.
3. No leilão, use +1, +2, +5, +10 ou **Pular**. Se todos os outros pularem, o jogador é vendido na hora.
4. No esquadrão, troque titular e reserva. O líder escolhe o formato e simula as fases.

## Dinheiro por vaga

- No leilão, ao lado do saldo de cada técnico aparece a média de dinheiro por vaga que falta (saldo ÷ jogadores, coach e analista que ainda faltam; `perSlot` no index.html). Passando o mouse, mostra quais vagas faltam.

## Formações e IGL

- Cada técnico escolhe a formação dos 4 titulares (`FORMS` no servidor): 3 rushs e 1 bomba, 3 rushs e 1 suporte, 2 rushs + 1 suporte + 1 bomba, 2 rushs e 2 suportes, ou 1 rush + 1 bomba + 2 suportes. Suporte é SUPPORT ou SNIPER. Na **Automática** (padrão, e a dos bots) vale a que encaixa melhor.
- Titular fora da função tira 4% da força do time (`FORM_OFF`); se ele improvisa naquela função (campo `alt`), só 1,5% (`FORM_ALT`). Vale no BR (força do time) e no 4v4 (força de cada jogador na rodada).
- **IGL obrigatório** nos temas que marcam IGL (hoje a LAFF): se o time chega a 4 jogadores sem IGL, a última vaga só aceita IGL; o baralho sempre leva IGLs de sobra, bots sem IGL pagam mais por um, e nas sobras o time sem IGL recebe um IGL. Sem nenhum IGL sobrando, o fictício vira IGL. Se o IGL ficar no banco, o time perde 5% (`FORM_NOIGL`); os bots sempre escalam o IGL.

## Fotos e dados
- Fotos: ficam em `public/photos/<tema>/{jogadores,coaches,analistas}`. Use `NOME.webp` ou `NOME.png` na pasta certa (veja `public/photos/LEIA-ME.txt`).
- Jogadores, times, coaches e analistas ficam em `data/br.json` e `data/latam.json` (campo `r` = over). As notas do BR vêm do desempenho do Split 2; **as do LATAM são provisórias** (sem estatísticas). A LAFF fica em `data/laff.json`; os overs dos grupos A e B vêm da planilha oficial da LAFF (abates por queda de cada jogador + pontos por queda do time; coach e analista seguem o time; quem está no elenco e não jogou nenhuma queda fica com 80), e os grupos C e D seguem em 80 até jogarem. Fórmula (1ª rodada): jogador = 70 + 21 × (abates por queda, normalizado)^0,8 + 10 × (pontos por queda do time, normalizado), no máximo 97; coach/analista = 74 + 21 × (pontos do time, normalizado). Para recalcular quando sair rodada nova: baixe as abas da planilha em CSV (stats.csv = abates por jogador, geral.csv = tabela geral) numa pasta e rode `node tools/laff-ovr.js . <pasta> apply`: as funções seguem a listagem oficial da LAFF (support vira SNIPER) e os capitães têm `igl: 1`, que aparece como o selo **IGL** nas cartas. O campo `alt` é a função que o jogador improvisa (aparece como `BOMBER/RUSHER`), e o `s` de cada time é a tag oficial (VST, FT, SANA, BLG...).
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
- A reconexão automática conserva a vaga por cinco minutos após a desconexão, inclusive ao fechar e reabrir o site no mesmo navegador. **Sair da sala** libera a vaga na hora. Se o líder sair ou perder a conexão, a liderança passa ao próximo técnico conectado, quando houver. No lobby, o líder também pode **Passar líder** para outro técnico conectado (espectadores não podem ser líder).
- Ao completar o elenco, o jogo usa as cartas restantes e preenche as vagas que sobrarem com integrantes fictícios. O OVR fictício é a média arredondada das cartas já presentes (ou a média dos jogadores da região, se a equipe não recebeu cartas).

## Trocas

Na fase de trocas, o menu de cartas inclui jogadores, coach e analista. A carta oferecida define as opções da outra equipe: jogador por jogador, coach por coach e analista por analista. Um bot aceita se receber uma carta com OVR igual ou superior.

## Créditos

pedroW · [Instagram @pedro.analyst](https://www.instagram.com/pedro.analyst/) · [X @pedroo7w](https://x.com/pedroo7w)
## FUTURY no Railway

- Contas especiais (Colaborador, Idealizador, CEO e as criadas no painel) podem trocar no perfil o **nome que aparece no site** (`ftRename`). O login continua o nick original; o painel mostra `nome (login)`. A senha inicial das contas criadas no painel é `NICK-TAG` (ex.: `WF9-INF`; sem tag, `NICK-FT`).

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
- **Durante a queda:** cada jogador aparece com a logo do time e o nick, com a vida de 0 a 200. Derrubados e mortos somem do mapa; revividos voltam com parte da vida. A safe fecha em 5 fases e o relógio da partida corre em 4x ou 6x: o anfitrião escolhe no topo do mapa e a troca vale na hora, até no meio da queda (6x = 650 ms por lance, 4x = 975 ms). O zoom na safe muda o tamanho do mapa em vez de usar transform: scale, para a imagem continuar nítida. Na escolha de queda, a fase 1 da safe já aparece tracejada. O tamanho dela é sorteado a cada queda (70% a 86% do mapa) e ela fica sempre inteira dentro do mapa; quanto menor, mais longe do meio ela pode começar. A safe anda enquanto fecha (`zoneAt`): termina num ponto sorteado no mapa todo (a até metade da fase 1 menos 6 do começo), então cada queda fecha num lugar diferente e cada fase fica dentro da anterior. Ela só começa a fechar e dar dano depois da fase 1, e o dano cresce a cada fase (baixo, médio, alto, máximo), mostrado ao lado do mapa.

- **Moedas por abate:** cada abate (toda derrubada por tiro, mesmo se o jogador for revivido depois, como no FF) conta na hora e dá 2 moedas a quem derrubou. Quando ela fecha, o mapa dá zoom nela (até 2,5x), mas abre o zoom para não cortar times vivos que ainda estão fora da safe. O aviso de equipe eliminada mostra colocação, abates e pontos. Quem fica fora da safe pode ser derrubado por ela (sem abate para ninguém). Os times lootam onde caíram e depois andam pela rotação até a safe; só trocam tiro quem está perto (até 8% do mapa), e o mapa usa a mesma posição do servidor. Passar o mouse ou clicar numa linha do killfeed destaca no mapa quem atirou (amarelo) e quem caiu (vermelho); sem escolha, o mapa destaca o último abate.
- **Cura com kit:** a vida só volta com kit achado no chão (12% de chance por evento, até 3 por jogador; cada kit cura até 75). A lista mostra 🩹 com os kits de cada um.
- A vida é ilustrativa e calculada a partir dos eventos, então todos na sala veem o mesmo.
- **Revive só na loja (na última safe, só loja dentro dela) e com 4 moedas, 6 a partir da 2ª safe:** as moedas ficam no chão (`COINS` em `server.js`, tiradas dos mapas com moedas) e o time pega as que estão dentro da bolinha dele, a até `COIN_REACH` (9%, o mesmo raio da bolinha de call) de onde ele está, na queda toda; se dois times cobrem a moeda, fica com o mais perto; cada uma some depois de pega. Cada revive gasta 4 (`REVIVE_COST`). A lista de equipes mostra 🪙. Além disso, um aliado só revive o colega numa loja (🛒) a até `STORE_REACH` (16% do mapa) de onde o time está. As lojas de cada mapa ficam em `STORES` (`server.js`), em % da imagem. No mapa, o ajudante vai até a loja, ela acende, e quem foi revivido nasce lá.
- **Barracões:** cada mapa tem os barracões marcados (ícone de arsenal, três munições, em `BARRACKS` no `server.js`, em % da imagem). Abrir um custa 8 moedas: o primeiro time que passa com o barracão dentro da bolinha dele (`BARR_REACH` = 9%, o mesmo raio das moedas; se dois times com moedas cobrem o barracão, abre o mais perto) com as moedas abre, pega o loot e fica 10% mais forte na queda. Barracão aberto fica apagado no mapa.
- **Gera Raio:** só na loja, por 7 moedas, um por time; em cada queda só os 5 primeiros times que comprarem levam (botão ao lado do Rádio). O técnico escolhe a hora de usar (botão "Usar Gera Raio"); os bots jogam sozinhos numa troca ou no fim da partida. O raio cai no inimigo mais perto e abre uma área vermelha (só um raio por vez no mapa) que tira vida de quem ficar dentro por alguns lances; quem cai nela conta como abate de quem jogou. Não sai mais em mochila, barracão nem upgrade da loja.
- **Corações:** cada mapa tem os pontos de revive marcados (💚, em `HEARTS`). Um time com alguém derrubado e alguém de pé pode ir a um coração perto (até 12% do mapa): fica parado nele por 8 lances com 1 de pé, menos com mais gente de pé (cada um a mais salva 50% mais rápido; mais fácil de ser pego) e, se não cair todo mundo, levanta todos os derrubados de uma vez, sem moedas. Cada coração serve uma vez por queda, e eles acabam quando começa a fase 3 da safe.
- **Loot nas cidades:** cair dentro de uma cidade dá loot melhor. O nível vai de 0 a 5 pela distância da queda até a loja da cidade mais próxima (`LOOT_RINGS`: até 3%, 5%, 7%, 9,5% e 12,5% do mapa; nomes: muito baixo, baixo, médio, alto, muito alto), e cada nível soma `LOOT_BONUS` (+4%). O loot cresce durante a queda (`lootGrow`): cada call nova visitada na rotação dá +1 nível e cada mochila de loot no chão (🎒, `GROUND_LOOT` = 22 por queda, sorteadas perto das moedas do mapa) que entra na bolinha do time dá +1, até `LOOT_MAX` (nível 10, +40%); a etiqueta 💰 esquenta a cada 2 níveis; o mapa mostra o nível atual pelos `lootUps`. No pouso, o time pega todas as moedas dentro da bolinha de escolha (raio `CALL_RADIUS`); se duas bolinhas cobrem a mesma moeda, fica com quem caiu mais perto na força do time naquela queda. O nível aparece como 💰 na lista de equipes e o seu aparece na lateral antes da queda.
- **Over escondido no leilão:** a carta à venda (e as sobras do Multileilão) mostra "?" no over; o número aparece quando alguém compra.
- Rodízio de mapas: Bermuda, Kalahari, Nexterra, Purgatório e Solara. As imagens ficam em `public/maps/*.webp`. O 4v4 tem um mapstream próprio (abaixo).

### MapStream do 4v4 (`public/futury-cs.js`)

- **Picks e bans:** antes de cada rodada, toda série que tem técnico de verdade faz o draft de personagens com habilidade ativa (`CS_CHARS`, 24 personagens, com foto em `public/img/chars/<id>.webp`; sem foto aparece a inicial): A bane, B bane, A escolhe 1, B escolhe 2, A escolhe 2, B escolhe 2, A escolhe 1 (`DRAFT_ORDER`). Cada escolha tem 20 s; quem não escolhe a tempo e os bots ficam com um dos melhores livres. A 1ª escolha do time vai para o 1º titular, e assim por diante; cada personagem dá um pouco de força a quem usa e aparece no card do jogador. Séries só de bots escolhem na hora.
- O mapa usa imagens próprias sem ícones (`public/maps/cs/`). O último abate do round cai perto do fim do tempo, para o round não ficar parado com um time só.

- As séries da rodada correm juntas. Cada técnico vê a do próprio time e pode trocar de confronto pelas abas.
- Regras do FFCM: 11 rounds (vence quem fizer 6), mapas Bermuda, Kalahari, Nova Terra e Solara sem repetir no BO3, ordem de POIs de cada mapa e troca de lado a cada 3 rounds.
- Cada round dura ~12 s: compra, os times andam do lado deles até o POI, trocam tiro e a safe fecha no POI (fora dela: 50 de dano por segundo; em round demorado, a partir de 60% do tempo, a safe pode matar alguém, sem abate para ninguém). 5 s entre mapas.
- Economia (coins guardados entre rounds): 500/800/1100/1400/1900/2500/2700/2900/3300/3600/9999 por round; +600 por vitória; derrota +300, +1000 na 2ª seguida, +2300 da 3ª em diante; +300 por abate; +300 para quem pega o drop. Quem morre perde arma e colete.
- Loja completa por mapa (armas dos prints; preços acima de 500 estimados), colete 400, capacete 200, gel 200, granada 100. Um sniper por time (suporte); rusher prefere escopeta.
- Drop evolutivo (Nv. 1 a 3 conforme o round) cai no POI e deixa o time que pega mais forte.
