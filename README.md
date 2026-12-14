# Integra ERP

[![CI](https://github.com/vsalescode/integra-erp/actions/workflows/ci.yml/badge.svg)](https://github.com/vsalescode/integra-erp/actions/workflows/ci.yml)

Serviço em Node.js e TypeScript que recebe pedidos de uma loja virtual por webhook e repassa para o [Mini ERP](https://github.com/vsalescode/mini-erp).

A API recebe o pedido, confere a assinatura, valida, grava no PostgreSQL e publica no RabbitMQ. Um worker consome a fila e registra o pedido como venda no Mini ERP, que baixa o estoque. Quando o ERP falha, o worker tenta de novo e, se não der, manda para uma dead letter queue.

## Como funciona

```mermaid
flowchart LR
    loja[Loja] -- POST assinado --> api[API]
    api -- grava --> banco[(PostgreSQL)]
    api -- publica --> fila[[pedidos.recebidos]]
    fila --> worker[Worker]
    worker -- chama --> erp[Mini ERP]
    worker -- atualiza status --> banco
    worker -- falhou, espera --> espera[[pedidos.espera.Nms]]
    espera -- tempo acabou --> fila
    worker -- desistiu --> dlq[[pedidos.falhos]]
```

1. A loja manda o pedido com a assinatura HMAC nos cabeçalhos.
2. A API confere a assinatura e valida o pedido. Se algo estiver errado, responde com o erro e não grava nada.
3. A API grava o pedido na tabela `pedido` com status `RECEBIDO`, publica no RabbitMQ e responde `202`. Se o mesmo pedido chegar de novo, ele não é gravado nem publicado outra vez.
4. O worker pega o pedido da fila, troca cada SKU pelo identificador do produto no Mini ERP (`GET /api/produtos?sku=`) e registra a venda (`POST /api/vendas`) com `Idempotency-Key: <loja>:<id>`. Deu certo: status `PROCESSADO`, com o id e o total da venda no ERP.
5. Se o ERP falhar, o worker coloca a mensagem numa fila de espera. Quando o tempo acaba, ela volta para a fila principal e o worker tenta de novo. Por padrão são até 4 tentativas, com esperas de 5 s, 30 s e 2 min entre elas (`ESPERAS_RETRY_MS`).
6. Se falhar na última tentativa, ou se o erro não tiver como se resolver sozinho, a mensagem vai para `pedidos.falhos` e o pedido fica com status `FALHOU`, guardando o último erro.
7. Pelo painel em `/painel` dá para ver os pedidos com falha e mandar de novo para a fila depois de resolver o problema (repor estoque, cadastrar o SKU).

Status do pedido na tabela `pedido`:

| Status | Significado |
|---|---|
| `RECEBIDO` | aceito pela API, esperando ou em processamento |
| `PROCESSADO` | venda registrada no Mini ERP; o id fica em `id_venda_erp` e o total calculado por ele em `total_erp` |
| `FALHOU` | o worker desistiu; o erro fica em `ultimo_erro` e a mensagem em `pedidos.falhos` |

Para consultar:

```powershell
docker compose exec postgres psql -U integra -d integra -c "select id_externo, status, tentativas, ultimo_erro from pedido"
```

### Código

| Pasta | O que tem |
|---|---|
| `src/erp` | cliente HTTP do Mini ERP e ERP simulado |
| `src/pedidos` | validação, assinatura, rota do webhook, gravação do pedido e processamento no worker |
| `src/fila` | criação das filas, publicação com confirmação e consumidor com as novas tentativas |
| `src/banco` | aplicação das migrações da pasta `migracoes` |
| `src/painel` e `painel` | rotas do painel de pedidos e a página |
| `src/metricas.ts` | métricas do Prometheus da API e do worker |
| `observabilidade` | configuração do Prometheus e do Grafana, com o dashboard |
| `src/servidor.ts` e `src/worker.ts` | ponto de entrada da API e do worker |
| `scripts` | loja fake |
| `test` | testes de unidade; `test/integracao` sobe PostgreSQL e RabbitMQ reais |

## Tecnologias

Node.js 24+, TypeScript, Fastify, Zod, PostgreSQL, RabbitMQ, Prometheus, Grafana, Pino, Jest e Testcontainers.

## Rodando localmente

Crie o `.env` e troque as senhas, o `SEGREDO_WEBHOOK_LOJA` e o `TOKEN_ADMIN` (os dois com pelo menos 32 caracteres):

```powershell
Copy-Item .env.example .env
```

Tudo no Docker, só precisa do Docker:

```powershell
docker compose --profile app up -d --build
```

Ou a API e o worker fora do Docker, para desenvolver (precisa de Node.js 24+ e de `ALVOS_PROMETHEUS=local` no `.env`):

```powershell
npm install
docker compose up -d
npm run dev
npm run dev:worker
```

As migrações rodam sozinhas quando a API ou o worker sobem. A API e o worker usam a mesma imagem, definida no `Dockerfile`; muda só o comando.


| Endereço | O que é |
|---|---|
| `http://localhost:3000/painel` | painel de pedidos (pede o `TOKEN_ADMIN`) |
| `http://localhost:3001` | Grafana, usuário `admin` e a senha do `SENHA_GRAFANA` |
| `http://localhost:9090` | Prometheus |
| `http://localhost:15672` | painel do RabbitMQ |

Para rodar a versão compilada: `npm run build`, `npm start` e `npm run start:worker`.

Variáveis:

- `PORTA`: padrão `3000`
- `NIVEL_LOG`: padrão `info`
- `SEGREDO_WEBHOOK_LOJA`: obrigatória, compartilhada com a loja
- `TOLERANCIA_ASSINATURA_SEGUNDOS`: padrão `300`
- `URL_BANCO` e `URL_RABBITMQ`: obrigatórias
- `ESPERAS_RETRY_MS`: espera antes de cada nova tentativa, padrão `5000,30000,120000`
- `PREFETCH_WORKER`: quantas mensagens o worker processa ao mesmo tempo, padrão `10`
- `URL_MINI_ERP`: endereço do Mini ERP, por exemplo `http://localhost:8080`; sem ela o worker usa um ERP simulado
- `TIMEOUT_MINI_ERP_MS`: tempo máximo de cada chamada ao Mini ERP, padrão `5000`
- `TAXA_FALHA_SIMULADA`: só com o ERP simulado, fração de pedidos em que ele falha, padrão `0`
- `TOKEN_ADMIN`: token do painel de pedidos, mínimo de 32 caracteres; sem ele o painel fica desligado
- `PORTA_METRICAS_WORKER`: porta do `/metricas` do worker, padrão `9464`
- `SENHA_BANCO`, `SENHA_RABBITMQ` e `SENHA_GRAFANA`: usadas pelo Docker Compose
- `URL_MINI_ERP_DOCKER`: endereço do Mini ERP visto de dentro do container, por exemplo `http://host.docker.internal:8080`
- `ALVOS_PROMETHEUS`: `docker` ou `local`, onde o Prometheus procura a API e o worker

## Uso

O script `loja:enviar` faz o papel da loja e manda um pedido assinado, usando o segredo do `.env`:

```powershell
npm run loja:enviar
npm run loja:enviar -- --id LOJA-1
npm run loja:enviar -- --assinatura-errada
```

### Com o Mini ERP

Suba o [Mini ERP](https://github.com/vsalescode/mini-erp) na porta 8080, cadastre os produtos `CAMISETA-P` e `CANECA-01` com estoque e defina `URL_MINI_ERP=http://localhost:8080` no `.env`. Cada pedido da loja fake vira uma venda lá.

Como o worker trata as respostas do Mini ERP:

| Resposta | O que acontece |
|---|---|
| `201` | venda registrada, pedido `PROCESSADO` |
| sem resposta, timeout, `5xx`, `408` ou `429` | nova tentativa depois da espera |
| SKU não encontrado ou produto inativo | `FALHOU` na hora |
| `409` estoque insuficiente, `422` ou `400` | `FALHOU` na hora; repetir daria o mesmo erro |

### Sem o Mini ERP

Sem `URL_MINI_ERP`, o worker usa um ERP simulado. Para ver o retry e a DLQ funcionando, suba o worker com `TAXA_FALHA_SIMULADA=0.5` e `ESPERAS_RETRY_MS=1000,2000` e mande alguns pedidos. Os pedidos que falharem nas três tentativas ficam com status `FALHOU` na tabela `pedido` e a mensagem vai para a fila `pedidos.falhos`.

### Webhook

`POST /webhooks/loja/pedidos`

| Cabeçalho | Valor |
|---|---|
| `Content-Type` | `application/json` |
| `X-Loja-Timestamp` | horário do envio em segundos (Unix) |
| `X-Loja-Assinatura` | `sha256=` + HMAC-SHA256 em hex de `<timestamp>.<corpo>` |

```json
{
  "id": "LOJA-000123",
  "loja": "loja-fake",
  "criadoEm": "2026-12-13T10:00:00-03:00",
  "cliente": { "nome": "Maria Souza", "email": "maria@example.com" },
  "itens": [
    { "sku": "CAMISETA-P", "quantidade": 2, "precoUnitario": "49.90" },
    { "sku": "CANECA-01", "quantidade": 1, "precoUnitario": "35.00" }
  ],
  "total": "134.80"
}
```

| Status | Quando |
|---|---|
| `202` | pedido novo aceito |
| `200` | pedido já recebido antes, com o mesmo conteúdo; devolve o status atual |
| `400` | JSON malformado |
| `401` | assinatura ausente, errada ou com timestamp fora da tolerância |
| `409` | mesmo id já recebido com outro conteúdo |
| `413` | corpo maior que 256 KB |
| `415` | corpo que não é JSON |
| `422` | pedido inválido; a resposta lista os campos com erro |
| `503` | não conseguiu gravar ou publicar; a loja deve reenviar |

Erros seguem o formato Problem Details (RFC 9457), igual ao Mini ERP.

### Painel de pedidos

![Painel de pedidos com falha](docs/imagens/painel-pedidos.jpg)

Lista os pedidos por status, com o último erro. O botão Reprocessar volta o pedido para `RECEBIDO`, zera as tentativas e publica de novo na fila. A página usa estas rotas, que exigem `Authorization: Bearer <TOKEN_ADMIN>`:

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/admin/pedidos` | Lista com `status`, `pagina` e `tamanho`, do mais recente para o mais antigo |
| `POST` | `/admin/pedidos/{loja}/{id}/reprocessar` | Reenvia um pedido `FALHOU`; responde `409` se ele não estiver com falha |

### Métricas

![Dashboard do Grafana](docs/imagens/grafana.jpg)

A API expõe `GET /metricas` e o worker expõe `/metricas` na porta `9464`. O Prometheus lê os dois a cada 10 segundos e o Grafana já sobe com o dashboard "Integra ERP".

| Métrica | Onde | O que mede |
|---|---|---|
| `pedidos_recebidos_total{resultado}` | API | pedidos que chegaram: novo, repetido, conflito, inválido, assinatura inválida, erro |
| `pedidos_por_status{status}` | API | quantos pedidos há em cada status, lido do banco |
| `http_requisicoes_duracao_segundos{metodo,rota,status}` | API | tempo de resposta |
| `pedidos_processados_total{resultado}` | worker | mensagens processadas, ignoradas, reenviadas para nova tentativa ou que falharam |
| `processamento_duracao_segundos{resultado}` | worker | tempo para tratar uma mensagem |
| `erp_chamadas_duracao_segundos{operacao,resultado}` | worker | tempo das chamadas ao Mini ERP |

Os logs são JSON (Pino), com `reqId` em cada linha da API e `pedidoId` nas linhas do worker.

### Filas

| Fila | Para que serve |
|---|---|
| `pedidos.recebidos` | pedidos esperando o worker |
| `pedidos.espera.<n>ms` | pedidos esperando a próxima tentativa; quando o tempo acaba, voltam para `pedidos.recebidos` |
| `pedidos.falhos` | dead letter queue, com o erro e o número de tentativas nos cabeçalhos |

## Testes

```powershell
npm test
npm run test:unidade
```

O GitHub Actions roda os tipos, todos os testes e o build da imagem Docker a cada push e pull request.

`npm test` roda também os testes de integração, que sobem PostgreSQL e RabbitMQ em containers com Testcontainers, então o Docker precisa estar rodando. `npm run test:unidade` roda só os testes que não precisam dele.

## Decisões

- [ADR 001: assinatura e validação do webhook](docs/adr/001-webhook-assinado-e-validado.md)
- [ADR 002: fila com novas tentativas, DLQ e idempotência](docs/adr/002-fila-com-retry-dlq-e-idempotencia.md)
- [ADR 003: integração com o Mini ERP](docs/adr/003-integracao-com-o-mini-erp.md)
- [ADR 004: métricas e painel de pedidos com falha](docs/adr/004-metricas-e-painel.md)

## Próximos passos

- levar o recebimento do webhook para AWS Lambda
- assistente que responde perguntas sobre os pedidos com RAG

## Licença

MIT
