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
- Lobby com sala **aberta** (aparece na lista da tela inicial) ou **privada**, e botão **Pronto** (o líder só inicia quando todos confirmam).
- Leilão com atalhos: `1` = +1, `2` = +5, `3` = +10, `T` = tudo (reserva R$ 1 por vaga que falta), `P` = pular, além de campo para outro valor.
- Opção de **esconder o over**. Coach ou analista do mesmo time dá **+2** no over do jogador.
- **Meu time**: clique na foto de um jogador e depois em outro para trocar as posições (também entre as quedas).
- Fim do leilão: as sobras vão para quem não fechou o time, ou o líder faz um **leilão das sobras**. Trocas de jogadores entre técnicos (bots só aceitam receber nota igual ou maior).
- Kill feed mostra qual jogador eliminou qual.

## Modos de campeonato
**4v4 (Clash Squad)**: 11 rounds por mapa (vence quem fizer 6). Formatos: pontos corridos, mata-mata ou pontos corridos + mata-mata (estilo FFCM; com 8 técnicos usa a chave oficial upper/lower).

**Mapa aberto (battle royale)**: pontuação por queda: kill = 1 ponto; booyah 12; 2º 9; 3º 8; 4º 7; 5º 6; 6º 5; 7º 4; 8º 3; 9º 2; 10º 1; 11º e 12º 0.
- *Pontos corridos*: número fixo de quedas (4, 6, 8 ou 12). Vence quem somar mais pontos (desempate: booyahs, depois abates).
- *Champion Rush*: quedas sem limite. Com 110 pontos o time ativa o Champion Rush, e só vence se der booyah em uma queda **depois** da queda em que ativou (ativou na queda 7, só pode vencer da queda 8 em diante).

O líder pode simular fase por fase ou clicar em **Simular até o fim**.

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

## Administração

Defina `ADMIN_NICK` e `ADMIN_PASSWORD` no ambiente do processo. No Render, use **Environment** nas configurações do serviço. Para testar localmente, defina as mesmas variáveis no terminal antes de executar `npm start`. O login fica desativado até que ambas estejam definidas.

O painel permite publicar e remover um aviso global com título e descrição, ajustar o OVR dos jogadores de Brasil e LATAM (inteiros de 1 a 100) e ler os mil feedbacks mais recentes enviados pelo site. As alterações de OVR valem a partir dos próximos leilões.

O servidor grava avisos, feedbacks e ajustes de OVR em `var/site.json`. Para manter esses dados entre implantações no Render, monte um disco persistente e defina `FFWS_DATA_DIR` com o caminho do disco. Mantenha uma instância por serviço, pois as salas ficam na memória desse processo.

## Salas em andamento

- Com o código ou link da sala, **Entrar** assume uma equipe disponível controlada por bot e mantém seu elenco e saldo. **Assistir** abre o modo espectador. Se todas as equipes já tiverem técnico, o site oferece a opção de assistir.
- A reconexão automática na mesma aba conserva a vaga por dois minutos. **Sair da sala** libera a vaga na hora. Se o líder sair ou perder a conexão, a liderança passa ao próximo técnico conectado, quando houver.
- Ao completar o elenco, o jogo usa as cartas restantes e preenche as vagas que sobrarem com integrantes fictícios. O OVR fictício é a média arredondada das cartas já presentes (ou a média dos jogadores da região, se a equipe não recebeu cartas).

## Créditos

pedroW · [Instagram @pedro.analyst](https://www.instagram.com/pedro.analyst/) · [X @pedroo7w](https://x.com/pedroo7w)