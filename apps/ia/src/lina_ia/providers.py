"""A cadeia de provedores de modelo: Groq, Cloudflare Workers AI e Anthropic, na ordem configurada.

`IA_PROVIDERS` diz a ordem, como "groq:openai/gpt-oss-20b,cloudflare:@cf/openai/gpt-oss-20b". Vazio,
vale Groq e depois Cloudflare, cada um só se as chaves dele existirem. A Anthropic e o Ollama
(modelo aberto rodando numa máquina, em `OLLAMA_BASE_URL`) só entram quando aparecem em
`IA_PROVIDERS`.

Cada provedor tem um orçamento no processo (pedidos por minuto e por dia, tokens por minuto), no
máximo 2 chamadas ao mesmo tempo e o prazo que sobra do pedido. 429, erro 5xx, prazo estourado,
orçamento vazio ou provedor ocupado passam para o próximo, e cada tentativa vai para `meta.tried`.

As chaves só vêm de variável de ambiente e nunca vão para o log: o log leva o nome do provedor, o
status e a classe do erro, nunca a mensagem dele.
"""

import copy
import logging
import os
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from dataclasses import dataclass, field
from typing import Any, Literal

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.runnables import Runnable

from lina_ia.schemas import MAX_ITEMS

logger = logging.getLogger(__name__)

PROVIDERS_ENV = "IA_PROVIDERS"
KNOWN_PROVIDERS = ("groq", "cloudflare", "anthropic", "ollama")
# Provedores aceitos só no comparativo de modelos: os termos não permitem servir aplicação pública.
EVAL_PROVIDERS = ("opencode",)
OPENCODE_DEFAULT_BASE_URL = "https://opencode.ai/inference/go/openai/v1"
# O OpenCode Go pede que o cliente se identifique e mande um id de sessão estável por conversa.
OPENCODE_USER_AGENT = "lina-comparativo/1.0"
DEFAULT_MODELS: dict[str, str] = {
    "groq": "openai/gpt-oss-20b",
    "cloudflare": "@cf/openai/gpt-oss-20b",
    "anthropic": "claude-haiku-5-5",
    "ollama": "qwen3:4b",
}
OLLAMA_URL_ENV = "OLLAMA_BASE_URL"
OLLAMA_DEFAULT_URL = "http://localhost:11434"
# Modelos da Groq com `json_schema` estrito (decodificação restrita ao esquema). Os outros recebem
# `json_object`.
GROQ_STRICT_MODELS = frozenset({"openai/gpt-oss-20b", "openai/gpt-oss-120b"})

MAX_CONCURRENT_CALLS = 2
# Tempo máximo de uma chamada no cliente HTTP: acima do maior prazo que a API manda (5 s). O serviço
# usa sempre estes dois valores; só o comparativo de modelos passa outros a `build_provider`.
CLIENT_TIMEOUT_S = 6.0
MAX_OUTPUT_TOKENS = 1024
# Quanto esperar por uma vaga quando o provedor já tem 2 chamadas em andamento.
BUSY_WAIT_S = 0.25
# Abaixo disso não vale começar uma chamada.
MIN_CALL_S = 0.05

ChainFailure = Literal["timeout", "quota", "all_providers_failed"]


class MissingCredentialsError(RuntimeError):
    """O provedor está na cadeia, mas a chave dele não está no ambiente."""


@dataclass(frozen=True)
class ProviderSpec:
    """Um elo da cadeia: o provedor e o modelo."""

    name: str
    model: str

    @property
    def label(self) -> str:
        return f"{self.name}:{self.model}"


