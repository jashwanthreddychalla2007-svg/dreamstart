import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export type Row = Record<string, any>;
export type Query = (sql: string, params?: any[]) => Promise<Row[]>;
type Runner = <T>(run: (query: Query) => Promise<T>) => Promise<T>;

export async function connect(options: {memory?:boolean, url?:string} = {}) {
  let transaction: Runner;
  let close: () => Promise<void>;
  if (options.url) {
    const pool = new Pool({connectionString: options.url, max: 8});
    transaction = async run => {
      const client: PoolClient = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await run(async (sql,params=[]) => (await client.query(sql,params)).rows ?? []);
        await client.query('COMMIT');
        return result;
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    };
    close = () => pool.end();
  } else {
    const dir = resolve(root,'.local','database');
    if (!options.memory) await mkdir(dir,{recursive:true});
    const db = new PGlite(options.memory ? undefined : dir);
    transaction = run => db.transaction(async tx => run(async (sql,params) => {
      if (!params && sql.includes('-- migration script')) { await tx.exec(sql); return []; }
      return (await tx.query<Row>(sql,params)).rows;
    }));
    close = () => db.close();
  }
  return {transaction,close};
}
export type Database = Awaited<ReturnType<typeof connect>>;

export async function migrate(db: Database) {
  const dir = resolve(root,'database/migrations');
  await db.transaction(async q => {
    await q("SELECT pg_advisory_xact_lock(6271843)");
    await q("CREATE TABLE IF NOT EXISTS public.nightbite_migrations(name text PRIMARY KEY, installed_at timestamptz DEFAULT now())");
    for (const name of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort()) {
      if ((await q('SELECT name FROM public.nightbite_migrations WHERE name=$1',[name])).length) continue;
      await q('-- migration script\n'+await readFile(resolve(dir,name),'utf8'));
      await q('INSERT INTO public.nightbite_migrations(name) VALUES($1)',[name]);
    }
  });
}
export function asCustomer<T>(db:Database, subject:string, task:(q:Query)=>Promise<T>) {
  return db.transaction(async q=>{
    await q('SET LOCAL ROLE nightbite_customer');
    await q("SELECT set_config('nb.subject',$1,true)",[subject]);
    return task(q);
  });
}
