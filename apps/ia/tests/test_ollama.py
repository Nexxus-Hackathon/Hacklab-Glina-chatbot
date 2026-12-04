"""Provedor Ollama (modelo aberto numa máquina): configuração, pedido e resposta. Sem rede."""

import pytest
from langchain_core.messages import HumanMessage, SystemMessage

from lina_ia.prompt import INCIDENT_FORMAT, UNDERSTANDING_FORMAT
from lina_ia.providers import (
    CLIENT_TIMEOUT_S,
    DEFAULT_MODELS,
    MAX_OUTPUT_TOKENS,
    OLLAMA_DEFAULT_URL,
    BudgetLimits,
    OllamaChat,
    ProviderSpec,
    build_provider,
    ollama_result,
    ollama_schema,
    parse_provider_chain,
    provider_chain_from_env,
)
from lina_ia.schemas import MAX_ITEMS


def test_ollama_so_entra_quando_nomeado_e_sem_chave() -> None:
    """Fora da cadeia padrão; nomeado em IA_PROVIDERS, entra sem chave e com o modelo padrão."""
    assert provider_chain_from_env({}) == []
    assert provider_chain_from_env({"IA_PROVIDERS": "ollama"}) == [
        ProviderSpec("ollama", DEFAULT_MODELS["ollama"])
    ]
    assert parse_provider_chain("groq,ollama:llama3.2:3b")[1] == ProviderSpec(
        "ollama", "llama3.2:3b"
    )


def test_cliente_ollama_usa_endereco_padrao_ou_configurado_e_os_prazos_do_servico() -> None:
    """OLLAMA_BASE_URL muda o endereço; prazo e teto de saída: os do serviço ou do comparativo."""
    spec = ProviderSpec("ollama", "qwen3:4b")
    provider = build_provider(spec, {})
    chat = provider.chat_model
    assert isinstance(chat, OllamaChat)
    assert chat.base_url == OLLAMA_DEFAULT_URL
    assert (chat.timeout_s, chat.max_tokens) == (CLIENT_TIMEOUT_S, MAX_OUTPUT_TOKENS)
    assert provider.budget.limits == BudgetLimits()

    custom = build_provider(
        spec,
        {"OLLAMA_BASE_URL": "http://host.docker.internal:11434/"},
        client_timeout_s=60.0,
        max_output_tokens=2048,
    ).chat_model
    assert isinstance(custom, OllamaChat)
    assert custom.base_url == "http://host.docker.internal:11434"
    assert (custom.timeout_s, custom.max_tokens) == (60.0, 2048)


def test_ollama_recebe_o_esquema_simples_com_teto_de_itens() -> None:
    """Esquema simples (operandos e evidências opcionais) com maxItems do contrato, sem mexer no
    formato compartilhado com os outros provedores."""
    provider = build_provider(ProviderSpec("ollama", "qwen3:4b"), {})
    schema = provider.runnable(UNDERSTANDING_FORMAT).kwargs["format"]
    assert schema["required"] == ["action", "items", "verdict"]
    assert schema["properties"]["items"]["maxItems"] == MAX_ITEMS
    assert "required" not in schema["properties"]["evidence"]
    assert "maxItems" not in UNDERSTANDING_FORMAT.plain_schema["properties"]["items"]
    # O alerta de incidente não tem lista de itens: o esquema segue como está.
    assert ollama_schema(INCIDENT_FORMAT) == INCIDENT_FORMAT.plain_schema


def test_pedido_ollama_sem_raciocinio_temperatura_zero_e_papeis_certos() -> None:
    """O corpo do /api/chat: sem stream, think desligado, temperatura 0, teto e esquema."""
    chat = OllamaChat(model="qwen3:4b", base_url=OLLAMA_DEFAULT_URL, timeout_s=6.0, max_tokens=512)
    body = chat.payload(
        [SystemMessage(content="regras"), HumanMessage(content="pergunta")], {"type": "object"}
    )
    assert body["model"] == "qwen3:4b"
    assert body["stream"] is False
    assert body["think"] is False
    assert body["options"] == {"temperature": 0, "num_predict": 512}
    assert body["messages"] == [
        {"role": "system", "content": "regras"},
        {"role": "user", "content": "pergunta"},
    ]
    assert body["format"] == {"type": "object"}
    assert "format" not in chat.payload([HumanMessage(content="pergunta")])


def test_resposta_ollama_vira_mensagem_com_tokens() -> None:
    """O conteúdo e os tokens (prompt_eval_count e eval_count) vão para a mensagem."""
    result = ollama_result(
        {
            "message": {"role": "assistant", "content": '{"a":1}'},
            "prompt_eval_count": 120,
            "eval_count": 30,
        }
    )
    message = result.generations[0].message
    assert message.content == '{"a":1}'
    assert message.usage_metadata == {"input_tokens": 120, "output_tokens": 30, "total_tokens": 150}

    empty = ollama_result({}).generations[0].message
    assert empty.content == ""
    assert empty.usage_metadata == {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}


@pytest.mark.parametrize("status", [404, 500])
def test_erro_http_do_ollama_sobe_para_a_cadeia(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    """Modelo não baixado (404) ou servidor com erro: a exceção sobe e a cadeia passa adiante."""
    import httpx

    def fake_post(url: str, **_: object) -> httpx.Response:
        return httpx.Response(status, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", fake_post)
    chat = OllamaChat(model="qwen3:4b", base_url=OLLAMA_DEFAULT_URL, timeout_s=6.0, max_tokens=64)
    with pytest.raises(httpx.HTTPStatusError):
        chat.invoke([HumanMessage(content="pergunta")])
