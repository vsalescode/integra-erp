import { lerConfiguracao } from '../src/configuracao.js';
import { AMBIENTE_TESTE } from './suporte/ambiente.js';

describe('lerConfiguracao', () => {
  it('usa os padrões para o que não foi informado', () => {
    expect(lerConfiguracao(AMBIENTE_TESTE)).toEqual({
      porta: 3000,
      nivelLog: 'info',
      segredoWebhookLoja: AMBIENTE_TESTE.SEGREDO_WEBHOOK_LOJA,
      toleranciaAssinaturaSegundos: 300,
      urlBanco: AMBIENTE_TESTE.URL_BANCO,
      urlRabbitmq: AMBIENTE_TESTE.URL_RABBITMQ,
      esperasRetryMs: [5000, 30000, 120000],
      prefetchWorker: 10,
      urlMiniErp: undefined,
      timeoutMiniErpMs: 5000,
      tokenAdmin: undefined,
      portaMetricasWorker: 9464,
    });
  });

  it('converte números e a lista de esperas', () => {
    const configuracao = lerConfiguracao({ ...AMBIENTE_TESTE, PORTA: '8080', ESPERAS_RETRY_MS: '100,200' });
    expect(configuracao.porta).toBe(8080);
    expect(configuracao.esperasRetryMs).toEqual([100, 200]);
  });

  it('trata variável vazia como não definida', () => {
    const configuracao = lerConfiguracao({ ...AMBIENTE_TESTE, TOKEN_ADMIN: '', URL_MINI_ERP: '' });
    expect(configuracao.tokenAdmin).toBeUndefined();
    expect(configuracao.urlMiniErp).toBeUndefined();
  });

  it('falha logo quando falta algo obrigatório', () => {
    expect(() => lerConfiguracao({})).toThrow(/SEGREDO_WEBHOOK_LOJA[\s\S]*URL_BANCO[\s\S]*URL_RABBITMQ/);
    expect(() => lerConfiguracao({ ...AMBIENTE_TESTE, SEGREDO_WEBHOOK_LOJA: 'curto' })).toThrow(/32 caracteres/);
    expect(() => lerConfiguracao({ ...AMBIENTE_TESTE, ESPERAS_RETRY_MS: '5s,30s' })).toThrow(/ESPERAS_RETRY_MS/);
  });
});
