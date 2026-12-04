# Alerta de incidente reescrito pela IA

O mesmo incidente simulado de [`incidente-exemplo.md`](incidente-exemplo.md) (varredura, rajada de 400 e 429 e tentativas de injeção de SQL contra uma API em memória), reescrito por um modelo de linguagem. O texto saiu quase igual ao do modelo fixo: só a linha da rede com mais eventos mudou.

- **Como foi gerado:** em 04/12/2026, pela simulação que `npm run incidente:simular -w @app/api -- --ia` roda, no contêiner da API da demo, com o serviço de IA da demo.
- **Quem respondeu:** `claude-haiku-5-5` (Anthropic), em 2.277 ms, dentro do prazo de 3 s. A Groq, primeira da cadeia, estava no limite de requisições.
- **Conferência:** a API só aceita a reescrita sem número fora do resumo, sem rede nova e sem comando fora da lista. O teste "exemplo da IA publicado", em [`incident.test.ts`](../apps/api/src/incident.test.ts), refaz essa conferência no texto abaixo.

O modelo recebe o resumo e o alerta do modelo fixo e pode manter as frases: aqui ele manteve todas, menos a da rede com mais eventos. Cada execução pode sair com outras palavras; os números são sempre os do resumo.

## O alerta

- **Gravidade:** alto (`high`)
- **Janela:** 60 minutos
- **Origem:** IA (`ai`)

## O que houve
- Nos últimos 60 minutos, foram registrados 64 eventos de segurança e 3 alertas em 1 rede distinta.
- Alertas disparados: 1 de varredura (scan), 1 de força bruta (brute_force) e 1 de injeção (injection).
- Eventos por tipo: 20 not_found (404), 15 bad_request (400), 5 rate_limited (429), 24 suspicious (injeção/varredura), 0 refused (recusas) e 0 server_error (500).
- Rede com mais eventos (IP truncado): 127.0.0.0/24, com 64 eventos.

## Onde olhar
- Ver alertas disparados: docker compose logs api | grep security_alert (filtrar por alert, ip, counts e blocked).
- Ver eventos da janela: docker compose logs --since 1h api | grep security_event (filtrar por event, ip, path, status e patterns).
- Ver recusas e padrões suspeitos sem expor perguntas: docker compose logs --since 1h api | grep '"type":"answer"' (filtrar por reason, suspicious, ip e questionHmac).

## O que fazer agora
- Varredura: conferir o firewall do provedor e garantir que as portas 8080 e 3000 estejam fechadas fora do proxy reverso.
- Força bruta / rajada 400-429: considerar ativar SECURITY_BLOCK=1 com TRUST_PROXY configurado corretamente, para não bloquear o IP do proxy.
- Injeção / padrão suspeito: conferir que só há consultas parametrizadas no banco (apps/api/src/items.store.ts) e que nenhuma resposta 500 apareceu junto dos payloads.
