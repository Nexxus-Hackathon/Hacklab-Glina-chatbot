# Ambiente público

Como pôr a aplicação num endereço público, para a demo e a submissão. Faça isso cedo, com pouco pronto: depois, publicar vira um comando.

O desenho: uma máquina Linux roda `docker compose up -d --build` com o `docker-compose.yml` da raiz. O Caddy fica na frente, cuida do HTTPS e repassa para o front (`127.0.0.1:8080`). O nginx do front serve a página e repassa `/api` para a API. O banco, se ligado, só é alcançado pela API.

```
visitante ──HTTPS──▶ Caddy ──▶ web (nginx, :8080) ──/api──▶ api ──▶ db
```

## Valores da demo

O caminho inteiro, na ordem, para a máquina da demo. As seções seguintes explicam cada passo.

| O quê | Valor |
|---|---|
| IP da máquina | `<IP da máquina>` |
| Domínio | `<domínio do time>`, ou o IP com hífens no lugar dos pontos e `.sslip.io` no fim enquanto não houver domínio (`203.0.113.10` vira `203-0-113-10.sslip.io`) |
| `ASK_RATE_LIMIT` no `.env` | `120`. O placar do gabarito manda 32 perguntas de uma vez, e quem está na mesma rede Wi-Fi sai pelo mesmo IP e divide o mesmo limite. Com o valor do `.env.example` (32), uma pergunta no chat no mesmo minuto já faz o placar pausar |
| `DEV_ROUTES` no `.env` | `0`. Tira do ar `POST /api/dev/seed` e `POST /api/dev/reset` (respondem 404): na máquina pública, qualquer visitante poderia apagar os itens. O `docker-compose.yml` liga as rotas quando a variável falta, então ela precisa estar no `.env` |
| `TRUST_PROXY` no `.env` | `2`: o Caddy e o nginx do front ficam na frente da API |
| `VITE_API_MODE` no `.env` | `http`: o front pergunta à API, não ao motor de exemplo do navegador |
| `VITE_VOICE_MODE` no `.env` | `api`: o "Ouvir" e o microfone passam pela API, que chama o ElevenLabs. Pede `ELEVENLABS_API_KEY` e `ELEVENLABS_VOICE_ID` no mesmo `.env`; sem a chave, deixe `off` |
| `health` esperado | `{"ok":true,"data":"memory"}`. Certo para a demo: a Lina não usa o banco, só os itens de exemplo usam |

**1. Preparar a máquina** (uma vez, com um usuário que tenha sudo; muitos provedores não deixam entrar como root). O script não precisa do repositório: copie só ele.

```bash
scp deploy/vm/setup.sh <usuário com sudo>@<IP da máquina>:     # da sua máquina, na pasta do repositório
ssh <usuário com sudo>@<IP da máquina> sudo bash setup.sh
```

Os passos 2 e 3 também rodam na máquina, com esse usuário: `ssh <usuário com sudo>@<IP da máquina>`.

Instala o Docker, o Caddy e cria o usuário `deploy` no grupo `docker`. Pode rodar de novo sem estragar nada. Se o apt da máquina não tiver o pacote do Caddy, o script avisa, mostra onde está a instalação manual e segue.

No firewall do provedor (security group), libere só as portas 22, 80 e 443 e deixe a 8080 bloqueada. O front publica a 8080 em todas as interfaces, e as regras de iptables do Docker passam por cima do `ufw` da própria máquina: só o firewall do provedor fecha essa porta. Aberta, uma chamada direta a `http://<IP da máquina>:8080/api/ask` passa por um proxy só (o nginx), e com `TRUST_PROXY=2` quem pergunta escolhe o próprio IP no `X-Forwarded-For` e escapa do limite por IP.

**2. Clonar e subir** (como `deploy`, na máquina). Se o repositório for privado, use uma chave só de leitura em Settings > Deploy keys.

