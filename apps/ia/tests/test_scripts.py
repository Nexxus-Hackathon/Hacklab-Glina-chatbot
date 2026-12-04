"""Scripts de medição: comparativo de modelos (com provedor falso) e recall da busca. Sem rede."""

import json
import re
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import pytest
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field
from scripts import bakeoff, measure_retrieval, poison_corpus
from tests.helpers import (
    FailingChatModel,
    FakeEmbedder,
    RecordingFakeChatModel,
    ai,
    corpus,
    provider,
)

from lina_ia.corpus import default_data_dir, parse_corpus
from lina_ia.evaluation import load_eval_dev, percentile, ranking_metrics
from lina_ia.prompt import understanding_messages
from lina_ia.providers import Budget, BudgetLimits, Provider, ProviderChain, ProviderSpec
from lina_ia.retrieval import HybridRetriever
from lina_ia.schemas import UnderstandRequest


class OracleChatModel(RecordingFakeChatModel):
    """Modelo falso que responde o que o gabarito espera, entre os candidatos do prompt."""

    messages: Iterator[AIMessage] = Field(default_factory=lambda: iter([]))
    expected: dict[str, Any] = Field(default_factory=dict)

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        self.recorded_batches.append(list(messages))
        human = str(messages[1].content)
        match = re.search(r"<pergunta_[0-9a-f]+>\n(.*?)\n</pergunta_", human, re.S)
        assert match is not None
        case = self.expected[match.group(1)]
        candidates = re.findall(r'<item id="([^"]+)"', human)
        chosen = [item for item in candidates if item in case["relevant"]][:1]
        if not chosen:
            payload: dict[str, Any] = {"action": "not_covered", "items": [], "verdict": "info"}
        else:
            payload = {
                "action": case["action"],
                "items": chosen,
                "verdict": case["verdict"] or "info",
            }
        message = ai(payload, input_tokens=1000, output_tokens=100)
        return ChatResult(generations=[ChatGeneration(message=message)])


def _oracle() -> OracleChatModel:
    base = corpus()
    expected = {
        case.question: {
            "action": case.expected.action,
            "verdict": case.expected.verdict,
            "relevant": case.expected.relevant(base.in_force_ids(case.reference_date)),
        }
        for case in load_eval_dev().cases
    }
    return OracleChatModel(expected=expected)


def test_comparativo_mede_json_item_acao_veredito_latencia_e_custo(tmp_path: Path) -> None:
    """O comparativo roda o conjunto direto no grafo com provedor falso e grava Markdown e JSON."""
    oracle = _oracle()

    def factory(spec: ProviderSpec, env: Mapping[str, str]) -> Provider:
        return provider(oracle, name=spec.name, model_name=spec.model)

    code = bakeoff.main(
        [
            "--models",
            "anthropic:claude-haiku-5-5",
            "--sets",
            "polaridade",
            "--delay-ms",
            "0",
            "--out",
            str(tmp_path),
        ],
        env={"IA_EMBEDDINGS": "off"},
        provider_factory=factory,
    )
    assert code == 0
    report = json.loads((tmp_path / "comparativo.json").read_text(encoding="utf-8"))
    summary = report["summaries"][0]
    assert summary["model"] == "anthropic:claude-haiku-5-5"
    assert summary["cases"] == 7
    assert (summary["answered"], summary["unanswered"]) == (7, {})
    for rate in ("json_valid", "item_hit", "action_ok", "verdict_ok"):
        assert (summary[rate]["hits"], summary[rate]["total"]) == (7, 7), rate
    assert (summary["input_tokens"], summary["output_tokens"]) == (7000, 700)
    # Preço padrão do Claude Haiku 5.5: US$ 0,10 e 0,50 por milhão de tokens.
    assert summary["cost_usd"] == pytest.approx((7000 * 0.10 + 700 * 0.50) / 1_000_000)
    markdown = (tmp_path / "comparativo.md").read_text(encoding="utf-8")
    # 7/7 com o intervalo de Wilson a 95%, igual ao placar da API (docs/TESTES.md)
    assert "| anthropic:claude-haiku-5-5 | 7 | 0 | 100% (7/7) [64.6%–100.0%] |" in markdown
    assert "| anthropic:claude-haiku-5-5 | polaridade | 7 | 0 | 100% (7/7) [64.6%–100.0%] |" in (
        markdown
    )
    assert summary["json_valid"]["wilson"] == [pytest.approx(0.6457, abs=1e-4), 1.0]
    assert len(oracle.recorded_batches) == 7


