import { useCallback, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { exampleGabarito, gabaritoScore, scoreAnswer } from "@app/contract";
import type { Answer, GabaritoCase, GabaritoResult } from "@app/contract";
import { api } from "../api";
import { GABARITO_LIMIT_RETRIES, GABARITO_PARALLEL, chunk, gabaritoStatus, okCount } from "../lib/gabarito";
import { rateLimitWait } from "../lib/limit";

/** O que aconteceu com uma pergunta do gabarito. Sem `result`, ela ainda está na fila. */
export interface GabaritoRow {
  gcase: GabaritoCase;
  result?: GabaritoResult;
  answer?: Answer;
  /** A chamada falhou (API fora do ar, tempo esgotado, limite que não passou): conta como erro. */
  failed?: boolean;
}

type Outcome = Omit<GabaritoRow, "gcase">;

/**
 * O PLACAR DO GABARITO AO VIVO. Manda as 30 perguntas para a Lina pelo mesmo `api.ask` do chat (exemplo ou API),
 * de três em três, e confere cada resposta com `scoreAnswer`. A conferência do trecho literal usa os documentos do
 * contrato, que são os mesmos que a API serve. Fechar ou parar interrompe a rodada.
 * Na API real vale o limite de perguntas por IP: no 429, a pergunta espera o tempo que a API pediu e vai de novo, e o
 * balão da Lina avisa a pausa. Só conta como erro se o limite não passar depois de algumas esperas.
 */
export function useGabarito() {
  const cases = exampleGabarito;
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  // perguntas esperando o limite da API passar, para o balão avisar a pausa
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  // cada rodada tem um número: resposta de uma rodada interrompida não entra no placar
  const round = useRef(0);

  const ask = useCallback(async (gcase: GabaritoCase, id: number): Promise<[string, Outcome]> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const answer = await api.ask({ question: gcase.question });
        return [gcase.id, { answer, result: scoreAnswer(gcase, answer) }];
      } catch (error) {
        const wait = rateLimitWait(error);
        if (wait === null || attempt >= GABARITO_LIMIT_RETRIES || id !== round.current) {
          return [gcase.id, { failed: true, result: { caseId: gcase.id, ok: false, invented: false, got: "abstained" } }];
        }
        setWaiting((all) => new Set(all).add(gcase.id));
        await new Promise((resolve) => setTimeout(resolve, wait));
        setWaiting((all) => {
          const rest = new Set(all);
          rest.delete(gcase.id);
          return rest;
        });
      }
    }
  }, []);

  const run = useMutation({
    mutationFn: async (id: number) => {
      for (const group of chunk(cases, GABARITO_PARALLEL)) {
        const settled = await Promise.all(group.map((gcase) => ask(gcase, id)));
        if (id !== round.current) return;
        setOutcomes((all) => ({ ...all, ...Object.fromEntries(settled) }));
      }
      if (id === round.current) setRunning(false);
    },
  });

  const start = useCallback(() => {
    round.current += 1;
    setOutcomes({});
    setWaiting(new Set());
    setOpen(true);
    setRunning(true);
    run.mutate(round.current);
  }, [run]);

  const stop = useCallback(() => {
    round.current += 1;
    setRunning(false);
  }, []);

  const close = useCallback(() => {
    stop();
    setOpen(false);
  }, [stop]);

  const results = Object.values(outcomes).flatMap((o) => (o.result ? [o.result] : []));
  const score = gabaritoScore(cases, results);
  const done = results.length;
  const total = cases.length;

  return {
    open,
    running,
    /** Rodando, mas esperando o limite de perguntas da API passar. */
    paused: running && waiting.size > 0,
    rows: cases.map((gcase): GabaritoRow => ({ gcase, ...outcomes[gcase.id] })),
    score,
    done,
    total,
    misses: done - okCount(score),
    /** Só vale com o painel aberto: fechado, o placar não muda o humor da Lina. */
    status: open ? gabaritoStatus(running, done, total, score) : null,
    start,
    stop,
    close,
    show: () => setOpen(true),
  };
}

export type Gabarito = ReturnType<typeof useGabarito>;