```bash
sudo -iu deploy
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 && cat ~/.ssh/id_ed25519.pub   # colar em Settings > Deploy keys, sem escrita
git clone git@github.com:Nexxus-Hackathon/Hacklab-Glina-chatbot.git app && cd app
cp .env.example .env
sed -i 's/^ASK_RATE_LIMIT=.*/ASK_RATE_LIMIT=120/; s/^DEV_ROUTES=.*/DEV_ROUTES=0/; s/^TRUST_PROXY=.*/TRUST_PROXY=2/; s/^VITE_API_MODE=.*/VITE_API_MODE=http/; s/^VITE_VOICE_MODE=.*/VITE_VOICE_MODE=api/' .env
grep -E '^(ASK_RATE_LIMIT|DEV_ROUTES|TRUST_PROXY|VITE_API_MODE|VITE_VOICE_MODE)=' .env   # confere as cinco linhas da tabela
bash deploy/vm/deploy.sh
```

O deploy termina com `No ar: {"ok":true,"data":"memory"}` e `A Lina respondeu à pergunta de teste.`

**3. HTTPS** (de volta ao usuário com sudo: `exit` sai do `deploy`). Troque `<domínio>` pelo domínio ou pelo endereço do sslip.io da tabela (`203-0-113-10.sslip.io` para o IP `203.0.113.10`), que aponta para o IP sem registrar nada. O Caddy tira o certificado do sslip.io como de qualquer domínio, desde que as portas 80 e 443 estejam abertas.

```bash
sed 's/exemplo.com, www.exemplo.com/<domínio>/' /home/deploy/app/deploy/vm/Caddyfile | sudo tee /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

O widget colado num site com HTTPS só carrega se a Lina também estiver em HTTPS (o navegador bloqueia conteúdo misto).

**4. Conferir de fora** (da sua máquina, não da máquina da demo).

```bash
curl https://<domínio>/api/health
curl -s -X POST https://<domínio>/api/ask -H 'Content-Type: application/json' \
  -d '{"question":"Qual o prazo para pedir o resgate?"}' | grep -o '"kind":"[a-z]*"'    # espera "kind":"answered"
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<domínio>/api/dev/reset   # espera 404
```

Depois abra o link no celular, pelo 4G, e rode o placar uma vez: 32/32 sem pausa.

**5. Deploy em um clique** (da sua máquina, com o `gh`). O par `deploy_key` é outro, só para o GitHub Actions entrar na máquina: ver a seção 4.

```bash
gh secret set DEPLOY_HOST -b "<IP da máquina>"
gh secret set DEPLOY_USER -b deploy
gh secret set DEPLOY_SSH_KEY < deploy_key
gh secret set DEPLOY_KNOWN_HOSTS < known_hosts
gh workflow run deploy.yml -f ref=main        # ou uma versão: git tag v1.0 && git push origin v1.0
```

### Sem rede no local

Se a internet cair, o front roda sozinho na máquina, com o motor de exemplo dentro do navegador, que também passa nas 32 perguntas do placar. Construa a imagem antes, com internet, porque o build baixa dependências:

```bash
VITE_API_MODE=mock docker compose up -d --build      # com internet, antes
docker compose up -d                                 # no local, sem rede: usa a imagem já construída
```

No PowerShell, a primeira linha fica `$env:VITE_API_MODE="mock"; docker compose up -d --build`.

Abra http://localhost:8080. A variável do shell vale mais que a do `.env`. A imagem do front fica no modo em que foi construída: um `docker compose up -d --build` sem a variável volta para o modo `http`.

## 1. Preparar a máquina (uma vez)

Uma máquina pequena com Ubuntu basta (1 vCPU e 2 GB de memória; o build do front é a parte que mais pede memória).

O `deploy/vm/setup.sh` faz o bloco abaixo, conferindo antes cada passo (ver "Valores da demo"). À mão:

```bash
# Docker (script oficial) e Caddy
curl -fsSL https://get.docker.com | sudo sh
sudo apt-get install -y caddy

