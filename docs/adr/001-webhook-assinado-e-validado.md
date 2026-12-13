# ADR 001: assinatura e validação do webhook

**Status:** aceito  
**Data:** 13/12/2026

## Contexto

A loja avisa cada pedido novo com um POST numa URL pública. Sem autenticação, qualquer um consegue mandar pedido falso, e um pedido verdadeiro pode ser capturado e reenviado depois. Pedido com dado errado também não pode chegar no Mini ERP.

## Decisão

- A loja assina `<timestamp>.<corpo>` com HMAC-SHA256 e um segredo combinado com o hub. O timestamp vai no cabeçalho `X-Loja-Timestamp` e só vale por 5 minutos, então reenviar uma requisição antiga não funciona.
- A assinatura é conferida em cima dos bytes que chegaram, antes do `JSON.parse`. Se o corpo fosse convertido e serializado de novo, espaços e ordem das chaves podiam mudar e a assinatura não bateria.
- A comparação usa `timingSafeEqual`.
- O pedido é validado com Zod: o total tem que bater com a soma dos itens, o SKU segue o formato do Mini ERP e não pode repetir.
- Valores em dinheiro chegam como texto (`"49.90"`) e as contas são feitas em centavos.
- O webhook responde `202` e só registra o recebimento. O processamento fica para a fila, assim a loja não espera o ERP.

## Consequências

- Quem chama recebe sempre o mesmo `401`; o motivo (sem cabeçalho, expirado ou assinatura errada) fica só no log.
- O pedido validado vai para a interface `PublicadorPedidos`. Por enquanto ela guarda em memória; na etapa 2 passa a publicar no RabbitMQ sem mudar a rota.
- Pedido repetido ainda não é tratado. Isso entra junto com a fila.