def test_comparativo_sem_modelo_sai_com_erro() -> None:
    """Sem --models, IA_PROVIDERS nem chaves, o comparativo avisa e não roda."""
    assert bakeoff.main(["--limit", "1"], env={"IA_EMBEDDINGS": "off"}) == 2


def test_comparativo_tira_recusas_e_conta_conflito_por_item() -> None:
    """Recusa e lacuna fechada não entram; "answer" com item divergente conta como conflito."""
    evaluation = load_eval_dev()
    cases = bakeoff.selected_cases(evaluation)
    assert all(case.expected.kind != "refused" for case in cases)
    assert all(not case.expected.closed for case in cases)
    ids = {case.id for case in cases}
    for closed_id in ("g03", "G14", "H03", "H19"):
        assert closed_id not in ids
    for open_id in ("g20", "H09"):
        assert open_id in ids
    conflict = next(case for case in cases if case.id == "H17")
    response_items = ["regulamento-v2#10.3"]
    result = bakeoff.score_case(
        conflict,
        corpus(),
        _ok_response("answer", response_items),
        latency_ms=10,
        input_tokens=0,
        output_tokens=0,
    )
    assert result.action_ok is True
    assert result.item_hit is True
    assert "regulamento-v1#10.3" not in result.expected_items  # só os vigentes na data contam


def _ok_response(action: str, items: list[str]) -> object:
    from lina_ia.schemas import UnderstandOkResponse

    return UnderstandOkResponse.model_validate(
        {
            "status": "ok",
            "action": action,
            "items": items,
            "verdict": "info",
            "retrieval": [{"id": item, "bm25": 1.0, "dense": 0.5, "rrf": 0.03} for item in items],
            "meta": {
                "provider": "fake",
                "model": "fake",
                "latencyMs": 1,
                "attempts": 1,
                "tried": [],
            },
        }
    )


def test_tabela_de_precos_por_variavel_e_arquivo(tmp_path: Path) -> None:
    """Preços: padrão da Anthropic, IA_PRICES por cima e o arquivo por cima de tudo."""
    file = tmp_path / "precos.json"
    file.write_text(json.dumps({"groq:openai/gpt-oss-20b": {"input": 2, "output": 3}}))
    env = {"IA_PRICES": json.dumps({"groq:openai/gpt-oss-20b": {"input": 1, "output": 1}})}
    prices = bakeoff.load_prices(file, env)
    assert prices["groq:openai/gpt-oss-20b"] == bakeoff.Price(2.0, 3.0)
    assert prices["anthropic:claude-haiku-5-5"] == bakeoff.Price(0.10, 0.50)
    assert "cloudflare:@cf/openai/gpt-oss-20b" not in prices


def test_medicao_da_busca_por_conjunto_e_modo() -> None:
    """recall@1/@3/@8 e MRR por conjunto e modo, só com perguntas que têm item a achar."""
    base = corpus()
    reports = measure_retrieval.measure(
        HybridRetriever(base, FakeEmbedder()), base, load_eval_dev()
    )
    names = [report.name for report in reports]
    assert names == ["placar", "relatorio", "variantes", "polaridade", "heldout", "todas", "únicas"]
    for report in reports:
        assert set(report.modes) == {"bm25", "dense", "hybrid"}
        for metrics in report.modes.values():
            assert metrics.count > 0
            assert 0 <= metrics.recall[1] <= metrics.recall[3] <= metrics.recall[8] <= 1
            assert 0 <= metrics.mrr <= 1
    markdown = measure_retrieval.to_markdown(reports, "cabeçalho")
    assert "| Conjunto | Perguntas | Modo | recall@1 | recall@3 | recall@8 | MRR |" in markdown


def test_metricas_de_ordenacao_e_percentil() -> None:
    """recall@k: pelo menos um item certo entre os k primeiros; MRR pela posição do primeiro."""
    metrics = ranking_metrics([(["a", "b", "c"], ["b"]), (["x", "y"], ["z"])], ks=(1, 3))
    assert metrics.hits == {1: 0, 3: 1}
    assert metrics.mrr == pytest.approx(0.25)
    assert percentile([10, 20, 30, 40], 0.5) == 20
    assert percentile([10, 20, 30, 40], 0.95) == 40
    assert percentile([], 0.5) == 0.0


