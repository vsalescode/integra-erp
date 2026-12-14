import type { Pool } from 'pg';
import { ErroDefinitivo, type Tentativa, type TratadorPedidos } from '../fila/consumidor.js';
import type { IntegracaoErp } from '../erp/integracao.js';
import type { MensagemPedido, StatusPedido } from './mensagem.js';

/**
 * Liga a fila ao banco. O RabbitMQ entrega "pelo menos uma vez", então a mesma mensagem
 * pode chegar repetida, inclusive ao mesmo tempo em dois consumidores. O `for update`
 * faz a segunda esperar a primeira terminar; aí ela vê PROCESSADO e não chama o ERP de novo.
 */
export class ProcessamentoPedidos implements TratadorPedidos {
  constructor(
    private readonly pool: Pool,
    private readonly erp: IntegracaoErp,
    private readonly relogio: () => Date = () => new Date(),
  ) {}

  async processar(mensagem: MensagemPedido, tentativa: Tentativa): Promise<'processado' | 'ignorado'> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('begin');
      const { rows } = await cliente.query<{ status: StatusPedido }>(
        'select status from pedido where loja = $1 and id_externo = $2 for update',
        [mensagem.loja, mensagem.id],
      );
      const status = rows[0]?.status;
      if (status === undefined) {
        throw new ErroDefinitivo(`pedido ${mensagem.loja}/${mensagem.id} não existe no banco`);
      }
      if (status !== 'RECEBIDO') {
        await cliente.query('commit');
        return 'ignorado';
      }

      const venda = await this.erp.enviar(mensagem);

      await cliente.query(
        `update pedido set status = 'PROCESSADO', tentativas = $3, ultimo_erro = null, atualizado_em = $4,
                id_venda_erp = $5, total_erp = $6
         where loja = $1 and id_externo = $2`,
        [mensagem.loja, mensagem.id, tentativa.numero, this.relogio(), venda.idVenda, (venda.totalCentavos / 100).toFixed(2)],
      );
      await cliente.query('commit');
      return 'processado';
    } catch (erro) {
      await cliente.query('rollback').catch(() => undefined);
      throw erro;
    } finally {
      cliente.release();
    }
  }

  async aoAgendarNovaTentativa(mensagem: MensagemPedido, tentativa: Tentativa, erro: Error): Promise<void> {
    await this.pool.query(
      `update pedido set tentativas = $3, ultimo_erro = $4, atualizado_em = $5
       where loja = $1 and id_externo = $2 and status = 'RECEBIDO'`,
      [mensagem.loja, mensagem.id, tentativa.numero, erro.message, this.relogio()],
    );
  }

  async aoDesistir(mensagem: MensagemPedido, tentativa: Tentativa, erro: Error): Promise<void> {
    await this.pool.query(
      `update pedido set status = 'FALHOU', tentativas = $3, ultimo_erro = $4, atualizado_em = $5
       where loja = $1 and id_externo = $2 and status = 'RECEBIDO'`,
      [mensagem.loja, mensagem.id, tentativa.numero, erro.message, this.relogio()],
    );
  }
}
