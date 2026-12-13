import { lerConfiguracao } from '../src/configuracao.js';

const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';

describe('lerConfiguracao', () => {
  it('usa padrões quando só o segredo é informado', () => {
    expect(lerConfiguracao({ SEGREDO_WEBHOOK_LOJA: SEGREDO })).toEqual({
      porta: 3000,
      nivelLog: 'info',
      segredoWebhookLoja: SEGREDO,
      toleranciaAssinaturaSegundos: 300,
    });
  });

  it('lê porta e tolerância como números', () => {
    const configuracao = lerConfiguracao({ SEGREDO_WEBHOOK_LOJA: SEGREDO, PORTA: '8080', TOLERANCIA_ASSINATURA_SEGUNDOS: '60' });
    expect(configuracao.porta).toBe(8080);
    expect(configuracao.toleranciaAssinaturaSegundos).toBe(60);
  });

  it('falha com mensagem clara sem segredo ou com segredo curto', () => {
    expect(() => lerConfiguracao({})).toThrow(/SEGREDO_WEBHOOK_LOJA/);
    expect(() => lerConfiguracao({ SEGREDO_WEBHOOK_LOJA: 'curto' })).toThrow(/32 caracteres/);
  });
});
