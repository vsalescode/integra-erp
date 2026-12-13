import type { FastifyInstance } from 'fastify';
import { construirAplicacao } from '../src/aplicacao.js';
import { lerConfiguracao } from '../src/configuracao.js';
import { assinar } from '../src/pedidos/assinatura.js';
import { pino } from 'pino';
import { PublicadorEmMemoria } from '../src/pedidos/publicador.js';
import { RecebimentoEmMemoria } from '../src/pedidos/recebimento.js';
import { AMBIENTE_TESTE, SEGREDO_TESTE } from './suporte/ambiente.js';
import { pedidoExemplo } from '../scripts/pedido-exemplo.js';

const SEGREDO = SEGREDO_TESTE;
const AGORA = new Date('2026-12-13T13:00:00Z');
const ROTA = '/webhooks/loja/pedidos';

let app: FastifyInstance;
let publicador: PublicadorEmMemoria;

beforeEach(() => {
  publicador = new PublicadorEmMemoria();
  app = construirAplicacao({
    configuracao: lerConfiguracao(AMBIENTE_TESTE),
    recebimento: new RecebimentoEmMemoria(publicador),
    relogio: () => AGORA,
    log: pino({ level: 'silent' }),
  });
});

afterEach(() => app.close());

function enviar(corpo: string, opcoes: { segredo?: string; timestamp?: number; contentType?: string } = {}) {
  const timestamp = String(opcoes.timestamp ?? Math.floor(AGORA.getTime() / 1000));
  return app.inject({
    method: 'POST',
    url: ROTA,
    headers: {
      'content-type': opcoes.contentType ?? 'application/json',
      'x-loja-timestamp': timestamp,
      'x-loja-assinatura': assinar(opcoes.segredo ?? SEGREDO, timestamp, corpo),
    },
    payload: corpo,
  });
}

describe('POST /webhooks/loja/pedidos', () => {
  it('aceita pedido assinado e válido, responde 202 e publica o pedido', async () => {
    const resposta = await enviar(JSON.stringify(pedidoExemplo()));

    expect(resposta.statusCode).toBe(202);
    expect(resposta.json()).toEqual({ id: 'LOJA-000123', status: 'RECEBIDO' });
    expect(publicador.publicados).toHaveLength(1);
    expect(publicador.publicados[0]?.pedido.itens.map((item) => item.sku)).toEqual(['CAMISETA-P', 'CANECA-01']);
    expect(publicador.publicados[0]?.recebidoEm).toBe(AGORA.toISOString());
  });

  it('pedido reenviado com o mesmo conteúdo responde 200 e não publica de novo', async () => {
    const corpo = JSON.stringify(pedidoExemplo());
    await enviar(corpo);
    const resposta = await enviar(corpo);

    expect(resposta.statusCode).toBe(200);
    expect(resposta.json()).toEqual({ id: 'LOJA-000123', status: 'RECEBIDO' });
    expect(publicador.publicados).toHaveLength(1);
  });

  it('mesmo id com conteúdo diferente responde 409', async () => {
    await enviar(JSON.stringify(pedidoExemplo()));
    const outro = pedidoExemplo({ itens: [{ sku: 'CANECA-01', quantidade: 1, precoUnitario: '35.00' }], total: '35.00' });
    const resposta = await enviar(JSON.stringify(outro));

    expect(resposta.statusCode).toBe(409);
    expect(publicador.publicados).toHaveLength(1);
  });

  it('responde 503 quando não consegue publicar, e publica no reenvio', async () => {
    publicador.falharProximas = 1;
    const corpo = JSON.stringify(pedidoExemplo());

    expect((await enviar(corpo)).statusCode).toBe(503);
    const reenvio = await enviar(corpo);
    expect(reenvio.statusCode).toBe(200);
    expect(reenvio.json()).toEqual({ id: 'LOJA-000123', status: 'RECEBIDO' });
    expect(publicador.publicados).toHaveLength(1);
  });

  it('confere a assinatura sobre os bytes exatos, mesmo com espaços e acentos', async () => {
    const corpo = JSON.stringify(pedidoExemplo({ cliente: { nome: 'João Conceição', email: 'joao@example.com' } }), null, 2);
    expect((await enviar(corpo)).statusCode).toBe(202);
  });

  it('recusa sem assinatura com 401 e não publica', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: ROTA,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(pedidoExemplo()),
    });

    expect(resposta.statusCode).toBe(401);
    expect(resposta.headers['content-type']).toContain('application/problem+json');
    expect(publicador.publicados).toHaveLength(0);
  });

  it('recusa assinatura com outro segredo', async () => {
    const resposta = await enviar(JSON.stringify(pedidoExemplo()), { segredo: 'segredo-de-outra-loja-qualquer-000000' });
    expect(resposta.statusCode).toBe(401);
  });

  it('recusa requisição antiga reenviada (replay)', async () => {
    const dezMinutosAtras = Math.floor(AGORA.getTime() / 1000) - 600;
    const resposta = await enviar(JSON.stringify(pedidoExemplo()), { timestamp: dezMinutosAtras });
    expect(resposta.statusCode).toBe(401);
  });

  it('responde 422 com a lista de campos inválidos', async () => {
    const resposta = await enviar(JSON.stringify(pedidoExemplo({ total: '1.00' })));

    expect(resposta.statusCode).toBe(422);
    expect(resposta.json()).toMatchObject({
      title: 'Pedido inválido',
      status: 422,
      erros: [{ campo: 'total', mensagem: expect.stringContaining('134.80') }],
    });
    expect(publicador.publicados).toHaveLength(0);
  });

  it('responde 400 para JSON malformado mesmo com assinatura válida', async () => {
    const resposta = await enviar('{"id": ');
    expect(resposta.statusCode).toBe(400);
    expect(resposta.json().title).toBe('JSON malformado');
  });

  it('responde 415 para Content-Type que não é JSON', async () => {
    const resposta = await enviar('id=1', { contentType: 'text/plain' });
    expect(resposta.statusCode).toBe(415);
    expect(resposta.headers['content-type']).toContain('application/problem+json');
  });

  it('responde 413 para corpo acima de 256 KB', async () => {
    const resposta = await enviar(JSON.stringify({ lixo: 'x'.repeat(300 * 1024) }));
    expect(resposta.statusCode).toBe(413);
  });
});

describe('rotas gerais', () => {
  it('GET /saude responde UP', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/saude' });
    expect(resposta.json()).toEqual({ status: 'UP' });
  });

  it('devolve o x-request-id recebido, para rastrear a requisição nos logs', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/saude', headers: { 'x-request-id': 'abc-123' } });
    expect(resposta.headers['x-request-id']).toBe('abc-123');
  });

  it('responde 404 em Problem Details para rota inexistente', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/nao-existe' });
    expect(resposta.statusCode).toBe(404);
    expect(resposta.json().title).toBe('Rota não encontrada');
  });
});
