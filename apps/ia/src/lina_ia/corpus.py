"""O corpus dos documentos, que a API grava em `data/corpus.json` (`npm run corpus:export`).

Leva todas as versões, com vigência, e cada item com o texto literal e as palavras-chave. Não leva o
resumo simples que a API mostra: este serviço nunca escreve resposta.
"""

import json
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

CORPUS_PATH_ENV = "IA_CORPUS_PATH"

_ITEM_ID = r"^[a-z0-9-]+#[0-9]+(\.[0-9]+)*$"
_DATE = r"^\d{4}-\d{2}-\d{2}$"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=False)


class CorpusItemFile(_Strict):
    """Um item como está no arquivo."""

    id: str = Field(pattern=_ITEM_ID)
    document: str = Field(min_length=1)
    version: str = Field(min_length=1)
    section: str = Field(pattern=r"^[0-9]+(\.[0-9]+)*$")
    text: str = Field(min_length=1)
    keywords: list[str]


class CorpusDocumentFile(_Strict):
    """Um documento (uma versão) como está no arquivo."""

    id: str = Field(pattern=r"^[a-z0-9-]+$")
    title: str = Field(min_length=1)
    document_title: str = Field(alias="documentTitle", min_length=1)
    version: str = Field(min_length=1)
    status: Literal["current", "archived"]
    valid_from: str = Field(alias="validFrom", pattern=_DATE)
    valid_until: str | None = Field(default=None, alias="validUntil", pattern=_DATE)
    replaces: str | None = None
    items: list[CorpusItemFile]


class CorpusFile(_Strict):
    """O arquivo inteiro."""

    base_version: str = Field(alias="baseVersion", pattern=r"^[0-9a-f]{64}$")
    documents: list[CorpusDocumentFile] = Field(min_length=1)


@dataclass(frozen=True)
class CorpusItem:
    """Um item: o que a busca indexa e o que o prompt mostra ao modelo."""

    id: str
    document: str
    version: str
    section: str
    text: str
    keywords: tuple[str, ...]


@dataclass(frozen=True)
class CorpusDocument:
    """Uma versão de um documento, com a vigência."""

    id: str
    title: str
    version: str
    status: str
    valid_from: str
    valid_until: str | None
    replaces: str | None
    items: tuple[CorpusItem, ...]

    def covers(self, date: str) -> bool:
        """A data está dentro da vigência escrita (`validUntil` é o último dia em que vale)."""
        return self.valid_from <= date and (self.valid_until is None or date <= self.valid_until)


@dataclass(frozen=True)
class Corpus:
    """Os documentos na ordem da base."""

    base_version: str
    documents: tuple[CorpusDocument, ...]
    _by_id: dict[str, CorpusItem] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "_by_id", {item.id: item for item in self.items})

    @property
    def items(self) -> list[CorpusItem]:
        return [item for doc in self.documents for item in doc.items]

    def item(self, item_id: str) -> CorpusItem | None:
        return self._by_id.get(item_id)

    def in_force(self, doc: CorpusDocument, date: str) -> bool:
        """Mesma regra da API: vale na data e nenhuma versão que o substitui também vale nela."""
        return doc.covers(date) and not any(
            other.replaces == doc.id and other.covers(date) for other in self.documents
        )

    def in_force_ids(self, date: str) -> list[str]:
        """Os ids dos itens vigentes na data: o que a API mandaria em `allowedIds`."""
        return [item.id for doc in self.documents if self.in_force(doc, date) for item in doc.items]


def parse_corpus(data: object) -> Corpus:
    """Valida o JSON do corpus e monta o `Corpus`."""
    parsed = CorpusFile.model_validate(data)
    ids = [item.id for doc in parsed.documents for item in doc.items]
    if len(set(ids)) != len(ids):
        raise ValueError("corpus com id de item repetido")
    for doc in parsed.documents:
        for item in doc.items:
            if not item.id.startswith(f"{doc.id}#"):
                raise ValueError(f"item {item.id} fora do documento {doc.id}")
    return Corpus(
        base_version=parsed.base_version,
        documents=tuple(
            CorpusDocument(
                id=doc.id,
                title=doc.document_title,
                version=doc.version,
                status=doc.status,
                valid_from=doc.valid_from,
                valid_until=doc.valid_until,
                replaces=doc.replaces,
                items=tuple(
                    CorpusItem(
                        id=item.id,
                        document=item.document,
                        version=item.version,
                        section=item.section,
                        text=item.text,
                        keywords=tuple(item.keywords),
                    )
                    for item in doc.items
                ),
            )
            for doc in parsed.documents
        ),
    )


def default_data_dir() -> Path:
    """`apps/ia/data` no repositório (instalação editável); na imagem Docker, `IA_CORPUS_PATH`."""
    return Path(__file__).resolve().parents[2] / "data"


def corpus_path(env: Mapping[str, str] | None = None) -> Path:
    source = os.environ if env is None else env
    configured = source.get(CORPUS_PATH_ENV, "").strip()
    return Path(configured) if configured else default_data_dir() / "corpus.json"


def load_corpus(path: Path | None = None) -> Corpus:
    target = path if path is not None else corpus_path()
    return parse_corpus(json.loads(target.read_text(encoding="utf-8")))
