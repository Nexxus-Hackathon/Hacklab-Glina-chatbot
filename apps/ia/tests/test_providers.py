"""Cadeia de provedores: configuração, orçamento, vagas, prazo e passagem adiante. Sem rede."""

import json
import logging
import threading
import time

import pytest
from langchain_core.messages import HumanMessage
from tests.helpers import (
    BlockingChatModel,
    FailingChatModel,
    FakeApiError,
    RecordingFakeChatModel,
    SchemaRejectedChatModel,
    SlowFakeChatModel,
    ai,
    provider,
    scripted,
)

from lina_ia.graph import drop_nulls
from lina_ia.prompt import UNDERSTANDING_FORMAT
from lina_ia.providers import (
    CLIENT_TIMEOUT_S,
    DEFAULT_LIMITS,
    EVAL_PROVIDERS,
    MAX_OUTPUT_TOKENS,
    OPENCODE_DEFAULT_BASE_URL,
    OPENCODE_USER_AGENT,
    Budget,
    BudgetLimits,
    MissingCredentialsError,
    ProviderChain,
    ProviderSpec,
    build_provider,
    classify_error,
    failed_generation,
    http_status,
    limits_from_env,
    parse_limits,
    parse_provider_chain,
    provider_chain_from_env,
    providers_from_env,
)
from lina_ia.schemas import LlmUnderstanding

MESSAGES = [HumanMessage(content="pergunta")]
OK = {"action": "not_covered", "items": [], "verdict": "info"}


def _deadline(seconds: float = 2.0) -> float:
    return time.monotonic() + seconds


def test_ia_providers_le_a_cadeia_na_ordem() -> None:
    """IA_PROVIDERS vira a cadeia na ordem; provedor sem modelo usa o padrão."""
    specs = parse_provider_chain(
        "groq:openai/gpt-oss-20b, cloudflare:@cf/openai/gpt-oss-20b ,anthropic:claude-haiku-5-5"
    )
    assert [s.label for s in specs] == [
        "groq:openai/gpt-oss-20b",
        "cloudflare:@cf/openai/gpt-oss-20b",
        "anthropic:claude-haiku-5-5",
    ]
    assert parse_provider_chain("groq")[0] == ProviderSpec("groq", "openai/gpt-oss-20b")
    with pytest.raises(ValueError, match="desconhecido"):
        parse_provider_chain("gemini:qualquer")


def test_cadeia_padrao_groq_e_cloudflare_so_com_chave_e_anthropic_so_quando_pedida() -> None:
    """Sem IA_PROVIDERS: Groq e Cloudflare, só com as chaves; Anthropic nunca entra sozinha."""
    assert provider_chain_from_env({}) == []
    env = {"GROQ_API_KEY": "g", "CF_ACCOUNT_ID": "a", "CF_API_TOKEN": "t", "ANTHROPIC_API_KEY": "k"}
    assert [s.name for s in provider_chain_from_env(env)] == ["groq", "cloudflare"]
    assert [s.name for s in provider_chain_from_env({"CF_ACCOUNT_ID": "a"})] == []
    named = provider_chain_from_env({**env, "IA_PROVIDERS": "anthropic"})
    assert named == [ProviderSpec("anthropic", "claude-haiku-5-5")]


def test_provedor_sem_chave_fica_fora_com_aviso(caplog: pytest.LogCaptureFixture) -> None:
    """Provedor pedido sem a chave dele fica fora da cadeia, com aviso no log."""
    with caplog.at_level(logging.WARNING):
        providers = providers_from_env({"IA_PROVIDERS": "groq,anthropic", "GROQ_API_KEY": "gsk-x"})
    assert [p.spec.name for p in providers] == ["groq"]
    assert "ANTHROPIC_API_KEY" in caplog.text
    with pytest.raises(MissingCredentialsError):
        build_provider(ProviderSpec("cloudflare", "@cf/openai/gpt-oss-20b"), {})


def test_opencode_so_vale_no_comparativo_e_exige_modelo() -> None:
    """opencode é recusado no serviço, aceito com evaluation=True e nunca entra na cadeia padrão."""
    assert EVAL_PROVIDERS == ("opencode",)
    with pytest.raises(ValueError, match="comparativo"):
        parse_provider_chain("opencode:kimi-k3")
    with pytest.raises(ValueError, match="comparativo"):
        provider_chain_from_env({"IA_PROVIDERS": "opencode:kimi-k3", "OPENCODE_API_KEY": "oc-k"})
    assert parse_provider_chain("opencode:kimi-k3", evaluation=True) == [
        ProviderSpec("opencode", "kimi-k3")
    ]
    with pytest.raises(ValueError, match="modelo"):
        parse_provider_chain("opencode", evaluation=True)
    with pytest.raises(ValueError, match="modelo"):
        parse_provider_chain("opencode:", evaluation=True)
    assert provider_chain_from_env({"OPENCODE_API_KEY": "oc-k"}) == []
    assert providers_from_env({"OPENCODE_API_KEY": "oc-k"}) == []


