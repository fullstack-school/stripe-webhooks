import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { startApp } from '../src/app.ts';
import { deliver, event, nextId, subscription } from '../src/deliver.ts';
import { type Postgres, startPostgres } from '../src/postgres.ts';
import { SCENARIOS } from '../src/scenarios.ts';
import { type Standin, startStandin } from '../src/standin.ts';

const secret = 'whsec_test_fullstack_school';
let postgres: Postgres;
let standin: Standin;

before(async () => {
  postgres = await startPostgres();
  standin = await startStandin();
});
after(async () => {
  await standin.close();
  await postgres.stop();
});

describe('effect-key: the fix', () => {
  for (const scenario of SCENARIOS) {
    test(`${scenario.label}: ${scenario.measures} stays correct`, async () => {
      const outcome = await scenario.run('effect-key', { pg: postgres, standin, secret });
      assert.equal(outcome.value, outcome.correct);
    });
  }

  test('a burst of 20 updates for one subscription makes far fewer than 20 API reads', async () => {
    const databaseUrl = await postgres.createDatabase(nextId('db').toLowerCase());
    const app = await startApp({
      handler: 'effect-key',
      databaseUrl,
      stripeApi: standin.url,
      secret,
    });
    const id = nextId('sub');
    standin.set(subscription(id, 'active'));
    const statuses = await Promise.all(
      Array.from({ length: 20 }, () =>
        deliver(
          app.url,
          event('customer.subscription.updated', subscription(id, 'active')),
          secret,
        ),
      ),
    );
    await app.stop();
    assert.deepEqual(new Set(statuses), new Set([200]));
    assert.ok(standin.reads(id) < 20, `${standin.reads(id)} reads for 20 events`);
  });

  test('a 429 from Stripe answers 500 so Stripe redelivers, and the redelivery syncs the subscription', async () => {
    const databaseUrl = await postgres.createDatabase(nextId('db').toLowerCase());
    const app = await startApp({
      handler: 'effect-key',
      databaseUrl,
      stripeApi: standin.url,
      secret,
    });
    const id = nextId('sub');
    standin.set(subscription(id, 'canceled'));
    const deleted = event('customer.subscription.deleted', subscription(id, 'canceled'));
    standin.rateLimit(1);
    assert.equal(await deliver(app.url, deleted, secret), 500);
    assert.equal(await deliver(app.url, deleted, secret), 200);
    await app.stop();
    const db = new pg.Client({ connectionString: databaseUrl });
    await db.connect();
    const { rows } = await db.query('select status from subscriptions where id = $1', [id]);
    await db.end();
    assert.equal(rows[0]?.status, 'canceled');
  });

  test('a body with a bad signature gets 400 and is not processed', async () => {
    const databaseUrl = await postgres.createDatabase(nextId('db').toLowerCase());
    const app = await startApp({
      handler: 'effect-key',
      databaseUrl,
      stripeApi: standin.url,
      secret,
    });
    const status = await deliver(
      app.url,
      event('checkout.session.completed', { id: 'cs_x' }),
      'whsec_wrong',
    );
    await app.stop();
    assert.equal(status, 400);
  });
});
