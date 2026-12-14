import { randomUUID } from 'node:crypto';
import type { MensagemPedido } from '../pedidos/mensagem.js';

export interface VendaRegistrada {
  idVenda: string;
  /** Total calculado pelo ERP, em centavos. Pode diferir do total da loja se os preços forem diferentes. */
  totalCentavos: number;
}

/** Envio do pedido para o ERP. */
export interface IntegracaoErp {
  enviar(mensagem: MensagemPedido): Promise<VendaRegistrada>;
}

/** ERP de mentira para rodar sem o Mini ERP: falha de forma temporária numa fração dos pedidos. */
export class IntegracaoSimulada implements IntegracaoErp {
  constructor(
    private readonly taxaDeFalha = 0,
    private readonly sortear: () => number = Math.random,
  ) {}

  async enviar(mensagem: MensagemPedido): Promise<VendaRegistrada> {
    if (this.sortear() < this.taxaDeFalha) {
      throw new Error('falha simulada do ERP');
    }
    const totalCentavos = Math.round(Number(mensagem.pedido.total) * 100);
    return { idVenda: randomUUID(), totalCentavos };
  }
}
