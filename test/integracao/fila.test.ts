import { pino } from 'pino';
import { ErroDefinitivo, iniciarConsumidor } from '../../src/fila/consumidor.js';
import { PublicadorRabbitmq } from '../../src/fila/publicador-rabbitmq.js';
import { declararTopologia, EXCHANGE_PEDIDOS, FILA_FALHAS, FILA_PEDIDOS } from '../../src/fila/topologia.js';
import type { MensagemPedido } from '../../src/pedidos/mensagem.js';
import type { IntegracaoErp, VendaRegistrada } from '../../src/erp/integracao.js';
import { ProcessamentoPedidos } from '../../src/pedidos/processamento.js';
import { RecebimentoComBanco } from '../../src/pedidos/recebimento.js';
import { GestaoPedidosComBanco } from '../../src/pedidos/gestao.js';
import { pedidoExemplo } from '../../scripts/pedido-exemplo.js';
import { esperarAte, subirInfra, type Infra } from './infra.js';

jest.setTimeout(180_000);

const ESPERAS_MS = [100, 200];

/** ERP de mentira: cada pedido recebe um roteiro de respostas, uma por tentativa. */
class ErpRoteirizado implements IntegracaoErp {
  readonly chamadas = new Map<string, number>();
  private readonly roteiros = new Map<string, ('ok' | 'temporario' | 'definitivo')[]>();

  roteiro(id: string, respostas: ('ok' | 'temporario' | 'definitivo')[]) {
    this.roteiros.set(id, respostas);
  }

  async enviar(mensagem: MensagemPedido): Promise<VendaRegistrada> {
    const vez = this.chamadas.get(mensagem.id) ?? 0;
    this.chamadas.set(mensagem.id, vez + 1);
    const resposta = this.roteiros.get(mensagem.id)?.[vez] ?? 'ok';
    if (resposta === 'temporario') throw new Error(`ERP fora do ar (chamada ${vez + 1})`);
    if (resposta === 'definitivo') throw new ErroDefinitivo('SKU não existe no ERP');
    return { idVenda: '00000000-0000-4000-8000-000000000001', totalCentavos: 13480 };
  }
}

let infra: Infra;
let erp: ErpRoteirizado;
let recebimento: RecebimentoComBanco;

beforeAll(async () => {
  infra = await subirInfra();
  await declararTopologia(infra.canal, ESPERAS_MS);
  erp = new ErpRoteirizado();
  recebimento = new RecebimentoComBanco(infra.pool, new PublicadorRabbitmq(infra.canal));

  // O worker roda num canal próprio, como num processo separado.
  const canalWorker = await infra.conexao.createConfirmChannel();
  await iniciarConsumidor({
    canal: canalWorker,
    esperasMs: ESPERAS_MS,
    prefetch: 5,
    tratador: new ProcessamentoPedidos(infra.pool, erp),
    log: pino({ level: process.env.LOG_TESTE ?? 'silent' }),
  });
});

afterAll(() => infra?.parar());

async function linhaDoPedido(id: string) {
  const { rows } = await infra.pool.query<{ status: string; tentativas: number; ultimo_erro: string | null; id_venda_erp: string | null; total_erp: string | null }>(
    "select status, tentativas, ultimo_erro, id_venda_erp, total_erp from pedido where loja = 'loja-fake' and id_externo = $1",
    [id],
  );
  return rows[0];
}

function esperarStatus(id: string, status: string) {
  return esperarAte(async () => {
    const linha = await linhaDoPedido(id);
    return linha?.status === status ? linha : undefined;
  });
}

async function pegarDaDlq(id: string) {
  return esperarAte(async () => {
    const mensagem = await infra.canal.get(FILA_FALHAS, { noAck: true });
    if (!mensagem) return undefined;
    return mensagem.properties.messageId === `loja-fake:${id}` ? mensagem : undefined;
  });
}

describe('recebimento', () => {
  it('grava o pedido uma vez só, mesmo recebido de novo', async () => {
    const pedido = pedidoExemplo({ id: 'REPETIDO-1' });

    expect(await recebimento.receber(pedido, new Date())).toEqual({ tipo: 'novo' });
    expect(await recebimento.receber(pedido, new Date())).toEqual({ tipo: 'repetido', status: expect.any(String) });
    expect(await recebimento.receber({ ...pedido, total: '0.00', itens: [] }, new Date())).toEqual({ tipo: 'conflito' });

    await esperarStatus('REPETIDO-1', 'PROCESSADO');
    expect(erp.chamadas.get('REPETIDO-1')).toBe(1);
  });

  it('se a publicação falhar, o reenvio da loja publica o pedido', async () => {
    const recebimentoSemFila = new RecebimentoComBanco(infra.pool, {
      publicar: async () => {
        throw new Error('broker fora');
      },
    });

    await expect(recebimentoSemFila.receber(pedidoExemplo({ id: 'SEM-FILA-1' }), new Date())).rejects.toThrow('broker fora');
    expect(await linhaDoPedido('SEM-FILA-1')).toMatchObject({ status: 'RECEBIDO' });

    expect(await recebimento.receber(pedidoExemplo({ id: 'SEM-FILA-1' }), new Date())).toEqual({ tipo: 'repetido', status: 'RECEBIDO' });
    await esperarStatus('SEM-FILA-1', 'PROCESSADO');
    expect(erp.chamadas.get('SEM-FILA-1')).toBe(1);
  });

  it('dez envios simultâneos do mesmo pedido geram um registro e uma mensagem', async () => {
    const pedido = pedidoExemplo({ id: 'CONCORRENTE-1' });
    const resultados = await Promise.all(Array.from({ length: 10 }, () => recebimento.receber(pedido, new Date())));

    expect(resultados.filter((resultado) => resultado.tipo === 'novo')).toHaveLength(1);
    await esperarStatus('CONCORRENTE-1', 'PROCESSADO');
    expect(erp.chamadas.get('CONCORRENTE-1')).toBe(1);
  });
});

