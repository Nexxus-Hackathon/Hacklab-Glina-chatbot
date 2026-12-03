#!/bin/bash
# Prepara a máquina da demo uma vez: Docker, Caddy e o usuário deploy, que pode usar o Docker.
#
# Uso, como root numa máquina Ubuntu (ver docs/DEPLOY.md, "Valores da demo"):
#   sudo bash setup.sh
#
# Roda antes de o repositório estar na máquina, então não depende de nenhum outro arquivo daqui: basta copiar este
# arquivo para lá (scp). Pode rodar de novo sem estragar nada: cada passo confere antes se já foi feito.
set -euo pipefail

# Tudo dentro de uma função, no mesmo padrão do deploy.sh: o bash lê a função inteira antes de executar.
main() {
  # Sem perguntas do apt no meio (como o aviso de reiniciar serviços do Ubuntu 22.04).
  export DEBIAN_FRONTEND=noninteractive

  if [ "$(id -u)" -ne 0 ]; then
    echo "Rode como root (sudo bash setup.sh): o script instala pacotes e cria um usuário."
    exit 1
  fi

  # curl baixa o instalador do Docker; git clona o repositório no passo seguinte, como deploy.
  local missing=()
  command -v curl >/dev/null 2>&1 || missing+=(curl)
  command -v git >/dev/null 2>&1 || missing+=(git)
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "Instalando ${missing[*]}..."
    apt-get update
    apt-get install -y ca-certificates "${missing[@]}"
  fi

  # Docker pelo script oficial, que também liga o serviço e cria o grupo docker.
  if command -v docker >/dev/null 2>&1; then
    echo "Docker já instalado: $(docker --version)"
  else
    echo "Instalando o Docker..."
    curl -fsSL https://get.docker.com | sh
  fi

  # Caddy pelo apt da própria máquina. Nem toda versão do Ubuntu tem o pacote: sem ele, o resto continua e o Caddy
  # fica para instalar à mão. Ele só faz falta no passo do HTTPS; a aplicação já responde na porta 8080 sem ele.
  if command -v caddy >/dev/null 2>&1; then
    echo "Caddy já instalado: $(caddy version | head -1)"
  else
    echo "Instalando o Caddy..."
    if ! { apt-get update && apt-get install -y caddy; }; then
      echo
      echo "AVISO: o apt desta máquina não instalou o Caddy. Instale à mão, pelo repositório oficial do Caddy:"
      echo "  https://caddyserver.com/docs/install#debian-ubuntu-raspbian"
      echo "Depois rode este script de novo para conferir. Seguindo com o resto."
      echo
    fi
  fi

  # Usuário só para o deploy, sem senha: entra por chave SSH (ou por "su - deploy" a partir do root).
  if id -u deploy >/dev/null 2>&1; then
    echo "Usuário deploy já existe."
  else
    echo "Criando o usuário deploy..."
    adduser --disabled-password --gecos "" deploy
  fi

  # No grupo docker, o deploy roda "docker compose" sem sudo. Vale a partir do próximo login dele.
  if id -nG deploy | tr ' ' '\n' | grep -qx docker; then
    echo "Usuário deploy já está no grupo docker."
  else
    echo "Pondo o usuário deploy no grupo docker..."
    usermod -aG docker deploy
  fi

  echo
  echo "Máquina pronta. Próximo passo, como deploy (sudo -iu deploy): chave de leitura do GitHub, clone e deploy.sh."
  echo "Ver docs/DEPLOY.md, \"Valores da demo\"."
}

main "$@"
