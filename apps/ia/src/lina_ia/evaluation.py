"""O conjunto de desenvolvimento (`data/eval-dev.json`) e as métricas dos scripts de medição.

O arquivo sai da API (`npm run corpus:export -w @app/api`): as perguntas do gabarito com o que se
espera da IA em cada uma. O conjunto reservado nunca está aqui.
"""

import json
import math
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from lina_ia.corpus import Corpus, default_data_dir
from lina_ia.schemas import Action, Verdict

EvalSet = Literal["placar", "relatorio", "variantes", "polaridade", "heldout"]
EVAL_SETS: tuple[EvalSet, ...] = ("placar", "relatorio", "variantes", "polaridade", "heldout")

_ITEM_ID = r"^[a-z0-9-]+#[0-9]+(\.[0-9]+)*$"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class EvalExpectation(_Strict):
    """O que se espera da IA numa pergunta."""

    kind: Literal["answered", "abstained", "refused"]
    action: Action | None = None
    items: list[str]
    equivalent: list[str]
    verdict: Verdict | None = None
    topic: str | None = None
    closed: bool = False

    def relevant(self, allowed: Sequence[str]) -> list[str]:
        """Os itens que contam como acerto entre os vigentes na data."""
        pool = set(allowed)
        return [item for item in dict.fromkeys([*self.items, *self.equivalent]) if item in pool]


class EvalCase(_Strict):
    """Uma pergunta do conjunto de desenvolvimento."""

    id: str = Field(min_length=1)
    set: EvalSet
    question: str = Field(min_length=1)
    reference_date: str = Field(alias="referenceDate", pattern=r"^\d{4}-\d{2}-\d{2}$")
    expected: EvalExpectation


class EvalDev(_Strict):
    """O arquivo inteiro."""

    base_version: str = Field(alias="baseVersion", pattern=r"^[0-9a-f]{64}$")
    cases: list[EvalCase] = Field(min_length=1)


def eval_dev_path() -> Path:
    return default_data_dir() / "eval-dev.json"


def load_eval_dev(path: Path | None = None) -> EvalDev:
    target = path if path is not None else eval_dev_path()
    return EvalDev.model_validate(json.loads(target.read_text(encoding="utf-8")))


def allowed_ids(corpus: Corpus, case: EvalCase) -> list[str]:
    """Os ids que a API mandaria à IA para esta pergunta: os vigentes na data de referência."""
    return corpus.in_force_ids(case.reference_date)


@dataclass(frozen=True)
class RankingMetrics:
    """recall@k (pelo menos um item certo entre os k primeiros) e MRR, sobre `count` perguntas."""

    count: int
    recall: dict[int, float]
    hits: dict[int, int]
    mrr: float


def reciprocal_rank(ranked: Sequence[str], relevant: Sequence[str]) -> float:
    targets = set(relevant)
    for position, item in enumerate(ranked, start=1):
        if item in targets:
            return 1.0 / position
    return 0.0


def ranking_metrics(
    rankings: Sequence[tuple[Sequence[str], Sequence[str]]], ks: Sequence[int] = (1, 3, 8)
) -> RankingMetrics:
    """Métricas de uma lista de pares (lista ordenada da busca, itens certos)."""
    count = len(rankings)
    hits = {k: 0 for k in ks}
    rr_total = 0.0
    for ranked, relevant in rankings:
        targets = set(relevant)
        for k in ks:
            if targets.intersection(ranked[:k]):
                hits[k] += 1
        rr_total += reciprocal_rank(ranked, relevant)
    recall = {k: (hits[k] / count if count else 0.0) for k in ks}
    return RankingMetrics(
        count=count, recall=recall, hits=hits, mrr=rr_total / count if count else 0.0
    )


def percentile(values: Sequence[float], fraction: float) -> float:
    """Percentil pelo método do posto mais próximo (p50 = mediana superior), 0 sem valores."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(1, math.ceil(fraction * len(ordered)))
    return float(ordered[rank - 1])