describe('worker', () => {
  it('processa o pedido na primeira tentativa', async () => {
    await recebimento.receber(pedidoExemplo({ id: 'OK-1' }), new Date());

    expect(await esperarStatus('OK-1', 'PROCESSADO')).toMatchObject({
      tentativas: 1,
      ultimo_erro: null,
      id_venda_erp: '00000000-0000-4000-8000-000000000001',
      total_erp: '134.80',
    });
  });

  it('tenta de novo depois de falhas temporárias', async () => {
    erp.roteiro('RETRY-1', ['temporario', 'temporario', 'ok']);
    const inicio = Date.now();
    await recebimento.receber(pedidoExemplo({ id: 'RETRY-1' }), new Date());

    expect(await esperarStatus('RETRY-1', 'PROCESSADO')).toMatchObject({ tentativas: 3, ultimo_erro: null });
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(300); // 100 ms + 200 ms de espera
    expect(erp.chamadas.get('RETRY-1')).toBe(3);
  });

  it('desiste depois da última tentativa e manda para a DLQ', async () => {
    erp.roteiro('DLQ-1', ['temporario', 'temporario', 'temporario']);
    await recebimento.receber(pedidoExemplo({ id: 'DLQ-1' }), new Date());

    expect(await esperarStatus('DLQ-1', 'FALHOU')).toMatchObject({ tentativas: 3, ultimo_erro: 'ERP fora do ar (chamada 3)' });
    const naDlq = await pegarDaDlq('DLQ-1');
    expect(naDlq.properties.headers).toMatchObject({ 'x-tentativa': 3, 'x-erro': 'ERP fora do ar (chamada 3)' });
  });

  it('erro definitivo vai direto para a DLQ, sem novas tentativas', async () => {
    erp.roteiro('DEFINITIVO-1', ['definitivo']);
    await recebimento.receber(pedidoExemplo({ id: 'DEFINITIVO-1' }), new Date());

    expect(await esperarStatus('DEFINITIVO-1', 'FALHOU')).toMatchObject({ tentativas: 1 });
    await pegarDaDlq('DEFINITIVO-1');
    expect(erp.chamadas.get('DEFINITIVO-1')).toBe(1);
  });

  it('pedido com falha volta para a fila pelo reprocessamento e é processado', async () => {
    const gestao = new GestaoPedidosComBanco(infra.pool, new PublicadorRabbitmq(infra.canal));
    erp.roteiro('REPROCESSAR-1', ['definitivo', 'ok']);
    await recebimento.receber(pedidoExemplo({ id: 'REPROCESSAR-1' }), new Date());
    await esperarStatus('REPROCESSAR-1', 'FALHOU');

    const falhos = await gestao.listar({ status: 'FALHOU', pagina: 0, tamanho: 100 });
    expect(falhos.conteudo.map((pedido) => pedido.id)).toContain('REPROCESSAR-1');
    expect(falhos.conteudo.find((pedido) => pedido.id === 'REPROCESSAR-1')).toMatchObject({
      total: '134.80',
      ultimoErro: 'SKU não existe no ERP',
    });

    // dois cliques seguidos: só o primeiro reenvia
    expect(await gestao.reprocessar('loja-fake', 'REPROCESSAR-1')).toBe('reenviado');
    expect(await gestao.reprocessar('loja-fake', 'REPROCESSAR-1')).toBe('nao_falhou');
    expect(await gestao.reprocessar('loja-fake', 'NAO-EXISTE')).toBe('nao_encontrado');

    expect(await esperarStatus('REPROCESSAR-1', 'PROCESSADO')).toMatchObject({ tentativas: 1, ultimo_erro: null });
    expect(erp.chamadas.get('REPROCESSAR-1')).toBe(2);
  });

  it('mensagem entregue de novo depois de processada não chama o ERP outra vez', async () => {
    const pedido = pedidoExemplo({ id: 'DUPLICADA-1' });
    await recebimento.receber(pedido, new Date());
    await esperarStatus('DUPLICADA-1', 'PROCESSADO');

    // simula a redelivery do RabbitMQ publicando a mesma mensagem de novo
    await new PublicadorRabbitmq(infra.canal).publicar({ loja: pedido.loja, id: pedido.id, pedido, recebidoEm: new Date().toISOString() });
    await new Promise((resolver) => setTimeout(resolver, 500));

    expect(erp.chamadas.get('DUPLICADA-1')).toBe(1);
  });

  it('mensagem que não é JSON vai para a DLQ', async () => {
    await new Promise<void>((resolver, rejeitar) =>
      infra.canal.publish(EXCHANGE_PEDIDOS, 'pedido.recebido', Buffer.from('{quebrado'), { messageId: 'loja-fake:LIXO-1' }, (erro) =>
        erro ? rejeitar(erro) : resolver(),
      ),
    );

    const naDlq = await pegarDaDlq('LIXO-1');
    expect(naDlq.properties.headers?.['x-erro']).toBe('conteúdo não é JSON');
    expect((await infra.canal.checkQueue(FILA_PEDIDOS)).messageCount).toBe(0);
  });
});