def parse_provider_chain(raw: str, *, evaluation: bool = False) -> list[ProviderSpec]:
    """Lê `IA_PROVIDERS`: elos separados por vírgula, cada um "provedor" ou "provedor:modelo"."""
    allowed = KNOWN_PROVIDERS + EVAL_PROVIDERS if evaluation else KNOWN_PROVIDERS
    specs: list[ProviderSpec] = []
    for entry in raw.split(","):
        entry = entry.strip()
        if not entry:
            continue
        name, _, model = entry.partition(":")
        name = name.strip().lower()
        if name not in allowed:
            if not evaluation and name in EVAL_PROVIDERS:
                raise ValueError(
                    f"provedor {name!r} em {PROVIDERS_ENV} só vale no comparativo de modelos"
                )
            raise ValueError(
                f"provedor desconhecido em {PROVIDERS_ENV}: {name!r} "
                f"(conhecidos: {', '.join(allowed)})"
            )
        chosen = model.strip() or DEFAULT_MODELS.get(name)
        if not chosen:
            raise ValueError(f"provedor {name!r} exige o modelo (use {name}:<modelo>)")
        specs.append(ProviderSpec(name=name, model=chosen))
    return specs


def _has(env: Mapping[str, str], *keys: str) -> bool:
    return all(env.get(key, "").strip() for key in keys)


def provider_chain_from_env(env: Mapping[str, str]) -> list[ProviderSpec]:
    """A cadeia configurada, ou a padrão (Groq e Cloudflare, só os que têm chave)."""
    raw = env.get(PROVIDERS_ENV, "").strip()
    if raw:
        return parse_provider_chain(raw)
    specs: list[ProviderSpec] = []
    if _has(env, "GROQ_API_KEY"):
        specs.append(ProviderSpec("groq", DEFAULT_MODELS["groq"]))
    if _has(env, "CF_ACCOUNT_ID", "CF_API_TOKEN"):
        specs.append(ProviderSpec("cloudflare", DEFAULT_MODELS["cloudflare"]))
    return specs


# --- Orçamento -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class BudgetLimits:
    """Limites por provedor. `None` é sem limite."""

    rpm: int | None = None
    rpd: int | None = None
    tpm: int | None = None


# Padrões conservadores, abaixo dos limites gratuitos conhecidos; cada um muda por
# `IA_BUDGET_<PROVEDOR>`.
DEFAULT_LIMITS: dict[str, BudgetLimits] = {
    "groq": BudgetLimits(rpm=30, rpd=1000, tpm=8000),
    "cloudflare": BudgetLimits(rpm=60, rpd=200, tpm=None),
    "anthropic": BudgetLimits(rpm=50, rpd=None, tpm=50000),
    "opencode": BudgetLimits(),
    "ollama": BudgetLimits(),
}


def parse_limits(raw: str, base: BudgetLimits) -> BudgetLimits:
    """Lê "rpm=30,rpd=1000,tpm=8000"; chave ausente mantém o padrão, 0 desliga o limite."""
    values: dict[str, int | None] = {"rpm": base.rpm, "rpd": base.rpd, "tpm": base.tpm}
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        key, _, value = part.partition("=")
        key = key.strip().lower()
        if key not in values or not value.strip().isdigit():
            raise ValueError(f"limite inválido: {part!r} (use rpm=, rpd= e tpm= com inteiros)")
        number = int(value.strip())
        values[key] = number if number > 0 else None
    return BudgetLimits(rpm=values["rpm"], rpd=values["rpd"], tpm=values["tpm"])


def limits_from_env(name: str, env: Mapping[str, str]) -> BudgetLimits:
    base = DEFAULT_LIMITS.get(name, BudgetLimits())
    raw = env.get(f"IA_BUDGET_{name.upper()}", "").strip()
    return parse_limits(raw, base) if raw else base


@dataclass
class _TokenEntry:
    at: float
    tokens: int


@dataclass
class Reservation:
    """Uma chamada reservada no orçamento; `settle` acerta os tokens com o que o provedor contou."""

    entry: _TokenEntry


