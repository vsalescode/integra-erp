import type { Pool } from 'pg';
import type { MensagemPedido, StatusPedido } from './mensagem.js';
import type { PedidoLoja } from './pedido.js';
import type { PublicadorPedidos } from './publicador.js';

export interface ResumoPedido {
  loja: string;
  id: string;
  status: StatusPedido;
  tentativas: number;
  ultimoErro: string | null;
  total: string;
  totalErp: string | null;
  idVendaErp: string | null;
  recebidoEm: string;
  atualizadoEm: string;
}

export interface PaginaPedidos {
  conteudo: ResumoPedido[];
  pagina: number;
  tamanho: number;
  totalElementos: number;
}

export type ResultadoReprocessamento = 'reenviado' | 'nao_encontrado' | 'nao_falhou';

export interface GestaoPedidos {
  listar(filtro: { status?: StatusPedido; pagina: number; tamanho: number }): Promise<PaginaPedidos>;
  reprocessar(loja: string, id: string): Promise<ResultadoReprocessamento>;
}

interface LinhaPedido {
  loja: string;
  id_externo: string;
  status: StatusPedido;
  tentativas: number;
  ultimo_erro: string | null;
  total: string;
  total_erp: string | null;
  id_venda_erp: string | null;
  recebido_em: Date;
  atualizado_em: Date;
}

/** Consulta e reprocessamento dos pedidos, usados pelo painel. */
export class GestaoPedidosComBanco implements GestaoPedidos {
  constructor(
    private readonly pool: Pool,
    private readonly publicador: PublicadorPedidos,
  ) {}

  async listar(filtro: { status?: StatusPedido; pagina: number; tamanho: number }): Promise<PaginaPedidos> {
    const parametros: unknown[] = [filtro.tamanho, filtro.pagina * filtro.tamanho];
    let onde = '';
    if (filtro.status) {
      parametros.push(filtro.status);
      onde = 'where status = $3';
    }
    const { rows } = await this.pool.query<LinhaPedido & { total_elementos: string }>(
      `select loja, id_externo, status, tentativas, ultimo_erro, conteudo->>'total' as total, total_erp::text,
              id_venda_erp::text, recebido_em, atualizado_em, count(*) over () as total_elementos
       from pedido ${onde}
       order by atualizado_em desc, loja, id_externo
       limit $1 offset $2`,
      parametros,
    );
    return {
      conteudo: rows.map((linha) => ({
        loja: linha.loja,
        id: linha.id_externo,
        status: linha.status,
        tentativas: linha.tentativas,
        ultimoErro: linha.ultimo_erro,
        total: linha.total,
        totalErp: linha.total_erp,
        idVendaErp: linha.id_venda_erp,
        recebidoEm: linha.recebido_em.toISOString(),
        atualizadoEm: linha.atualizado_em.toISOString(),
      })),
      pagina: filtro.pagina,
      tamanho: filtro.tamanho,
      totalElementos: Number(rows[0]?.total_elementos ?? 0),
    };
  }

  /**
   * Volta o pedido para RECEBIDO, zera as tentativas e publica de novo. O update só pega
   * pedido FALHOU (ou RECEBIDO que nunca chegou à fila), então dois cliques no botão não
   * geram duas mensagens.
   */
  async reprocessar(loja: string, id: string): Promise<ResultadoReprocessamento> {
    const { rows } = await this.pool.query<{ conteudo: PedidoLoja; recebido_em: Date }>(
      `update pedido
       set status = 'RECEBIDO', tentativas = 0, ultimo_erro = null, publicado_em = null, atualizado_em = now()
       where loja = $1 and id_externo = $2
         and (status = 'FALHOU' or (status = 'RECEBIDO' and publicado_em is null))
       returning conteudo, recebido_em`,
      [loja, id],
    );
    const linha = rows[0];
    if (!linha) {
      const existe = await this.pool.query('select 1 from pedido where loja = $1 and id_externo = $2', [loja, id]);
      return existe.rowCount === 0 ? 'nao_encontrado' : 'nao_falhou';
    }

    const mensagem: MensagemPedido = { loja, id, pedido: linha.conteudo, recebidoEm: linha.recebido_em.toISOString() };
    await this.publicador.publicar(mensagem);
    await this.pool.query('update pedido set publicado_em = now() where loja = $1 and id_externo = $2', [loja, id]);
    return 'reenviado';
  }
}
