import assert from "node:assert/strict";
import { test } from "node:test";
import { operandValue, parseNumberWords, parseNumeral, parseQuantity, parseQuotaQuestion, quotaCalculation, quotaReply, spanInQuestion } from "@app/contract";
import type { IaOperandName, Quantity } from "@app/contract";

/** Trecho → o que o normalizador lê (ou undefined: não lê, e a resposta da IA é recusada). */
const QUANTITIES: [string, Quantity | undefined][] = [
  // dias, semanas e quinzenas, por extenso e com algarismos
  ["duas semanas", { value: 14, unit: "days" }],
  ["uma semana", { value: 7, unit: "days" }],
  ["três semanas", { value: 21, unit: "days" }],
  ["uma quinzena", { value: 15, unit: "days" }],
  ["quinzena", { value: 15, unit: "days" }],
  ["duas quinzenas", { value: 30, unit: "days" }],
  ["15 dias", { value: 15, unit: "days" }],
  ["vinte dias", { value: 20, unit: "days" }],
  ["trinta e um dias", { value: 31, unit: "days" }],
  ["noventa dias", { value: 90, unit: "days" }],
  ["dezesseis dias", { value: 16, unit: "days" }],
  ["cento e vinte e cinco dias", { value: 125, unit: "days" }],
  ["14 days", { value: 14, unit: "days" }],
  ["a week", { value: 7, unit: "days" }],
  ["two weeks", { value: 14, unit: "days" }],
  ["a fortnight", { value: 14, unit: "days" }],
  ["one hundred and five days", { value: 105, unit: "days" }],
  // mês, ano e hora não viram dias
  ["dois meses", undefined],
  ["um ano", undefined],
  ["48 horas", undefined],
  // dinheiro: formato brasileiro, inglês, por extenso, moeda
  ["US$ 1.980", { value: 1980, unit: "usd" }],
  ["US$10", { value: 10, unit: "usd" }],
  ["$ 10", { value: 10, unit: "usd" }],
  ["US$ 1.980,50", { value: 1980.5, unit: "usd" }],
  ["US$ 1,980.50", { value: 1980.5, unit: "usd" }],
  ["1.980 dólares", { value: 1980, unit: "usd" }],
  ["dez dólares", { value: 10, unit: "usd" }],
  ["mil dólares", { value: 1000, unit: "usd" }],
  ["dois mil e quinhentos dólares", { value: 2500, unit: "usd" }],
  ["R$ 50", { value: 50, unit: "brl" }],
  ["R$ 1.000,00", { value: 1000, unit: "brl" }],
  ["50 reais", { value: 50, unit: "brl" }],
  // porcentagem
  ["1,5%", { value: 1.5, unit: "percent" }],
  ["15%", { value: 15, unit: "percent" }],
  ["quinze por cento", { value: 15, unit: "percent" }],
  // número sem unidade
  ["três", { value: 3, unit: "none" }],
  ["2 mil", { value: 2000, unit: "none" }],
  ["0,125", { value: 0.125, unit: "none" }],
  ["10,00", { value: 10, unit: "none" }],
  // o que não é número
  ["vinte trinta", undefined],
  ["dez cinco", undefined],
  ["12.34.56", undefined],
  ["10 ou 20 dias", undefined],
  ["US$ 10 e R$ 50", undefined],
  ["dias", undefined],
  ["", undefined],
];

test("Normalizador de operandos: números pt-BR e EN, por extenso até 999 e mil, semanas, quinzenas, R$, US$ e %", () => {
  assert.ok(QUANTITIES.length >= 40);
  for (const [span, expected] of QUANTITIES) assert.deepEqual(parseQuantity(span), expected, JSON.stringify(span));
});

test("Normalizador de operandos: algarismos com separador de milhar e decimal", () => {
  const cases: [string, number | undefined][] = [
    ["1980", 1980],
    ["1.980", 1980],
    ["1,980", 1980],
    ["1.980,50", 1980.5],
    ["1,980.50", 1980.5],
    ["10,5", 10.5],
    ["10.5", 10.5],
    ["1,98", 1.98],
    ["0,125", 0.125],
    ["1.000.000", 1000000],
    ["1.980,", undefined],
    ["1..980", undefined],
    ["1,980,5", undefined],
    ["9".repeat(20), undefined],
  ];
  for (const [token, expected] of cases) assert.equal(parseNumeral(token), expected, token);
  assert.equal(parseNumberWords(["novecentos", "e", "noventa", "e", "nove"]), 999);
  assert.equal(parseNumberWords(["mil", "e", "quinhentos"]), 1500);
  assert.equal(parseNumberWords(["cento", "cento"]), undefined);
});

