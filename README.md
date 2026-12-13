# Integra ERP

Serviço em Node.js e TypeScript que recebe pedidos de uma loja virtual por webhook e repassa para o [Mini ERP](https://github.com/vsalescode/mini-erp).

Por enquanto só a entrada está pronta: o webhook recebe o pedido, confere a assinatura e valida os dados. Fila, worker e integração com o ERP vêm nas próximas etapas.

## Tecnologias

Node.js 24+, TypeScript, Fastify, Zod, Pino e Jest.

## Rodando localmente

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Troque o `SEGREDO_WEBHOOK_LOJA` no `.env` (mínimo de 32 caracteres). Para rodar a versão compilada: `npm run build` e `npm start`.

Variáveis:

- `PORTA`: padrão `3000`
- `NIVEL_LOG`: padrão `info`
- `SEGREDO_WEBHOOK_LOJA`: obrigatória, compartilhada com a loja
- `TOLERANCIA_ASSINATURA_SEGUNDOS`: padrão `300`

## Uso

O script `loja:enviar` faz o papel da loja e manda um pedido assinado:

```powershell
$env:SEGREDO_WEBHOOK_LOJA = '<o mesmo do .env>'
npm run loja:enviar
npm run loja:enviar -- --assinatura-errada
```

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
| `202` | pedido aceito |
| `400` | JSON malformado |
| `401` | assinatura ausente, errada ou com timestamp fora da tolerância |
| `413` | corpo maior que 256 KB |
| `415` | corpo que não é JSON |
| `422` | pedido inválido; a resposta lista os campos com erro |

Erros seguem o formato Problem Details (RFC 9457), igual ao Mini ERP.

## Testes

```powershell
npm test
```

## Decisões

- [ADR 001: assinatura e validação do webhook](docs/adr/001-webhook-assinado-e-validado.md)

## Próximos passos

- fila no RabbitMQ com retry, dead letter queue e idempotência
- worker que registra a venda no Mini ERP e atualiza o status do pedido
- métricas com Prometheus e Grafana
- Docker Compose e CI

## Licença

MIT
