import { grantCredits } from '../fulfill.ts';
import { CHECKOUT_PAID, type Deps, type Handler, SUBSCRIPTION_CHANGED } from './types.ts';

/** No guard at all: what you get when nobody asks for idempotency. */
export function none({ db, stripe }: Deps): Handler {
  return {
    async onEvent(event) {
      const object = event.data.object;
      if (CHECKOUT_PAID.includes(event.type) && object.payment_status === 'paid') {
        await grantCredits(db, object.id, 'webhook');
      }
      if (SUBSCRIPTION_CHANGED.includes(event.type)) {
        await db.query(
          `insert into subscriptions (id, status) values ($1, $2)
           on conflict (id) do update set status = excluded.status`,
          [object.id, object.status],
        );
      }
    },
    async onSuccessPage(sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.payment_status === 'paid') await grantCredits(db, sessionId, 'page');
    },
  };
}
