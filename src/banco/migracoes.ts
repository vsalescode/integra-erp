import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';

export const PASTA_MIGRACOES = join(__dirname, '..', '..', 'migracoes');

/**
 * Aplica, em ordem, os arquivos .sql da pasta que ainda não rodaram.
 * O advisory lock evita que a API e o worker subindo juntos rodem a mesma migração.
 */
export async function migrar(pool: Pool, pasta = PASTA_MIGRACOES): Promise<string[]> {
  const cliente = await pool.connect();
  try {
    await cliente.query('select pg_advisory_lock(7310001)');
    await cliente.query(`create table if not exists migracao (
      nome varchar(200) primary key,
      aplicada_em timestamptz not null default now()
    )`);
    const { rows } = await cliente.query<{ nome: string }>('select nome from migracao');
    const aplicadas = new Set(rows.map((linha) => linha.nome));

    const arquivos = (await readdir(pasta)).filter((nome) => nome.endsWith('.sql')).sort();
    const novas: string[] = [];
    for (const arquivo of arquivos) {
      if (aplicadas.has(arquivo)) continue;
      const sql = await readFile(join(pasta, arquivo), 'utf8');
      await cliente.query('begin');
      try {
        await cliente.query(sql);
        await cliente.query('insert into migracao (nome) values ($1)', [arquivo]);
        await cliente.query('commit');
      } catch (erro) {
        await cliente.query('rollback');
        throw new Error(`Falha na migração ${arquivo}: ${(erro as Error).message}`);
      }
      novas.push(arquivo);
    }
    return novas;
  } finally {
    await cliente.query('select pg_advisory_unlock(7310001)').catch(() => undefined);
    cliente.release();
  }
}
