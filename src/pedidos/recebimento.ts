import type { Pool } from 'pg';
import { hashDoPedido, type MensagemPedido, type StatusPedido } from './mensagem.js';
import type { PedidoLoja } from './pedido.js';
import type { PublicadorPedidos } from './publicador.js';

export type ResultadoRecebimento =
  | { tipo: 'novo' }
  | { tipo: 'repetido'; status: StatusPedido }
  | { tipo: 'conflito' };

export interface RecebimentoPedidos {
  receber(pedido: PedidoLoja, recebidoEm: Date): Promise<ResultadoRecebimento>;
}

function mensagemDe(pedido: PedidoLoja, recebidoEm: Date): MensagemPedido {
  return { loja: pedido.loja, id: pedido.id, pedido, recebidoEm: recebidoEm.toISOString() };
}

/**
 * Grava o pedido, publica na fila e marca publicado_em.
 *
 * A gravação vem antes da publicação para o worker sempre achar a linha no banco.
 * Se a publicação falhar, a loja recebe 503 e reenvia; no reenvio, o pedido já existe
 * sem publicado_em e é publicado de novo. A chave (loja, id) impede que entre duas vezes.
 */
export class RecebimentoComBanco implements RecebimentoPedidos {
  constructor(
    private readonly pool: Pool,
    private readonly publicador: PublicadorPedidos,
  ) {}

  async receber(pedido: PedidoLoja, recebidoEm: Date): Promise<ResultadoRecebimento> {
    const hash = hashDoPedido(pedido);
    const inserido = await this.pool.query(
      `insert into pedido (loja, id_externo, conteudo, hash_conteudo, status, recebido_em, atualizado_em)
       values ($1, $2, $3, $4, 'RECEBIDO', $5, $5)
       on conflict (loja, id_externo) do nothing`,
      [pedido.loja, pedido.id, JSON.stringify(pedido), hash, recebidoEm],
    );

    if (inserido.rowCount === 1) {
      await this.publicar(pedido, recebidoEm);
      return { tipo: 'novo' };
    }

    const { rows } = await this.pool.query<{ hash_conteudo: string; status: StatusPedido; publicado_em: Date | null; recebido_em: Date }>(
      'select hash_conteudo, status, publicado_em, recebido_em from pedido where loja = $1 and id_externo = $2',
      [pedido.loja, pedido.id],
    );
    const existente = rows[0];
    if (!existente) throw new Error(`pedido ${pedido.id} não encontrado depois do conflito`);
    if (existente.hash_conteudo !== hash) return { tipo: 'conflito' };

    if (existente.publicado_em === null) {
      await this.publicar(pedido, existente.recebido_em);
    }
    return { tipo: 'repetido', status: existente.status };
  }

  private async publicar(pedido: PedidoLoja, recebidoEm: Date): Promise<void> {
    await this.publicador.publicar(mensagemDe(pedido, recebidoEm));
    await this.pool.query(
      'update pedido set publicado_em = now() where loja = $1 and id_externo = $2 and publicado_em is null',
      [pedido.loja, pedido.id],
    );
  }
}

/** Versão sem banco, usada nos testes da rota. */
export class RecebimentoEmMemoria implements RecebimentoPedidos {
  private readonly pedidos = new Map<string, { hash: string; status: StatusPedido; publicado: boolean }>();

  constructor(private readonly publicador: PublicadorPedidos) {}

  async receber(pedido: PedidoLoja, recebidoEm: Date): Promise<ResultadoRecebimento> {
    const chave = `${pedido.loja}:${pedido.id}`;
    const hash = hashDoPedido(pedido);
    let registro = this.pedidos.get(chave);
    const novo = !registro;
    if (!registro) {
      registro = { hash, status: 'RECEBIDO', publicado: false };
      this.pedidos.set(chave, registro);
    } else if (registro.hash !== hash) {
      return { tipo: 'conflito' };
    }
    if (!registro.publicado) {
      await this.publicador.publicar(mensagemDe(pedido, recebidoEm));
      registro.publicado = true;
    }
    return novo ? { tipo: 'novo' } : { tipo: 'repetido', status: registro.status };
  }
}
