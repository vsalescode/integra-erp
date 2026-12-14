import { Pool } from 'pg';
import { migrar } from './banco/migracoes.js';
import { lerConfiguracao } from './configuracao.js';
import { conectarFila } from './fila/conexao.js';
import { iniciarConsumidor } from './fila/consumidor.js';
import { declararTopologia } from './fila/topologia.js';
import { criarLogger } from './log.js';
import { IntegracaoSimulada, ProcessamentoPedidos } from './pedidos/processamento.js';

async function iniciar(): Promise<void> {
  const configuracao = lerConfiguracao();
  const log = criarLogger(configuracao.nivelLog, 'worker');

  const pool = new Pool({ connectionString: configuracao.urlBanco });
  await migrar(pool);

  const fila = await conectarFila(configuracao.urlRabbitmq, log);
  await declararTopologia(fila.canal, configuracao.esperasRetryMs);
  fila.conexao.on('close', () => {
    log.error('conexão com o RabbitMQ fechada, encerrando');
    process.exit(1);
  });

  const taxaDeFalha = Number(process.env.TAXA_FALHA_SIMULADA ?? 0);
  const consumidor = await iniciarConsumidor({
    canal: fila.canal,
    esperasMs: configuracao.esperasRetryMs,
    prefetch: configuracao.prefetchWorker,
    tratador: new ProcessamentoPedidos(pool, new IntegracaoSimulada(taxaDeFalha)),
    log,
  });
  log.info({ esperasMs: configuracao.esperasRetryMs, taxaDeFalha }, 'worker consumindo pedidos');

  const encerrar = async (sinal: string) => {
    log.info({ sinal }, 'encerrando');
    await consumidor.parar();
    fila.conexao.removeAllListeners('close');
    await fila.conexao.close().catch(() => undefined);
    await pool.end();
    process.exit(0);
  };
  process.once('SIGINT', encerrar);
  process.once('SIGTERM', encerrar);
}

iniciar().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
