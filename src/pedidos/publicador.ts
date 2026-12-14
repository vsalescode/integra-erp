import type { MensagemPedido } from './mensagem.js';

/** Para onde vai o pedido aceito. A implementação de produção publica no RabbitMQ. */
export interface PublicadorPedidos {
  publicar(mensagem: MensagemPedido): Promise<void>;
}

export class PublicadorEmMemoria implements PublicadorPedidos {
  readonly publicados: MensagemPedido[] = [];
  falharProximas = 0;

  async publicar(mensagem: MensagemPedido): Promise<void> {
    if (this.falharProximas > 0) {
      this.falharProximas--;
      throw new Error('fila indisponível');
    }
    this.publicados.push(mensagem);
  }
}
