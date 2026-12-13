import type { PedidoLoja } from './pedido.js';

export interface PedidoRecebido {
  pedido: PedidoLoja;
  recebidoEm: Date;
}

/**
 * Porta de saída: para onde vai o pedido depois de validado. Nesta etapa fica em memória;
 * na próxima, a implementação publica numa fila do RabbitMQ sem mudar a rota do webhook.
 */
export interface PublicadorPedidos {
  publicar(recebido: PedidoRecebido): Promise<void>;
}

export class PublicadorEmMemoria implements PublicadorPedidos {
  readonly publicados: PedidoRecebido[] = [];

  async publicar(recebido: PedidoRecebido): Promise<void> {
    this.publicados.push(recebido);
  }
}
