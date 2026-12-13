import { z } from 'zod';

const esquemaConfiguracao = z.object({
  PORTA: z.coerce.number().int().min(1).max(65535).default(3000),
  NIVEL_LOG: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SEGREDO_WEBHOOK_LOJA: z
    .string({ error: 'SEGREDO_WEBHOOK_LOJA é obrigatório' })
    .min(32, 'SEGREDO_WEBHOOK_LOJA precisa de pelo menos 32 caracteres'),
  TOLERANCIA_ASSINATURA_SEGUNDOS: z.coerce.number().int().min(1).max(3600).default(300),
});

export interface Configuracao {
  porta: number;
  nivelLog: z.infer<typeof esquemaConfiguracao>['NIVEL_LOG'];
  segredoWebhookLoja: string;
  toleranciaAssinaturaSegundos: number;
}

/**
 * Lê a configuração das variáveis de ambiente e falha cedo, com uma mensagem clara,
 * quando falta algo obrigatório.
 */
export function lerConfiguracao(ambiente: NodeJS.ProcessEnv = process.env): Configuracao {
  const resultado = esquemaConfiguracao.safeParse(ambiente);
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
  };
}
