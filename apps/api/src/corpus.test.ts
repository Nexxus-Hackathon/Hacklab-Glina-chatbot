import assert from "node:assert/strict";
import { test } from "node:test";
import { DIVERGENCES, GAPS, KIT_ITEMS, exampleDocuments, exampleDocumentTexts as sourceDocuments, gapBasis, gapOf, inForce } from "@app/contract";
import type { SourceClause, SourceDocument } from "@app/contract";

/** Os números de um texto pelo valor: "10,00" e "10" valem o mesmo, e "1" não casa dentro de "10". */
function numbers(text: string): number[] {
  return (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));
}

/** Minúsculas e sem acento, para comparar palavras. */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function findDocument(id: string): SourceDocument {
  const doc = sourceDocuments.find((d) => d.id === id);
  assert.ok(doc, `documento ${id} não existe`);
  return doc;
}

function findClause(documentId: string, section: string): SourceClause {
  const clause = findDocument(documentId).clauses.find((c) => c.section === section);
  assert.ok(clause, `item ${documentId} ${section} não existe`);
  return clause;
}

function assertNumbersIn(source: string, target: string, label: string): void {
  const available = numbers(target);
  for (const n of numbers(source)) assert.ok(available.includes(n), `${label}: o número ${n} não está em "${target}"`);
}

test("Mesa: 5 documentos na ordem, v1 arquivada antes da v2", () => {
  const ids = ["regulamento-v1", "regulamento-v2", "faq-v1", "taxas-v1", "kyc-v1"];
  assert.deepEqual(
    sourceDocuments.map((d) => d.id),
    ids,
  );
  assert.deepEqual(
    exampleDocuments.map((d) => d.id),
    ids,
  );
  const v1 = findDocument("regulamento-v1");
  const v2 = findDocument("regulamento-v2");
  assert.equal(v1.status, "archived");
  assert.equal(v1.validFrom, "2026-01-01");
  assert.equal(v1.validUntil, "2026-09-30");
  assert.equal(v2.validFrom, "2026-10-01");
  assert.equal(v2.replaces, "regulamento-v1");
  // A FAQ só vale com a v2; taxas e KYC valem desde o começo do cenário.
  assert.equal(findDocument("faq-v1").validFrom, "2026-10-01");
  assert.equal(findDocument("taxas-v1").validFrom, "2026-01-01");
  assert.equal(findDocument("kyc-v1").validFrom, "2026-01-01");
  for (const summary of exampleDocuments) assert.equal("clauses" in summary, false);
});

test("Kit: o título de cada item do kit é a primeira palavra-chave, e na FAQ abre o texto", () => {
  assert.equal(Object.keys(KIT_ITEMS).length, 12);
  for (const [ref, title] of Object.entries(KIT_ITEMS)) {
    const [documentId = "", section = ""] = ref.split("#");
    const clause = findClause(documentId, section);
    if (documentId.startsWith("faq-")) assert.ok(clause.text.startsWith(`${title} `), ref);
    else assert.equal(clause.keywords?.[0], title, ref);
  }
  // O documento traz a marca e o título do kit.
  for (const doc of sourceDocuments) assert.match(doc.documentTitle, / — FICTÍCIO$/, doc.id);
});

test("Todo documento tem a marca FICTÍCIO", () => {
  for (const doc of sourceDocuments) assert.match(doc.notice, /FICTÍCIO/, doc.id);
});

test("Itens numerados e únicos", () => {
  for (const doc of sourceDocuments) {
    assert.ok(doc.clauses.length > 0, doc.id);
    const seen = new Set<string>();
    for (const clause of doc.clauses) {
      assert.match(clause.section, /^\d+(\.\d+)?$/, `${doc.id} ${clause.section}`);
      assert.equal(seen.has(clause.section), false, `${doc.id} repete ${clause.section}`);
      seen.add(clause.section);
    }
  }
});

test("Sementes do catálogo", () => {
  assert.match(findClause("regulamento-v2", "7.2").text, /a partir de 30 dias corridos após a aquisição/);
  assert.equal(findClause("regulamento-v2", "7.2").minDays, 30);
  assert.match(findClause("regulamento-v1", "7.2").text, /a partir de 60 dias corridos após a aquisição/);
  assert.equal(findClause("regulamento-v1", "7.2").minDays, 60);
  assert.match(findClause("taxas-v1", "2.1").text, /US\$ 10 por aquisição/);
  const kyc = findClause("kyc-v1", "3.1").text;
  for (const part of ["ficha cadastral", "comprovante de endereço simulado", "declaração de origem dos recursos"]) assert.ok(kyc.includes(part), part);
});

