# ADR 001: webhook de pedidos assinado e validado antes de qualquer processamento

Data: 13/12/2026. Status: aceito.

## Contexto

A loja virtual avisa o Integra ERP de cada pedido novo com um POST. A rota é pública, então qualquer pessoa que descubra a URL pode mandar um pedido falso, e um pedido legítimo pode ser capturado e reenviado. Além disso, pedidos com dados errados (total que não bate, SKU inexistente no formato do ERP) não podem chegar ao Mini ERP.

## Decisão

1. **Assinatura HMAC-SHA256** com um segredo compartilhado entre loja e hub. A loja envia `X-Loja-Timestamp` (segundos Unix) e `X-Loja-Assinatura: sha256=<hex>`, calculada sobre `"<timestamp>.<corpo>"`. É o mesmo modelo usado por Stripe e GitHub.
2. **Proteção contra replay**: o timestamp entra na assinatura e só é aceito dentro de uma tolerância (padrão 5 minutos). Reenviar uma requisição antiga falha mesmo com a assinatura original.
3. **Assinatura sobre os bytes crus**: a rota recebe o corpo como `Buffer` e só faz o `JSON.parse` depois de conferir a assinatura. Reserializar o JSON mudaria espaços ou a ordem das chaves e quebraria a verificação.
4. **Comparação em tempo constante** (`crypto.timingSafeEqual`), para não vazar a assinatura correta pelo tempo de resposta.
5. **Validação com Zod** do pedido inteiro, com regras de negócio: total igual à soma dos itens, SKU no formato do Mini ERP (normalizado para maiúsculas) e sem SKU repetido.
6. **Dinheiro como texto** (`"199.90"`) e somas em centavos inteiros, nunca em `number` com casas decimais.
7. **Resposta 202 Accepted**: o webhook só confirma o recebimento. O processamento real (fila e chamada ao ERP) acontece depois, de forma assíncrona, para a loja não esperar o ERP.
8. **Erros em Problem Details** (RFC 9457), no mesmo formato do Mini ERP: 400 JSON malformado, 401 assinatura, 413 corpo acima de 256 KB, 415 Content-Type, 422 pedido inválido com a lista de campos.

## Consequências

- O motivo exato de uma assinatura recusada (ausente, expirada, incorreta) vai só para o log; quem chama recebe sempre a mesma resposta 401.
- O destino do pedido validado é a interface `PublicadorPedidos`. Nesta etapa a implementação guarda em memória; na etapa 2 ela passa a publicar no RabbitMQ sem mudar a rota.
- A idempotência (mesmo pedido recebido duas vezes) fica para a etapa 2, junto com a fila.
