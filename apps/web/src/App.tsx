import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { ChatView } from "./components/ChatView";
import { DeskView } from "./components/DeskView";
import type { EmbedPage } from "./components/EmbedPanel";
import { Splash } from "./components/Splash";
import { Tour } from "./components/Tour";
import { useConversation } from "./hooks/useConversation";
import { useGabarito } from "./hooks/useGabarito";
import { useTour } from "./hooks/useTour";
import { useViewport } from "./hooks/useViewport";
import { useSpeaker } from "./hooks/useVoice";
import { splashMs } from "./lib/layout";
import { loadTourSeen, tourAutoStart } from "./lib/tour";
import { isWidgetMessage, pageParams, widgetMessage } from "./lib/widget";

/**
 * A tela da Lina. A partir de 900 px de largura, a mesa; abaixo disso (celular e iframe), a conversa. As duas usam a
 * mesma conversa, o mesmo placar do gabarito e a mesma voz: virar o celular não perde nada. A abertura toca uma vez,
 * por cima, ao abrir a página, e na primeira visita o tour vem depois dela. Aberta pelo widget (?widget=1), Esc e "Fechar" pedem à página de fora para fechar o chat.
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
  // o tour da primeira visita abre quando a abertura acaba: só fora de um iframe e sem pergunta pronta no link
  const [autoTour] = useState(() => tourAutoStart({ seen: loadTourSeen(), embedded, linkedQuestion: pageParams(window.location.search).question !== null }));
  const tour = useTour({ autoStart: autoTour && !splash });

  // link com a pergunta pronta (?q=...): ela é feita uma vez, ao abrir a página
  const linked = useRef(false);
  const { send } = conversation;
  useEffect(() => {
    if (linked.current) return;
    linked.current = true;
    const { question } = pageParams(window.location.search);
    if (question) send(question);
  }, [send]);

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

  // Chat do widget fechado: a leitura para e o microfone fecha sem enviar nada (`hush` chega ao campo).
  const [hush, setHush] = useState(0);
  const silence = useCallback(() => {
    stopSpeaking();
    setHush((n) => n + 1);
  }, [stopSpeaking]);
  const closeWidget = useCallback(() => {
    silence();
    window.parent.postMessage(widgetMessage("close"), "*");
  }, [silence]);

  useEffect(() => {
    if (!inWidget) return;
    // o widget.js tira o botão redondo da frente (em tela cheia) só depois deste aviso: o "Fechar" já está aqui
    window.parent.postMessage(widgetMessage("ready"), "*");
    const onKey = (event: KeyboardEvent) => {
      // com o placar aberto, o Esc fecha só o placar
      if (event.key === "Escape" && !gabaritoOpen) closeWidget();
    };
    // fechado pela página (botão redondo ou Esc fora do chat); a origem da página é a do site, que não conhecemos
    const onMessage = (event: MessageEvent) => {
      if (event.source === window.parent && isWidgetMessage(event.data, "hidden")) silence();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("message", onMessage);
    };
  }, [inWidget, gabaritoOpen, closeWidget, silence]);

  return (
    <>
      <div className="app" aria-hidden={splash || undefined}>
        {layout === "desk" ? (
          <DeskView conv={conversation} documents={documents} gab={gabarito} speaker={speaker} embed={embed} hush={hush} onTour={tour.start} />
        ) : (
          <ChatView conv={conversation} documents={documents} embedded={embedded} gab={gabarito} speaker={speaker} embed={embed} hush={hush} onClose={inWidget ? closeWidget : undefined} onTour={tour.start} />
        )}
      </div>
      {tour.active && !splash && <Tour layout={layout} onClose={tour.close} />}
      {splash && <Splash duration={splashFor} documents={documents.data} onDone={hideSplash} />}
    </>
  );
}