class Budget:
    """Janelas deslizantes de 1 minuto e 24 horas, no processo (um worker só no uvicorn)."""

    MINUTE = 60.0
    DAY = 86_400.0

    def __init__(self, limits: BudgetLimits, clock: Callable[[], float] = time.monotonic) -> None:
        self.limits = limits
        self._clock = clock
        self._lock = threading.Lock()
        self._minute: deque[float] = deque()
        self._day: deque[float] = deque()
        self._tokens: deque[_TokenEntry] = deque()

    def _trim(self, now: float) -> None:
        while self._minute and now - self._minute[0] >= self.MINUTE:
            self._minute.popleft()
        while self._day and now - self._day[0] >= self.DAY:
            self._day.popleft()
        while self._tokens and now - self._tokens[0].at >= self.MINUTE:
            self._tokens.popleft()

    def try_reserve(self, estimated_tokens: int) -> Reservation | None:
        """Reserva uma chamada, ou `None` se ela estouraria algum limite."""
        with self._lock:
            now = self._clock()
            self._trim(now)
            limits = self.limits
            if limits.rpm is not None and len(self._minute) >= limits.rpm:
                return None
            if limits.rpd is not None and len(self._day) >= limits.rpd:
                return None
            used = sum(entry.tokens for entry in self._tokens)
            if limits.tpm is not None and used + estimated_tokens > limits.tpm:
                return None
            self._minute.append(now)
            self._day.append(now)
            entry = _TokenEntry(at=now, tokens=estimated_tokens)
            self._tokens.append(entry)
            return Reservation(entry=entry)

    def settle(self, reservation: Reservation, tokens: int) -> None:
        with self._lock:
            reservation.entry.tokens = max(0, tokens)

    def wait_time(self, estimated_tokens: int) -> float:
        """Segundos até caber uma chamada com `estimated_tokens` no orçamento (0 se já cabe)."""
        with self._lock:
            now = self._clock()
            self._trim(now)
            limits = self.limits
            waits = [0.0]
            if limits.rpm is not None and len(self._minute) >= limits.rpm:
                waits.append(self._minute[len(self._minute) - limits.rpm] + self.MINUTE - now)
            if limits.rpd is not None and len(self._day) >= limits.rpd:
                waits.append(self._day[len(self._day) - limits.rpd] + self.DAY - now)
            if limits.tpm is not None:
                excess = sum(e.tokens for e in self._tokens) + estimated_tokens - limits.tpm
                for entry in self._tokens:
                    if excess <= 0:
                        break
                    excess -= entry.tokens
                    waits.append(entry.at + self.MINUTE - now)
            return max(waits)


# --- Provedores ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class OutputFormat:
    """O formato JSON pedido: esquema estrito (todos os campos, nulos permitidos) e simples."""

    name: str
    strict_schema: dict[str, Any]
    plain_schema: dict[str, Any]


Binder = Callable[[BaseChatModel, OutputFormat], Runnable[Any, Any]]


@dataclass(frozen=True)
class TokenUsage:
    input: int = 0
    output: int = 0

    @property
    def total(self) -> int:
        return self.input + self.output

    def __add__(self, other: "TokenUsage") -> "TokenUsage":
        return TokenUsage(self.input + other.input, self.output + other.output)


class Provider:
    """Um elo da cadeia: o modelo, como pedir JSON a ele, o orçamento e as vagas."""

    def __init__(
        self,
        spec: ProviderSpec,
        chat_model: BaseChatModel,
        *,
        budget: Budget | None = None,
        binder: Binder | None = None,
        max_concurrent: int = MAX_CONCURRENT_CALLS,
    ) -> None:
        self.spec = spec
        self.chat_model = chat_model
        self.budget = budget if budget is not None else Budget(BudgetLimits())
        self._binder = binder
        self.slots = threading.BoundedSemaphore(max_concurrent)

    def runnable(self, fmt: OutputFormat) -> Runnable[Any, Any]:
        return self._binder(self.chat_model, fmt) if self._binder else self.chat_model


