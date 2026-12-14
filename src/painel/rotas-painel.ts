import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { responderProblema } from '../http/problemas.js';
import type { GestaoPedidos } from '../pedidos/gestao.js';

export interface OpcoesRotasPainel {
  gestao: GestaoPedidos;
  tokenAdmin: string;
}

const ARQUIVO_PAINEL = join(__dirname, '..', '..', 'painel', 'index.html');

const esquemaFiltro = z.object({
  status: z.enum(['RECEBIDO', 'PROCESSADO', 'FALHOU']).optional(),
  pagina: z.coerce.number().int().min(0).default(0),
  tamanho: z.coerce.number().int().min(1).max(100).default(20),
});

function tokenConfere(requisicao: FastifyRequest, esperado: string): boolean {
  const recebido = Buffer.from(requisicao.headers.authorization ?? '');
  const correto = Buffer.from(`Bearer ${esperado}`);
  return recebido.length === correto.length && timingSafeEqual(recebido, correto);
}

/** Página do painel e a API que ela usa. A API exige Authorization: Bearer <TOKEN_ADMIN>. */
export const rotasPainel: FastifyPluginAsync<OpcoesRotasPainel> = async (app, opcoes) => {
  app.get('/painel', async (_requisicao, resposta) => {
    resposta.type('text/html; charset=utf-8').header('cache-control', 'no-store');
    return readFile(ARQUIVO_PAINEL, 'utf8');
  });

  app.register(async (admin) => {
    admin.addHook('onRequest', async (requisicao, resposta) => {
      if (!tokenConfere(requisicao, opcoes.tokenAdmin)) {
        return responderProblema(resposta, {
          type: 'about:blank',
          title: 'Não autorizado',
          status: 401,
          detail: 'Envie o cabeçalho Authorization: Bearer <TOKEN_ADMIN>.',
        });
      }
    });

    admin.get('/admin/pedidos', async (requisicao, resposta) => {
      const filtro = esquemaFiltro.safeParse(requisicao.query);
      if (!filtro.success) {
        return responderProblema(resposta, {
          type: 'about:blank',
          title: 'Filtro inválido',
          status: 400,
          detail: filtro.error.issues.map((problema) => `${problema.path.join('.')}: ${problema.message}`).join('; '),
        });
      }
      const { status, pagina, tamanho } = filtro.data;
      return opcoes.gestao.listar(status ? { status, pagina, tamanho } : { pagina, tamanho });
    });

    admin.post<{ Params: { loja: string; id: string } }>('/admin/pedidos/:loja/:id/reprocessar', async (requisicao, resposta) => {
      const { loja, id } = requisicao.params;
      const resultado = await opcoes.gestao.reprocessar(loja, id);
      if (resultado === 'nao_encontrado') {
        return responderProblema(resposta, {
          type: 'about:blank',
          title: 'Pedido não encontrado',
          status: 404,
          detail: `Não existe o pedido ${id} da loja ${loja}.`,
        });
      }
      if (resultado === 'nao_falhou') {
        return responderProblema(resposta, {
          type: 'about:blank',
          title: 'Pedido não está com falha',
          status: 409,
          detail: 'Só pedidos com status FALHOU podem ser reprocessados.',
        });
      }
      requisicao.log.info({ loja, pedidoId: id }, 'pedido reenviado para a fila pelo painel');
      return resposta.status(202).send({ loja, id, status: 'RECEBIDO' });
    });
  });
};