# Um usuário só para o deploy, que pode usar o Docker
sudo adduser --disabled-password --gecos "" deploy
sudo usermod -aG docker deploy
```

No firewall do provedor, abra só as portas 22, 80 e 443.

Como o usuário `deploy`:

```bash
git clone https://github.com/Nexxus-Hackathon/Hacklab-Glina-chatbot.git app
cd app
cp .env.example .env
nano .env        # os valores da tabela "Valores da demo" (DEV_ROUTES=0 sempre), o banco ligado ou não, e uma senha de banco que não seja a padrão
bash deploy/vm/deploy.sh
```

O `.env.example` vem com `DEV_ROUTES=1`: na máquina pública, troque para `0` antes do primeiro deploy.

Se o repositório for privado, crie uma chave de deploy só de leitura (Settings > Deploy keys) e clone por SSH.

## 2. Domínio e HTTPS

1. Aponte o registro A do domínio para o IP da máquina.
2. Edite `deploy/vm/Caddyfile` com o domínio, copie para `/etc/caddy/Caddyfile` e rode `sudo systemctl reload caddy`.

O Caddy tira o certificado sozinho. Sem domínio ainda, a aplicação responde por HTTP no IP da máquina. Com a Cloudflare na frente, veja os comentários do Caddyfile.

O limite de perguntas por IP depende de a API achar o IP de quem pergunta. Com Caddy e nginx na frente, `TRUST_PROXY=2` (o padrão). Com a Cloudflare na frente do Caddy, o Caddy vê o IP da Cloudflare: sem configurar o Caddy para confiar nela (`trusted_proxies`) e somar um em `TRUST_PROXY`, os visitantes dividem o limite dos poucos IPs da Cloudflare.

## 3. Publicar

Da máquina, na pasta `app`:

```bash
bash deploy/vm/deploy.sh                 # sobe a main
bash deploy/vm/deploy.sh minha-branch    # sobe uma branch, para testar antes do merge
```

O script atualiza o repositório, reconstrói, sobe, espera `GET /api/health` responder e manda uma pergunta do placar a `POST /api/ask` pela porta do front, conferindo `"kind":"answered"`. Se a API não subir ou não responder, mostra o log e termina com erro. O site mostra o que subiu por último: depois de testar uma branch, rode de novo sem argumento.

## 4. Publicar pelo GitHub (opcional)

O workflow `.github/workflows/deploy.yml` entra na máquina por SSH e roda o mesmo script. Três jeitos de disparar:

- **Tag `v*`:** `git tag v1.0 && git push origin v1.0` sobe exatamente aquele commit. É o jeito de publicar uma versão fechada: depois dela, merge na `main` não muda a demo.
- **Manual:** Actions > Deploy > Run workflow (ou `gh workflow run deploy.yml -f ref=main`), com o nome da branch ou da tag.
- **A cada push na `main`:** só com a variável `AUTO_DEPLOY` igual a `true`. Sem ela, merge não publica.

A chave do GitHub só consegue rodar o deploy. O usuário `deploy` está no grupo `docker`, que equivale a root na máquina; por isso a chave entra no `authorized_keys` com um comando forçado, `deploy/vm/ci-deploy.sh`, que aceita só um nome de branch ou de tag e chama o `deploy.sh`. Gere um par só para isso e autorize a pública com o comando forçado:

```bash
ssh-keygen -t ed25519 -f deploy_key -N "" -C "github-actions-deploy"
# O usuário deploy não tem senha, então o ssh-copy-id não entra: quem tem sudo acrescenta a linha.
{ printf 'command="bash /home/deploy/app/deploy/vm/ci-deploy.sh",restrict '; cat deploy_key.pub; } |
  ssh <usuário com sudo>@<IP da máquina> 'sudo install -d -m 700 -o deploy -g deploy /home/deploy/.ssh &&
  sudo tee -a /home/deploy/.ssh/authorized_keys >/dev/null &&
  sudo chown deploy:deploy /home/deploy/.ssh/authorized_keys && sudo chmod 600 /home/deploy/.ssh/authorized_keys'
# A chave pública da própria máquina, para o workflow recusar outra no lugar dela.
ssh-keyscan -t ed25519 <IP da máquina> > known_hosts
```

Confira a impressão digital de `known_hosts` (`ssh-keygen -lf known_hosts`) com a que a máquina mostra (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`, nela).

