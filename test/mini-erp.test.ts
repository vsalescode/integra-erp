import { ErroDefinitivo } from '../src/fila/consumidor.js';
import { ErroTemporarioErp, IntegracaoMiniErp } from '../src/erp/mini-erp.js';
import type { MensagemPedido } from '../src/pedidos/mensagem.js';
import { pedidoExemplo } from '../scripts/pedido-exemplo.js';

const PRODUTOS: Record<string, { identificador: string; ativo: boolean }> = {
  'CAMISETA-P': { identificador: '11111111-1111-4111-8111-111111111111', ativo: true },
  'CANECA-01': { identificador: '22222222-2222-4222-8222-222222222222', ativo: true },
  'VELHO-01': { identificador: '33333333-3333-4333-8333-333333333333', ativo: false },
};

interface Chamada {
  metodo: string;
  url: URL;
  cabecalhos: Record<string, string>;
  corpo: unknown;
}

function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
}

/** Mini ERP de mentira: responde produtos por SKU e registra vendas, ou devolve a resposta configurada. */
function criarErp(respostaVenda: () => Response | Promise<Response> = () => json(201, { identificador: 'venda-1', total: 134.8 })) {
  const chamadas: Chamada[] = [];
  const falso: typeof fetch = async (entrada, init) => {
    const url = new URL(String(entrada));
    chamadas.push({
      metodo: init?.method ?? 'GET',
      url,
      cabecalhos: (init?.headers ?? {}) as Record<string, string>,
      corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (url.pathname === '/api/produtos') {
      const sku = url.searchParams.get('sku') ?? '';
      const produto = PRODUTOS[sku];
      return json(200, { conteudo: produto ? [{ ...produto, sku }] : [], totalElementos: produto ? 1 : 0 });
    }
    return respostaVenda();
  };
  const erp = new IntegracaoMiniErp({ urlBase: 'http://mini-erp:8080', timeoutMs: 200, fetch: falso });
  return { erp, chamadas };
}

function mensagem(sobrescrever: Partial<MensagemPedido['pedido']> = {}): MensagemPedido {
  const pedido = pedidoExemplo(sobrescrever);
  return { loja: pedido.loja, id: pedido.id, pedido, recebidoEm: '2026-12-14T12:00:00.000Z' };
}

describe('IntegracaoMiniErp', () => {
  it('troca SKU pelo identificador e registra a venda com Idempotency-Key', async () => {
    const { erp, chamadas } = criarErp();

    const venda = await erp.enviar(mensagem());

    expect(venda).toEqual({ idVenda: 'venda-1', totalCentavos: 13480 });
    const post = chamadas.find((chamada) => chamada.metodo === 'POST');
    expect(post?.url.pathname).toBe('/api/vendas');
    expect(post?.cabecalhos['Idempotency-Key']).toBe('loja-fake:LOJA-000123');
    expect(post?.corpo).toEqual({
      itens: [
        { identificadorProduto: PRODUTOS['CAMISETA-P']?.identificador, quantidade: 2 },
        { identificadorProduto: PRODUTOS['CANECA-01']?.identificador, quantidade: 1 },
      ],
    });
  });

  it('guarda o identificador do SKU e não consulta de novo no pedido seguinte', async () => {
    const { erp, chamadas } = criarErp();

    await erp.enviar(mensagem());
    await erp.enviar(mensagem({ id: 'LOJA-000124' }));

    expect(chamadas.filter((chamada) => chamada.metodo === 'GET')).toHaveLength(2);
  });

  it('SKU que não existe ou está inativo é erro definitivo e não chega a registrar a venda', async () => {
    const { erp, chamadas } = criarErp();

    await expect(erp.enviar(mensagem({ itens: [{ sku: 'NAO-EXISTE', quantidade: 1, precoUnitario: '1.00' }], total: '1.00' })))
      .rejects.toThrow(new ErroDefinitivo('SKU NAO-EXISTE não existe no Mini ERP'));
    await expect(erp.enviar(mensagem({ itens: [{ sku: 'VELHO-01', quantidade: 1, precoUnitario: '1.00' }], total: '1.00' })))
      .rejects.toBeInstanceOf(ErroDefinitivo);
    expect(chamadas.some((chamada) => chamada.metodo === 'POST')).toBe(false);
  });

  it.each([
    [409, 'Estoque insuficiente'],
    [422, 'Produto indisponível'],
    [400, 'Requisição inválida'],
  ])('resposta %i do ERP é erro definitivo, com o motivo na mensagem', async (status, titulo) => {
    const { erp } = criarErp(() => json(status, { title: titulo, detail: 'detalhe do ERP' }));

    const erro = await erp.enviar(mensagem()).catch((falha: unknown) => falha);

    expect(erro).toBeInstanceOf(ErroDefinitivo);
    expect((erro as Error).message).toBe(`Mini ERP respondeu ${status} em POST /api/vendas: ${titulo}: detalhe do ERP`);
  });

  it.each([500, 502, 503, 429])('resposta %i do ERP é erro temporário', async (status) => {
    const { erp } = criarErp(() => new Response('fora do ar', { status }));
    await expect(erp.enviar(mensagem())).rejects.toBeInstanceOf(ErroTemporarioErp);
  });

  it('falha de rede e demora acima do timeout são erros temporários', async () => {
    const semRede = criarErp(() => {
      throw new TypeError('fetch failed');
    });
    await expect(semRede.erp.enviar(mensagem())).rejects.toThrow(/indisponível em POST \/api\/vendas: fetch failed/);

    const lento = new IntegracaoMiniErp({
      urlBase: 'http://mini-erp:8080',
      timeoutMs: 50,
      fetch: (_entrada, init) =>
        new Promise((_resolver, rejeitar) => init?.signal?.addEventListener('abort', () => rejeitar(init.signal?.reason))),
    });
    const erro = await lento.enviar(mensagem()).catch((falha: unknown) => falha);
    expect(erro).toBeInstanceOf(ErroTemporarioErp);
    expect((erro as Error).message).toContain('sem resposta em 50 ms');
  });
});
