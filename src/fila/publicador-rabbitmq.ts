import type { ConfirmChannel, Options } from 'amqplib';
import type { MensagemPedido } from '../pedidos/mensagem.js';
import type { PublicadorPedidos } from '../pedidos/publicador.js';
import { CHAVE_PEDIDO_RECEBIDO, EXCHANGE_PEDIDOS } from './topologia.js';

export const CABECALHO_TENTATIVA = 'x-tentativa';

/** Publica e espera a confirmação do broker (publisher confirm). */
export function publicarComConfirmacao(
  canal: ConfirmChannel,
  exchange: string,
  chave: string,
  conteudo: Buffer,
  opcoes: Options.Publish,
): Promise<void> {
  return new Promise((resolver, rejeitar) => {
    canal.publish(exchange, chave, conteudo, opcoes, (erro) => (erro ? rejeitar(erro) : resolver()));
  });
}

export class PublicadorRabbitmq implements PublicadorPedidos {
  constructor(private readonly canal: ConfirmChannel) {}

  async publicar(mensagem: MensagemPedido): Promise<void> {
    await publicarComConfirmacao(this.canal, EXCHANGE_PEDIDOS, CHAVE_PEDIDO_RECEBIDO, Buffer.from(JSON.stringify(mensagem)), {
      persistent: true,
      contentType: 'application/json',
      messageId: `${mensagem.loja}:${mensagem.id}`,
      headers: { [CABECALHO_TENTATIVA]: 1 },
    });
  }
}
