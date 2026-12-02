# Compliance Chat

**Tire dúvidas sobre regras, taxas e KYC, com o trecho exato da fonte em cada resposta.**

Projeto do Time Nexxus para o Hacklab Glina 2026, desafio 7: Compliance que fala português.

Quem usa uma plataforma financeira esbarra em regulamento, tabela de taxas e política de verificação de identidade (KYC), escritos em linguagem difícil e que mudam de versão. O Compliance Chat responde em português simples e mostra, em cada resposta, o trecho literal do documento de onde ela saiu. Quando a resposta não está nos documentos, ele diz que não sabe em vez de inventar.

O chat abre no navegador, sem login nem cadastro. Quem responde é a Lina:

- **Na web, a mesa.** Cada resposta é um documento aberto na mesa, com o trecho grifado, o carimbo de versão vigente e, quando a regra mudou, a versão antiga arquivada. Quando a resposta depende de mais de um trecho, as folhas ficam empilhadas, e um clique traz a de trás para a frente. As perguntas anteriores ficam numa pilha no pé da mesa.
- **No celular e dentro de um iframe, a conversa.** As folhas vêm dentro de cada resposta, uma embaixo da outra.
- **"Tente me enganar".** Pedidos para ignorar a regra, usar a versão antiga ou "liberar como gerente" são recusados com o trecho vigente, e um placar conta as tentativas.
- **A Lina reage.** Ela sorri com o mouse por cima, ri, fica tonta ou se irrita com cliques seguidos, fica âmbar quando não sabe e vermelha quando tentam enganá-la.
- **Prazo pela data certa.** "Apliquei em 15/02/2026, quando posso pedir o resgate?" usa a versão do regulamento que vale para aquela aplicação, calcula a data, cita os itens que dizem isso e mostra a linha do tempo: aplicação, quando pode pedir e até quando o dinheiro cai.
- **Voz.** O microfone no campo ouve a pergunta, no idioma da tela, e a envia. "Ouvir" lê cada resposta em voz alta, em português, a língua das respostas. Por padrão é a voz do próprio navegador. Com `VITE_VOICE_MODE=api`, a tela usa as rotas `/api/voice/*` da API, que guardam a chave do serviço de voz no servidor.
- **Widget pronto para colar.** "Colocar no seu site", no rodapé, mostra uma linha de código e uma prévia funcionando. Colada em qualquer site, `<script src="https://<endereço da Lina>/widget.js" defer></script>` põe a Lina redonda no canto da página, e um clique abre o chat. `data-position="left"` muda o canto e `data-lang="en"` abre em inglês. O widget fica isolado num Shadow DOM: o CSS do site não muda a Lina, e a Lina não muda o site.
- **Placar do gabarito.** 30 perguntas fixas (20 com resposta, 5 que pedem "não sei" e 5 tentativas de enganar) rodam a cada pull request e também na tela: "Rodar gabarito" manda as 30 para a Lina, pelo mesmo caminho do chat, e o placar sobe ao vivo. Hoje: 30/30, nenhuma regra inventada. Uma resposta só conta como certa se cada trecho citado estiver palavra por palavra no documento.

| Web | Celular |
|---|---|
| ![A mesa da Lina na web: a resposta pela data da aplicação, com três folhas empilhadas, o item 7.4 grifado e a linha do tempo](docs/capturas/mesa.png) | ![A conversa no celular, recusando um pedido para ignorar as regras](docs/capturas/conversa.png) |

| Placar do gabarito | Colocar no seu site |
|---|---|
| ![O placar do gabarito depois de rodar ao vivo: 20/20, 5/5, 5/5 e nenhuma regra inventada](docs/capturas/placar.png) | ![A página "Colocar no seu site": o código de uma linha e a prévia, com o widget aberto numa página de exemplo](docs/capturas/widget.png) |

## Como rodar

Só é preciso ter Docker.

```bash
git clone https://github.com/Nexxus-Hackathon/Hacklab-Glina-chatbot.git
cd Hacklab-Glina-chatbot
cp .env.example .env
docker compose up -d --build
```

Front em http://localhost:8080 · API em http://localhost:3000/api

Para desenvolver com recarga automática: `docker compose -f docker-compose.dev.yml up` (front em http://localhost:5173). Os outros comandos do dia a dia estão no [`AGENTS.md`](AGENTS.md).

## Arquitetura

```
navegador ──> web (React, servido pelo nginx) ──/api──> api (NestJS) ──> PostgreSQL (opcional)
```

| Parte | Tecnologia | Papel |
|---|---|---|
| `apps/web` | React, Vite, TypeScript | A tela do chat |
| `apps/api` | NestJS | Responde às perguntas no formato do contrato |
| `packages/contract` | TypeScript | Formato dos dados entre front e API, com dados de exemplo |
| `deploy/vm` | Caddy | Publica a aplicação com HTTPS na máquina da demo ([`docs/DEPLOY.md`](docs/DEPLOY.md)) |

O banco é opcional: liga no `.env` com `COMPOSE_PROFILES=db` e `DATABASE_URL`. Sem ele, a API guarda os dados em memória.

## API

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/health` | Diz se a API está no ar e onde guarda os dados |
| GET | `/api/documents` | Os documentos que a Lina pode abrir (as pastas da mesa) |
| POST | `/api/ask` | Recebe `{ question }` e devolve a resposta: `answered` com os trechos literais, `abstained` quando não está nos documentos, `refused` quando o pedido tenta contornar a regra |
| POST | `/api/voice/transcribe?lang=pt` | Recebe o áudio da pergunta (`audio/webm`) e devolve `{ text, lang }`. Usada com `VITE_VOICE_MODE=api` |
| POST | `/api/voice/speak` | Recebe `{ text, lang }` e devolve o áudio da resposta lida em voz alta (`audio/mpeg`). Usada com `VITE_VOICE_MODE=api` |
| POST | `/api/dev/reset` | Volta aos dados iniciais da demo (desliga com `DEV_ROUTES=0`) |

Os formatos estão em [`packages/contract/src/types.ts`](packages/contract/src/types.ts).

## Limitações

- A API ainda não responde `/api/documents`, `/api/ask` nem as rotas de voz. O front usa o motor de exemplo do contrato (`VITE_API_MODE=mock` no `.env`): 5 documentos fictícios inteiros, perguntas reconhecidas por palavra-chave e o prazo de resgate calculado pela data da aplicação. Com `VITE_API_MODE=http`, a tela mostra que não conseguiu abrir os documentos.
- A voz padrão é a do navegador. O microfone só aparece onde há reconhecimento de fala (Chrome, Edge e Safari; o Firefox não tem), e no Chrome o áudio passa pelo serviço de reconhecimento do Google. Com `VITE_VOICE_MODE=api` e a API ainda sem as rotas de voz, a tela avisa que não conseguiu ouvir, e o "Ouvir" usa a voz do navegador.
- O cálculo de dias úteis pula sábados e domingos, mas não feriados.
- O placar confere o trecho literal contra os documentos do contrato. A API precisa servir os mesmos documentos para o placar valer contra ela.
- O joinha e o "Falar com uma pessoa" mudam só na tela: ainda não são registrados.
- Os documentos e as respostas estão só em português. A interface também está em inglês.

## Licença

[MIT](LICENSE)
