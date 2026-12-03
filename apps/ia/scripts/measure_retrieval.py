"""Mede a busca no conjunto de desenvolvimento: recall@1, @3, @8 e MRR de BM25, denso e híbrido.

Cada pergunta busca entre os itens vigentes na data dela (o que a API mandaria em `allowedIds`).
Conta como acerto qualquer item esperado (em conflito, qualquer item do assunto divergente) ou
pergunta da FAQ que aponta para ele. Recusas ficam de fora: a API recusa antes de chamar a IA. Sem
resposta nos documentos também: não há item a achar.

Uso (de apps/ia; na primeira vez baixa o modelo de embeddings, ~0,22 GB):

    uv run python scripts/measure_retrieval.py
    uv run python scripts/measure_retrieval.py --json /tmp/busca.json
"""

import argparse
import json
import sys
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from lina_ia.corpus import Corpus, load_corpus
from lina_ia.evaluation import (
    EVAL_SETS,
    EvalCase,
    EvalDev,
    RankingMetrics,
    allowed_ids,
    load_eval_dev,
    ranking_metrics,
)
from lina_ia.retrieval import Embedder, HybridRetriever, SearchMode, load_embedder

MODES: tuple[SearchMode, ...] = ("bm25", "dense", "hybrid")
KS = (1, 3, 8)


@dataclass(frozen=True)
class GroupReport:
    """As métricas de um grupo de perguntas em cada modo."""

    name: str
    modes: dict[str, RankingMetrics]


def measurable(corpus: Corpus, case: EvalCase) -> list[str]:
    """Os itens certos vigentes na data; vazia se a pergunta não serve para medir a busca."""
    if case.expected.action not in ("answer", "conflict"):
        return []
    return case.expected.relevant(allowed_ids(corpus, case))


def unique_cases(cases: Sequence[EvalCase]) -> list[EvalCase]:
    """Uma pergunta por texto e data: o placar e o relatório repetem várias."""
    seen: dict[tuple[str, str], EvalCase] = {}
    for case in cases:
        seen.setdefault((case.question.strip(), case.reference_date), case)
    return list(seen.values())


def measure(
    retriever: HybridRetriever,
    corpus: Corpus,
    evaluation: EvalDev,
    modes: Sequence[SearchMode] = MODES,
) -> list[GroupReport]:
    """Uma linha por conjunto, mais "todas" (com repetidas) e "únicas"."""
    groups: list[tuple[str, list[EvalCase]]] = [
        (name, [c for c in evaluation.cases if c.set == name]) for name in EVAL_SETS
    ]
    groups.append(("todas", list(evaluation.cases)))
    groups.append(("únicas", unique_cases(evaluation.cases)))

    cache: dict[tuple[str, str, str], list[str]] = {}

    def ranked(case: EvalCase, mode: SearchMode) -> list[str]:
        key = (case.question, case.reference_date, mode)
        if key not in cache:
            hits = retriever.search(case.question, allowed_ids(corpus, case), top_k=None, mode=mode)
            cache[key] = [hit.id for hit in hits]
        return cache[key]

    reports: list[GroupReport] = []
    for name, cases in groups:
        pairs = [(case, measurable(corpus, case)) for case in cases]
        pairs = [(case, relevant) for case, relevant in pairs if relevant]
        reports.append(
            GroupReport(
                name=name,
                modes={
                    mode: ranking_metrics(
                        [(ranked(case, mode), relevant) for case, relevant in pairs], KS
                    )
                    for mode in modes
                },
            )
        )
    return reports


def _pct(value: float) -> str:
    return f"{value * 100:.1f}%"


def to_markdown(reports: Sequence[GroupReport], header: str) -> str:
    lines = [
        header,
        "",
        "| Conjunto | Perguntas | Modo | recall@1 | recall@3 | recall@8 | MRR |",
        "|---|---:|---|---:|---:|---:|---:|",
    ]
    for report in reports:
        for mode, metrics in report.modes.items():
            recall = metrics.recall
            hits = metrics.hits
            lines.append(
                f"| {report.name} | {metrics.count} | {mode} | "
                + " | ".join(f"{_pct(recall[k])} ({hits[k]})" for k in KS)
                + f" | {metrics.mrr:.3f} |"
            )
    return "\n".join(lines) + "\n"


def to_json(reports: Sequence[GroupReport]) -> list[dict[str, object]]:
    return [
        {
            "set": report.name,
            "modes": {
                mode: {
                    "count": m.count,
                    "recall": {f"@{k}": m.recall[k] for k in KS},
                    "hits": {f"@{k}": m.hits[k] for k in KS},
                    "mrr": m.mrr,
                }
                for mode, m in report.modes.items()
            },
        }
        for report in reports
    ]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--json", type=Path, help="grava também o resultado em JSON neste arquivo")
    args = parser.parse_args(argv)

    corpus = load_corpus()
    evaluation = load_eval_dev()
    started = time.perf_counter()
    embedder: Embedder | None
    embedder, why = load_embedder()
    if embedder is None:
        print(f"Embeddings indisponíveis ({why}): só BM25 será medido.", file=sys.stderr)
    retriever = HybridRetriever(corpus, embedder)
    load_s = time.perf_counter() - started
    modes: Sequence[SearchMode] = MODES if embedder is not None else ("bm25",)

    started = time.perf_counter()
    reports = measure(retriever, corpus, evaluation, modes)
    elapsed = time.perf_counter() - started
    searches = len({(c.question, c.reference_date) for c in evaluation.cases}) * len(modes)
    header = (
        f"Busca no conjunto de desenvolvimento ({why}; "
        f"carga e vetores dos itens em {load_s:.1f} s; "
        f"{elapsed / max(1, searches) * 1000:.1f} ms por busca)."
    )
    print(to_markdown(reports, header))
    if args.json:
        args.json.write_text(
            json.dumps(to_json(reports), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
