import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { Pool } from 'pg';

export type ResultadoWebhook = 'novo' | 'repetido' | 'conflito' | 'invalido' | 'assinatura_invalida' | 'erro';
export type ResultadoMensagem = 'processado' | 'ignorado' | 'nova_tentativa' | 'falhou';
export type OperacaoErp = 'buscar_produto' | 'registrar_venda';
export type ResultadoErp = 'sucesso' | 'erro_temporario' | 'erro_definitivo';

export interface MetricasWebhook {
  pedidoRecebido(resultado: ResultadoWebhook): void;
}

export interface MetricasConsumidor {
  mensagemTratada(resultado: ResultadoMensagem, segundos: number): void;
}

export interface MetricasErp {
  chamadaErp(operacao: OperacaoErp, resultado: ResultadoErp, segundos: number): void;
}

/** Para testes e para quem não quer métricas. */
export const SEM_METRICAS: MetricasWebhook & MetricasConsumidor & MetricasErp = {
  pedidoRecebido: () => undefined,
  mensagemTratada: () => undefined,
  chamadaErp: () => undefined,
};

const BALDES_SEGUNDOS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export class MetricasApi implements MetricasWebhook {
  readonly registro = new Registry();
  readonly duracaoHttp: Histogram<'metodo' | 'rota' | 'status'>;
  private readonly recebidos: Counter<'resultado'>;

  /** Com o pool, a API também publica quantos pedidos há em cada status, lido do banco a cada coleta. */
  constructor(pool?: Pool) {
    this.registro.setDefaultLabels({ servico: 'api' });
    collectDefaultMetrics({ register: this.registro });

    this.duracaoHttp = new Histogram({
      name: 'http_requisicoes_duracao_segundos',
      help: 'Tempo de resposta das requisições HTTP',
      labelNames: ['metodo', 'rota', 'status'],
      buckets: BALDES_SEGUNDOS,
      registers: [this.registro],
    });
    this.recebidos = new Counter({
      name: 'pedidos_recebidos_total',
      help: 'Pedidos que chegaram pelo webhook, por resultado',
      labelNames: ['resultado'],
      registers: [this.registro],
    });

    if (pool) {
      new Gauge({
        name: 'pedidos_por_status',
        help: 'Quantidade de pedidos em cada status',
        labelNames: ['status'],
        registers: [this.registro],
        async collect() {
          const { rows } = await pool.query<{ status: string; total: string }>(
            'select status, count(*) as total from pedido group by status',
          );
          this.reset();
          for (const status of ['RECEBIDO', 'PROCESSADO', 'FALHOU']) {
            const linha = rows.find((candidata) => candidata.status === status);
            this.set({ status }, Number(linha?.total ?? 0));
          }
        },
      });
    }
  }

  pedidoRecebido(resultado: ResultadoWebhook): void {
    this.recebidos.inc({ resultado });
  }
}

export class MetricasWorker implements MetricasConsumidor, MetricasErp {
  readonly registro = new Registry();
  private readonly tratadas: Counter<'resultado'>;
  private readonly duracaoProcessamento: Histogram<'resultado'>;
  private readonly duracaoErp: Histogram<'operacao' | 'resultado'>;

  constructor() {
    this.registro.setDefaultLabels({ servico: 'worker' });
    collectDefaultMetrics({ register: this.registro });

    this.tratadas = new Counter({
      name: 'pedidos_processados_total',
      help: 'Mensagens tratadas pelo worker, por resultado',
      labelNames: ['resultado'],
      registers: [this.registro],
    });
    this.duracaoProcessamento = new Histogram({
      name: 'processamento_duracao_segundos',
      help: 'Tempo para tratar uma mensagem, do recebimento ao ack',
      labelNames: ['resultado'],
      buckets: BALDES_SEGUNDOS,
      registers: [this.registro],
    });
    this.duracaoErp = new Histogram({
      name: 'erp_chamadas_duracao_segundos',
      help: 'Tempo das chamadas ao Mini ERP',
      labelNames: ['operacao', 'resultado'],
      buckets: BALDES_SEGUNDOS,
      registers: [this.registro],
    });
  }

  mensagemTratada(resultado: ResultadoMensagem, segundos: number): void {
    this.tratadas.inc({ resultado });
    this.duracaoProcessamento.observe({ resultado }, segundos);
  }

  chamadaErp(operacao: OperacaoErp, resultado: ResultadoErp, segundos: number): void {
    this.duracaoErp.observe({ operacao, resultado }, segundos);
  }
}