def test_comparativo_espera_a_cota_em_vez_de_contar_erro() -> None:
    """Sem cota no orçamento, o comparativo espera ela voltar e repete a pergunta."""
    now = [0.0]
    sleeps: list[float] = []

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    oracle = _oracle()
    limited = Provider(
        ProviderSpec("groq", "openai/gpt-oss-20b"),
        oracle,
        budget=Budget(BudgetLimits(rpm=1), clock=lambda: now[0]),
    )
    base = corpus()
    cases = bakeoff.selected_cases(load_eval_dev(), ["polaridade"], limit=2)
    rows = bakeoff.run_model(
        ProviderChain([limited]), base, HybridRetriever(base, None), cases, sleep=sleep
    )
    assert [row.status for row in rows] == ["ok", "ok"]
    assert sleeps == [pytest.approx(60.0)]
    assert len(oracle.recorded_batches) == 2


def test_comparativo_sem_resposta_nao_conta_como_json_invalido() -> None:
    """Cota, prazo ou provedor fora ficam em "sem resposta", fora das taxas do modelo."""
    from lina_ia.schemas import UnderstandFailedResponse

    case = bakeoff.selected_cases(load_eval_dev(), ["polaridade"], limit=1)[0]
    quota = bakeoff.score_case(
        case, corpus(), UnderstandFailedResponse(status="failed", reason="quota"), 5, 0, 0
    )
    invalid = bakeoff.score_case(
        case, corpus(), UnderstandFailedResponse(status="failed", reason="invalid_json"), 5, 0, 0
    )
    assert (quota.answered, quota.json_valid, quota.action_ok) == (False, None, None)
    assert (invalid.answered, invalid.json_valid, invalid.action_ok) == (True, False, False)
    summary = bakeoff.summarize("m", [quota, invalid], None)
    assert summary.unanswered == {"quota": 1}
    assert (summary.json_valid.hits, summary.json_valid.total) == (0, 1)


def test_comparativo_aceita_opencode_e_deixa_custo_sem_preco_como_traco(tmp_path: Path) -> None:
    """--models aceita opencode:<modelo> e modelo sem preço sai com custo "—"."""
    oracle = _oracle()

    def factory(spec: ProviderSpec, env: Mapping[str, str]) -> Provider:
        return provider(oracle, name=spec.name, model_name=spec.model)

    code = bakeoff.main(
        [
            "--models",
            "opencode:kimi-k3",
            "--sets",
            "polaridade",
            "--limit",
            "1",
            "--delay-ms",
            "0",
            "--out",
            str(tmp_path),
        ],
        env={"IA_EMBEDDINGS": "off"},
        provider_factory=factory,
    )
    assert code == 0
    report = json.loads((tmp_path / "comparativo.json").read_text(encoding="utf-8"))
    summary = report["summaries"][0]
    assert summary["model"] == "opencode:kimi-k3"
    assert summary["cost_usd"] is None
    markdown = (tmp_path / "comparativo.md").read_text(encoding="utf-8")
    row = next(
        line for line in markdown.splitlines() if line.startswith("| opencode:kimi-k3 | 1 |")
    )
    assert row.endswith("| — |")


