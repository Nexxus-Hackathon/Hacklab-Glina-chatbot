import { describe, expect, it } from "vitest";
import { WIDGET_CLOSE_MESSAGE, isCloseMessage, pageParams, previewPage, widgetCss, widgetFrameUrl, widgetLang, widgetOptions, widgetSnippet } from "./widget";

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
  });

  it("O widget: Esc ou 'Fechar' dentro do chat pedem à página para fechar", () => {
    expect(isCloseMessage({ type: WIDGET_CLOSE_MESSAGE })).toBe(true);
    expect(isCloseMessage({ type: "outra-coisa" })).toBe(false);
    expect(isCloseMessage(WIDGET_CLOSE_MESSAGE)).toBe(false);
    expect(isCloseMessage(null)).toBe(false);
    expect(pageParams("?widget=1")).toEqual({ widget: true, lang: null });
    expect(pageParams("")).toEqual({ widget: false, lang: null });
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
    expect(pageParams("?widget=1&lang=en")).toEqual({ widget: true, lang: "en" });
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
