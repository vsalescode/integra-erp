import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { construirAplicacao } from '../src/aplicacao.js';
import { lerConfiguracao } from '../src/configuracao.js';
import { MetricasApi } from '../src/metricas.js';
import { assinar } from '../src/pedidos/assinatura.js';
import type { GestaoPedidos, ResultadoReprocessamento } from '../src/pedidos/gestao.js';
import { PublicadorEmMemoria } from '../src/pedidos/publicador.js';
import { RecebimentoEmMemoria } from '../src/pedidos/recebimento.js';
import { pedidoExemplo } from '../scripts/pedido-exemplo.js';
import { AMBIENTE_TESTE, SEGREDO_TESTE } from './suporte/ambiente.js';

const TOKEN = 'token-de-teste-com-pelo-menos-32-caracteres';
const AUTORIZACAO = { authorization: `Bearer ${TOKEN}` };

class GestaoFalsa implements GestaoPedidos {
  reprocessados: string[] = [];
  resposta: ResultadoReprocessamento = 'reenviado';

  async listar(filtro: { status?: string; pagina: number; tamanho: number }) {
    return { conteudo: [], pagina: filtro.pagina, tamanho: filtro.tamanho, totalElementos: filtro.status === 'FALHOU' ? 3 : 10 };
  }

  async reprocessar(loja: string, id: string) {
    this.reprocessados.push(`${loja}:${id}`);
    return this.resposta;
  }
}

let app: FastifyInstance;
let gestao: GestaoFalsa;
let metricas: MetricasApi;

beforeEach(() => {
  gestao = new GestaoFalsa();
  metricas = new MetricasApi();
  app = construirAplicacao({
    configuracao: lerConfiguracao({ ...AMBIENTE_TESTE, TOKEN_ADMIN: TOKEN }),
    recebimento: new RecebimentoEmMemoria(new PublicadorEmMemoria()),
    gestao,
    metricas,
    log: pino({ level: 'silent' }),
  });
});

afterEach(() => app.close());

describe('painel de pedidos', () => {
  it('serve a página do painel', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/painel' });
    expect(resposta.statusCode).toBe(200);
    expect(resposta.headers['content-type']).toContain('text/html');
    expect(resposta.body).toContain('Reprocessar');
  });

  it.each([undefined, 'Bearer errado', `Bearer ${TOKEN}x`])('recusa a API sem o token certo (%s)', async (autorizacao) => {
    const resposta = await app.inject({
      method: 'GET',
      url: '/admin/pedidos',
      headers: autorizacao ? { authorization: autorizacao } : {},
    });
    expect(resposta.statusCode).toBe(401);
  });

  it('lista com filtro de status e paginação', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/admin/pedidos?status=FALHOU&pagina=1&tamanho=5', headers: AUTORIZACAO });
    expect(resposta.statusCode).toBe(200);
    expect(resposta.json()).toEqual({ conteudo: [], pagina: 1, tamanho: 5, totalElementos: 3 });
  });

  it('recusa filtro inválido', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/admin/pedidos?status=QUALQUER', headers: AUTORIZACAO });
    expect(resposta.statusCode).toBe(400);
  });

  it.each([
    ['reenviado', 202],
    ['nao_encontrado', 404],
    ['nao_falhou', 409],
  ] as const)('reprocessar com resultado %s responde %i', async (resultado, status) => {
    gestao.resposta = resultado;
    const resposta = await app.inject({ method: 'POST', url: '/admin/pedidos/loja-fake/LOJA-1/reprocessar', headers: AUTORIZACAO });
    expect(resposta.statusCode).toBe(status);
    expect(gestao.reprocessados).toEqual(['loja-fake:LOJA-1']);
  });

  it('sem TOKEN_ADMIN o painel não existe', async () => {
    const semToken = construirAplicacao({
      configuracao: lerConfiguracao(AMBIENTE_TESTE),
      recebimento: new RecebimentoEmMemoria(new PublicadorEmMemoria()),
      gestao,
      log: pino({ level: 'silent' }),
    });
    expect((await semToken.inject({ method: 'GET', url: '/admin/pedidos', headers: AUTORIZACAO })).statusCode).toBe(404);
    await semToken.close();
  });
});

describe('métricas', () => {
  it('conta pedidos recebidos por resultado e o tempo das requisições por rota', async () => {
    const corpo = JSON.stringify(pedidoExemplo());
    const timestamp = String(Math.floor(Date.now() / 1000));
    const enviar = (assinatura: string) =>
      app.inject({
        method: 'POST',
        url: '/webhooks/loja/pedidos',
        headers: { 'content-type': 'application/json', 'x-loja-timestamp': timestamp, 'x-loja-assinatura': assinatura },
        payload: corpo,
      });
    await enviar(assinar(SEGREDO_TESTE, timestamp, corpo));
    await enviar(assinar(SEGREDO_TESTE, timestamp, corpo));
    await enviar('sha256=errada');

    const resposta = await app.inject({ method: 'GET', url: '/metricas' });

    expect(resposta.statusCode).toBe(200);
    expect(resposta.body).toContain('pedidos_recebidos_total{resultado="novo",servico="api"} 1');
    expect(resposta.body).toContain('pedidos_recebidos_total{resultado="repetido",servico="api"} 1');
    expect(resposta.body).toContain('pedidos_recebidos_total{resultado="assinatura_invalida",servico="api"} 1');
    const linhaHttp = resposta.body
      .split("\n")
      .find((linha) => linha.startsWith('http_requisicoes_duracao_segundos_count') && linha.includes('status="202"'));
    expect(linhaHttp).toContain('rota="/webhooks/loja/pedidos"');
    expect(linhaHttp).toMatch(/ 1$/);
  });
});