def _groq(
    spec: ProviderSpec,
    env: Mapping[str, str],
    *,
    client_timeout_s: float = CLIENT_TIMEOUT_S,
    max_output_tokens: int = MAX_OUTPUT_TOKENS,
) -> Provider:
    key = env.get("GROQ_API_KEY", "").strip()
    if not key:
        raise MissingCredentialsError("GROQ_API_KEY")
    from langchain_groq import ChatGroq

    options: dict[str, Any] = {}
    if spec.model.startswith("openai/gpt-oss"):
        # Raciocínio curto: a resposta é um JSON pequeno e o prazo total é de 5 s.
        options["reasoning_effort"] = "low"
    model = ChatGroq(
        model=spec.model,
        api_key=key,
        temperature=0,
        max_retries=0,
        timeout=client_timeout_s,
        max_tokens=max_output_tokens,
        **options,
    )
    strict = spec.model in GROQ_STRICT_MODELS

    def bind(chat: BaseChatModel, fmt: OutputFormat) -> Runnable[Any, Any]:
        if strict:
            return chat.bind(
                response_format={
                    "type": "json_schema",
                    "json_schema": {"name": fmt.name, "strict": True, "schema": fmt.strict_schema},
                }
            )
        return chat.bind(response_format={"type": "json_object"})

    return Provider(spec, model, budget=Budget(limits_from_env("groq", env)), binder=bind)


def _max_tokens_binder(max_output_tokens: int) -> Binder:
    def bind(chat: BaseChatModel, fmt: OutputFormat) -> Runnable[Any, Any]:
        # O JSON é pedido no prompt e validado no código.
        return chat.bind(max_tokens=max_output_tokens)

    return bind


def _cloudflare(
    spec: ProviderSpec,
    env: Mapping[str, str],
    *,
    client_timeout_s: float = CLIENT_TIMEOUT_S,
    max_output_tokens: int = MAX_OUTPUT_TOKENS,
) -> Provider:
    account = env.get("CF_ACCOUNT_ID", "").strip()
    token = env.get("CF_API_TOKEN", "").strip()
    if not account or not token:
        raise MissingCredentialsError("CF_ACCOUNT_ID e CF_API_TOKEN")
    from langchain_openai import ChatOpenAI

    model = ChatOpenAI(
        model=spec.model,
        api_key=token,
        base_url=f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1",
        temperature=0,
        max_retries=0,
        timeout=client_timeout_s,
        use_responses_api=False,
    )

    return Provider(
        spec,
        model,
        budget=Budget(limits_from_env("cloudflare", env)),
        binder=_max_tokens_binder(max_output_tokens),
    )


def _opencode(
    spec: ProviderSpec,
    env: Mapping[str, str],
    *,
    client_timeout_s: float = CLIENT_TIMEOUT_S,
    max_output_tokens: int = MAX_OUTPUT_TOKENS,
) -> Provider:
    key = env.get("OPENCODE_API_KEY", "").strip()
    if not key:
        raise MissingCredentialsError("OPENCODE_API_KEY")
    from langchain_openai import ChatOpenAI

    base_url = env.get("OPENCODE_BASE_URL", "").strip() or OPENCODE_DEFAULT_BASE_URL
    # Sem `temperature`: alguns modelos do OpenCode Go recusam valor diferente do padrão. Sem o
    # cabeçalho de sessão, a API responde 400 (MissingSessionID).
    model = ChatOpenAI(
        model=spec.model,
        api_key=key,
        base_url=base_url,
        max_retries=0,
        timeout=client_timeout_s,
        use_responses_api=False,
        default_headers={
            "User-Agent": OPENCODE_USER_AGENT,
            "x-opencode-session": f"lina-comparativo-{spec.model}",
        },
    )
    return Provider(
        spec,
        model,
        budget=Budget(limits_from_env("opencode", env)),
        binder=_max_tokens_binder(max_output_tokens),
    )


def _anthropic(
    spec: ProviderSpec,
    env: Mapping[str, str],
    *,
    client_timeout_s: float = CLIENT_TIMEOUT_S,
    max_output_tokens: int = MAX_OUTPUT_TOKENS,
) -> Provider:
    key = env.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        raise MissingCredentialsError("ANTHROPIC_API_KEY")
    from langchain_anthropic import ChatAnthropic

    # Sem `temperature`: o Claude Haiku 5.5 recusa valor diferente do padrão.
    model = ChatAnthropic(
        model=spec.model,
        api_key=key,
        max_retries=0,
        timeout=client_timeout_s,
        max_tokens=max_output_tokens,
    )

    def bind(chat: BaseChatModel, fmt: OutputFormat) -> Runnable[Any, Any]:
        return chat.bind(
            output_config={
                "effort": "low",
                "format": {"type": "json_schema", "schema": fmt.plain_schema},
            }
        )

    return Provider(spec, model, budget=Budget(limits_from_env("anthropic", env)), binder=bind)