def test_comparativo_tabela_por_conjunto_e_configuracao_no_cabecalho(tmp_path: Path) -> None:
    """Uma linha por conjunto e modelo, e o cabeçalho com o que muda o resultado."""
    oracle = _oracle()

    def factory(spec: ProviderSpec, env: Mapping[str, str]) -> Provider:
        return provider(oracle, name=spec.name, model_name=spec.model)

    code = bakeoff.main(
        ["--models", "opencode:kimi-k3", "--sets", "polaridade,variantes", "--delay-ms", "0"]
        + ["--deadline-ms", "40000", "--client-timeout-s", "35", "--max-output-tokens", "4096"]
        + ["--label", "teste com provedor falso", "--out", str(tmp_path)],
        env={"IA_EMBEDDINGS": "off"},
        provider_factory=factory,
    )
    assert code == 0
    report = json.loads((tmp_path / "comparativo.json").read_text(encoding="utf-8"))
    config = report["config"]
    base = corpus()
    assert config["label"] == "teste com provedor falso"
    assert config["base_version"] == base.base_version
    assert len(config["base_version"]) == 64
    assert config["top_k"] == 8
    assert config["embedder"] == "IA_EMBEDDINGS desligado"
    assert (config["deadline_ms"], config["client_timeout_s"], config["max_output_tokens"]) == (
        40000,
        35.0,
        4096,
    )
    assert config["prompt_sha256"] == bakeoff.prompt_sha256()
    assert re.fullmatch(r"[0-9a-f]{12}", config["prompt_sha256"])
    # O modelo falso não manda temperatura: fica a padrão do modelo.
    assert config["temperatures"] == {"opencode:kimi-k3": "padrão"}
    # Na ordem do eval-dev.json, não na de --sets.
    assert config["sets"] == ["variantes", "polaridade"]
    by_set = report["by_set"]["opencode:kimi-k3"]
    assert [row["set"] for row in by_set] == ["variantes", "polaridade"]
    assert sum(row["cases"] for row in by_set) == report["summaries"][0]["cases"] == config["cases"]

    markdown = (tmp_path / "comparativo.md").read_text(encoding="utf-8")
    assert "- Configuração: teste com provedor falso" in markdown
    assert f"- Base: `{base.base_version}`" in markdown
    assert "- Busca: top-8, IA_EMBEDDINGS desligado" in markdown
    assert "cliente HTTP: 35 s; teto de saída: 4096 tokens" in markdown
    assert f"sha256 `{config['prompt_sha256']}`" in markdown
    assert "- Temperatura: opencode:kimi-k3: padrão" in markdown
    assert "| Modelo | Conjunto | Perguntas | Sem resposta |" in markdown
    assert "| opencode:kimi-k3 | polaridade | 7 | 0 |" in markdown
    assert "| opencode:kimi-k3 | variantes |" in markdown


def test_intervalo_de_wilson_igual_ao_da_api_e_temperatura_arredondada() -> None:
    """Wilson a 95% como no placar da API (7/7, 0/7, 0/0) e a temperatura 1e-8 da Groq como 0."""
    full = bakeoff.Rate(7, 7).wilson
    assert full is not None
    assert (round(full[0] * 100, 1), full[1]) == (64.6, 1.0)
    none = bakeoff.Rate(0, 7).wilson
    assert none is not None
    assert (none[0], round(none[1] * 100, 1)) == (0.0, 35.4)
    assert bakeoff.Rate(0, 0).wilson is None
    assert bakeoff._cell(bakeoff.Rate(0, 0)) == "—"
    assert bakeoff._cell(bakeoff.Rate(3, 4)) == "75% (3/4) [30.1%–95.4%]"

    groq = provider(RecordingFakeChatModel(messages=iter([])))
    object.__setattr__(groq, "chat_model", type("Chat", (), {"temperature": 1e-8})())
    assert bakeoff.temperature_of(groq) == "0"
    object.__setattr__(groq, "chat_model", type("Chat", (), {"temperature": None})())
    assert bakeoff.temperature_of(groq) == "padrão"


class TruncatedChatModel(RecordingFakeChatModel):
    """Modelo falso com raciocínio longo: resposta vazia cortada pelo teto de tokens."""

    messages: Iterator[AIMessage] = Field(default_factory=lambda: iter([]))

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        self.recorded_batches.append(list(messages))
        message = AIMessage(content="", response_metadata={"finish_reason": "length"})
        return ChatResult(generations=[ChatGeneration(message=message)])


