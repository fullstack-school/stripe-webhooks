import { none } from './none.ts';
import type { Deps, Handler } from './types.ts';

/**
 * The event ID table as most snippets write it: look the ID up, process, then record it. The unique key on
 * processed_events stops the second insert, but only after both deliveries have done the work.
 */
export function checkThenInsert(deps: Deps): Handler {
  const inner = none(deps);
  return {
    // #region checkThenInsert
    async onEvent(event) {
      const seen = await deps.db.query('select 1 from processed_events where event_id = $1', [
        event.id,
      ]);
      if (seen.rowCount) return; // already processed

      await inner.onEvent(event); // fulfill, update the subscription

      await deps.db.query('insert into processed_events (event_id) values ($1)', [event.id]);
    },
    // #endregion checkThenInsert
    onSuccessPage: inner.onSuccessPage,
  };
}