_OLLAMA_ROLES = {"system": "system", "human": "user", "ai": "assistant"}


class OllamaChat(BaseChatModel):
    """Cliente fino da API nativa do Ollama (`/api/chat`), sem dependência nova.

    O endpoint compatível com OpenAI não aplica o esquema antes do raciocínio dos modelos que pensam
    (o qwen3 gasta os tokens pensando e devolve texto vazio). A API nativa aceita `format` com o
    esquema JSON, restringe a geração a ele e, com `think: false`, responde direto.
    """

    model: str
    base_url: str
    timeout_s: float
    max_tokens: int

    @property
    def _llm_type(self) -> str:
        return "ollama-native"

    def payload(self, messages: list[BaseMessage], schema: object = None) -> dict[str, Any]:
        """O corpo do pedido: temperatura 0, sem raciocínio, teto de saída e o esquema."""
        body: dict[str, Any] = {
            "model": self.model,
            "stream": False,
            "think": False,
            "options": {"temperature": 0, "num_predict": self.max_tokens},
            "messages": [
                {"role": _OLLAMA_ROLES.get(m.type, "user"), "content": extract_text(m.content)}
                for m in messages
            ],
        }
        if schema:
            body["format"] = schema
        return body

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        import httpx

        body = self.payload(messages, kwargs.get("format"))
        response = httpx.post(f"{self.base_url}/api/chat", json=body, timeout=self.timeout_s)
        response.raise_for_status()
        return ollama_result(response.json())


def ollama_result(data: Mapping[str, Any]) -> ChatResult:
    """A resposta do `/api/chat` como mensagem do LangChain, com os tokens de entrada e saída."""
    tokens_in = int(data.get("prompt_eval_count") or 0)
    tokens_out = int(data.get("eval_count") or 0)
    message = data.get("message") or {}
    content = message.get("content", "") if isinstance(message, Mapping) else ""
    return ChatResult(
        generations=[
            ChatGeneration(
                message=AIMessage(
                    content=str(content),
                    usage_metadata={
                        "input_tokens": tokens_in,
                        "output_tokens": tokens_out,
                        "total_tokens": tokens_in + tokens_out,
                    },
                )
            )
        ]
    )


def ollama_schema(fmt: OutputFormat) -> dict[str, Any]:
    """O esquema simples, com o teto de itens do contrato quando o formato tem lista de itens.

    Com o esquema estrito, que exige toda chave, os modelos pequenos preenchem a evidência de número
    que a pergunta não tem com trecho vazio, e a conferência recusa a resposta inteira. O teto de
    itens entra no esquema porque o Ollama restringe a geração a ele.
    """
    schema = copy.deepcopy(fmt.plain_schema)
    items = schema.get("properties", {}).get("items")
    if isinstance(items, dict) and items.get("type") == "array":
        items["maxItems"] = MAX_ITEMS
    return schema


def _ollama(
    spec: ProviderSpec,
    env: Mapping[str, str],
    *,
    client_timeout_s: float = CLIENT_TIMEOUT_S,
    max_output_tokens: int = MAX_OUTPUT_TOKENS,
) -> Provider:
    base_url = env.get(OLLAMA_URL_ENV, "").strip() or OLLAMA_DEFAULT_URL
    model = OllamaChat(
        model=spec.model,
        base_url=base_url.rstrip("/"),
        timeout_s=client_timeout_s,
        max_tokens=max_output_tokens,
    )

    def bind(chat: BaseChatModel, fmt: OutputFormat) -> Runnable[Any, Any]:
        return chat.bind(format=ollama_schema(fmt))

    return Provider(spec, model, budget=Budget(limits_from_env("ollama", env)), binder=bind)


