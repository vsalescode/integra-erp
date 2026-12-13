import { construirAplicacao } from './aplicacao.js';
import { lerConfiguracao } from './configuracao.js';
import { PublicadorEmMemoria } from './pedidos/publicador.js';

async function iniciar(): Promise<void> {
  const configuracao = lerConfiguracao();
  const app = construirAplicacao({ configuracao, publicador: new PublicadorEmMemoria() });

  const encerrar = async (sinal: string) => {
    app.log.info({ sinal }, 'encerrando');
    await app.close();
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
