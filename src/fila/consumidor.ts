import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import type { FastifyBaseLogger } from 'fastify';
import { SEM_METRICAS, type MetricasConsumidor, type ResultadoMensagem } from '../metricas.js';
import type { MensagemPedido } from '../pedidos/mensagem.js';
import { CABECALHO_TENTATIVA, publicarComConfirmacao } from './publicador-rabbitmq.js';
import { FILA_FALHAS, FILA_PEDIDOS, nomeFilaEspera } from './topologia.js';

/** Erro que não adianta tentar de novo (ex.: produto que não existe no ERP). */
export class ErroDefinitivo extends Error {
  override name = 'ErroDefinitivo';
}

export interface Tentativa {
  numero: number;
  maximo: number;
}

export interface TratadorPedidos {
  /** 'ignorado' quando o pedido já tinha sido tratado (mensagem repetida). */
  processar(mensagem: MensagemPedido, tentativa: Tentativa): Promise<'processado' | 'ignorado'>;
  aoAgendarNovaTentativa(mensagem: MensagemPedido, tentativa: Tentativa, erro: Error): Promise<void>;
  aoDesistir(mensagem: MensagemPedido, tentativa: Tentativa, erro: Error): Promise<void>;
}

export interface OpcoesConsumidor {
  canal: ConfirmChannel;
  esperasMs: number[];
  prefetch: number;
  tratador: TratadorPedidos;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  metricas?: MetricasConsumidor;
}

function lerTentativa(mensagem: ConsumeMessage): number {
  const valor = Number(mensagem.properties.headers?.[CABECALHO_TENTATIVA]);
  return Number.isInteger(valor) && valor > 0 ? valor : 1;
}

function comoErro(erro: unknown): Error {
  return erro instanceof Error ? erro : new Error(String(erro));
}

export async function iniciarConsumidor(opcoes: OpcoesConsumidor): Promise<{ parar(): Promise<void> }> {
  const { canal, esperasMs, tratador, log, metricas = SEM_METRICAS } = opcoes;
  const maximo = esperasMs.length + 1;
  await canal.prefetch(opcoes.prefetch);

  // Reenvia a mesma mensagem para outra fila mantendo as propriedades e trocando os cabeçalhos.
  const reenviar = (bruta: ConsumeMessage, fila: string, cabecalhos: Record<string, unknown>) =>
    publicarComConfirmacao(canal, '', fila, bruta.content, {
      persistent: true,
      contentType: bruta.properties.contentType,
      messageId: bruta.properties.messageId,
      headers: { ...bruta.properties.headers, ...cabecalhos },
    });

  const desistir = async (bruta: ConsumeMessage, numero: number, erro: Error) => {
    await reenviar(bruta, FILA_FALHAS, {
      [CABECALHO_TENTATIVA]: numero,
      'x-erro': erro.message.slice(0, 500),
      'x-falhou-em': new Date().toISOString(),
    });
  };

  const tratar = async (bruta: ConsumeMessage): Promise<ResultadoMensagem> => {
    const numero = lerTentativa(bruta);
    const tentativa = { numero, maximo };

    let mensagem: MensagemPedido;
    try {
      mensagem = JSON.parse(bruta.content.toString('utf8')) as MensagemPedido;
    } catch {
      log.error({ messageId: bruta.properties.messageId }, 'mensagem ilegível, enviada para a DLQ');
      await desistir(bruta, numero, new Error('conteúdo não é JSON'));
      return 'falhou';
    }
    const contexto = { pedidoId: mensagem.id, loja: mensagem.loja, tentativa: numero };

    try {
      const resultado = await tratador.processar(mensagem, tentativa);
      log.info(contexto, resultado === 'processado' ? 'pedido processado' : 'pedido já tratado, mensagem ignorada');
      return resultado;
    } catch (falha) {
      const erro = comoErro(falha);
      const esperaMs = esperasMs[numero - 1];
      if (erro instanceof ErroDefinitivo || esperaMs === undefined) {
        log.error({ ...contexto, erro: erro.message }, 'pedido enviado para a DLQ');
        await desistir(bruta, numero, erro);
        await tratador.aoDesistir(mensagem, tentativa, erro);
        return 'falhou';
      }
      log.warn({ ...contexto, erro: erro.message, esperaMs }, 'falha temporária, nova tentativa agendada');
      await reenviar(bruta, nomeFilaEspera(esperaMs), { [CABECALHO_TENTATIVA]: numero + 1 });
      await tratador.aoAgendarNovaTentativa(mensagem, tentativa, erro);
      return 'nova_tentativa';
    }
  };

  const { consumerTag } = await canal.consume(FILA_PEDIDOS, (bruta) => {
    if (!bruta) return;
    const inicio = performance.now();
    tratar(bruta)
      .then((resultado) => {
        canal.ack(bruta);
        metricas.mensagemTratada(resultado, (performance.now() - inicio) / 1000);
      })
      .catch((erro: unknown) => {
        // Não conseguiu nem reenviar (ex.: banco ou broker fora). Devolve para a fila e tenta depois.
        log.error({ err: erro, messageId: bruta.properties.messageId }, 'erro ao tratar mensagem, devolvida para a fila');
        canal.nack(bruta, false, true);
      });
  });

  return {
    parar: async () => {
      await canal.cancel(consumerTag);
    },
  };
}
