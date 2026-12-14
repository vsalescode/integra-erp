import { Pool } from 'pg';
import { construirAplicacao } from './aplicacao.js';
import { migrar } from './banco/migracoes.js';
import { lerConfiguracao } from './configuracao.js';
import { conectarFila } from './fila/conexao.js';
import { PublicadorRabbitmq } from './fila/publicador-rabbitmq.js';
import { declararTopologia } from './fila/topologia.js';
import { criarLogger } from './log.js';
import { RecebimentoComBanco } from './pedidos/recebimento.js';

async function iniciar(): Promise<void> {
  const configuracao = lerConfiguracao();
  const log = criarLogger(configuracao.nivelLog, 'api');

  const pool = new Pool({ connectionString: configuracao.urlBanco });
  const novas = await migrar(pool);
  if (novas.length > 0) log.info({ migracoes: novas }, 'migrações aplicadas');

  const fila = await conectarFila(configuracao.urlRabbitmq, log);
  await declararTopologia(fila.canal, configuracao.esperasRetryMs);
  fila.conexao.on('close', () => {
    log.error('conexão com o RabbitMQ fechada, encerrando');
    process.exit(1);
  });

  const app = construirAplicacao({
    configuracao,
    recebimento: new RecebimentoComBanco(pool, new PublicadorRabbitmq(fila.canal)),
    log,
  });

  const encerrar = async (sinal: string) => {
    log.info({ sinal }, 'encerrando');
    await app.close();
    fila.conexao.removeAllListeners('close');
    await fila.conexao.close().catch(() => undefined);
    await pool.end();
    process.exit(0);
  };
  process.once('SIGINT', encerrar);
  process.once('SIGTERM', encerrar);

  await app.listen({ host: '0.0.0.0', port: configuracao.porta });
}

iniciar().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