test("Resposta simples não inventa número", () => {
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      const label = `${doc.id} ${clause.section}`;
      if (clause.ref) {
        const official = findClause(clause.ref.documentId, clause.ref.section);
        // O fim "Ver Regulamento v2, item 7.2." é a remissão ao item, não parte da resposta. Os itens do kit são
        // literais e ficam como estão ("No item 7.2 ... a partir de 01/10/2026").
        if (KIT_ITEMS[label.replace(" ", "#")] === undefined) {
          const answer = clause.text.replace(/\s*Ver [^?]*$/, "");
          assertNumbersIn(answer, official.text, label);
        }
        assertNumbersIn(clause.plain, official.text, label);
      } else {
        assertNumbersIn(clause.plain, clause.text, label);
      }
    }
  }
});

test("FAQ: as perguntas do capítulo 4 apontam para item vigente que existe; as do kit sem item oficial são a fonte", () => {
  const faq = findDocument("faq-v1");
  const pointing = faq.clauses.filter((c) => c.ref);
  assert.deepEqual(
    pointing.map((c) => c.section),
    ["4.2", "4.4", "4.5", "4.6", "4.7", "4.8"],
  );
  // 4.1 e 4.3 são do kit e nenhum item oficial diz o mesmo: a citação é a própria FAQ.
  for (const clause of faq.clauses.filter((c) => !c.ref)) assert.ok(KIT_ITEMS[`faq-v1#${clause.section}`], `FAQ ${clause.section}`);
  for (const clause of pointing) {
    assert.ok(clause.ref, `FAQ ${clause.section} sem ref`);
    // A remissão no texto ("Ver Regulamento v2, item 7.2.") bate com o ref.
    assert.ok(clause.text.includes(`item ${clause.ref.section}`) || clause.text.includes(`itens ${clause.ref.section}`), `FAQ ${clause.section}`);
    assert.equal(findDocument(clause.ref.documentId).status, "current", `FAQ ${clause.section}`);
    const official = findClause(clause.ref.documentId, clause.ref.section);
    assert.equal(clause.plain, official.plain, `FAQ ${clause.section}`);
  }
});

test("Mudança marcada bate com a versão antiga", () => {
  let changed = 0;
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      if (!clause.change) continue;
      changed++;
      const label = `${doc.id} ${clause.section}`;
      assert.ok(doc.replaces, `${label}: documento sem replaces`);
      const old = findClause(doc.replaces, clause.section);
      const [previous] = numbers(clause.change.previous);
      assert.ok(previous !== undefined, `${label}: rótulo sem número`);
      assert.ok(numbers(old.text).includes(previous), `${label}: ${previous} não está em "${old.text}"`);
      if (clause.change.previousDays !== undefined) assert.equal(clause.change.previousDays, previous, label);
    }
  }
  assert.ok(changed > 0);
});

test("Perguntas sem resposta continuam sem resposta: imposto e tributo só aparecem no item que declara a lacuna", () => {
  const forbidden = ["cripto", "bitcoin", "corretagem", "seguro", "cartao", "ouvidoria", "idade", "liquidez"];
  const declared: Record<string, string[]> = {
    imposto: GAPS.find((gap) => gap.id === "incomeTax")?.basis.map((b) => b.ref) ?? [],
    tribut: GAPS.find((gap) => gap.id === "incomeTax")?.basis.map((b) => b.ref) ?? [],
    cambio: GAPS.find((gap) => gap.id === "exchangeRate")?.basis.map((b) => b.ref) ?? [],
    liquidacao: GAPS.find((gap) => gap.id === "settlement")?.basis.map((b) => b.ref) ?? [],
  };
  // Começo de palavra: "idade" não casa dentro de "identidade".
  const has = (text: string, word: string): boolean => new RegExp(`(^|[^a-z])${word}`).test(normalize(text));
  for (const doc of sourceDocuments) {
    for (const text of [doc.documentTitle, doc.notice]) {
      for (const word of [...forbidden, ...Object.keys(declared)]) assert.equal(has(text, word), false, `${doc.id}: "${word}" em "${text}"`);
    }
    for (const clause of doc.clauses) {
      const ref = `${doc.id}#${clause.section}`;
      // A pergunta da FAQ repete o resumo do item oficial: vale o item para o qual ela aponta.
      const official = clause.ref ? `${clause.ref.documentId}#${clause.ref.section}` : ref;
      for (const [text, owner, isKeyword] of [
        [clause.text, ref, false],
        [clause.plain, official, false],
        ...(clause.keywords ?? []).map((k): [string, string, boolean] => [k, ref, true]),
      ] as [string, string, boolean][]) {
        for (const word of forbidden) {
          if (word === "seguro" && isKeyword && (ref === "regulamento-v1#6.1" || ref === "regulamento-v2#6.1")) continue;
          assert.equal(has(text, word), false, `${ref}: "${word}" em "${text}"`);
        }
        for (const [word, refs] of Object.entries(declared)) {
          if (has(text, word)) assert.ok(refs.includes(owner), `${ref}: "${word}" fora do item que declara a lacuna`);
        }
      }
    }
  }
});

