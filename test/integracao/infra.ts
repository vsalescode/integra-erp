import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer, type StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { connect, type ChannelModel, type ConfirmChannel } from 'amqplib';
import { Pool } from 'pg';
import { migrar } from '../../src/banco/migracoes.js';

export interface Infra {
  pool: Pool;
  conexao: ChannelModel;
  canal: ConfirmChannel;
  parar(): Promise<void>;
}

/** Sobe PostgreSQL e RabbitMQ de verdade em containers e aplica as migrações. */
export async function subirInfra(): Promise<Infra> {
  const [postgres, rabbit]: [StartedPostgreSqlContainer, StartedRabbitMQContainer] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').start(),
    new RabbitMQContainer('rabbitmq:4-management-alpine').start(),
  ]);
  const pool = new Pool({ connectionString: postgres.getConnectionUri() });
  await migrar(pool);
  const conexao = await connect(rabbit.getAmqpUrl());
  const canal = await conexao.createConfirmChannel();

  return {
    pool,
    conexao,
    canal,
    parar: async () => {
      await conexao.close().catch(() => undefined);
      await pool.end();
      await Promise.all([postgres.stop(), rabbit.stop()]);
    },
  };
}

export async function esperarAte<T>(buscar: () => Promise<T | undefined>, limiteMs = 10_000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const valor = await buscar();
    if (valor !== undefined) return valor;
    if (Date.now() - inicio > limiteMs) throw new Error(`condição não atendida em ${limiteMs} ms`);
    await new Promise((resolver) => setTimeout(resolver, 50));
  }
}
