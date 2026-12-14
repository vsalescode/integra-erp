import type { FastifyPluginAsync } from 'fastify';
import type { MetricasWebhook } from '../metricas.js';
import { responderProblema } from '../http/problemas.js';
import { CABECALHO_ASSINATURA, CABECALHO_TIMESTAMP, verificarAssinatura } from './assinatura.js';
import { esquemaPedidoLoja } from './pedido.js';
import type { RecebimentoPedidos, ResultadoRecebimento } from './recebimento.js';

export interface OpcoesRotasWebhook {
  segredo: string;
  toleranciaSegundos: number;
  recebimento: RecebimentoPedidos;
  metricas: MetricasWebhook;
  relogio: () => Date;
}

const TAMANHO_MAXIMO_CORPO = 256 * 1024;

function cabecalho(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}

export const rotasWebhook: FastifyPluginAsync<OpcoesRotasWebhook> = async (app, opcoes) => {
  // Neste plugin o JSON chega como Buffer cru: a assinatura é calculada sobre os bytes exatos
  // que a loja enviou, e só depois de conferida o corpo é interpretado.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: TAMANHO_MAXIMO_CORPO }, (_req, corpo, pronto) =>
    pronto(null, corpo),
  );

  app.post('/webhooks/loja/pedidos', async (requisicao, resposta) => {
    const corpo = requisicao.body;
    if (!Buffer.isBuffer(corpo)) {
      opcoes.metricas.pedidoRecebido('invalido');
      return responderProblema(resposta, {
        type: 'about:blank',
        title: 'Corpo ausente',
        status: 400,
        detail: 'Envie o pedido em JSON com Content-Type application/json.',
      });
    }

    const verificacao = verificarAssinatura({
      segredo: opcoes.segredo,
      assinatura: cabecalho(requisicao.headers[CABECALHO_ASSINATURA]),
      timestamp: cabecalho(requisicao.headers[CABECALHO_TIMESTAMP]),
      corpo,
      agoraEmSegundos: Math.floor(opcoes.relogio().getTime() / 1000),
      toleranciaSegundos: opcoes.toleranciaSegundos,
    });
    if (!verificacao.valida) {
      requisicao.log.warn({ motivo: verificacao.motivo }, 'webhook recusado: assinatura inválida');
      // O motivo exato fica só no log; quem chama recebe uma resposta genérica.
      opcoes.metricas.pedidoRecebido('assinatura_invalida');
      return responderProblema(resposta, {
        type: 'about:blank',
        title: 'Assinatura inválida',
        status: 401,
        detail: `Envie os cabeçalhos X-Loja-Timestamp e X-Loja-Assinatura (HMAC-SHA256 de "<timestamp>.<corpo>").`,
      });
    }

    let json: unknown;
    try {
      json = JSON.parse(corpo.toString('utf8'));
    } catch {
      opcoes.metricas.pedidoRecebido('invalido');
      return responderProblema(resposta, {
        type: 'about:blank',
        title: 'JSON malformado',
        status: 400,
        detail: 'O corpo da requisição não é um JSON válido.',
      });
    }

    const resultado = esquemaPedidoLoja.safeParse(json);
    if (!resultado.success) {
      opcoes.metricas.pedidoRecebido('invalido');
      return responderProblema(resposta, {
        type: 'about:blank',
        title: 'Pedido inválido',
        status: 422,
        detail: 'O pedido tem campos ausentes ou com valores inválidos.',
        erros: resultado.error.issues.map((problema) => ({
          campo: problema.path.join('.') || '(raiz)',
          mensagem: problema.message,
        })),
      });
    }

    const pedido = resultado.data;
    let recebimento: ResultadoRecebimento;
    try {
      recebimento = await opcoes.recebimento.receber(pedido, opcoes.relogio());
    } catch (erro) {
      requisicao.log.error({ err: erro, pedidoId: pedido.id }, 'não foi possível registrar o pedido');
      opcoes.metricas.pedidoRecebido('erro');
      return responderProblema(resposta, {
        type: 'about:blank',
        title: 'Serviço indisponível',
        status: 503,
        detail: 'Não foi possível registrar o pedido agora. Tente de novo em instantes.',
      });
    }

    const log = { pedidoId: pedido.id, loja: pedido.loja, itens: pedido.itens.length };
    switch (recebimento.tipo) {
      case 'novo':
        opcoes.metricas.pedidoRecebido('novo');
        requisicao.log.info(log, 'pedido recebido');
        return resposta.status(202).send({ id: pedido.id, status: 'RECEBIDO' });
      case 'repetido':
        opcoes.metricas.pedidoRecebido('repetido');
        requisicao.log.info({ ...log, status: recebimento.status }, 'pedido repetido, nada a fazer');
        return resposta.status(200).send({ id: pedido.id, status: recebimento.status });
      case 'conflito':
        requisicao.log.warn(log, 'pedido repetido com conteúdo diferente');
        opcoes.metricas.pedidoRecebido('conflito');
        return responderProblema(resposta, {
          type: 'about:blank',
          title: 'Pedido já recebido',
          status: 409,
          detail: `O pedido ${pedido.id} já foi recebido com outro conteúdo.`,
        });
    }
  });
};
