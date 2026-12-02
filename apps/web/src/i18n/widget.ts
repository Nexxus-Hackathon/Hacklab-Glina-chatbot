import type { Lang } from "@app/contract";

/**
 * Textos do botão redondo do widget.js, que roda no site de outra pessoa. Ficam fora de pt.ts e en.ts para o
 * widget.js não carregar os textos da tela inteira.
 */
export const widgetTexts: Record<Lang, { open: string; close: string; dialog: string; frame: string }> = {
  pt: {
    open: "Abrir o chat da Lina",
    close: "Fechar o chat da Lina",
    dialog: "Chat da Lina",
    frame: "Lina: dúvidas sobre regulamento, taxas e KYC",
  },
  en: {
    open: "Open Lina's chat",
    close: "Close Lina's chat",
    dialog: "Lina's chat",
    frame: "Lina: questions about rules, fees and KYC",
  },
};
