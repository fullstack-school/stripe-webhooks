import { none } from './none.ts';
import type { Deps, Handler } from './types.ts';

/**
 * Stripe's own pattern from "Handle duplicate snapshot and thin events": claim the event ID with
 * INSERT … ON CONFLICT DO NOTHING, process, and delete the claim if processing throws.
 */
export function claimFirst(deps: Deps): Handler {
  const inner = none(deps);
  return {
    // #region claimFirst
    async onEvent(event) {
      const claim = await deps.db.query(
        'insert into processed_events (event_id) values ($1) on conflict do nothing',
        [event.id],
      );
      if (claim.rowCount === 0) return; // another delivery claimed it

      try {
        await inner.onEvent(event);
      } catch (err) {
        // release the claim so Stripe's retry processes the event again
        await deps.db.query('delete from processed_events where event_id = $1', [event.id]);
        throw err;
      }
    },
    // #endregion claimFirst
    onSuccessPage: inner.onSuccessPage,
  };
}
