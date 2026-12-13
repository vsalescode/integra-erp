import type { Channel } from 'amqplib';

export const EXCHANGE_PEDIDOS = 'pedidos';
export const CHAVE_PEDIDO_RECEBIDO = 'pedido.recebido';
export const FILA_PEDIDOS = 'pedidos.recebidos';
export const FILA_FALHAS = 'pedidos.falhos';

/** O tempo faz parte do nome porque os argumentos de uma fila não mudam depois de criada. */
export function nomeFilaEspera(esperaMs: number): string {
  return `pedidos.espera.${esperaMs}ms`;
}

/**
 * pedidos (exchange) -> pedidos.recebidos -> worker
 *   falha temporária: worker manda para pedidos.espera.<n>ms; quando o TTL vence,
 *   o RabbitMQ devolve a mensagem para a exchange e ela volta para a fila principal.
 *   falha definitiva ou fim das tentativas: worker manda para pedidos.falhos.
 */
export async function declararTopologia(canal: Channel, esperasMs: number[]): Promise<void> {
  await canal.assertExchange(EXCHANGE_PEDIDOS, 'direct', { durable: true });

  await canal.assertQueue(FILA_FALHAS, { durable: true, arguments: { 'x-queue-type': 'quorum' } });

  await canal.assertQueue(FILA_PEDIDOS, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      // mensagem rejeitada sem requeue (ex.: worker caiu no meio de um erro) também vai para a DLQ
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': FILA_FALHAS,
    },
  });
  await canal.bindQueue(FILA_PEDIDOS, EXCHANGE_PEDIDOS, CHAVE_PEDIDO_RECEBIDO);

  for (const esperaMs of esperasMs) {
    await canal.assertQueue(nomeFilaEspera(esperaMs), {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-message-ttl': esperaMs,
        'x-dead-letter-exchange': EXCHANGE_PEDIDOS,
        'x-dead-letter-routing-key': CHAVE_PEDIDO_RECEBIDO,
      },
    });
  }
}
