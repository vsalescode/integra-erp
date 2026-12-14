import { ErroDefinitivo } from '../fila/consumidor.js';
import { SEM_METRICAS, type MetricasErp, type OperacaoErp } from '../metricas.js';
import type { MensagemPedido } from '../pedidos/mensagem.js';
import type { IntegracaoErp, VendaRegistrada } from './integracao.js';

export interface OpcoesMiniErp {
  urlBase: string;
  timeoutMs: number;
  /** Por quanto tempo o identificador de um SKU fica guardado em memória. */
  cacheSkuMs?: number;
  fetch?: typeof fetch;
  agora?: () => number;
  metricas?: MetricasErp;
}

interface PaginaProdutos {
  conteudo: { identificador: string; sku: string; ativo: boolean }[];
}

interface Venda {
  identificador: string;
  total: number;
}

/** Erro que vale a pena tentar de novo: rede, timeout, 5xx e 429. */
export class ErroTemporarioErp extends Error {
  override name = 'ErroTemporarioErp';
}

/**
 * Registra o pedido como venda no Mini ERP.
 *
 * A loja manda SKU e o Mini ERP registra a venda pelo identificador do produto, então cada SKU
 * é traduzido com GET /api/produtos?sku=. A venda vai com Idempotency-Key "<loja>:<id>": se o
 * worker repetir a chamada (timeout depois de o ERP ter gravado, por exemplo), o ERP devolve a
 * mesma venda em vez de baixar o estoque de novo.
 */
export class IntegracaoMiniErp implements IntegracaoErp {
  private readonly cacheSku = new Map<string, { identificador: string; expiraEm: number }>();
  private readonly fetch: typeof fetch;
  private readonly agora: () => number;
  private readonly cacheSkuMs: number;
  private readonly metricas: MetricasErp;

  constructor(private readonly opcoes: OpcoesMiniErp) {
    this.fetch = opcoes.fetch ?? fetch;
    this.agora = opcoes.agora ?? Date.now;
    this.cacheSkuMs = opcoes.cacheSkuMs ?? 5 * 60_000;
    this.metricas = opcoes.metricas ?? SEM_METRICAS;
  }

  async enviar(mensagem: MensagemPedido): Promise<VendaRegistrada> {
    const itens: { identificadorProduto: string; quantidade: number }[] = [];
    for (const item of mensagem.pedido.itens) {
      itens.push({ identificadorProduto: await this.produtoDoSku(item.sku), quantidade: item.quantidade });
    }

    const venda = await this.medir('registrar_venda', () =>
      this.chamar<Venda>('POST', '/api/vendas', {
        corpo: { itens },
        cabecalhos: { 'Idempotency-Key': `${mensagem.loja}:${mensagem.id}` },
      }),
    );
    return { idVenda: venda.identificador, totalCentavos: Math.round(venda.total * 100) };
  }

  private async produtoDoSku(sku: string): Promise<string> {
    const guardado = this.cacheSku.get(sku);
    if (guardado && guardado.expiraEm > this.agora()) {
      return guardado.identificador;
    }

    const pagina = await this.medir('buscar_produto', () =>
      this.chamar<PaginaProdutos>('GET', `/api/produtos?sku=${encodeURIComponent(sku)}&tamanho=1`),
    );
    const produto = pagina.conteudo.find((candidato) => candidato.sku === sku);
    if (!produto) {
      throw new ErroDefinitivo(`SKU ${sku} não existe no Mini ERP`);
    }
    if (!produto.ativo) {
      throw new ErroDefinitivo(`SKU ${sku} está inativo no Mini ERP`);
    }
    this.cacheSku.set(sku, { identificador: produto.identificador, expiraEm: this.agora() + this.cacheSkuMs });
    return produto.identificador;
  }

  private async medir<T>(operacao: OperacaoErp, chamada: () => Promise<T>): Promise<T> {
    const inicio = performance.now();
    try {
      const resultado = await chamada();
      this.metricas.chamadaErp(operacao, 'sucesso', (performance.now() - inicio) / 1000);
      return resultado;
    } catch (erro) {
      const tipo = erro instanceof ErroDefinitivo ? 'erro_definitivo' : 'erro_temporario';
      this.metricas.chamadaErp(operacao, tipo, (performance.now() - inicio) / 1000);
      throw erro;
    }
  }

  private async chamar<T>(
    metodo: 'GET' | 'POST',
    caminho: string,
    extras: { corpo?: unknown; cabecalhos?: Record<string, string> } = {},
  ): Promise<T> {
    let resposta: Response;
    try {
      resposta = await this.fetch(new URL(caminho, this.opcoes.urlBase), {
        method: metodo,
        headers: {
          accept: 'application/json',
          ...(extras.corpo === undefined ? {} : { 'content-type': 'application/json' }),
          ...extras.cabecalhos,
        },
        ...(extras.corpo === undefined ? {} : { body: JSON.stringify(extras.corpo) }),
        signal: AbortSignal.timeout(this.opcoes.timeoutMs),
      });
    } catch (erro) {
      const nome = (erro as Error).name;
      const motivo = nome === 'TimeoutError' ? `sem resposta em ${this.opcoes.timeoutMs} ms` : (erro as Error).message;
      throw new ErroTemporarioErp(`Mini ERP indisponível em ${metodo} ${caminho}: ${motivo}`);
    }

    if (resposta.ok) {
      return (await resposta.json()) as T;
    }

    const detalhe = await this.detalheDoErro(resposta);
    const texto = `Mini ERP respondeu ${resposta.status} em ${metodo} ${caminho}: ${detalhe}`;
    if (resposta.status >= 500 || resposta.status === 429 || resposta.status === 408) {
      throw new ErroTemporarioErp(texto);
    }
    // 400, 404, 409 (estoque insuficiente), 422 (produto indisponível, chave reutilizada):
    // repetir a mesma chamada daria o mesmo erro.
    throw new ErroDefinitivo(texto);
  }

  private async detalheDoErro(resposta: Response): Promise<string> {
    const texto = await resposta.text().catch(() => '');
    try {
      const problema = JSON.parse(texto) as { title?: string; detail?: string };
      return [problema.title, problema.detail].filter(Boolean).join(': ') || resposta.statusText;
    } catch {
      return texto.slice(0, 200) || resposta.statusText;
    }
  }
}
