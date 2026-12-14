import { z } from 'zod';

/**
 * Valores monetários chegam como texto ("199.90") para não perder centavos em ponto flutuante.
 * Internamente tudo é comparado em centavos inteiros.
 */
const FORMATO_VALOR = /^\d{1,10}(\.\d{1,2})?$/;

/** Mesmo formato de SKU do Mini ERP, para o pedido chegar lá sem tradução. */
const FORMATO_SKU = /^[A-Z0-9][A-Z0-9._-]{0,39}$/;

const FORMATO_ID_PEDIDO = /^[A-Za-z0-9._-]{1,64}$/;

export function emCentavos(valor: string): number {
  const [inteiro = '0', fracao = ''] = valor.split('.');
  return Number(inteiro) * 100 + Number(fracao.padEnd(2, '0'));
}

const valorMonetario = z.string().regex(FORMATO_VALOR, 'use um valor como "199.90", com ponto e até 2 casas');

const esquemaItem = z.object({
  sku: z
    .string()
    .trim()
    .transform((sku) => sku.toUpperCase())
    .pipe(z.string().regex(FORMATO_SKU, 'SKU fora do formato aceito pelo ERP')),
  quantidade: z.number().int().min(1).max(1_000_000),
  precoUnitario: valorMonetario,
});

export const esquemaPedidoLoja = z
  .object({
    id: z.string().regex(FORMATO_ID_PEDIDO, 'id deve ter de 1 a 64 letras, números, ".", "_" ou "-"'),
    loja: z.string().trim().min(1).max(60),
    criadoEm: z.iso.datetime({ offset: true }),
    cliente: z.object({
      nome: z.string().trim().min(1).max(120),
      email: z.email(),
    }),
    itens: z.array(esquemaItem).min(1).max(100),
    total: valorMonetario,
  })
  .superRefine((pedido, contexto) => {
    const vistos = new Set<string>();
    pedido.itens.forEach((item, indice) => {
      if (vistos.has(item.sku)) {
        contexto.addIssue({
          code: 'custom',
          path: ['itens', indice, 'sku'],
          message: `SKU ${item.sku} repetido; some as quantidades em um único item`,
        });
      }
      vistos.add(item.sku);
    });

    const somaItens = pedido.itens.reduce((soma, item) => soma + emCentavos(item.precoUnitario) * item.quantidade, 0);
    if (somaItens !== emCentavos(pedido.total)) {
      contexto.addIssue({
        code: 'custom',
        path: ['total'],
        message: `total não confere com a soma dos itens (${(somaItens / 100).toFixed(2)})`,
      });
    }
  });

export type PedidoLoja = z.infer<typeof esquemaPedidoLoja>;
