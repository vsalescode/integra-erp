# Integra ERP

Hub de integrações em Node.js e TypeScript que recebe pedidos de lojas virtuais e os entrega ao [Mini ERP](https://github.com/vsalescode/mini-erp).

> Projeto em construção. Esta versão cobre a etapa 1: o webhook que recebe e valida os pedidos.

## Funcionalidades

- Webhook `POST /webhooks/loja/pedidos` que recebe pedidos da loja.
- Autenticação por assinatura HMAC-SHA256 com proteção contra reenvio (replay).
- Validação do pedido com Zod, incluindo total igual à soma dos itens e SKU no formato do Mini ERP.
- Erros no formato Problem Details (RFC 9457), com a lista de campos inválidos.
- Logs estruturados em JSON (Pino) com `x-request-id` para rastrear cada requisição.
- Script que simula a loja e envia pedidos assinados.

## Tecnologias

Node.js 24+, TypeScript, Fastify 5, Zod 4, Pino, Jest e ts-jest.

## Rodando localmente

```bash
npm install
cp .env.example .env   # ajuste o SEGREDO_WEBHOOK_LOJA
npm run dev            # carrega o .env, se existir, e reinicia a cada alteração
```

Em produção: `npm run build` e `npm start`, com as variáveis definidas no ambiente.

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORTA` | `3000` | Porta HTTP |
| `NIVEL_LOG` | `info` | Nível do log (Pino) |
| `SEGREDO_WEBHOOK_LOJA` | obrigatória | Segredo compartilhado com a loja, mínimo 32 caracteres |
| `TOLERANCIA_ASSINATURA_SEGUNDOS` | `300` | Diferença máxima aceita entre o timestamp da loja e o relógio do servidor |

## Uso

Com o servidor rodando, simule a loja enviando um pedido assinado:

```bash
SEGREDO_WEBHOOK_LOJA=<mesmo segredo do servidor> npm run loja:enviar
npm run loja:enviar -- --assinatura-errada   # deve responder 401
```

### Contrato do webhook

Cabeçalhos:

- `Content-Type: application/json`
- `X-Loja-Timestamp`: segundos desde 1970 (Unix)
- `X-Loja-Assinatura`: `sha256=` + HMAC-SHA256 em hexadecimal de `"<timestamp>.<corpo>"`

Corpo:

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

Respostas:

| Status | Quando |
| --- | --- |
| `202` | Pedido aceito: `{ "id": "LOJA-000123", "status": "RECEBIDO" }` |
| `400` | JSON malformado |
| `401` | Assinatura ausente, incorreta ou expirada |
| `413` | Corpo acima de 256 KB |
| `415` | Content-Type diferente de JSON |
| `422` | Pedido inválido, com a lista `erros` de campo e mensagem |

## Testes

```bash
npm test
npm run typecheck
```

## Decisões de projeto

- [ADR 001: webhook assinado e validado antes de qualquer processamento](docs/adr/001-webhook-assinado-e-validado.md)

## Próximas etapas

1. Fila no RabbitMQ com retry, dead letter queue e idempotência.
2. Worker que registra a venda na API do Mini ERP e atualiza o status do pedido.
3. Métricas no Prometheus, painel no Grafana e painel de pedidos com falha.
4. Docker Compose e CI no GitHub Actions.

## Licença

MIT