def test_cliente_opencode_usa_base_url_padrao_ou_configurada_sem_temperature() -> None:
    """OpenCode Go: exige chave, aceita OPENCODE_BASE_URL, sem temperature e sem retries."""
    spec = ProviderSpec("opencode", "kimi-k3")
    with pytest.raises(MissingCredentialsError, match="OPENCODE_API_KEY"):
        build_provider(spec, {})

    default_provider = build_provider(spec, {"OPENCODE_API_KEY": "oc-teste"})
    assert default_provider.chat_model.max_retries == 0
    assert default_provider.chat_model.request_timeout == CLIENT_TIMEOUT_S
    assert default_provider.chat_model.use_responses_api is False
    assert default_provider.chat_model.temperature is None
    assert str(default_provider.chat_model.openai_api_base) == OPENCODE_DEFAULT_BASE_URL
    assert default_provider.budget.limits == BudgetLimits()
    bound = default_provider.runnable(UNDERSTANDING_FORMAT)
    assert bound.kwargs["max_tokens"] == MAX_OUTPUT_TOKENS
    assert "response_format" not in bound.kwargs

    custom_provider = build_provider(
        spec,
        {"OPENCODE_API_KEY": "oc-teste", "OPENCODE_BASE_URL": "https://exemplo.local/v1"},
    )
    assert str(custom_provider.chat_model.openai_api_base) == "https://exemplo.local/v1"


def test_cliente_opencode_se_identifica_e_manda_sessao_estavel_por_modelo() -> None:
    """OpenCode Go: user agent próprio e x-opencode-session fixo por modelo (sem ele, HTTP 400)."""
    env = {"OPENCODE_API_KEY": "oc-teste"}
    kimi = build_provider(ProviderSpec("opencode", "kimi-k3"), env)
    assert OPENCODE_USER_AGENT == "lina-comparativo/1.0"
    assert kimi.chat_model.default_headers == {
        "User-Agent": "lina-comparativo/1.0",
        "x-opencode-session": "lina-comparativo-kimi-k3",
    }
    again = build_provider(ProviderSpec("opencode", "kimi-k3"), env)
    assert again.chat_model.default_headers == kimi.chat_model.default_headers
    other = build_provider(ProviderSpec("opencode", "deepseek-v4.1-flash"), env)
    assert other.chat_model.default_headers["x-opencode-session"] == (
        "lina-comparativo-deepseek-v4.1-flash"
    )
    # Os outros provedores não levam esses cabeçalhos.
    cloudflare = build_provider(
        ProviderSpec("cloudflare", "@cf/openai/gpt-oss-20b"),
        {"CF_ACCOUNT_ID": "conta123", "CF_API_TOKEN": "cf-teste"},
    )
    assert not cloudflare.chat_model.default_headers


ALL_KEYS = {
    "GROQ_API_KEY": "gsk-teste",
    "CF_ACCOUNT_ID": "conta123",
    "CF_API_TOKEN": "cf-teste",
    "ANTHROPIC_API_KEY": "sk-ant-teste",
    "OPENCODE_API_KEY": "oc-teste",
}
ALL_SPECS = [
    ProviderSpec("groq", "openai/gpt-oss-20b"),
    ProviderSpec("cloudflare", "@cf/openai/gpt-oss-20b"),
    ProviderSpec("anthropic", "claude-haiku-5-5"),
    ProviderSpec("opencode", "kimi-k3"),
]


def _timeout_and_max_tokens(built: object) -> tuple[float, int]:
    chat = built.chat_model  # type: ignore[attr-defined]
    timeout = getattr(chat, "request_timeout", None) or chat.default_request_timeout
    max_tokens = getattr(chat, "max_tokens", None)
    if max_tokens is None:
        max_tokens = built.runnable(UNDERSTANDING_FORMAT).kwargs["max_tokens"]  # type: ignore[attr-defined]
    return timeout, max_tokens


