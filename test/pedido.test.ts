import { emCentavos, esquemaPedidoLoja } from '../src/pedidos/pedido.js';
import { pedidoExemplo } from '../scripts/pedido-exemplo.js';

function camposComErro(dados: unknown): string[] {
  const resultado = esquemaPedidoLoja.safeParse(dados);
  return resultado.success ? [] : resultado.error.issues.map((problema) => problema.path.join('.'));
}

describe('emCentavos', () => {
  it.each([
    ['0', 0],
    ['10', 1000],
    ['10.5', 1050],
    ['10.05', 1005],
    ['199.90', 19990],
  ])('converte %s em %i centavos', (valor, esperado) => {
    expect(emCentavos(valor)).toBe(esperado);
  });
});

describe('esquemaPedidoLoja', () => {
  it('aceita o pedido de exemplo', () => {
    expect(esquemaPedidoLoja.safeParse(pedidoExemplo()).success).toBe(true);
  });

  it('normaliza o SKU para maiúsculas, como o Mini ERP', () => {
    const pedido = pedidoExemplo({
      itens: [{ sku: ' camiseta-p ', quantidade: 1, precoUnitario: '10.00' }],
      total: '10.00',
    });
    expect(esquemaPedidoLoja.parse(pedido).itens[0]?.sku).toBe('CAMISETA-P');
  });

  it('recusa total diferente da soma dos itens', () => {
    expect(camposComErro(pedidoExemplo({ total: '134.81' }))).toEqual(['total']);
  });

  it('soma em centavos sem erro de ponto flutuante', () => {
    // 0.1 + 0.2 em float daria 0.30000000000000004
    const pedido = pedidoExemplo({
      itens: [
        { sku: 'A', quantidade: 1, precoUnitario: '0.10' },
        { sku: 'B', quantidade: 1, precoUnitario: '0.20' },
      ],
      total: '0.30',
    });
    expect(camposComErro(pedido)).toEqual([]);
  });

  it('recusa SKU repetido no mesmo pedido', () => {
    const pedido = pedidoExemplo({
      itens: [
        { sku: 'CANECA-01', quantidade: 1, precoUnitario: '35.00' },
        { sku: 'caneca-01', quantidade: 1, precoUnitario: '35.00' },
      ],
      total: '70.00',
    });
    expect(camposComErro(pedido)).toEqual(['itens.1.sku']);
  });

  it.each([
    ['valor com vírgula', { precoUnitario: '49,90' }],
    ['valor como número', { precoUnitario: 49.9 }],
    ['quantidade zero', { quantidade: 0 }],
    ['quantidade fracionada', { quantidade: 1.5 }],
    ['SKU com espaço', { sku: 'CAMISETA P' }],
  ])('recusa item com %s', (_caso, alteracao) => {
    const pedido = pedidoExemplo({
      itens: [{ sku: 'CAMISETA-P', quantidade: 1, precoUnitario: '49.90', ...alteracao } as never],
      total: '49.90',
    });
    expect(camposComErro(pedido).some((campo) => campo.startsWith('itens.0.'))).toBe(true);
  });

  it('recusa pedido sem itens, sem cliente válido e com data sem fuso', () => {
    const pedido = {
      ...pedidoExemplo(),
      itens: [],
      total: '0',
      cliente: { nome: '', email: 'nao-e-email' },
      criadoEm: '2026-12-13 10:00',
    };
    expect(camposComErro(pedido)).toEqual(expect.arrayContaining(['itens', 'cliente.nome', 'cliente.email', 'criadoEm']));
  });
});
