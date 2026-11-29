# Leilão FFWS online

Jogo de leilão de jogadores da FFWS-BR para jogar com amigos: cada técnico tem R$ 100, dá lances ao vivo
(com opção de **pular**), monta 4 titulares + 1 reserva + 1 analista + 1 coach e disputa um campeonato **4v4 (Clash Squad)**
em pontos corridos, mata-mata ou pontos corridos + mata-mata (estilo FFCM). Até 14 técnicos por sala; quem faltar vira bot.

## Rodar no seu computador
1. Instale o Node.js (versão LTS) em https://nodejs.org
2. No terminal, dentro desta pasta:
   ```
   npm install
   npm start
   ```
3. Abra http://localhost:3000. Amigos na mesma rede Wi-Fi entram por `http://IP-DO-SEU-PC:3000`.

## Testar com amigos de fora, sem hospedar
Com o servidor rodando, use um túnel, por exemplo `npx ngrok http 3000` ou `cloudflared tunnel --url http://localhost:3000`.
Mande o endereço público que aparecer.

## Colocar no ar (exemplo: Render)
1. Crie uma conta no GitHub e suba esta pasta como um repositório (sem a pasta node_modules).
2. Em https://render.com, crie um **Web Service** e conecte o repositório.
3. Build Command: `npm install`  |  Start Command: `npm start`  |  Runtime: Node.
4. Render entrega um endereço como `https://seu-leilao.onrender.com`. Mande para os amigos.
Railway e Fly.io funcionam de forma parecida. Planos e preços mudam, então confira as condições atuais. Em planos gratuitos o servidor
pode "dormir" sem uso e demorar alguns segundos para acordar. Importante: as salas ficam na memória, então reiniciar o servidor apaga as salas.

## Como jogar
1. Uma pessoa escolhe nome e escudo e clica em **Criar sala**. Copie o link e mande no grupo.
2. Os amigos abrem o link, escolhem nome e escudo e entram. O líder define o total de técnicos e começa o leilão.
3. No leilão, use +1, +2, +5, +10 ou **Pular**. Se todos os outros pularem, o jogador é vendido na hora.
4. No esquadrão, troque titular e reserva. O líder escolhe o formato e simula as fases.

## Fotos e dados
- Fotos: coloque `NOME.png` em `public/photos` (veja `public/photos/LEIA-ME.txt`).
- Jogadores, times, coaches e analistas ficam em `data.json` (as notas são provisórias, edite o campo `r`).
- Outros temas (LATAM, SEA, Lendas): basta criar mais listas no mesmo formato e adaptar o `server.js`.

## Observações
- O servidor valida tudo (lances, saldo, vagas), então não dá para trapacear pelo navegador.
- Se alguém sair no meio da partida, o time dele vira bot e o jogo continua.
- Logos, artes da FFWS e fotos de jogadores pertencem aos respectivos donos. Para uso público, peça autorização.
"# leilao-ffws" 
