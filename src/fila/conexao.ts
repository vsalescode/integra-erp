import { connect, type ChannelModel, type ConfirmChannel } from 'amqplib';
import type { FastifyBaseLogger } from 'fastify';

export interface ConexaoFila {
  conexao: ChannelModel;
  canal: ConfirmChannel;
}

/**
 * Abre conexão e canal com confirmação. Se a conexão cair, o processo encerra e o
 * Docker sobe de novo (restart: unless-stopped). Reconexão automática fica para depois.
 */
export async function conectarFila(url: string, log: Pick<FastifyBaseLogger, 'error'>): Promise<ConexaoFila> {
  const conexao = await connect(url);
  conexao.on('error', (erro: Error) => log.error({ err: erro }, 'erro na conexão com o RabbitMQ'));
  const canal = await conexao.createConfirmChannel();
  canal.on('error', (erro: Error) => log.error({ err: erro }, 'erro no canal do RabbitMQ'));
  return { conexao, canal };
}
