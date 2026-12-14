create table pedido (
  loja            varchar(60)  not null,
  id_externo      varchar(64)  not null,
  conteudo        jsonb        not null,
  hash_conteudo   char(64)     not null,
  status          varchar(20)  not null,
  tentativas      integer      not null default 0,
  ultimo_erro     text,
  recebido_em     timestamptz  not null,
  publicado_em    timestamptz,
  atualizado_em   timestamptz  not null,
  constraint pk_pedido primary key (loja, id_externo),
  constraint ck_pedido_status check (status in ('RECEBIDO', 'PROCESSADO', 'FALHOU'))
);

create index ix_pedido_status on pedido (status, atualizado_em);
