import pg from 'pg';

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

export const SCHEMA = `
create table if not exists processed_events (
  event_id text primary key,
  created_at timestamptz not null default now()
);
create table if not exists fulfillments (
  checkout_session_id text primary key,
  created_at timestamptz not null default now()
);
create table if not exists credits (
  id bigserial primary key,
  checkout_session_id text not null,
  amount integer not null,
  source text not null
);
create table if not exists subscriptions (
  id text primary key,
  status text not null,
  synced_at timestamptz
);
`;

export function connect(url: string): Db {
  return new pg.Pool({ connectionString: url, max: 10 });
}

/** Runs fn inside one transaction on one connection: commit on return, rollback on throw. */
export async function inTransaction<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}
