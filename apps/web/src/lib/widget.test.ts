import { describe, expect, it } from "vitest";
import { LINK_QUESTION_MAX, isWidgetMessage, pageParams, previewPage, widgetCss, widgetFrameUrl, widgetLang, widgetMessage, widgetOptions, widgetSnippet } from "./widget";

describe("widget pronto para colar", () => {
  it("Página 'Colocar no seu site': o código de uma linha traz o endereço de onde a Lina está", () => {
    expect(widgetSnippet("https://lina.exemplo.com/")).toBe('<script src="https://lina.exemplo.com/widget.js" defer></script>');
    expect(widgetSnippet("http://localhost:5173/")).toBe('<script src="http://localhost:5173/widget.js" defer></script>');
    expect(widgetSnippet("https://exemplo.com/lina/")).toBe('<script src="https://exemplo.com/lina/widget.js" defer></script>');
  });

  it("Página 'Colocar no seu site': a prévia é uma página qualquer com o mesmo código colado", () => {
    const snippet = widgetSnippet("https://lina.exemplo.com/");
    const page = previewPage(snippet, "pt", { site: "Corretora <Exemplo>", title: "Invista", text: "Texto & mais", button: "Abrir conta" });
    expect(page).toContain(`${snippet}\n</body>`);
    expect(page).toContain('<html lang="pt-BR">');
    expect(page).toContain("Corretora &lt;Exemplo&gt;");
    expect(page).toContain("Texto &amp; mais");
    expect(previewPage(snippet, "en", { site: "", title: "", text: "", button: "" })).toContain('<html lang="en">');
  });

  it("O widget: abre o chat da mesma Lina, ao lado do widget.js, em modo widget", () => {
    expect(widgetFrameUrl("https://lina.exemplo.com/widget.js", null)).toBe("https://lina.exemplo.com/?widget=1");
    expect(widgetFrameUrl("https://exemplo.com/lina/widget.js?v=2", null)).toBe("https://exemplo.com/lina/?widget=1");
  });

  it("O widget: janela de 400 × 640 no canto, e tela cheia abaixo de 480 px", () => {
    const css = widgetCss("right");
    expect(css).toContain("width: 400px; height: 640px;");
    expect(css).toContain("right: 20px;");
    expect(css).toContain("@media (max-width: 479px)");
    // em tela cheia, o botão redondo só some depois que o chat carregou com o próprio "Fechar"
    expect(css).toContain('.launcher--ready[aria-expanded="true"] { display: none; }');
    expect(css).not.toMatch(/^\s*\.launcher\[aria-expanded="true"\] \{ display: none; \}/m);
  });

  it("O widget: Esc ou 'Fechar' dentro do chat pedem à página para fechar", () => {
    expect(isWidgetMessage(widgetMessage("close"), "close")).toBe(true);
    expect(isWidgetMessage({ type: "outra-coisa" }, "close")).toBe(false);
    expect(isWidgetMessage(widgetMessage("ready"), "close")).toBe(false);
    expect(isWidgetMessage("lina:close", "close")).toBe(false);
    expect(isWidgetMessage(null, "close")).toBe(false);
    expect(pageParams("?widget=1")).toEqual({ widget: true, lang: null, question: null });
    expect(pageParams("")).toEqual({ widget: false, lang: null, question: null });
  });

  it("Link com a pergunta pronta: ?q= traz a pergunta, sem espaços nas pontas e com tamanho máximo", () => {
    expect(pageParams("?q=Posso%20pedir%20o%20resgate%20com%2020%20dias%3F").question).toBe("Posso pedir o resgate com 20 dias?");
    expect(pageParams("?q=%20%20").question).toBeNull();
    expect(pageParams(`?q=${"a".repeat(LINK_QUESTION_MAX + 50)}`).question).toHaveLength(LINK_QUESTION_MAX);
  });

  it("O widget: fechado pela página, o chat recebe o recado para calar a leitura e o microfone", () => {
    expect(isWidgetMessage(widgetMessage("hidden"), "hidden")).toBe(true);
    expect(isWidgetMessage(widgetMessage("hidden"), "close")).toBe(false);
    expect(isWidgetMessage(widgetMessage("ready"), "ready")).toBe(true);
  });

  it("Opções no código: data-position=\"left\" põe no canto esquerdo", () => {
    expect(widgetOptions({ position: "left" }).position).toBe("left");
    expect(widgetOptions({ position: " LEFT " }).position).toBe("left");
    expect(widgetOptions({}).position).toBe("right");
    expect(widgetOptions({ position: "top" }).position).toBe("right");
    expect(widgetCss("left")).toContain("left: 20px;");
    expect(widgetCss("left")).not.toContain("right: 20px;");
  });

  it("Opções no código: data-lang=\"en\" abre em inglês", () => {
    expect(widgetOptions({ lang: "en" }).lang).toBe("en");
    expect(widgetOptions({ lang: "en-US" }).lang).toBe("en");
    expect(widgetOptions({ lang: "pt-BR" }).lang).toBe("pt");
    expect(widgetOptions({ lang: "es" }).lang).toBeNull();
    expect(widgetFrameUrl("https://lina.exemplo.com/widget.js", "en")).toBe("https://lina.exemplo.com/?widget=1&lang=en");
    expect(pageParams("?widget=1&lang=en")).toEqual({ widget: true, lang: "en", question: null });
    // o botão redondo segue o mesmo idioma; sem data-lang, o da página e depois o do navegador
    expect(widgetLang("en", "pt-BR", "pt-BR")).toBe("en");
    expect(widgetLang(null, "pt-BR", "en-US")).toBe("pt");
    expect(widgetLang(null, "", "pt-PT")).toBe("pt");
    expect(widgetLang(null, undefined, "de-DE")).toBe("en");
  });

  it("Isolado: o CSS do widget zera o que viria da página e só vale dentro dele", () => {
    const css = widgetCss("right");
    expect(css.trim().startsWith(":host { all: initial; }")).toBe(true);
    // só seletores das próprias peças, nada que alcance a página
    // (a animação do piscar também fica presa ao Shadow DOM)
    const selectors = css.replace(/@media[^{]+\{/g, "").replace(/^@keyframes.*$/gm, "").match(/^[^{}\n]+(?=\{)/gm) ?? [];
    for (const selector of selectors) expect(selector.trim()).toMatch(/^(:host|\.launcher|\.panel)/);
  });
});
