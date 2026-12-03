"""Texto em português: normalização para a busca e conferência de trechos da pergunta.

As regras de `normalize`, `squash` e `span_in_question` são as mesmas do contrato em TypeScript
(`packages/contract/src/engine/text.ts` e `engine/operands.ts`): um trecho que a API aceita, este
serviço também aceita.
"""

import re
import unicodedata
from collections.abc import Callable

from bm25s.stopwords import STOPWORDS_PORTUGUESE

_COMBINING_RE = re.compile("[̀-ͯ]")
_TOKEN_RE = re.compile(r"[a-z0-9]+")
_SPACES_RE = re.compile(r"\s+")
_WORD_CHAR_RE = re.compile(r"[a-z0-9]")


def normalize(text: str) -> str:
    """Minúsculas e sem acento, como o `normalize` do contrato (NFD e sem as marcas combinantes)."""
    return _COMBINING_RE.sub("", unicodedata.normalize("NFD", text)).lower()


STOPWORDS: frozenset[str] = frozenset(normalize(word) for word in STOPWORDS_PORTUGUESE)


def tokenize(text: str, stem: Callable[[str], str] | None = None) -> list[str]:
    """Palavras normalizadas, sem stopwords; com `stem`, cada palavra vira o radical."""
    words = [word for word in _TOKEN_RE.findall(normalize(text)) if word not in STOPWORDS]
    return [stem(word) for word in words] if stem is not None else words


def squash(text: str) -> str:
    """O trecho como a conferência compara: sem acento, minúsculo, espaços juntados."""
    return _SPACES_RE.sub(" ", normalize(text)).strip()


def _is_word_char(char: str | None) -> bool:
    return char is not None and bool(_WORD_CHAR_RE.fullmatch(char))


def _is_digit(char: str | None) -> bool:
    return char is not None and char.isascii() and char.isdigit()


def _at(text: str, index: int) -> str | None:
    return text[index] if 0 <= index < len(text) else None


def span_in_question(span: str, question: str) -> bool:
    """O trecho está na pergunta, palavra por palavra e inteiro.

    Não conta acento, maiúscula nem espaço repetido. Colado ao trecho não pode haver letra ou
    algarismo, nem ponto ou vírgula de número ("25 dias" não está em "125 dias", e "US$ 10" não
    está em "US$ 10.000").
    """
    needle = squash(span)
    haystack = squash(question)
    if not needle:
        return False
    at = haystack.find(needle)
    while at >= 0:
        before = _at(haystack, at - 1)
        after = _at(haystack, at + len(needle))
        number_before = (
            before in (".", ",") and _is_digit(_at(haystack, at - 2)) and _is_digit(needle[0])
        )
        number_after = (
            after in (".", ",")
            and _is_digit(_at(haystack, at + len(needle) + 1))
            and _is_digit(needle[-1])
        )
        glued = (_is_word_char(before) and _is_word_char(needle[0])) or (
            _is_word_char(after) and _is_word_char(needle[-1])
        )
        if not glued and not number_before and not number_after:
            return True
        at = haystack.find(needle, at + 1)
    return False