def test_padroes_do_servico_continuam_6_s_e_1024_tokens_e_so_o_comparativo_muda() -> None:
    """Sem opções, todo provedor usa 6 s e 1024 tokens; o comparativo pode passar outros valores."""
    assert (CLIENT_TIMEOUT_S, MAX_OUTPUT_TOKENS) == (6.0, 1024)
    for spec in ALL_SPECS:
        assert _timeout_and_max_tokens(build_provider(spec, ALL_KEYS)) == (6.0, 1024), spec
        larger = build_provider(spec, ALL_KEYS, client_timeout_s=60.0, max_output_tokens=8192)
        assert _timeout_and_max_tokens(larger) == (60.0, 8192), spec
    # Construir com valores maiores não muda o padrão de quem vem depois (o serviço).
    for spec in ALL_SPECS:
        assert _timeout_and_max_tokens(build_provider(spec, ALL_KEYS)) == (6.0, 1024), spec


def test_clientes_sem_retentativa_com_prazo_e_json_pedido_do_jeito_de_cada_provedor() -> None:
    """Cada cliente: max_retries = 0, prazo no cliente e o formato JSON de cada provedor."""
    env = {
        "GROQ_API_KEY": "gsk-teste",
        "CF_ACCOUNT_ID": "conta123",
        "CF_API_TOKEN": "cf-teste",
        "ANTHROPIC_API_KEY": "sk-ant-teste",
    }
    groq = build_provider(ProviderSpec("groq", "openai/gpt-oss-20b"), env)
    assert groq.chat_model.max_retries == 0
    assert groq.chat_model.temperature < 0.01  # a langchain-groq troca 0 por 1e-8
    assert groq.chat_model.request_timeout == 6.0
    bound = groq.runnable(UNDERSTANDING_FORMAT)
    response_format = bound.kwargs["response_format"]
    assert response_format["type"] == "json_schema"
    assert response_format["json_schema"]["strict"] is True
    other = build_provider(ProviderSpec("groq", "qwen/qwen3-32b"), env)
    assert other.runnable(UNDERSTANDING_FORMAT).kwargs["response_format"] == {"type": "json_object"}

    cloudflare = build_provider(ProviderSpec("cloudflare", "@cf/openai/gpt-oss-20b"), env)
    assert cloudflare.chat_model.max_retries == 0
    assert cloudflare.chat_model.use_responses_api is False
    assert "accounts/conta123/ai/v1" in str(cloudflare.chat_model.openai_api_base)
    assert "response_format" not in cloudflare.runnable(UNDERSTANDING_FORMAT).kwargs

    anthropic = build_provider(ProviderSpec("anthropic", "claude-haiku-5-5"), env)
    assert anthropic.chat_model.max_retries == 0
    assert anthropic.chat_model.temperature is None
    config = anthropic.runnable(UNDERSTANDING_FORMAT).kwargs["output_config"]
    assert config["format"]["type"] == "json_schema"
    assert config["effort"] == "low"


def test_orcamento_por_minuto_por_dia_e_tokens() -> None:
    """O orçamento recusa acima de RPM, RPD e TPM, e a janela de um minuto desliza."""
    now = [0.0]
    budget = Budget(BudgetLimits(rpm=2, rpd=3, tpm=1000), clock=lambda: now[0])
    assert budget.try_reserve(100) is not None
    assert budget.try_reserve(100) is not None
    assert budget.try_reserve(100) is None  # 3ª no mesmo minuto
    now[0] = 61.0
    assert budget.try_reserve(100) is not None  # 3ª do dia
    assert budget.try_reserve(100) is None  # RPD
    tokens = Budget(BudgetLimits(tpm=1000), clock=lambda: now[0])
    reservation = tokens.try_reserve(600)
    assert reservation is not None
    assert tokens.try_reserve(600) is None
    tokens.settle(reservation, 300)  # o provedor contou menos que a estimativa
    assert tokens.try_reserve(600) is not None


def test_orcamento_diz_quanto_esperar() -> None:
    """wait_time: quanto falta para caber mais uma chamada (por minuto e por tokens)."""
    now = [0.0]
    budget = Budget(BudgetLimits(rpm=2, tpm=1000), clock=lambda: now[0])
    assert budget.wait_time(100) == 0.0
    budget.try_reserve(100)
    now[0] = 10.0
    budget.try_reserve(800)
    assert budget.wait_time(100) == pytest.approx(50.0)  # RPM: a 1ª sai da janela em 60 s
    now[0] = 61.0
    assert budget.wait_time(500) == pytest.approx(9.0)  # TPM: os 800 tokens saem em 70 s
    assert budget.wait_time(100) == 0.0


