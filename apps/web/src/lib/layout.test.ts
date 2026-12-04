import { describe, expect, it } from "vitest";
import { DESK_FIT_MIN, DESK_MIN_WIDTH, arrived, deskFit, deskLinaSize, layoutFor, pageAt, splashMs, wheelRest, wheelStep } from "./layout";

describe("layout e abertura", () => {
  it("Web: a mesa, a partir de 900 px de largura", () => {
    expect(DESK_MIN_WIDTH).toBe(900);
    expect(layoutFor(900)).toBe("desk");
    expect(layoutFor(1280)).toBe("desk");
  });

  it("Celular e iframe: a conversa, abaixo de 900 px", () => {
    expect(layoutFor(899)).toBe("chat");
    expect(layoutFor(390)).toBe("chat");
    expect(layoutFor(400)).toBe("chat");
  });

  it("Abertura ao abrir a página: dura até 2,5 s", () => {
    expect(splashMs({ embedded: false, reducedMotion: false })).toBe(2500);
  });

  it("Abertura curta no iframe: no máximo 1,2 s", () => {
    expect(splashMs({ embedded: true, reducedMotion: false })).toBeLessThanOrEqual(1200);
  });

  it("Sem movimento: não há abertura", () => {
    expect(splashMs({ embedded: false, reducedMotion: true })).toBe(0);
    expect(splashMs({ embedded: true, reducedMotion: true })).toBe(0);
  });

  it("Janela baixa: a Lina da mesa encolhe para caber na altura que sobra, entre 72 e 150 px", () => {
    expect(deskLinaSize(400)).toBe(150);
    expect(deskLinaSize(222)).toBe(150);
    expect(deskLinaSize(148)).toBe(100);
    expect(deskLinaSize(60)).toBe(72);
    expect(deskLinaSize(-30)).toBe(72);
  });

  it("Mesa baixa: a resposta encolhe para caber, até 72%, e não mexe quando já cabe", () => {
    // o conteúdo cabe em toda escala até `limit`
    const upTo = (limit: number) => (scale: number) => scale <= limit;
    expect(deskFit(upTo(1))).toBe(1);
    expect(deskFit(upTo(0.9))).toBeGreaterThan(0.87);
    expect(deskFit(upTo(0.9))).toBeLessThanOrEqual(0.9);
    expect(deskFit(upTo(0.8))).toBeLessThanOrEqual(0.8);
    expect(deskFit(upTo(0.8))).toBeGreaterThan(0.77);
    expect(deskFit(upTo(0.5))).toBe(DESK_FIT_MIN);
    // mede poucas vezes: cada medida refaz o desenho da mesa
    let measures = 0;
    deskFit((scale) => (measures++, scale <= 0.85));
    expect(measures).toBeLessThanOrEqual(7);
  });


  it("Rolagem: está na mesa a resposta que cobre o meio dela", () => {
    const desk = { top: 100, bottom: 700 };
    expect(pageAt([{ top: -500, bottom: 100 }, { top: 100, bottom: 700 }, { top: 700, bottom: 1300 }], desk)).toBe(1);
    expect(pageAt([{ top: -150, bottom: 450 }, { top: 450, bottom: 1050 }], desk)).toBe(0);
    expect(pageAt([{ top: -350, bottom: 250 }, { top: 250, bottom: 850 }], desk)).toBe(1);
  });

  it("Rolagem: resposta mais alta que a mesa continua sendo a da mesa enquanto cobre o meio", () => {
    const desk = { top: 100, bottom: 700 };
    expect(pageAt([{ top: -300, bottom: 900 }, { top: 900, bottom: 1500 }], desk)).toBe(0);
  });

  it("Rolagem: sem resposta cobrindo o meio da mesa, nenhuma está nela", () => {
    expect(pageAt([], { top: 100, bottom: 700 })).toBe(-1);
    expect(pageAt([{ top: 900, bottom: 1500 }], { top: 100, bottom: 700 })).toBe(-1);
  });

  it("Roda do mouse na rolagem: um giro para baixo passa para a próxima resposta, e para cima, para a anterior", () => {
    const desk = { top: 100, bottom: 700 };
    const page = { top: 100, bottom: 700 };
    expect(wheelStep({ x: 0, y: 100 }, page, desk)).toBe(1);
    expect(wheelStep({ x: 0, y: -100 }, page, desk)).toBe(-1);
  });

  it("Roda do mouse na rolagem: toque leve não passa de resposta", () => {
    const desk = { top: 100, bottom: 700 };
    expect(wheelStep({ x: 0, y: 3 }, { top: 100, bottom: 700 }, desk)).toBe(0);
    expect(wheelStep({ x: 0, y: -3 }, { top: 100, bottom: 700 }, desk)).toBe(0);
  });

  it("Roda do mouse na rolagem: giro de lado fica com o navegador", () => {
    expect(wheelStep({ x: 80, y: 10 }, { top: 100, bottom: 700 }, { top: 100, bottom: 700 })).toBeNull();
  });

  it("Roda do mouse na rolagem: resposta mais alta que a mesa rola por dentro até a borda, e só então passa", () => {
    const desk = { top: 100, bottom: 700 };
    const atTop = { top: 100, bottom: 1000 };
    expect(wheelStep({ x: 0, y: 100 }, atTop, desk)).toBeNull();
    expect(wheelStep({ x: 0, y: -100 }, atTop, desk)).toBe(-1);
    const atBottom = { top: -200, bottom: 700 };
    expect(wheelStep({ x: 0, y: 100 }, atBottom, desk)).toBe(1);
    expect(wheelStep({ x: 0, y: -100 }, atBottom, desk)).toBeNull();
  });

  it("Roda do mouse na rolagem: depois de passar uma resposta, a roda descansa", () => {
    expect(wheelRest(0, 1000, true)).toBe(1650);
  });

  it("Roda do mouse na rolagem: o embalo que continua chegando estica o descanso, e o que chega cedo não encurta", () => {
    expect(wheelRest(1650, 1600, false)).toBe(1720);
    expect(wheelRest(1650, 1200, false)).toBe(1650);
  });

  it("Rolagem: a mesa indo sozinha até uma resposta só troca de resposta quando chega nela", () => {
    const heading = { id: "t3", until: 2500 };
    expect(arrived("t2", heading, 1200)).toBe(false);
    expect(arrived("t3", heading, 1200)).toBe(true);
  });

  it("Rolagem: a mesa que não chegou no prazo fica com a resposta que estiver à vista", () => {
    expect(arrived("t2", { id: "t3", until: 2500 }, 2500)).toBe(true);
  });

  it("Rolagem: rolando pela mão de quem usa, a resposta à vista vale na hora", () => {
    expect(arrived("t2", null, 1200)).toBe(true);
    expect(arrived(undefined, null, 1200)).toBe(true);
  });
});
