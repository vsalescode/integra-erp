/**
 * Simula uma loja virtual enviando um pedido assinado ao webhook.
 *
 * Uso: npm run loja:enviar [-- --id LOJA-000999] [-- --assinatura-errada]
 * Variáveis: URL_WEBHOOK (padrão http://localhost:3000/webhooks/loja/pedidos) e SEGREDO_WEBHOOK_LOJA.
 */
import { parseArgs } from 'node:util';
import { assinar, CABECALHO_ASSINATURA, CABECALHO_TIMESTAMP } from '../src/pedidos/assinatura.js';
import { pedidoExemplo } from './pedido-exemplo.js';

async function enviar(): Promise<void> {
  const { values: argumentos } = parseArgs({
    options: {
      id: { type: 'string' },
      'assinatura-errada': { type: 'boolean', default: false },
    },
  });

  const url = process.env.URL_WEBHOOK ?? 'http://localhost:3000/webhooks/loja/pedidos';
  const segredo = process.env.SEGREDO_WEBHOOK_LOJA;
  if (!segredo) {
    throw new Error('Defina SEGREDO_WEBHOOK_LOJA com o mesmo valor usado pelo servidor.');
  }

  const id = argumentos.id ?? `LOJA-${Date.now()}`;
  const corpo = JSON.stringify(pedidoExemplo({ id, criadoEm: new Date().toISOString() }));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const assinatura = argumentos['assinatura-errada'] ? assinar('segredo-errado', timestamp, corpo) : assinar(segredo, timestamp, corpo);

  const resposta = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [CABECALHO_TIMESTAMP]: timestamp,
      [CABECALHO_ASSINATURA]: assinatura,
    },
    body: corpo,
  });

  console.log(`${resposta.status} ${resposta.statusText}`);
  console.log(await resposta.text());
}

enviar().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
