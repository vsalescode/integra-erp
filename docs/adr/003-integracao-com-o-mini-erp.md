# ADR 003: integração com o Mini ERP

## Contexto

O worker precisa transformar o pedido da loja numa venda do Mini ERP. A loja identifica os produtos por SKU, mas o `POST /api/vendas` do Mini ERP recebe o identificador (UUID) de cada produto. A chamada pode falhar no meio do caminho, e o worker não pode lançar a mesma venda duas vezes nem ficar tentando de novo um erro que nunca vai se resolver sozinho.

## Decisão

- O Mini ERP ganhou o filtro `sku` em `GET /api/produtos`. O worker usa esse filtro para achar o identificador e guarda o resultado em memória por 5 minutos, para não consultar o mesmo SKU a cada pedido.
- A venda é registrada com `Idempotency-Key: <loja>:<id do pedido>`. Se o Mini ERP gravar a venda e a resposta se perder (timeout), a nova tentativa usa a mesma chave e recebe a venda que já existe, sem baixar o estoque de novo.
- Falta de resposta, timeout, `5xx`, `408` e `429` contam como erro temporário e seguem as novas tentativas da fila.
- SKU que não existe, produto inativo, `400`, `404`, `409` (estoque insuficiente) e `422` viram `ErroDefinitivo`: o pedido vai para `FALHOU` na hora, com a mensagem do Mini ERP em `ultimo_erro`.
- O id e o total da venda calculados pelo Mini ERP ficam em `id_venda_erp` e `total_erp`. O preço que vale é o do ERP; se for diferente do da loja, a diferença aparece comparando `total_erp` com o total do pedido.
- O cliente usa o `fetch` do Node com `AbortSignal.timeout`, sem biblioteca HTTP.

## Consequências

- Estoque insuficiente não é tentado de novo automaticamente, porque a reposição pode demorar mais que as esperas do retry. O pedido fica em `FALHOU` e precisa ser reprocessado depois que o estoque entrar; o reprocessamento entra junto com o painel de pedidos com falha.
- Se um SKU mudar de produto no Mini ERP, o cache pode usar o identificador antigo por até 5 minutos.
- O Mini ERP não tem autenticação, então o worker também não manda credencial. Quando tiver, o cliente precisa passar a enviar.