test("Normalizador de operandos: cada operando aceita só a sua unidade", () => {
  const cases: [IaOperandName, string, number | undefined][] = [
    ["days", "duas semanas", 14],
    ["days", "20", undefined],
    ["days", "US$ 20", undefined],
    ["amountUsd", "US$ 1.980", 1980],
    ["amountUsd", "1.980", 1980],
    ["amountUsd", "R$ 1.980", undefined],
    ["amountUsd", "15%", undefined],
    ["amountUsd", "20 dias", undefined],
    ["quotaPrice", "US$ 10", 10],
    ["docsSent", "dois documentos", 2],
    ["docsSent", "3", 3],
    ["docsSent", "1,5", undefined],
  ];
  for (const [name, span, expected] of cases) assert.equal(operandValue(name, span), expected, `${name} ${span}`);
  // o trecho está na pergunta, inteiro: nem pedaço de número maior, nem colado a letra
  const boundaries: [string, string, boolean][] = [
    ["25 dias", "Posso resgatar com 125 dias?", false],
    ["25 dias", "Posso resgatar com 25 dias?", true],
    ["60 dias", "Já tenho 160 dias de aplicação", false],
    ["60 dias", "Já tenho 60 dias de aplicação", true],
    ["US$ 10", "Converto US$ 10.000 e a cota vale US$ 50", false],
    ["US$ 10", "Converto US$ 10,50 em cotas", false],
    ["US$ 10", "a cota vale US$ 10, quantas compro?", true],
    ["US$ 10", "a cota vale US$ 10.", true],
    ["US$ 10", "a cota vale US$ 100", false],
    ["980", "Converto US$ 1.980", false],
    ["dez dias", "faz dez dias", true],
    ["dez dias", "faz dezdez dias", false],
    // aparece duas vezes, uma colada e outra inteira: vale a inteira
    ["60 dias", "160 dias ou 60 dias?", true],
  ];
  for (const [span, question, expected] of boundaries) assert.equal(spanInQuestion(span, question), expected, `${span} em ${question}`);
  // sem contar acento, maiúscula e espaço repetido
  assert.equal(spanInQuestion("Duas  Semanas", "Dá pra tirar meu dinheiro com duas semanas?"), true);
  assert.equal(spanInQuestion("tres semanas", "Já faz três semanas"), true);
  assert.equal(spanInQuestion("45 dias", "Dá pra tirar meu dinheiro com duas semanas?"), false);
  assert.equal(spanInQuestion("  ", "qualquer"), false);
});

test("Conta de cotas: (valor - taxa) / preço da cota, exata (nenhum documento define arredondamento), em centavos", () => {
  assert.deepEqual(quotaCalculation(1980, 10, 10), { expression: "(1980 - 10) / 10", result: 197, unit: "cotas" });
  assert.equal(quotaCalculation(1985, 10, 10)?.result, 197.5);
  assert.equal(quotaCalculation(25, 10, 10)?.result, 1.5);
  assert.equal(quotaCalculation(19.99, 10, 10)?.result, 0.999);
  assert.equal(quotaCalculation(5, 10, 10)?.result, 0, "valor menor que a taxa: nenhuma cota, nunca negativo");
  assert.equal(quotaCalculation(100.5, 10, 0.3)?.result, 9050 / 30);
  // em ponto flutuante, (0.3 - 0) / 0.1 = 2.9999999999999996; em centavos, 30 / 10 = 3
  assert.equal(quotaCalculation(0.3, 0, 0.1)?.result, 3);
  assert.equal(quotaCalculation(1980, 10, 0), undefined);
  assert.equal(quotaCalculation(1980, 10, 0.001), undefined);
  assert.equal(quotaCalculation(-1, 10, 10), undefined);
  assert.equal(quotaCalculation(Number.NaN, 10, 10), undefined);
  assert.equal(quotaCalculation(1e300, 10, 10), undefined);
});

test("Conta de cotas: a frase diz o resultado exato e, quando ele não é inteiro, que os documentos não definem a fração", () => {
  assert.deepEqual(quotaReply({ expression: "(1980 - 10) / 10", result: 197, unit: "cotas" }), { text: "Dá para comprar 197 cotas: (1980 - 10) / 10." });
  assert.deepEqual(quotaReply({ expression: "(20 - 10) / 10", result: 1, unit: "cotas" }), { text: "Dá para comprar 1 cota: (20 - 10) / 10." });
  assert.deepEqual(quotaReply({ expression: "(5 - 10) / 10", result: 0, unit: "cotas" }), { text: "Não sobra saldo para comprar cotas: (5 - 10) / 10." });
  const half = quotaReply({ expression: "(1985 - 10) / 10", result: 197.5, unit: "cotas" });
  assert.equal(half.text, "A conta dá 197,5 cotas: (1985 - 10) / 10.");
  assert.equal(half.note, "O resultado exato é 197,5 cotas. Os documentos não definem arredondamento nem fração de cota; confirme com uma pessoa do atendimento.");
  const third = quotaReply({ expression: "(1000 - 10) / 7", result: 990 / 7, unit: "cotas" });
  assert.equal(third.text, "A conta dá cerca de 141,43 cotas: (1000 - 10) / 7.");
  assert.match(third.note ?? "", /^O resultado é cerca de 141,43 cotas\. Os documentos não definem arredondamento/);
});

test("Conta de cotas: a pergunta traz o valor e o preço da cota em dólar", () => {
  assert.deepEqual(parseQuotaQuestion("Converto US$ 1.980 e a cota vale US$ 10, quantas compro?"), {
    amountUsd: { value: 1980, span: "us$ 1.980" },
    quotaPrice: { value: 10, span: "us$ 10" },
  });
  assert.deepEqual(parseQuotaQuestion("Com US$ 500, quantas cotas de US$ 20 eu compro?")?.quotaPrice.value, 20);
  assert.deepEqual(parseQuotaQuestion("Tenho 300 dólares, e é US$ 25 por cota: quantas?")?.amountUsd.value, 300);
  // sem dizer qual é o preço da cota, com reais ou sem cota: não é a conta fechada
  assert.equal(parseQuotaQuestion("Quantas cotas compro com US$ 1.980 se cada uma vale US$ 10?"), undefined);
  assert.equal(parseQuotaQuestion("Converto R$ 1.000 e a cota vale US$ 10, quantas compro?"), undefined);
  assert.equal(parseQuotaQuestion("Converto US$ 1.980 e pago US$ 10 de tarifa?"), undefined);
});
