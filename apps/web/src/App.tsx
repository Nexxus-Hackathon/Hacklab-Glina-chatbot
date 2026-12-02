import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { ChatView } from "./components/ChatView";
import { DeskView } from "./components/DeskView";
import type { EmbedPage } from "./components/EmbedPanel";
import { Splash } from "./components/Splash";
import { useConversation } from "./hooks/useConversation";
import { useGabarito } from "./hooks/useGabarito";
import { useViewport } from "./hooks/useViewport";
import { useSpeaker } from "./hooks/useVoice";
import { splashMs } from "./lib/layout";
import { WIDGET_CLOSE_MESSAGE, pageParams } from "./lib/widget";

/**
 * A tela da Lina. A partir de 900 px de largura, a mesa; abaixo disso (celular e iframe), a conversa. As duas usam a
 * mesma conversa, o mesmo placar do gabarito e a mesma voz: virar o celular não perde nada. A abertura toca uma vez,
 * por cima, ao abrir a página. Aberta pelo widget (?widget=1), Esc e "Fechar" pedem à página de fora para fechar o chat.
 */
export function App() {
  const { layout, reducedMotion, embedded } = useViewport();
  const [splashFor] = useState(() => splashMs({ embedded, reducedMotion }));
  const [splash, setSplash] = useState(splashFor > 0);
  const hideSplash = useCallback(() => setSplash(false), []);
  const documents = useQuery({ queryKey: ["documents"], queryFn: api.getDocuments });
  const conversation = useConversation();
  const gabarito = useGabarito();
  const speaker = useSpeaker();
  const [inWidget] = useState(() => embedded && pageParams(window.location.search).widget);

  // "Colocar no seu site" e o placar abrem no mesmo lugar: abrir um fecha o outro
  const [embedOpen, setEmbedOpen] = useState(false);
  const { open: gabaritoOpen, close: closeGabarito } = gabarito;
  const showEmbed = useCallback(() => {
    closeGabarito();
    setEmbedOpen(true);
  }, [closeGabarito]);
  const closeEmbed = useCallback(() => setEmbedOpen(false), []);
  useEffect(() => {
    if (gabaritoOpen) setEmbedOpen(false);
  }, [gabaritoOpen]);
  // dentro de um iframe, no site de outra pessoa, não há o que colocar
  const embed: EmbedPage | null = embedded ? null : { open: embedOpen, show: showEmbed, close: closeEmbed };

  // conversa recomeçada: a leitura em voz alta da resposta que sumiu para
  const { stop: stopSpeaking } = speaker;
  useEffect(() => {
    if (!conversation.turns.length) stopSpeaking();
  }, [conversation.turns.length, stopSpeaking]);

  const closeWidget = useCallback(() => {
    stopSpeaking();
    window.parent.postMessage({ type: WIDGET_CLOSE_MESSAGE }, "*");
  }, [stopSpeaking]);
  useEffect(() => {
    if (!inWidget) return;
    const onKey = (event: KeyboardEvent) => {
      // com o placar aberto, o Esc fecha só o placar
      if (event.key === "Escape" && !gabaritoOpen) closeWidget();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inWidget, gabaritoOpen, closeWidget]);

  return (
    <>
      <div className="app" aria-hidden={splash || undefined}>
        {layout === "desk" ? (
          <DeskView conv={conversation} documents={documents} gab={gabarito} speaker={speaker} embed={embed} />
        ) : (
          <ChatView conv={conversation} documents={documents} embedded={embedded} gab={gabarito} speaker={speaker} embed={embed} onClose={inWidget ? closeWidget : undefined} />
        )}
      </div>
      {splash && <Splash duration={splashFor} documents={documents.data} onDone={hideSplash} />}
    </>
  );
}
