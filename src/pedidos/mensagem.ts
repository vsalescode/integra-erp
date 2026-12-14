import { createHash } from 'node:crypto';
import type { PedidoLoja } from './pedido.js';

export type StatusPedido = 'RECEBIDO' | 'PROCESSADO' | 'FALHOU';

/** O que vai para a fila. */
export interface MensagemPedido {
  loja: string;
  id: string;
  pedido: PedidoLoja;
  recebidoEm: string;
}

/** Hash do pedido já validado, para saber se um reenvio trouxe o mesmo conteúdo. */
export function hashDoPedido(pedido: PedidoLoja): string {
  return createHash('sha256').update(JSON.stringify(pedido)).digest('hex');
}
