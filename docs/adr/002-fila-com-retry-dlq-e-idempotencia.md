# ADR 002: fila com novas tentativas, DLQ e idempotência

## Contexto

O Mini ERP pode estar fora do ar ou lento na hora em que o pedido chega. A loja não pode ficar esperando por isso, e nenhum pedido pode se perder ou ser lançado duas vezes. A loja também pode reenviar o mesmo pedido, e o RabbitMQ pode entregar a mesma mensagem mais de uma vez.

## Decisão

- O webhook grava o pedido na tabela `pedido` e só depois publica no RabbitMQ, esperando a confirmação do broker (publisher confirms). A gravação vem antes para o worker sempre encontrar o pedido no banco.
- Se a publicação falhar, a API responde `503` e o pedido fica sem `publicado_em`. Quando a loja reenvia, o pedido é publicado de novo.
- A chave primária `(loja, id_externo)` com `on conflict do nothing` impede pedido duplicado. Reenvio com o mesmo conteúdo responde `200`; com conteúdo diferente, `409`. O conteúdo é comparado por um hash SHA-256 do pedido validado.
- Falha temporária: o worker manda a mensagem para uma fila de espera (`pedidos.espera.<n>ms`) com TTL. Quando o tempo acaba, o próprio RabbitMQ devolve a mensagem para a fila principal. Cada tempo de espera tem a sua fila, porque numa fila só com TTL por mensagem uma mensagem longa segura as outras atrás dela.
- O número da tentativa vai no cabeçalho `x-tentativa`. Depois da última, ou em erro definitivo (`ErroDefinitivo`), a mensagem vai para `pedidos.falhos` com o erro no cabeçalho `x-erro`, e o pedido fica com status `FALHOU`.
- O worker abre uma transação e trava a linha do pedido com `select ... for update` antes de processar. Se a mesma mensagem chegar duas vezes ao mesmo tempo, a segunda espera a primeira terminar, encontra o status `PROCESSADO` e não faz nada.
- As filas são quorum queues, que no RabbitMQ 4 são o tipo recomendado para não perder mensagem. Se o worker não conseguir nem reenviar a mensagem (banco fora, por exemplo), ela volta para a fila, e o limite de entregas da quorum queue manda para a DLQ se isso se repetir muitas vezes.

## Alternativas consideradas

- Gravar e publicar na mesma transação, com o commit depois da confirmação do broker. Foi a primeira versão e o teste de integração mostrou o problema: o worker recebia a mensagem antes do commit e não achava o pedido.
- Transactional outbox com um processo que lê a tabela e publica. Resolve o caso de a loja nunca reenviar depois de um `503`, mas é mais uma peça para manter. Fica como melhoria se isso virar problema.
- Plugin de mensagens atrasadas do RabbitMQ. Não vem instalado na imagem oficial e as filas com TTL resolvem.

## Consequências

- A linha do pedido fica travada enquanto o ERP responde. Com o volume esperado isso não pesa, e evita lançar a mesma venda duas vezes.
- Se a conexão com o RabbitMQ cair, a API e o worker encerram e dependem de quem os executa (Docker, por exemplo) para subir de novo. Reconexão automática fica para depois.
- Os testes de integração sobem PostgreSQL e RabbitMQ reais com Testcontainers e cobrem reenvio, envios simultâneos, novas tentativas, DLQ e mensagem repetida.
