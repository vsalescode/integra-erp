# ADR 004: métricas e painel de pedidos com falha

## Contexto

Com fila, novas tentativas e DLQ, um pedido pode falhar sem ninguém perceber. É preciso saber quantos pedidos estão chegando, quantos falham e se o Mini ERP está lento, e ter um jeito de mandar de novo um pedido que falhou depois de resolver a causa (estoque reposto, SKU cadastrado).

## Decisão

- Métricas com `prom-client`, no formato do Prometheus. A API expõe `/metricas` pelo Fastify; o worker não tem API, então sobe um servidor HTTP mínimo só para isso.
- Cada processo tem o seu `Registry` em vez do registro global, para os testes poderem criar uma aplicação nova sem métricas duplicadas.
- A rota das métricas HTTP usa o modelo da rota (`/admin/pedidos/:loja/:id/reprocessar`), não a URL, para não criar uma série por pedido.
- `pedidos_por_status` é lido do banco no momento da coleta, então mostra o estado real mesmo depois de reiniciar a API.
- Prometheus e Grafana sobem pelo Docker Compose, com a fonte de dados e o dashboard já provisionados por arquivo.
- O painel é uma página HTML simples servida pela própria API, sem framework. As rotas `/admin` exigem `Authorization: Bearer <TOKEN_ADMIN>`; sem o token configurado, o painel nem é registrado.
- Reprocessar usa o conteúdo do pedido guardado no banco, não a mensagem da DLQ. O `update` só pega pedido com status `FALHOU`, então dois cliques seguidos não geram duas mensagens.

## Consequências

- A DLQ continua acumulando as mensagens que falharam. Ela serve para inspeção; o reprocessamento não depende dela.
- O token do painel é um só, sem usuários nem permissões. Serve para o projeto; num sistema real o painel ficaria atrás do login da empresa.
- O Prometheus acessa a API e o worker pelo `host.docker.internal`, porque eles rodam fora do Docker. Quando os dois ganharem imagem própria, o alvo passa a ser o nome do serviço no Compose.
