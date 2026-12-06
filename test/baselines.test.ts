import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { HandlerName } from '../src/handlers/index.ts';
import { type Postgres, startPostgres } from '../src/postgres.ts';
import { SCENARIOS } from '../src/scenarios.ts';
import { type Standin, startStandin } from '../src/standin.ts';

const secret = 'whsec_test_fullstack_school';
let pg: Postgres;
let standin: Standin;

before(async () => {
  pg = await startPostgres();
  standin = await startStandin();
});
after(async () => {
  await standin.close();
  await pg.stop();
});

// What each baseline handler gets, scenario by scenario. The article's matrix is these numbers.
const EXPECTED: Record<Exclude<HandlerName, 'effect-key'>, Record<string, number | string>> = {
  none: {
    retry: 2,
    concurrent: 2,
    'success-page': 2,
    'two-events': 2,
    crash: 1,
    'out-of-order': 'active',
  },
  'check-then-insert': {
    retry: 1,
    concurrent: 2,
    'success-page': 2,
    'two-events': 2,
    crash: 1,
    'out-of-order': 'active',
  },
  'claim-first': {
    retry: 1,
    concurrent: 1,
    'success-page': 2,
    'two-events': 2,
    crash: 0,
    'out-of-order': 'active',
  },
};

for (const [handler, expected] of Object.entries(EXPECTED)) {
  describe(handler, () => {
    for (const scenario of SCENARIOS) {
      test(`${scenario.label}: ${scenario.measures} = ${expected[scenario.id]}`, async () => {
        const outcome = await scenario.run(handler as HandlerName, { pg, standin, secret });
        assert.equal(outcome.value, expected[scenario.id]);
      });
    }
  });
}
