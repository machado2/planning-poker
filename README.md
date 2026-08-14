# ♠ Planning Poker

Planning poker para times — **gratuito, sem anúncios, sem cadastro**. Crie uma
sala, compartilhe o código (ou o link) e estimem juntos em tempo real.

Feito para substituir as ferramentas pagas ou cheias de propaganda: um único
servidor Node.js, sem banco de dados, sem build de frontend.

## Funcionalidades

- **Salas por código numérico** — 6 dígitos, com link direto compartilhável (`/123456`)
- **Votação oculta** — todos veem *quem* já votou, mas os valores só aparecem na revelação
- **Revelação animada** — cartas viram com efeito 3D; revelação automática opcional quando todos votarem
- **Estatísticas** — média, mediana, concordância e distribuição dos votos; consenso ganha 🎉 confete
- **Baralhos** — Fibonacci, Fibonacci modificado, camisetas (PP–XG), potências de 2 ou personalizado; cartas especiais `?` e `☕` sempre disponíveis
- **Tópico da rodada** — campo "o que estamos estimando?" sincronizado entre todos
- **Histórico** — rodadas reveladas ficam registradas na sessão, com votos e médias
- **Espectadores** — assista sem participar da contagem de votos
- **Moderação** — quem cria a sala modera: troca baralho, remove pessoas, transfere o papel; se o moderador cair, qualquer um pode assumir
- **Modo "só o moderador revela"** — opcional, para times que preferem controle centralizado
- **Timer de votação** — 30s a 5min, revela sozinho ao esgotar
- **Reconexão automática** — F5, troca de rede ou queda não perdem seu voto nem sua identidade
- **Tema claro/escuro**, layout responsivo (funciona bem no celular)

## Como rodar

Requer Node.js ≥ 18.17.

```bash
pnpm install
pnpm start          # http://localhost:3000
PORT=8080 pnpm start  # porta customizada
```

### Docker

```bash
docker build -t planning-poker .
docker run -p 3000:3000 planning-poker
```

### Atrás de um proxy reverso

O app usa WebSocket (Socket.io); habilite o upgrade de conexão. Exemplo nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
}
```

## Arquitetura

- `server/` — Express + Socket.io. Todo o estado vive **em memória**: salas
  expiram após ~90 min sem ninguém conectado e jogadores desconectados são
  removidos após 10 min. Reiniciar o servidor apaga as salas (planning poker é
  efêmero por natureza).
- `public/` — HTML/CSS/JS puro, servido estaticamente. Sem etapa de build.
- Identidade por `localStorage`: refresh e reconexão preservam voto e nome.

## Testes

```bash
pnpm test   # unitários da lógica de sala + integração via socket.io-client
```

Há também um roteiro visual que simula dois usuários num Chrome headless e
captura screenshots das telas principais:

```bash
pnpm start &
node scripts/screenshots.js http://localhost:3000 /tmp/pp-shots
```

## Licença

MIT
