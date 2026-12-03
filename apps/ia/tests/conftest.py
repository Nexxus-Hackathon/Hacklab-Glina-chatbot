"""Ambiente dos testes: sem rede, sem modelo de embeddings e sem chave de provedor herdada."""

import os

# Nenhum teste baixa o modelo de embeddings: quem precisa de busca densa usa o embedder falso.
os.environ["IA_EMBEDDINGS"] = "off"
os.environ["HF_HUB_OFFLINE"] = "1"

# Chave de quem roda os testes nunca vira chamada de verdade.
for _name in ("IA_PROVIDERS", "GROQ_API_KEY", "CF_ACCOUNT_ID", "CF_API_TOKEN", "ANTHROPIC_API_KEY"):
    os.environ.pop(_name, None)
