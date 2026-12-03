import { describe, expect, it } from "vitest";
import { exampleItems } from "@app/contract";
import { countOpen, formatAsked, formatDate, formatDateTime, formatDayMonth, versionNumber } from "./format";
import { initialLang } from "./lang";

describe("formatDateTime", () => {
  it("escreve a data no idioma da tela, em UTC", () => {
    expect(formatDateTime("2026-03-05T14:30:00.000Z", "pt")).toMatch(/^05\/03\/2026.*14:30$/);
    expect(formatDateTime("2026-03-05T14:30:00.000Z", "en")).toMatch(/^3\/5\/26.*2:30/);
  });

  it("data inválida vira texto vazio em vez de Invalid Date", () => {
    expect(formatDateTime("ontem", "pt")).toBe("");
  });
});

describe("formatDayMonth e versionNumber", () => {
  it("Regra que mudou: a data aparece como dia e mês no idioma da tela", () => {
    expect(formatDayMonth("2026-02-28", "pt")).toBe("28/02");
    expect(formatDayMonth("2026-03-01", "pt")).toBe("01/03");
    expect(formatDayMonth("2026-03-01", "en")).toBe("03/01");
  });

  it("data torta vira texto vazio", () => {
    expect(formatDayMonth("01/03/2026", "pt")).toBe("");
    expect(formatDayMonth("2026-13-45", "pt")).toBe("");
  });

  it("Linha do tempo: a data completa aparece no idioma da tela", () => {
    expect(formatDate("2026-04-16", "pt")).toBe("16/04/2026");
    expect(formatDate("2026-04-16", "en")).toBe("04/16/2026");
    expect(formatDate("16/04/2026", "pt")).toBe("");
  });

  it("a versão aparece só com o número", () => {
    expect(versionNumber("v2")).toBe("2");
    expect(versionNumber("V10")).toBe("10");
  });
});

describe("countOpen", () => {
  it("conta os itens em aberto", () => {
    expect(countOpen(exampleItems)).toEqual({ open: 2, total: 3 });
    expect(countOpen([])).toEqual({ open: 0, total: 0 });
  });
});

describe("initialLang", () => {
  it("a escolha guardada vence o idioma do navegador", () => {
    expect(initialLang("en", "pt-BR")).toBe("en");
  });

  it("sem escolha, português só para navegador em português", () => {
    expect(initialLang(null, "pt-PT")).toBe("pt");
    expect(initialLang(null, "es-AR")).toBe("en");
    expect(initialLang("xx", undefined)).toBe("en");
  });
});

describe("formatAsked", () => {
  it("escreve dia, mês e hora de quando a pergunta foi feita, no idioma da tela", () => {
    expect(formatAsked("2026-12-03T23:41:00.000Z", "pt", "UTC")).toMatch(/^03\/12.*23:41$/);
    expect(formatAsked("2026-12-03T23:41:00.000Z", "en", "UTC")).toMatch(/^12\/03.*11:41/);
    expect(formatAsked("2026-12-03T23:41:00.000Z", "pt", "America/Sao_Paulo")).toMatch(/^03\/12.*20:41$/);
  });

  it("data inválida vira texto vazio", () => {
    expect(formatAsked("ontem", "pt")).toBe("");
  });
});
