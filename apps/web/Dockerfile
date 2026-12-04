# Contexto: raiz do repositório (o front usa o pacote packages/contract).
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY packages/contract packages/contract
COPY apps/web apps/web
# Variáveis VITE_* entram no JavaScript na hora do build: mudou uma delas, é preciso construir a imagem de novo.
ARG VITE_API_MODE=http
ARG VITE_API_URL=/api
# Sem voz (microfone e "Ouvir") por padrão. browser liga a voz do navegador; api, as rotas /api/voice/* (ElevenLabs).
ARG VITE_VOICE_MODE=off
ARG VITE_LINA_MESH=off
ENV VITE_API_MODE=$VITE_API_MODE VITE_API_URL=$VITE_API_URL VITE_VOICE_MODE=$VITE_VOICE_MODE VITE_LINA_MESH=$VITE_LINA_MESH
# O build grava também dist/widget.js, o arquivo que outros sites colam (ver vite.config.ts).
RUN npm run build -w @app/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