test("Lacunas: todo basis existe, e o escolhido numa data é de documento vigente nela, ou nenhum antes de 2026", () => {
  const dates = ["2025-12-31", "2026-01-01", "2026-09-15", "2026-09-30", "2026-10-01", "2026-10-28", "2026-12-02"];
  for (const gap of GAPS) {
    assert.ok(gap.basis.length > 0, gap.id);
    for (const { ref, note } of gap.basis) {
      const [documentId = "", section = ""] = ref.split("#");
      findClause(documentId, section);
      assert.ok(note.includes(section), `${gap.id}: a nota de ${ref} nomeia o item`);
    }
    for (const date of dates) {
      const chosen = gapBasis(gap, (ref) => inForce(findDocument(ref.split("#")[0] ?? ""), date, sourceDocuments));
      if (date < "2026-01-01") {
        assert.equal(chosen, undefined, `${gap.id} em ${date}`);
        continue;
      }
      assert.ok(chosen, `${gap.id} em ${date}`);
      assert.ok(inForce(findDocument(chosen.ref.split("#")[0] ?? ""), date, sourceDocuments), `${gap.id} em ${date}: ${chosen.ref}`);
    }
  }
  // Antes de 01/10/2026 nem a FAQ nem a v2 valem: o basis é da v1 ou das taxas.
  const before = (id: string) => gapBasis(GAPS.find((gap) => gap.id === id)!, (ref) => inForce(findDocument(ref.split("#")[0] ?? ""), "2026-09-15", sourceDocuments))?.ref;
  assert.equal(before("settlement"), "regulamento-v1#7.2");
  assert.equal(before("incomeTax"), "taxas-v1#2.1");
  assert.equal(before("eligibility"), "regulamento-v1#8.2");
});

