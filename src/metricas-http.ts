import { createServer, type Server } from 'node:http';
import type { Registry } from 'prom-client';

/** O worker não tem API, então sobe um servidor HTTP mínimo só para o Prometheus ler as métricas. */
export function servirMetricas(registro: Registry, porta: number): Promise<Server> {
  const servidor = createServer((requisicao, resposta) => {
    if (requisicao.method === 'GET' && requisicao.url === '/metricas') {
      registro
        .metrics()
        .then((texto) => resposta.writeHead(200, { 'content-type': registro.contentType }).end(texto))
        .catch(() => resposta.writeHead(500).end());
      return;
    }
    if (requisicao.method === 'GET' && requisicao.url === '/saude') {
      resposta.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"UP"}');
      return;
    }
    resposta.writeHead(404).end();
  });
  return new Promise((resolver, rejeitar) => {
    servidor.once('error', rejeitar);
    servidor.listen(porta, '0.0.0.0', () => resolver(servidor));
  });
}
