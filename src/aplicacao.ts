import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Configuracao } from './configuracao.js';
import { responderProblema } from './http/problemas.js';
import { criarLogger } from './log.js';
import { MetricasApi } from './metricas.js';
import { rotasPainel } from './painel/rotas-painel.js';
import type { GestaoPedidos } from './pedidos/gestao.js';
import type { RecebimentoPedidos } from './pedidos/recebimento.js';
import { rotasWebhook } from './pedidos/rotas-webhook.js';

export interface DependenciasAplicacao {
  configuracao: Configuracao;
  recebimento: RecebimentoPedidos;
  relogio?: () => Date;
  log?: FastifyBaseLogger;
  metricas?: MetricasApi;
  /** Sem gestão ou sem TOKEN_ADMIN, o painel não é registrado. */
  gestao?: GestaoPedidos;
}

export function construirAplicacao(dependencias: DependenciasAplicacao): FastifyInstance {
  const { configuracao, recebimento, relogio = () => new Date(), metricas = new MetricasApi() } = dependencias;

  const app = Fastify({
    loggerInstance: dependencias.log ?? criarLogger(configuracao.nivelLog, 'api'),
    requestIdHeader: 'x-request-id',
  });

  app.addHook('onSend', async (requisicao, resposta) => {
    resposta.header('x-request-id', requisicao.id);
  });

  // Rota com parâmetros vira o modelo (/admin/pedidos/:loja/:id/reprocessar), para não criar uma série por pedido.
  app.addHook('onResponse', async (requisicao, resposta) => {
    metricas.duracaoHttp.observe(
      { metodo: requisicao.method, rota: requisicao.routeOptions.url ?? 'nao_encontrada', status: String(resposta.statusCode) },
      resposta.elapsedTime / 1000,
    );
  });

  app.get('/saude', async () => ({ status: 'UP' }));

  app.get('/metricas', async (_requisicao, resposta) => {
    resposta.type(metricas.registro.contentType);
    return metricas.registro.metrics();
  });

  app.register(rotasWebhook, {
    segredo: configuracao.segredoWebhookLoja,
    toleranciaSegundos: configuracao.toleranciaAssinaturaSegundos,
    recebimento,
    relogio,
    metricas,
  });

  if (dependencias.gestao && configuracao.tokenAdmin) {
    app.register(rotasPainel, { gestao: dependencias.gestao, tokenAdmin: configuracao.tokenAdmin });
  }

  app.setNotFoundHandler((requisicao, resposta) =>
    responderProblema(resposta, {
      type: 'about:blank',
      title: 'Rota não encontrada',
      status: 404,
      detail: `Não existe ${requisicao.method} ${requisicao.url}.`,
    }),
  );

  app.setErrorHandler((erro: { statusCode?: number; message: string }, requisicao, resposta) => {
    const status = erro.statusCode ?? 500;
    if (status >= 500) {
      requisicao.log.error({ err: erro }, 'erro inesperado');
      return responderProblema(resposta, {
        type: 'about:blank',
        title: 'Erro interno',
        status: 500,
        detail: 'Ocorreu um erro inesperado. Tente novamente mais tarde.',
      });
    }
    // Erros do próprio Fastify (corpo grande demais, Content-Type não suportado etc.).
    return responderProblema(resposta, {
      type: 'about:blank',
      title: 'Requisição inválida',
      status,
      detail: erro.message,
    });
  });

  return app;
}
