import type { PedidoLoja } from '../src/pedidos/pedido.js';

/** Pedido válido da loja fake, usado pelo script de envio e pelos testes. */
export function pedidoExemplo(sobrescrever: Partial<PedidoLoja> = {}): PedidoLoja {
  return {
    id: 'LOJA-000123',
    loja: 'loja-fake',
    criadoEm: '2026-12-13T10:00:00-03:00',
    cliente: { nome: 'Maria Souza', email: 'maria@example.com' },
    itens: [
      { sku: 'CAMISETA-P', quantidade: 2, precoUnitario: '49.90' },
      { sku: 'CANECA-01', quantidade: 1, precoUnitario: '35.00' },
    ],
    total: '134.80',
    ...sobrescrever,
  };
}