_BUILDERS: dict[str, Callable[..., Provider]] = {
    "groq": _groq,
    "cloudflare": _cloudflare,
    "anthropic": _anthropic,
    "opencode": _opencode,
    "ollama": _ollama,
}


def build_provider(
    spec: ProviderSpec,
    env: Mapping[str, str],
    *,
    client_timeout_s: float = CLIENT_TIMEOUT_S,
    max_output_tokens: int = MAX_OUTPUT_TOKENS,
) -> Provider:
    """O provedor do elo. Prazo do cliente e teto de saída só mudam no comparativo de modelos."""
    return _BUILDERS[spec.name](
        spec, env, client_timeout_s=client_timeout_s, max_output_tokens=max_output_tokens
    )


def providers_from_env(env: Mapping[str, str] | None = None) -> list[Provider]:
    """Os provedores da cadeia configurada. Provedor sem chave fica de fora, com aviso no log."""
    source = os.environ if env is None else env
    providers: list[Provider] = []
    for spec in provider_chain_from_env(source):
        try:
            providers.append(build_provider(spec, source))
        except MissingCredentialsError as exc:
            logger.warning("provedor %s fora da cadeia: falta %s", spec.label, exc)
    return providers


# --- Cadeia --------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Attempt:
    """Uma tentativa num provedor, para `meta.tried`."""

    name: str
    status: str


@dataclass(frozen=True)
class ChainResult:
    """O texto do primeiro provedor que respondeu, ou o motivo de nenhum ter respondido."""

    text: str | None
    provider: Provider | None
    usage: TokenUsage
    latency_ms: float
    tried: list[Attempt] = field(default_factory=list)
    failure: ChainFailure | None = None


def extract_text(content: object) -> str:
    """O texto da resposta. Blocos de raciocínio (sem `text`) ficam de fora."""
    if isinstance(content, str):
        return content
    parts: list[str] = []
    if isinstance(content, list):
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("type", "text") == "text":
                text = block.get("text")
                if isinstance(text, str):
                    parts.append(text)
    return "".join(parts)


def usage_of(message: object) -> TokenUsage:
    usage = getattr(message, "usage_metadata", None)
    if isinstance(usage, dict):
        return TokenUsage(int(usage.get("input_tokens", 0)), int(usage.get("output_tokens", 0)))
    return TokenUsage()


def failed_generation(exc: BaseException) -> str | None:
    """O JSON que o modelo gerou quando a Groq o recusou por não bater com o esquema estrito.

    A Groq devolve 400 `json_validate_failed` quando, por exemplo, o modelo deixa de fora de
    `evidence` os campos sem valor; o texto gerado vem em `failed_generation`. Ele segue para a
    mesma conferência do código que qualquer resposta, que aceita campo ausente e recusa o resto.
    """
    body = getattr(exc, "body", None)
    if not isinstance(body, dict):
        return None
    error = body.get("error", body)
    if not isinstance(error, dict) or error.get("code") != "json_validate_failed":
        return None
    text = error.get("failed_generation")
    return text if isinstance(text, str) and text.strip() else None


def http_status(exc: BaseException) -> int | None:
    """O status HTTP do erro do cliente, quando há um."""
    status = getattr(exc, "status_code", None)
    if status is None:
        status = getattr(getattr(exc, "response", None), "status_code", None)
    return status if isinstance(status, int) else None


def classify_error(exc: BaseException) -> str:
    """Status curto do erro (para `meta.tried` e o log), nunca a mensagem dele."""
    status = http_status(exc)
    name = type(exc).__name__.lower()
    if status == 429 or "ratelimit" in name:
        return "rate_limited"
    if isinstance(status, int) and status >= 500:
        return "server_error"
    if "timeout" in name:
        return "timeout"
    if "connection" in name:
        return "unavailable"
    if isinstance(status, int):
        return f"http_{status}"
    return "error"


