# Alerta de incidente de segurança

- **Gravidade:** alto (`high`)
- **Janela:** 60 minutos
- **Origem:** modelo fixo (`template`)

## O que houve
- Nos últimos 60 minutos, foram registrados 64 eventos de segurança e 3 alertas em 1 rede distinta.
- Alertas disparados: 1 de varredura (scan), 1 de força bruta (brute_force) e 1 de injeção (injection).
- Eventos por tipo: 20 not_found (404), 15 bad_request (400), 5 rate_limited (429), 24 suspicious (injeção/varredura), 0 refused (recusas) e 0 server_error (500).
- Redes com mais eventos (IP truncado): 127.0.0.0/24 (64).

## Onde olhar
- Ver alertas disparados: docker compose logs api | grep security_alert (filtrar por alert, ip, counts e blocked).
- Ver eventos da janela: docker compose logs --since 1h api | grep security_event (filtrar por event, ip, path, status e patterns).
- Ver recusas e padrões suspeitos sem expor perguntas: docker compose logs --since 1h api | grep '"type":"answer"' (filtrar por reason, suspicious, ip e questionHmac).

## O que fazer agora
- Varredura: conferir o firewall do provedor e garantir que as portas 8080 e 3000 estejam fechadas fora do proxy reverso.
- Força bruta / rajada 400-429: considerar ativar SECURITY_BLOCK=1 com TRUST_PROXY configurado corretamente, para não bloquear o IP do proxy.
- Injeção / padrão suspeito: conferir que só há consultas parametrizadas no banco (apps/api/src/items.store.ts) e que nenhuma resposta 500 apareceu junto dos payloads.
