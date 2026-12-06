import { mkdir, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release } from 'node:os';
import pg from 'pg';
import { startApp } from './app.ts';
import { deliver, event, nextId, paidSession, subscription } from './deliver.ts';
import { HANDLER_NAMES, type HandlerName } from './handlers/index.ts';
import { startPostgres } from './postgres.ts';
import { SCENARIOS } from './scenarios.ts';
import { startStandin } from './standin.ts';

// npm run measure -- [pairs]   (default 500)
const PAIRS = Number(process.argv[2] ?? 500);
const BURST = 20;
const secret = 'whsec_measure';

const pgServer = await startPostgres();
const standin = await startStandin();
const ctx = { pg: pgServer, standin, secret };

// 1. Every scenario against every handler.
const matrix: Record<string, Record<HandlerName, number | string>> = {};
for (const scenario of SCENARIOS) {
  matrix[scenario.id] = {} as Record<HandlerName, number | string>;
  for (const handler of HANDLER_NAMES) {
    matrix[scenario.id][handler] = (await scenario.run(handler, ctx)).value;
  }
}

// 2. The race with no added delay: the same event delivered twice at the same moment, PAIRS times.
// #region race
async function race(handler: HandlerName) {
  const databaseUrl = await pgServer.createDatabase(nextId('db').toLowerCase());
  const app = await startApp({ handler, databaseUrl, stripeApi: standin.url, secret });
  const sessions: string[] = [];
  for (let i = 0; i < PAIRS; i++) {
    const session = paidSession();
    standin.set(session);
    sessions.push(session.id);
    const completed = event('checkout.session.completed', session);
    await Promise.all([deliver(app.url, completed, secret), deliver(app.url, completed, secret)]);
  }
  await app.stop();
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const { rows } = await db.query(
    `select count(*)::int as doubled from (
       select checkout_session_id from credits group by 1 having count(*) > 1) d`,
  );
  await db.end();
  return rows[0].doubled as number;
}
// #endregion race
const doubled: Record<string, number> = {};
for (const handler of HANDLER_NAMES) doubled[handler] = await race(handler);

// 3. A burst of updates for one subscription: how many Stripe API reads the refetch makes.
const databaseUrl = await pgServer.createDatabase(nextId('db').toLowerCase());
const app = await startApp({ handler: 'effect-key', databaseUrl, stripeApi: standin.url, secret });
const subId = nextId('sub');
standin.set(subscription(subId, 'active'));
await Promise.all(
  Array.from({ length: BURST }, () =>
    deliver(app.url, event('customer.subscription.updated', subscription(subId, 'active')), secret),
  ),
);
await app.stop();
const burstReads = standin.reads(subId);

const on = {
  date: new Date().toISOString(),
  machine: `${cpus()[0]?.model ?? 'unknown CPU'}, ${cpus().length} cores`,
  os: `${platform()} ${release()} ${arch()}`,
  node: process.version,
  postgres: await pgServer.version(),
};
await standin.close();
await pgServer.stop();

const pad = (s: string, n: number) => s.padEnd(n);
console.log(`${pad('scenario', 14)}${HANDLER_NAMES.map((h) => pad(h, 19)).join('')}`.trimEnd());
for (const scenario of SCENARIOS) {
  const cells = HANDLER_NAMES.map((h) => pad(String(matrix[scenario.id][h]), 19)).join('');
  console.log(`${pad(scenario.id, 14)}${cells}`.trimEnd());
}
console.log('');
for (const handler of HANDLER_NAMES) {
  console.log(
    `${pad(handler, 19)}fulfilled twice: ${doubled[handler]} of ${PAIRS} concurrent pairs`,
  );
}
console.log(
  `effect-key         ${BURST} updates for one subscription: ${burstReads} Stripe API reads`,
);
console.log(`\n${on.os}, Node ${on.node}, Postgres ${on.postgres}`);

await mkdir('results', { recursive: true });
await writeFile(
  'results/measure.json',
  `${JSON.stringify({ on, pairs: PAIRS, matrix, doubled, burst: { events: BURST, reads: burstReads } }, null, 2)}\n`,
);