Em Settings > Secrets and variables > Actions:

| Tipo | Nome | Valor |
|---|---|---|
| Secret | `DEPLOY_HOST` | IP ou domínio da máquina |
| Secret | `DEPLOY_USER` | `deploy` |
| Secret | `DEPLOY_SSH_KEY` | o conteúdo de `deploy_key` (a chave privada) |
| Secret | `DEPLOY_KNOWN_HOSTS` | o conteúdo de `known_hosts` |
| Secret | `DEPLOY_PORT` | só se o SSH não estiver na porta 22 (aí o `known_hosts` traz `[IP]:porta`) |
| Variable | `AUTO_DEPLOY` | `true` para publicar a cada push na `main`. Sem ela, só tag e manual |

Apague `deploy_key` da sua máquina depois de colar no GitHub.

## 5. Conferir

```bash
curl https://<domínio>/api/health
```

A resposta diz o que está no ar: `{"ok":true,"data":"postgres"}` ou `{"ok":true,"data":"memory"}`. Com `memory`, os itens de exemplo somem a cada deploy; a Lina não usa o banco, então para a demo `memory` está certo.

Depois abra o link no celular, pelo 4G: é o teste que pega DNS, certificado e firewall.

## Quando algo dá errado

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `deploy.sh` para no `git pull` | Alguém editou arquivo dentro da pasta, na máquina | `git status` na máquina; desfaça a mudança. A máquina só recebe o que está no GitHub |
| `deploy.sh` diz que a API não respondeu à pergunta de teste | O health passou, mas `/api/ask` deu erro (429, 500) ou outro `kind` | O código HTTP, a resposta e o log aparecem na saída; `docker compose logs api` |
| Página abre, `/api` responde 502 | A API não subiu ou ainda está esperando o banco | `docker compose logs api` |
| `health` mostra `"data":"memory"` e o banco devia estar ligado | `DATABASE_URL` vazia no `.env`, ou `db` fora de `COMPOSE_PROFILES` | Corrija o `.env` e rode o deploy de novo. Para a demo, `memory` basta |
| O "Ouvir" lê com a voz do navegador, ou o microfone avisa que não conseguiu ouvir | A API não alcança o serviço de voz: `ELEVENLABS_API_KEY` ou `ELEVENLABS_VOICE_ID` faltando ou erradas (rota responde 501 ou 503), ou o teto do dia acabou | `docker compose logs api \| grep Voice` mostra o motivo (`status 401`, `daily budget`...). Corrija o `.env` e rode o deploy de novo |
| O microfone e o "Ouvir" não aparecem na demo | `.env` com `VITE_VOICE_MODE=off` | `VITE_VOICE_MODE=api` no `.env` e o deploy de novo (a variável entra no build do front) |
| Mudei o `.env` e nada mudou | As variáveis `VITE_*` entram no build; as outras, quando o container é recriado | `docker compose up -d --build` |
| O Docker diz que a porta está em uso | Outra coisa na 8080 ou na 3000 | `WEB_PORT` e `API_PORT` no `.env` (e a porta no Caddyfile). Com outra aplicação na mesma máquina, acrescente um bloco do site da Lina ao Caddyfile que já existe, em vez de trocar o arquivo |
| A porta do front aparece aberta para fora | O compose publica o front em todas as interfaces por padrão | `WEB_BIND=127.0.0.1` no `.env`: só o Caddy da própria máquina chega no front |
| Workflow falha com `Permission denied` | Chave errada no secret, ou a pública não está na máquina | Refaça o passo 4 |
| Disco cheio depois de muitos deploys | Imagens antigas do Docker | `docker system prune -af` (não apaga volumes) |

## O que fica fora do repositório

Senhas, o `.env` da máquina, quem tem acesso, os registros de DNS e o que fazer se o provedor cair. Quem tem acesso fica anotado no material do time; senhas e chaves, num gerenciador de senhas que pelo menos duas pessoas do time alcancem.
