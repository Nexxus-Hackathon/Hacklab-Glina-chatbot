#!/bin/bash
# Deploy na máquina da demo: atualiza o repositório, sobe os serviços de novo, confere o health e uma pergunta à Lina.
#
# Uso, de dentro da pasta do repositório na máquina (ou pelo workflow .github/workflows/deploy.yml):
#   bash deploy/vm/deploy.sh                  sobe a main
#   bash deploy/vm/deploy.sh minha-branch     sobe uma branch, para testar antes do merge
#   bash deploy/vm/deploy.sh v1.0             sobe uma versão marcada (tag), exatamente aquele commit
#
# O site público mostra o que subiu por último: depois de testar uma branch, rode de novo sem argumento.
# Para no primeiro erro. Se alguém editou arquivo dentro da pasta na máquina, o git recusa e nada sobe:
# a máquina da demo só recebe o que está no GitHub.
set -euo pipefail

# Tudo dentro de uma função: o bash lê o script inteiro antes de rodar, então o `git pull` pode trocar este
# arquivo no meio do caminho sem bagunçar a execução.
main() {
  local ref="${1:-main}"
  cd "$(dirname "${BASH_SOURCE[0]}")/../.."

  [ -f .env ] || { echo "Falta o arquivo .env nesta pasta (copie de .env.example)."; exit 1; }

  # --force: uma tag refeita no GitHub substitui a antiga daqui.
  git fetch --prune --tags --force origin
  if git show-ref --verify --quiet "refs/tags/$ref"; then
    git checkout --detach "refs/tags/$ref"
  else
    git checkout "$ref"
    git pull --ff-only origin "$ref"
  fi
  echo "Subindo: $(git log --oneline -1 | cut -c1-100)"

  docker compose up -d --build --remove-orphans

  # Mesma porta que o docker-compose.yml publica para o front.
  local port
  port="$(grep -E '^WEB_PORT=' .env | tail -1 | cut -d= -f2 | tr -d '[:space:]' || true)"
  local url="http://127.0.0.1:${port:-8080}/api/health"

  # A API leva alguns segundos para subir (e mais um pouco se estiver esperando o banco).
  for attempt in $(seq 1 30); do
    if health="$(curl --fail --silent --max-time 5 "$url")"; then
      echo "No ar: $health"
      confere_resposta "http://127.0.0.1:${port:-8080}/api/ask"
      docker image prune -f >/dev/null
      return 0
    fi
    sleep 2
  done

  echo "A API não respondeu em $url. Últimas linhas do log:"
  docker compose logs --tail=80
  exit 1
}

# O health só diz que a API subiu. Isto manda uma pergunta do placar (g02, que tem resposta nos documentos) pela
# porta do front, o mesmo caminho do navegador (nginx e depois a API), e confere que a Lina respondeu com
# "kind":"answered". A pergunta conta no limite por IP, mas do IP da própria máquina, e a contagem zera a cada deploy,
# porque a API reinicia.
confere_resposta() {
  local url="$1"
  local code=""
  local body=""
  # Código e corpo separados (como no smoke do docker.yml): sem --fail, o corpo de um 429 ou 500 não se perde.
  local tmp
  tmp="$(mktemp)"
  for attempt in $(seq 1 5); do
    code="$(curl --silent --max-time 10 --output "$tmp" --write-out '%{http_code}' -X POST \
      -H 'Content-Type: application/json' -d '{"question":"Qual o prazo para pedir o resgate?"}' "$url" || true)"
    body="$(head -c 500 "$tmp")"
    if [ "$code" = 200 ] && grep -q '"kind":"answered"' <<<"$body"; then
      echo "A Lina respondeu à pergunta de teste."
      rm -f "$tmp"
      return 0
    fi
    sleep 2
  done
  rm -f "$tmp"

  echo "A API subiu, mas não respondeu à pergunta de teste em $url."
  echo "Última resposta: HTTP ${code:-(sem resposta)} ${body:-(corpo vazio)}"
  echo "Últimas linhas do log:"
  docker compose logs --tail=80
  exit 1
}

main "$@"
