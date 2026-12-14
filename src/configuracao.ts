import { z } from 'zod';

const listaDeEsperas = z
  .string()
  .regex(/^\d+(,\d+)*$/, 'use milissegundos separados por vírgula, ex.: 5000,30000,120000')
  .transform((valor) => valor.split(',').map(Number));

const esquemaConfiguracao = z.object({
  PORTA: z.coerce.number().int().min(1).max(65535).default(3000),
  NIVEL_LOG: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SEGREDO_WEBHOOK_LOJA: z
    .string({ error: 'SEGREDO_WEBHOOK_LOJA é obrigatório' })
    .min(32, 'SEGREDO_WEBHOOK_LOJA precisa de pelo menos 32 caracteres'),
  TOLERANCIA_ASSINATURA_SEGUNDOS: z.coerce.number().int().min(1).max(3600).default(300),
  URL_BANCO: z.string({ error: 'URL_BANCO é obrigatória' }).startsWith('postgres'),
  URL_RABBITMQ: z.string({ error: 'URL_RABBITMQ é obrigatória' }).startsWith('amqp'),
  ESPERAS_RETRY_MS: listaDeEsperas.default([5000, 30000, 120000]),
  PREFETCH_WORKER: z.coerce.number().int().min(1).max(1000).default(10),
  URL_MINI_ERP: z.url().optional(),
  TIMEOUT_MINI_ERP_MS: z.coerce.number().int().min(100).max(60_000).default(5000),
  TOKEN_ADMIN: z.string().min(32, 'TOKEN_ADMIN precisa de pelo menos 32 caracteres').optional(),
  PORTA_METRICAS_WORKER: z.coerce.number().int().min(1).max(65535).default(9464),
});

export interface Configuracao {
  porta: number;
  nivelLog: z.infer<typeof esquemaConfiguracao>['NIVEL_LOG'];
  segredoWebhookLoja: string;
  toleranciaAssinaturaSegundos: number;
  urlBanco: string;
  urlRabbitmq: string;
  esperasRetryMs: number[];
  prefetchWorker: number;
  /** Sem URL, o worker usa o ERP simulado. */
  urlMiniErp: string | undefined;
  timeoutMiniErpMs: number;
  /** Sem token, o painel de pedidos fica desligado. */
  tokenAdmin: string | undefined;
  portaMetricasWorker: number;
}

/** Lê a configuração das variáveis de ambiente e falha logo na subida se faltar algo. */
export function lerConfiguracao(ambiente: NodeJS.ProcessEnv = process.env): Configuracao {
  // Variável vazia (ex.: TOKEN_ADMIN= no compose) conta como não definida.
  const definidas = Object.fromEntries(Object.entries(ambiente).filter(([, valor]) => valor !== ''));
  const resultado = esquemaConfiguracao.safeParse(definidas);
  if (!resultado.success) {
    const problemas = resultado.error.issues.map((problema) => `- ${problema.path.join('.')}: ${problema.message}`);
    throw new Error(`Configuração inválida:\n${problemas.join('\n')}`);
  }
  const dados = resultado.data;
  return {
    porta: dados.PORTA,
    nivelLog: dados.NIVEL_LOG,
    segredoWebhookLoja: dados.SEGREDO_WEBHOOK_LOJA,
    toleranciaAssinaturaSegundos: dados.TOLERANCIA_ASSINATURA_SEGUNDOS,
    urlBanco: dados.URL_BANCO,
    urlRabbitmq: dados.URL_RABBITMQ,
    esperasRetryMs: dados.ESPERAS_RETRY_MS,
    prefetchWorker: dados.PREFETCH_WORKER,
    urlMiniErp: dados.URL_MINI_ERP,
    timeoutMiniErpMs: dados.TIMEOUT_MINI_ERP_MS,
    tokenAdmin: dados.TOKEN_ADMIN,
    portaMetricasWorker: dados.PORTA_METRICAS_WORKER,
  };
}
