alter table pedido
  add column id_venda_erp uuid,
  add column total_erp    numeric(12, 2);