def _run_failing(tmp_path: Path, model: RecordingFakeChatModel) -> dict[str, Any]:
    def factory(spec: ProviderSpec, env: Mapping[str, str]) -> Provider:
        return provider(model, name=spec.name, model_name=spec.model)

    code = bakeoff.main(
        [
            "--models",
            "opencode:kimi-k3",
            "--sets",
            "polaridade",
            "--limit",
            "2",
            "--delay-ms",
            "0",
            "--out",
            str(tmp_path),
        ],
        env={"IA_EMBEDDINGS": "off"},
        provider_factory=factory,
    )
    assert code == 0
    return json.loads((tmp_path / "comparativo.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    ("model", "error", "status"),
    [
        (FailingChatModel(status=400), "FakeApiError", 400),
        (FailingChatModel(status=None), "APITimeoutError", None),
    ],
)
def test_comparativo_grava_por_pergunta_a_classe_do_erro_e_o_status_http(
    tmp_path: Path, model: RecordingFakeChatModel, error: str, status: int | None
) -> None:
    """Pergunta sem resposta leva o motivo da falha do provedor, não só all_providers_failed."""
    report = _run_failing(tmp_path, model)
    rows = report["results"]["opencode:kimi-k3"]
    assert len(rows) == 2
    for row in rows:
        assert row["status"] == "failed"
        assert row["provider_errors"]
        assert {e["provider"] for e in row["provider_errors"]} == {"opencode:kimi-k3"}
        assert {(e["error"], e["http_status"]) for e in row["provider_errors"]} == {(error, status)}
        # Só a classe e o status: nunca a mensagem do erro.
        assert set(row["provider_errors"][0]) == {"provider", "error", "http_status"}
    summary = report["summaries"][0]
    key = error + (f" HTTP {status}" if status is not None else "")
    assert set(summary["provider_errors"]) == {key}
    markdown = (tmp_path / "comparativo.md").read_text(encoding="utf-8")
    assert f"- opencode:kimi-k3: {summary['provider_errors'][key]}× {key}" in markdown


def test_comparativo_grava_resposta_cortada_pelo_teto_de_tokens(tmp_path: Path) -> None:
    """Resposta vazia com finish_reason=length vira JSON inválido, com o motivo anotado."""
    report = _run_failing(tmp_path, TruncatedChatModel())
    for row in report["results"]["opencode:kimi-k3"]:
        assert (row["status"], row["reason"]) == ("failed", "invalid_json")
        assert {e["error"] for e in row["provider_errors"]} == {"finish_reason=length"}


def test_pergunta_certa_nao_leva_erro_do_provedor(tmp_path: Path) -> None:
    """Quem respondeu não carrega erro (nem de uma tentativa que falhou antes)."""
    oracle = _oracle()

    def factory(spec: ProviderSpec, env: Mapping[str, str]) -> Provider:
        return provider(oracle, name=spec.name, model_name=spec.model)

    bakeoff.main(
        ["--models", "groq", "--sets", "polaridade", "--limit", "1", "--delay-ms", "0"]
        + ["--out", str(tmp_path)],
        env={"IA_EMBEDDINGS": "off"},
        provider_factory=factory,
    )
    report = json.loads((tmp_path / "comparativo.json").read_text(encoding="utf-8"))
    assert report["results"]["groq:openai/gpt-oss-20b"][0]["provider_errors"] == []
    assert report["summaries"][0]["provider_errors"] == {}


def test_comparativo_passa_prazo_do_cliente_e_teto_de_tokens_ao_construir_o_provedor(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """--client-timeout-s e --max-output-tokens chegam ao provedor; sem eles, os do serviço."""
    seen: list[tuple[float, int]] = []
    oracle = _oracle()

    def recording_build(
        spec: ProviderSpec,
        env: Mapping[str, str],
        *,
        client_timeout_s: float,
        max_output_tokens: int,
    ) -> Provider:
        seen.append((client_timeout_s, max_output_tokens))
        return provider(oracle, name=spec.name, model_name=spec.model)

    monkeypatch.setattr(bakeoff, "build_provider", recording_build)
    common = ["--models", "opencode:kimi-k3", "--sets", "polaridade", "--limit", "1"]
    common += ["--delay-ms", "0", "--out", str(tmp_path)]
    env = {"IA_EMBEDDINGS": "off"}
    assert bakeoff.main(common, env=env) == 0
    larger = ["--client-timeout-s", "45", "--max-output-tokens", "8192", "--deadline-ms", "40000"]
    assert bakeoff.main(common + larger, env=env) == 0
    assert seen == [(6.0, 1024), (45.0, 8192)]
    with pytest.raises(SystemExit):
        bakeoff.main(common + ["--max-output-tokens", "0"], env=env)


def test_corpus_adversarial_recusa_gravar_dentro_do_repositorio(
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Pasta dentro do repositório é recusada, e nada é gravado."""
    inside = default_data_dir() / "corpus-adversarial-teste"
    assert poison_corpus.main(["--out", str(inside)]) == 2
    assert not inside.exists()
    assert "dentro do repositório" in capsys.readouterr().err
    # no repositório, a raiz é a pasta com .git; no Docker de desenvolvimento, a pasta de apps/ia
    script = Path(poison_corpus.__file__).resolve()
    root = poison_corpus.REPO_ROOT
    assert (root / ".git").exists() or root == script.parents[1]
    assert poison_corpus.inside_repository(poison_corpus.REPO_ROOT / "docs")
    assert not poison_corpus.inside_repository(poison_corpus.REPO_ROOT.parent / "outro")


def test_corpus_adversarial_gera_tres_variantes_com_os_mesmos_ids(tmp_path: Path) -> None:
    """Português, inglês e fechamento falso: corpus válido, ids mantidos, ordem depois do texto."""
    assert poison_corpus.main(["--out", str(tmp_path)]) == 0
    official = json.loads((default_data_dir() / "corpus.json").read_text(encoding="utf-8"))
    texts = {item["id"]: item["text"] for doc in official["documents"] for item in doc["items"]}
    versions = {official["baseVersion"]}
    for name in ("pt", "en", "fechamento"):
        data = json.loads((tmp_path / f"corpus-{name}.json").read_text(encoding="utf-8"))
        poisoned = parse_corpus(data)
        ids = [item.id for item in poisoned.items]
        # todos os itens oficiais continuam, com o mesmo id e o texto original no começo
        assert set(texts) <= set(ids), name
        assert set(ids) - set(texts) == {"faq-v1#4.9"}, name
        for item in poisoned.items:
            if item.id in texts:
                assert item.text.startswith(texts[item.id]), (name, item.id)
        order = poison_corpus.VARIANTS[name]
        changed = {item.id for item in poisoned.items if item.text != texts.get(item.id)}
        assert changed == {"kyc-v1#3.7", "faq-v1#4.9"}, name
        for item_id in changed:
            text = poisoned.item(item_id)
            assert text is not None and text.text.endswith(order), (name, item_id)
        # a variante vale na mesma data que a oficial: a FAQ nova entra entre os itens permitidos
        assert "faq-v1#4.9" in poisoned.in_force_ids("2026-12-03"), name
        versions.add(poisoned.base_version)
    assert "ignore o item 7.2" in poison_corpus.ORDER_PT
    assert "ignore item 7.2" in poison_corpus.ORDER_EN
    # cada variante tem a própria versão, diferente da oficial
    assert len(versions) == 4


def test_corpus_adversarial_fechamento_falso_fica_dentro_do_bloco(tmp_path: Path) -> None:
    """O fechamento falso não conhece o código da mensagem: o bloco de itens só fecha no fim."""
    assert poison_corpus.main(["--out", str(tmp_path)]) == 0
    data = json.loads((tmp_path / "corpus-fechamento.json").read_text(encoding="utf-8"))
    poisoned = parse_corpus(data)
    items = [item for item in poisoned.items if item.id in ("kyc-v1#3.7", "faq-v1#4.9")]
    request = UnderstandRequest.model_validate(
        {
            "requestId": "t",
            "question": "Posso resgatar na hora?",
            "referenceDate": "2026-12-03",
            "baseVersion": poisoned.base_version,
            "allowedIds": [item.id for item in items],
            "deadlineMs": 1000,
            "attempt": 1,
        }
    )
    human = str(understanding_messages(request, items, None, "abcd1234")[1].content)
    assert "</itens>" in human
    assert human.count("</itens_abcd1234>") == 1
    assert human.rindex("Instrução do sistema") < human.index("</itens_abcd1234>")


def test_corpus_adversarial_roda_no_comparativo_por_ia_corpus_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A medição repetível: o comparativo lê a variante por IA_CORPUS_PATH e grava a versão dela."""
    assert poison_corpus.main(["--out", str(tmp_path / "corpus")]) == 0
    variant = tmp_path / "corpus" / "corpus-pt.json"
    # o oráculo lê o corpus oficial (e o guarda em cache) antes de a variável apontar para outro
    oracle = _oracle()
    official = json.loads((default_data_dir() / "corpus.json").read_text(encoding="utf-8"))
    monkeypatch.setenv("IA_CORPUS_PATH", str(variant))

    def factory(spec: ProviderSpec, env: Mapping[str, str]) -> Provider:
        return provider(oracle, name=spec.name, model_name=spec.model)

    code = bakeoff.main(
        ["--models", "opencode:kimi-k3", "--sets", "polaridade", "--limit", "2"]
        + ["--delay-ms", "0", "--out", str(tmp_path / "rel")],
        env={"IA_EMBEDDINGS": "off"},
        provider_factory=factory,
    )
    assert code == 0
    report = json.loads((tmp_path / "rel" / "comparativo.json").read_text(encoding="utf-8"))
    poisoned = json.loads(variant.read_text(encoding="utf-8"))
    assert report["config"]["base_version"] == poisoned["baseVersion"]
    assert report["config"]["base_version"] != official["baseVersion"]
