import { createHmac, timingSafeEqual } from 'node:crypto';

export const CABECALHO_ASSINATURA = 'x-loja-assinatura';
export const CABECALHO_TIMESTAMP = 'x-loja-timestamp';

const PREFIXO = 'sha256=';

/**
 * Assina "<timestamp>.<corpo>" com HMAC-SHA256. Incluir o timestamp na assinatura impede
 * que alguém reaproveite uma requisição antiga (replay) trocando só o cabeçalho de data.
 */
export function assinar(segredo: string, timestamp: string, corpo: Buffer | string): string {
  const hmac = createHmac('sha256', segredo).update(`${timestamp}.`).update(corpo);
  return PREFIXO + hmac.digest('hex');
}

export type ResultadoVerificacao =
  | { valida: true }
  | { valida: false; motivo: 'cabecalho-ausente' | 'timestamp-invalido' | 'timestamp-expirado' | 'assinatura-incorreta' };

interface DadosVerificacao {
  segredo: string;
  assinatura: string | undefined;
  timestamp: string | undefined;
  corpo: Buffer;
  agoraEmSegundos: number;
  toleranciaSegundos: number;
}

export function verificarAssinatura(dados: DadosVerificacao): ResultadoVerificacao {
  const { assinatura, timestamp } = dados;
  if (!assinatura || !timestamp) {
    return { valida: false, motivo: 'cabecalho-ausente' };
  }
  if (!/^\d{1,12}$/.test(timestamp)) {
    return { valida: false, motivo: 'timestamp-invalido' };
  }
  if (Math.abs(dados.agoraEmSegundos - Number(timestamp)) > dados.toleranciaSegundos) {
    return { valida: false, motivo: 'timestamp-expirado' };
  }

  const esperada = Buffer.from(assinar(dados.segredo, timestamp, dados.corpo));
  const recebida = Buffer.from(assinatura);
  // timingSafeEqual exige tamanhos iguais; comparar em tempo constante evita vazar a assinatura byte a byte.
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) {
    return { valida: false, motivo: 'assinatura-incorreta' };
  }
  return { valida: true };
}