def estimate_tokens(messages: Sequence[BaseMessage]) -> int:
    """Estimativa grosseira (3 caracteres por token, mais a saída) para reservar o orçamento."""
    chars = sum(len(str(message.content)) for message in messages)
    return chars // 3 + 400


class ProviderChain:
    """Tenta os provedores em ordem até um responder dentro do prazo."""

    def __init__(self, providers: Sequence[Provider], *, workers: int | None = None) -> None:
        self.providers = list(providers)
        self._executor = ThreadPoolExecutor(
            max_workers=workers or max(4, MAX_CONCURRENT_CALLS * len(self.providers) + 2),
            thread_name_prefix="lina-llm",
        )

    def __bool__(self) -> bool:
        return bool(self.providers)

    def invoke(
        self,
        messages: Sequence[BaseMessage],
        fmt: OutputFormat,
        deadline: float,
        clock: Callable[[], float] = time.monotonic,
    ) -> ChainResult:
        tried: list[Attempt] = []
        started = clock()
        estimate = estimate_tokens(messages)
        for provider in self.providers:
            label = provider.spec.label
            remaining = deadline - clock()
            if remaining <= MIN_CALL_S:
                tried.append(Attempt(label, "timeout"))
                break
            if not provider.slots.acquire(timeout=min(remaining, BUSY_WAIT_S)):
                tried.append(Attempt(label, "busy"))
                continue
            reservation = provider.budget.try_reserve(estimate)
            if reservation is None:
                provider.slots.release()
                tried.append(Attempt(label, "budget"))
                logger.info("provedor %s sem orçamento: próximo da cadeia", label)
                continue
            future = self._submit(provider, fmt, messages)
            remaining = deadline - clock()
            try:
                message = future.result(timeout=max(0.0, remaining))
            except FuturesTimeoutError:
                tried.append(Attempt(label, "timeout"))
                logger.warning("provedor %s estourou o prazo", label)
                continue
            except Exception as exc:
                generated = failed_generation(exc)
                if generated is not None:
                    provider.budget.settle(reservation, estimate)
                    logger.info("provedor %s: JSON fora do esquema estrito; conferência", label)
                    return ChainResult(
                        text=generated,
                        provider=provider,
                        usage=TokenUsage(),
                        latency_ms=(clock() - started) * 1000,
                        tried=tried,
                    )
                status = classify_error(exc)
                tried.append(Attempt(label, status))
                logger.warning("provedor %s falhou: %s (%s)", label, status, type(exc).__name__)
                continue
            usage = usage_of(message)
            provider.budget.settle(reservation, usage.total or estimate)
            return ChainResult(
                text=extract_text(getattr(message, "content", "")),
                provider=provider,
                usage=usage,
                latency_ms=(clock() - started) * 1000,
                tried=tried,
            )
        return ChainResult(
            text=None,
            provider=None,
            usage=TokenUsage(),
            latency_ms=(clock() - started) * 1000,
            tried=tried,
            failure=_failure_of(tried, deadline - clock()),
        )

    def _submit(
        self, provider: Provider, fmt: OutputFormat, messages: Sequence[BaseMessage]
    ) -> "Future[Any]":
        runnable = provider.runnable(fmt)

        def call() -> Any:
            # A vaga só é devolvida quando a chamada termina de verdade, mesmo depois do prazo do
            # pedido: assim "no máximo 2 ao mesmo tempo" vale também para chamadas abandonadas.
            try:
                return runnable.invoke(list(messages))
            finally:
                provider.slots.release()

        try:
            return self._executor.submit(call)
        except BaseException:
            provider.slots.release()
            raise


def _failure_of(tried: Sequence[Attempt], remaining: float) -> ChainFailure:
    statuses = {attempt.status for attempt in tried}
    if statuses and statuses <= {"rate_limited", "budget"}:
        return "quota"
    # Provedor pulado por cota não diz nada sobre o prazo: decide o que aconteceu com os outros.
    rest = statuses - {"rate_limited", "budget"}
    if remaining <= MIN_CALL_S or (rest and rest <= {"timeout", "busy"}):
        return "timeout"
    return "all_providers_failed"