def test_limites_por_variavel() -> None:
    """IA_BUDGET_<PROVEDOR> muda os limites; vazio usa o padrão e 0 desliga um deles."""
    base = BudgetLimits(rpm=30, rpd=1000, tpm=8000)
    assert parse_limits("rpm=10, tpm=0", base) == BudgetLimits(rpm=10, rpd=1000, tpm=None)
    with pytest.raises(ValueError):
        parse_limits("rpm=muito", base)
    for name in ("groq", "cloudflare", "anthropic"):
        assert limits_from_env(name, {}) == DEFAULT_LIMITS[name]
        assert limits_from_env(name, {f"IA_BUDGET_{name.upper()}": ""}) == DEFAULT_LIMITS[name]
        assert limits_from_env(name, {f"IA_BUDGET_{name.upper()}": "   "}) == DEFAULT_LIMITS[name]
    assert limits_from_env(
        "anthropic", {"IA_BUDGET_ANTHROPIC": "rpm=50,rpd=2000,tpm=50000"}
    ) == BudgetLimits(rpm=50, rpd=2000, tpm=50000)


@pytest.mark.parametrize(
    ("failing", "status"),
    [
        (FailingChatModel(status=429), "rate_limited"),
        (FailingChatModel(status=503), "server_error"),
        (FailingChatModel(status=None), "timeout"),
    ],
)
def test_provedor_fora_do_ar_ou_sem_cota_passa_para_o_proximo(
    failing: FailingChatModel, status: str
) -> None:
    """Provedor fora do ar ou sem cota: 429, 5xx ou prazo no cliente passam para o próximo."""
    backup = scripted(OK)
    chain = ProviderChain([provider(failing, name="primeiro"), provider(backup, name="segundo")])
    result = chain.invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline())
    assert result.provider is not None and result.provider.spec.name == "segundo"
    assert [(a.name, a.status) for a in result.tried] == [("primeiro:fake-model", status)]
    assert len(failing.recorded_batches) == 1
    assert len(backup.recorded_batches) == 1


def test_provedor_fora_do_ar_ou_sem_cota_orcamento_vazio_nem_chama() -> None:
    """Provedor sem orçamento é pulado sem chamada, e o próximo responde."""
    exhausted = scripted(OK)
    first = provider(exhausted, name="cheio", limits=BudgetLimits(rpm=1))
    assert first.budget.try_reserve(1) is not None
    backup = scripted(OK)
    result = ProviderChain([first, provider(backup)]).invoke(
        MESSAGES, UNDERSTANDING_FORMAT, _deadline()
    )
    assert [a.status for a in result.tried] == ["budget"]
    assert exhausted.recorded_batches == []
    assert result.provider is not None and result.provider.spec.name == "fake"


def test_provedor_fora_do_ar_ou_sem_cota_prazo_estourado_passa_para_o_proximo() -> None:
    """O provedor lento perde a vez quando o prazo acaba; sem tempo, o próximo também não começa."""
    slow = SlowFakeChatModel(delay_seconds=0.5, messages=iter([ai(OK)]))
    backup = scripted(OK)
    started = time.monotonic()
    result = ProviderChain([provider(slow, name="lento"), provider(backup)]).invoke(
        MESSAGES, UNDERSTANDING_FORMAT, _deadline(0.1)
    )
    assert time.monotonic() - started < 0.4
    assert result.provider is None
    assert result.failure == "timeout"
    assert result.tried[0].status == "timeout"


@pytest.mark.parametrize(
    ("statuses", "failure"),
    [
        ((429, 429), "quota"),
        ((429, None), "timeout"),
        ((503, 429), "all_providers_failed"),
        ((500, 500), "all_providers_failed"),
    ],
)
def test_provedor_fora_do_ar_ou_sem_cota_todos_falham(
    statuses: tuple[int | None, int | None], failure: str
) -> None:
    """Todos falhando: quota quando todos recusaram por limite; timeout quando os que não estavam
    sem cota estouraram o prazo; all_providers_failed no resto."""
    chain = ProviderChain(
        [
            provider(FailingChatModel(status=statuses[0]), name="a"),
            provider(FailingChatModel(status=statuses[1]), name="b"),
        ]
    )
    result = chain.invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline())
    assert result.provider is None
    assert result.failure == failure
    assert len(result.tried) == 2


