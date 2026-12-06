# stripe-webhooks

[![ci](https://github.com/fullstack-school/stripe-webhooks/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/stripe-webhooks/actions/workflows/ci.yml) [![Node 24.7+](https://img.shields.io/badge/node-24.7%2B-2f6f4f)](https://nodejs.org) [![Article](https://img.shields.io/badge/article-fullstack.school-2f6f4f)](https://fullstack.school/stripe-webhook-idempotency/) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/stripe-webhooks)

Four Stripe webhook handlers on real Postgres, hit with signed events delivered twice, at once, after a crash and out of order, with a count of what each one fulfilled.

```console
$ npm run measure
scenario      none               check-then-insert  claim-first        effect-key
retry         2                  1                  1                  1
concurrent    2                  2                  1                  1
success-page  2                  2                  2                  1
two-events    2                  2                  2                  1
crash         1                  1                  0                  1
out-of-order  active             active             active             canceled

none               fulfilled twice: 500 of 500 concurrent pairs
check-then-insert  fulfilled twice: 251 of 500 concurrent pairs
claim-first        fulfilled twice: 0 of 500 concurrent pairs
effect-key         fulfilled twice: 0 of 500 concurrent pairs
effect-key         20 updates for one subscription: 2 Stripe API reads

linux 6.12.68+ x64, Node v24.23.0, Postgres 18.7
```

## What it shows

Measured on 6 December 2026 on an AMD EPYC 7B13 (8 cores), Linux 6.12, Node 24.23.0, Postgres 18.7. The article is [Stripe webhook idempotency needs more than an event ID table](https://fullstack.school/stripe-webhook-idempotency/).

- An event ID table written as check, process, insert fulfilled the same Checkout Session twice in 251 of 500 pairs of simultaneous deliveries, with no delay added anywhere (250 and 251 on two more runs).
- Stripe's own claim-first pattern holds against duplicates of one event, but not against the success page or a second event for the same session (2 fulfillments each), and after a `kill -9` between the claim and the work the retry is skipped: 0 fulfillments.
- Keying on the Checkout Session inside the fulfillment's transaction gives 1 in every scenario, and refetching the subscription under a lock ends `canceled` where trusting the payload ends `active`. A burst of 20 updates for one subscription cost 2 API reads.

## Run it

Needs Node 24.7 or later. Postgres comes from the `embedded-postgres` package: no Docker, no Stripe account.

<!-- run -->
```console
$ npm test
…
ℹ pass 27
ℹ fail 0
…
```

`npm run measure` runs every scenario against every handler and writes `results/measure.json`; `npm run measure -- 2000` sends more pairs.

## Use it in your project

Key fulfillment on the object you fulfill, not on the event, and claim it in the same transaction as the work. A retry, a second event and the success page all meet the same unique key, and a crash rolls the claim back.

<!-- include: src/handlers/effect-key.ts#fulfillCheckout -->
```ts
async function fulfillCheckout(sessionId: string, source: string) {
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status === 'unpaid') return;

  await inTransaction(db, async (tx) => {
    const claimed = await tx.query(
      `insert into fulfillments (checkout_session_id) values ($1)
       on conflict do nothing returning checkout_session_id`,
      [sessionId],
    );
    if (claimed.rowCount === 0) return; // fulfilled already, or being fulfilled right now

    await grantCredits(tx, sessionId, source); // same transaction: both commit or neither does
  });
}
```

For state that changes over time (a subscription's status), treat each event as a signal and refetch the object; see `syncSubscription` in the same file.

## How it works

| File | What it does |
|---|---|
| [`src/server.ts`](src/server.ts) | `POST /webhook` verifies the signature on the raw body and calls the handler; `GET /success` is the Checkout success page |
| [`src/handlers/`](src/handlers) | `none`, `check-then-insert`, `claim-first` (from Stripe's duplicate-events guide) and `effect-key`, the fix |
| [`src/standin.ts`](src/standin.ts) | A local stand-in for the two Stripe API reads, counting reads and able to answer 429 |
| [`src/deliver.ts`](src/deliver.ts) | Signs events with `stripe.webhooks.generateTestHeaderString` and posts them, as Stripe does |
| [`src/scenarios.ts`](src/scenarios.ts) | The six delivery scenarios, each starting the server as its own process on a fresh database |
| [`src/measure.ts`](src/measure.ts) | Runs the matrix, the race over many pairs, and the burst |

The scenarios that need two requests inside the handler at once set `FULFILL_DELAY_MS=150`, standing in for a slow email or stock call. The race in `npm run measure` sets no delay. `CRASH_AT=mid-fulfillment` makes the server `SIGKILL` itself just before granting credits.

## What the tests prove

- `test/fix.test.ts`: `effect-key` fulfills once in all six scenarios and ends the subscription `canceled`.
- A burst of 20 updates for one subscription makes fewer than 20 Stripe API reads.
- A 429 from the Stripe API answers 500, so Stripe redelivers, and the redelivery syncs the subscription.
- A body with a bad signature gets 400.
- `test/baselines.test.ts`: each of the other three handlers gets exactly the counts in the table above.

## Limits

- The fulfillment here is a database write. An email or a call to another API can't roll back with the transaction: queue it in the same transaction (an outbox) and send it from a worker.
- The stand-in answers two GET endpoints with whatever state the test set. It is not Stripe's API.
- The race rate depends on timing and differs by machine. The point is that it isn't zero.
- Snapshot events only; thin events carry no object to trust, so they go straight to the refetch.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/stripe-webhooks/issues).
