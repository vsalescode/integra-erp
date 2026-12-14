import type { FastifyReply } from 'fastify';

/** Corpo de erro no formato Problem Details (RFC 9457), o mesmo usado pelo Mini ERP. */
export interface Problema {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  erros?: { campo: string; mensagem: string }[];
}

export function responderProblema(resposta: FastifyReply, problema: Problema): FastifyReply {
  return resposta.status(problema.status).type('application/problem+json').send(problema);
}
