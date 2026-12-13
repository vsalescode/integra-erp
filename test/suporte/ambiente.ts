export const SEGREDO_TESTE = 'segredo-de-teste-com-pelo-menos-32-caracteres';

export const AMBIENTE_TESTE = {
  SEGREDO_WEBHOOK_LOJA: SEGREDO_TESTE,
  URL_BANCO: 'postgres://usuario:senha@localhost:5432/integra',
  URL_RABBITMQ: 'amqp://localhost',
};
