/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `http` = busca na API · qualquer outro valor = exemplo dentro do navegador. */
  readonly VITE_API_MODE?: string;
  /** Endereço da API vista pelo navegador. Padrão: /api. */
  readonly VITE_API_URL?: string;
  /** De onde vem a voz: `browser` (padrão, a do navegador), `api` (rotas /api/voice/*) ou `off`. */
  readonly VITE_VOICE_MODE?: string;
  /** `on` desenha a Lina da mesa em malha (WebGL); qualquer outro valor, em camadas rígidas. */
  readonly VITE_LINA_MESH?: string;
}
