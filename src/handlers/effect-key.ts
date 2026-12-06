import { inTransaction } from '../db.ts';
import { grantCredits } from '../fulfill.ts';
import { CHECKOUT_PAID, type Deps, type Handler, SUBSCRIPTION_CHANGED } from './types.ts';

/**
 * The fix. Fulfillment is keyed on the Checkout Session, inside the transaction that grants the credits, so
 * every caller (a retry, a second event, the success page) meets the same unique key. Subscription events
 * are treated as a signal to refetch, never as the new state.
 */
export function effectKey({ db, stripe }: Deps): Handler {
  // #region fulfillCheckout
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
  // #endregion fulfillCheckout

  // #region syncSubscription
  async function syncSubscription(subscriptionId: string) {
    const { rows } = await db.query('select clock_timestamp() as received_at');
    const receivedAt: Date = rows[0].received_at;

    await inTransaction(db, async (tx) => {
      // one sync per subscription at a time
      await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [subscriptionId]);

      const current = await tx.query('select synced_at from subscriptions where id = $1', [
        subscriptionId,
      ]);
      const syncedAt: Date | undefined = current.rows[0]?.synced_at;
      if (syncedAt && syncedAt >= receivedAt) return; // a fetch that started after this event arrived

      const { rows: started } = await tx.query('select clock_timestamp() as fetched_at');
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      await tx.query(
        `insert into subscriptions (id, status, synced_at) values ($1, $2, $3)
         on conflict (id) do update set status = excluded.status, synced_at = excluded.synced_at`,
        [subscriptionId, subscription.status, started[0].fetched_at],
      );
    });
  }
  // #endregion syncSubscription

  return {
    async onEvent(event) {
      if (CHECKOUT_PAID.includes(event.type))
        await fulfillCheckout(event.data.object.id, 'webhook');
      if (SUBSCRIPTION_CHANGED.includes(event.type)) await syncSubscription(event.data.object.id);
    },
    onSuccessPage: (sessionId) => fulfillCheckout(sessionId, 'page'),
  };
}
