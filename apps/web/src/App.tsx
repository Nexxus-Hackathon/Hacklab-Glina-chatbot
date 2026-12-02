import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { ChatView } from "./components/ChatView";
import { DeskView } from "./components/DeskView";
import { Splash } from "./components/Splash";
import { useConversation } from "./hooks/useConversation";
import { useGabarito } from "./hooks/useGabarito";
import { useViewport } from "./hooks/useViewport";
import { splashMs } from "./lib/layout";

/**
 * A tela da Lina. A partir de 900 px de largura, a mesa; abaixo disso (celular e iframe), a conversa. As duas usam a
 * mesma conversa e o mesmo placar do gabarito: virar o celular não perde nada. A abertura toca uma vez, por cima,
 * ao abrir a página.
 */
export function App() {
  const { layout, reducedMotion, embedded } = useViewport();
  const [splashFor] = useState(() => splashMs({ embedded, reducedMotion }));
  const [splash, setSplash] = useState(splashFor > 0);
  const hideSplash = useCallback(() => setSplash(false), []);
  const documents = useQuery({ queryKey: ["documents"], queryFn: api.getDocuments });
  const conversation = useConversation();
  const gabarito = useGabarito();

  return (
    <>
      <div className="app" aria-hidden={splash || undefined}>
        {layout === "desk" ? <DeskView conv={conversation} documents={documents} gab={gabarito} /> : <ChatView conv={conversation} documents={documents} embedded={embedded} gab={gabarito} />}
      </div>
      {splash && <Splash duration={splashFor} documents={documents.data} onDone={hideSplash} />}
    </>
  );
}