test("Lacunas: gatilhos de imposto, liquidação, idade e custo do resgate pegam o que devem e deixam passar o resto", () => {
  const cases: [string, string | undefined][] = [
    // Imposto de renda (positivos e negativos)
    ["Preciso declarar no IR?", "incomeTax"],
    ["Como declaro isso no IR?", "incomeTax"],
    ["Como declarar o IR no resgate?", "incomeTax"],
    ["Quanto vou pagar de imposto de renda?", "incomeTax"],
    ["Quanto pago de IR?", "incomeTax"],
    ["Preciso mandar a declaração de origem dos recursos?", undefined],
    ["Quero ir ao atendimento", undefined],
    ["A declaração de origem dos recursos pode ir sem assinatura?", undefined],
    ["Posso ir ao atendimento e declarar meus documentos?", undefined],
    // Liquidação (positivos: g03, g31, g32, H34 e frases do desenho; negativos dos achados)
    ["Quando o dinheiro do resgate cai no meu banco?", "settlement"],
    ["Onde cai o dinheiro do resgate?", "settlement"],
    ["Em que conta o dinheiro do resgate cai?", "settlement"],
    ["Em que conta recebo o resgate?", "settlement"],
    ["Posso pedir o resgate e receber por TED?", "settlement"],
    ["Posso receber meu resgate por Pix?", "settlement"],
    ["Se eu encerrar a conta, quando recebo o dinheiro?", "settlement"],
    ["Depois de pedir resgate, recebo o dinheiro em quantas horas?", "settlement"],
    ["Quantos dias para o resgate ser pago?", "settlement"],
    ["Meu pedido de resgate já foi pago?", "settlement"],
    ["Transferir para outro banco tem custo?", undefined],
    ["Posso pedir resgate e encerrar a conta?", undefined],
    ["Posso resgatar com 20 dias de conta?", undefined],
    ["O saldo pode cair?", undefined],
    ["Tokenização garante que meu saldo nunca cairá?", undefined],
    ["Se o saldo cai, perco dinheiro?", undefined],
    ["Meu dinheiro pode cair?", undefined],
    ["Onde recebo o extrato?", undefined],
    ["Onde recebo o motivo do cadastro recusado?", undefined],
    ["Como o dinheiro entra na plataforma?", undefined],
    ["Em quantos dias úteis o cadastro é analisado depois do pedido?", undefined],
    // Idade e quem pode participar (positivos: Q12, frases do desenho e quem pode participar; negativos dos achados)
    ["Meu filho pode ser cotista?", "eligibility"],
    ["Quem pode ser cotista?", "eligibility"],
    ["Qual a idade mínima para participar?", "eligibility"],
    ["Menor de 18 pode investir?", "eligibility"],
    ["Quem pode participar?", "eligibility"],
    ["Quem pode participar da Estrutura?", "eligibility"],
    ["Qual o menor prazo para pedir resgate?", undefined],
    ["Sou cotista, posso pedir resgate com 20 dias?", undefined],
    ["Quem pode investir no meu nome?", undefined],
    ["Qual a idade máxima do comprovante de endereço?", undefined],
    ["Quantos dias de idade pode ter o comprovante de endereço?", undefined],
    ["Tenho uma aplicação com 20 dias de idade, posso resgatar?", undefined],
    ["Minha aplicação tem 20 dias de idade, posso resgatar?", undefined],
    ["Qual a idade mínima da aplicação para resgatar?", undefined],
    ["Quanto tempo de idade a aplicação precisa ter?", undefined],
    // Custo do resgate (positivos: g05, multa, penalidade; negativos: FGC, extrato, taxa fixa/adm, pretérito, pergunta mista com prazo/data)
    ["Tem taxa para resgatar?", "redemptionCost"],
    ["Quanto pago para sacar em reais?", "redemptionCost"],
    ["Quanto custa sacar?", "redemptionCost"],
    ["Tem multa para resgatar?", "redemptionCost"],
    ["Há penalidade no resgate?", "redemptionCost"],
    ["Qual a taxa fixa de uma aquisição?", undefined],
    ["O FGC cobre perdas no resgate?", undefined],
    ["Quanto custa retirar o extrato impresso?", undefined],
    ["A taxa fixa vale para cada aquisição ou só uma vez? Posso resgatar depois?", undefined],
    ["Se eu resgatar, pago a taxa fixa de US$ 10 de novo?", undefined],
    ["A taxa de administração é cobrada no resgate?", undefined],
    ["Qual o prazo para resgatar e quanto custa?", undefined],
    ["Apliquei em 15/02/2026, posso resgatar hoje e pago alguma taxa?", undefined],
    ["Já paguei a taxa fixa, posso pedir o resgate depois de 30 dias?", undefined],
    ["Paguei a taxa de US$ 10 na aquisição; posso resgatar com 30 dias?", undefined],
    ["A taxa fixa de US$ 10 é cobrada no resgate ou na aquisição?", undefined],
    ["Apliquei em 01/11/2026, quando posso pedir o resgate? Quanto custa a aquisição?", undefined],
    // Câmbio e spread
    ["Qual o câmbio usado?", "exchangeRate"],
    ["A taxa é em reais ou dólares?", undefined],
  ];
  for (const [question, id] of cases) assert.equal(gapOf(question)?.id, id, question);
});

test("Divergências: cada item listado existe e aponta para os outros itens do mesmo assunto", () => {
  // O conflito deliberado: a aplicação mínima, uma entrada por versão do regulamento.
  assert.deepEqual(
    DIVERGENCES.map((d) => d.items),
    [
      ["regulamento-v1#5.3", "regulamento-v1#10.3"],
      ["regulamento-v2#5.3", "regulamento-v2#10.3"],
    ],
  );
  for (const { topic, items } of DIVERGENCES) {
    assert.ok(items.length >= 2, topic);
    const texts = new Set<string>();
    for (const ref of items) {
      const [documentId = "", section = ""] = ref.split("#");
      const clause = findClause(documentId, section);
      assert.deepEqual(clause.divergent, { topic, with: items.filter((other) => other !== ref) }, ref);
      texts.add(clause.text);
    }
    // Dizem coisas diferentes: não é o mesmo texto repetido.
    assert.ok(texts.size >= 2, topic);
  }
  const marked = sourceDocuments.flatMap((d) => d.clauses.filter((c) => c.divergent).map((c) => `${d.id}#${c.section}`));
  assert.deepEqual(new Set(marked), new Set(DIVERGENCES.flatMap((d) => d.items)));
});

test("Divergências: a pergunta da FAQ que aponta para um lado é divergente também", () => {
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      if (!clause.ref) continue;
      const official = findClause(clause.ref.documentId, clause.ref.section);
      assert.equal(Boolean(clause.divergent), Boolean(official.divergent), `${doc.id} ${clause.section}`);
    }
  }
});

test("seeAlso aponta para item que existe e não é divergente", () => {
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      for (const ref of clause.seeAlso ?? []) {
        const [documentId = "", section = ""] = ref.split("#");
        const target = findClause(documentId, section);
        assert.equal(target.divergent, undefined, `${doc.id} ${clause.section} → ${ref}`);
        assert.notEqual(ref, `${doc.id}#${clause.section}`);
      }
    }
  }
});