def test_no_maximo_duas_chamadas_simultaneas_por_provedor() -> None:
    """Com 2 chamadas em andamento, a 3ª encontra o provedor ocupado e vai para o próximo."""
    blocking = BlockingChatModel(messages=iter([ai(OK), ai(OK), ai(OK)]))
    busy = provider(blocking, name="ocupado")
    backup = scripted(OK)
    chain = ProviderChain([busy, provider(backup, name="reserva")])
    results: list[object] = []
    threads = [
        threading.Thread(
            target=lambda: results.append(
                chain.invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline(3.0))
            )
        )
        for _ in range(2)
    ]
    for thread in threads:
        thread.start()
    deadline = time.monotonic() + 2
    while len(blocking.recorded_batches) < 2 and time.monotonic() < deadline:
        time.sleep(0.01)
    third = chain.invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline(1.0))
    blocking.release.set()
    for thread in threads:
        thread.join(timeout=5)
    assert [a.status for a in third.tried] == ["busy"]
    assert third.provider is not None and third.provider.spec.name == "reserva"
    assert len(results) == 2


def test_tokens_da_resposta_vao_para_o_uso_e_o_orcamento() -> None:
    """O uso de tokens informado pelo provedor volta no resultado e acerta o orçamento."""
    model = RecordingFakeChatModel(messages=iter([ai(OK, input_tokens=900, output_tokens=60)]))
    fake = provider(model)
    result = ProviderChain([fake]).invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline())
    assert (result.usage.input, result.usage.output) == (900, 60)


def test_erros_viram_status_curto_e_nunca_a_mensagem(caplog: pytest.LogCaptureFixture) -> None:
    """O log leva provedor, status e classe do erro; nunca a mensagem (que pode trazer segredo)."""
    assert classify_error(FakeApiError(429)) == "rate_limited"
    assert classify_error(FakeApiError(502)) == "server_error"
    assert classify_error(FakeApiError(401)) == "http_401"
    assert classify_error(ValueError("x")) == "error"
    assert (http_status(FakeApiError(400)), http_status(ValueError("x"))) == (400, None)
    with caplog.at_level(logging.INFO):
        ProviderChain([provider(FailingChatModel(status=401))]).invoke(
            MESSAGES, UNDERSTANDING_FORMAT, _deadline()
        )
    assert "http_401" in caplog.text
    assert "sk-segredo" not in caplog.text


# Caso real da Groq (04/12/2026): `evidence` só com o número achado, sem os campos vazios.
GROQ_FAILED_GENERATION = (
    '{"action":"answer","items":["faq-v1#4.5"],"verdict":"value",'
    '"operands":{"amountUsd":1000,"days":null,"docsSent":null,"quotaPrice":null},'
    '"evidence":{"amountUsd":{"value":1000,"span":"mil dólares"}}}'
)


def test_json_fora_do_esquema_estrito_vai_para_a_conferencia(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Recusa da Groq por esquema estrito: o JSON gerado segue para a conferência do código."""
    rejected = SchemaRejectedChatModel(generated=GROQ_FAILED_GENERATION)
    backup = scripted(OK)
    chain = ProviderChain([provider(rejected, name="groq"), provider(backup, name="reserva")])
    with caplog.at_level(logging.INFO):
        result = chain.invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline())
    assert result.text == GROQ_FAILED_GENERATION
    assert result.provider is not None and result.provider.spec.name == "groq"
    assert backup.recorded_batches == []
    assert "Generated JSON" not in caplog.text and "sk-segredo" not in caplog.text


def test_json_fora_do_esquema_estrito_passa_na_conferencia_do_codigo() -> None:
    """O JSON recusado só por faltar campo vazio em `evidence` vale no contrato do código."""
    parsed = LlmUnderstanding.model_validate(drop_nulls(json.loads(GROQ_FAILED_GENERATION)))
    assert parsed.items == ["faq-v1#4.5"]


def test_400_sem_json_gerado_passa_para_o_proximo() -> None:
    """Outro 400, ou 400 sem o JSON gerado, continua sendo falha do provedor."""
    assert failed_generation(FakeApiError(400)) is None
    other = FakeApiError(400, {"error": {"code": "invalid_request", "failed_generation": "{}"}})
    assert failed_generation(other) is None
    empty = SchemaRejectedChatModel(generated="")
    backup = scripted(OK)
    chain = ProviderChain([provider(empty, name="groq"), provider(backup, name="reserva")])
    result = chain.invoke(MESSAGES, UNDERSTANDING_FORMAT, _deadline())
    assert result.provider is not None and result.provider.spec.name == "reserva"
    assert [(a.name, a.status) for a in result.tried] == [("groq:fake-model", "http_400")]
