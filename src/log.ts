import { pino, type Logger } from 'pino';
import { CABECALHO_ASSINATURA } from './pedidos/assinatura.js';

export function criarLogger(nivel: string, nome: string): Logger {
  return pino({
    name: nome,
    level: nivel,
    redact: [`req.headers["${CABECALHO_ASSINATURA}"]`, 'req.headers.authorization'],
  });
}
