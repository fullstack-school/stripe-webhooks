import pg from 'pg';
import { startApp } from './app.ts';
import { deliver, event, nextId, paidSession, subscription, visitSuccessPage } from './deliver.ts';
import type { HandlerName } from './handlers/index.ts';
import type { Postgres } from './postgres.ts';
import type { Standin } from './standin.ts';

export type Context = { pg: Postgres; standin: Standin; secret: string };
export type Outcome = { value: number | string; correct: number | string };
export type Scenario = {
  id: string;
  label: string;
  /** What the matrix counts: fulfillments of one Checkout Session, or a subscription's final status. */
  measures: string;
  run(handler: HandlerName, ctx: Context): Promise<Outcome>;
};

/** Slow enough that two deliveries sent together are both inside the handler at once. */
const OVERLAP_MS = '150';

async function fulfillments(databaseUrl: string, sessionId: string) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  const { rows } = await client.query(
    'select count(*)::int as n from credits where checkout_session_id = $1',
    [sessionId],
  );
  await client.end();
  return rows[0].n as number;
}

async function subscriptionStatus(databaseUrl: string, id: string) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  const { rows } = await client.query('select status from subscriptions where id = $1', [id]);
  await client.end();
  return (rows[0]?.status as string | undefined) ?? 'missing';
}

async function setup(handler: HandlerName, ctx: Context, env: Record<string, string> = {}) {
  const databaseUrl = await ctx.pg.createDatabase(nextId('db').toLowerCase());
  const app = await startApp({
    handler,
    databaseUrl,
    stripeApi: ctx.standin.url,
    secret: ctx.secret,
    env,
  });
  return { databaseUrl, app };
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'retry',
    label: 'Stripe retries an event you already processed',
    measures: 'fulfillments',
    async run(handler, ctx) {
      const { databaseUrl, app } = await setup(handler, ctx);
      const session = paidSession();
      ctx.standin.set(session);
      const completed = event('checkout.session.completed', session);
      await deliver(app.url, completed, ctx.secret);
      await deliver(app.url, completed, ctx.secret);
      await app.stop();
      return { value: await fulfillments(databaseUrl, session.id), correct: 1 };
    },
  },
  {
    id: 'concurrent',
    label: 'The retry lands while the first delivery is still running',
    measures: 'fulfillments',
    async run(handler, ctx) {
      const { databaseUrl, app } = await setup(handler, ctx, { FULFILL_DELAY_MS: OVERLAP_MS });
      const session = paidSession();
      ctx.standin.set(session);
      const completed = event('checkout.session.completed', session);
      await Promise.all([
        deliver(app.url, completed, ctx.secret),
        deliver(app.url, completed, ctx.secret),
      ]);
      await app.stop();
      return { value: await fulfillments(databaseUrl, session.id), correct: 1 };
    },
  },
  {
    id: 'success-page',
    label: 'The success page and the webhook fulfill at once',
    measures: 'fulfillments',
    async run(handler, ctx) {
      const { databaseUrl, app } = await setup(handler, ctx, { FULFILL_DELAY_MS: OVERLAP_MS });
      const session = paidSession();
      ctx.standin.set(session);
      await Promise.all([
        deliver(app.url, event('checkout.session.completed', session), ctx.secret),
        visitSuccessPage(app.url, session.id),
      ]);
      await app.stop();
      return { value: await fulfillments(databaseUrl, session.id), correct: 1 };
    },
  },
  {
    id: 'two-events',
    label: 'Two events with different IDs for one Checkout Session',
    measures: 'fulfillments',
    async run(handler, ctx) {
      const { databaseUrl, app } = await setup(handler, ctx);
      const session = paidSession();
      ctx.standin.set(session);
      await deliver(app.url, event('checkout.session.completed', session), ctx.secret);
      await deliver(app.url, event('checkout.session.completed', session), ctx.secret);
      await app.stop();
      return { value: await fulfillments(databaseUrl, session.id), correct: 1 };
    },
  },
  {
    id: 'crash',
    label: 'The process dies mid-fulfillment, then Stripe retries',
    measures: 'fulfillments',
    async run(handler, ctx) {
      const { databaseUrl, app } = await setup(handler, ctx, { CRASH_AT: 'mid-fulfillment' });
      const session = paidSession();
      ctx.standin.set(session);
      const completed = event('checkout.session.completed', session);
      const first = await deliver(app.url, completed, ctx.secret); // 'reset': killed with SIGKILL
      if (first !== 'reset') throw new Error(`expected the server to die, got ${first}`);
      const restarted = await startApp({
        handler,
        databaseUrl,
        stripeApi: ctx.standin.url,
        secret: ctx.secret,
      });
      await deliver(restarted.url, completed, ctx.secret);
      await restarted.stop();
      return { value: await fulfillments(databaseUrl, session.id), correct: 1 };
    },
  },
  {
    id: 'out-of-order',
    label: 'A stale subscription.updated arrives after subscription.deleted',
    measures: 'final status',
    async run(handler, ctx) {
      const { databaseUrl, app } = await setup(handler, ctx);
      const id = nextId('sub');
      ctx.standin.set(subscription(id, 'canceled')); // what Stripe holds now
      await deliver(
        app.url,
        event('customer.subscription.deleted', subscription(id, 'canceled')),
        ctx.secret,
      );
      await deliver(
        app.url,
        event('customer.subscription.updated', subscription(id, 'active')),
        ctx.secret,
      );
      await app.stop();
      return { value: await subscriptionStatus(databaseUrl, id), correct: 'canceled' };
    },
  },
];
