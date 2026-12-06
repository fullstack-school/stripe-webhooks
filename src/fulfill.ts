import { setTimeout as sleep } from 'node:timers/promises';
import type { Queryable } from './db.ts';

/**
 * Kills the process at a named point, the way a deploy, an OOM kill or a lost container does: no catch, no
 * finally, no release. Set CRASH_AT to the point's name; nothing happens otherwise.
 */
export function crashPoint(name: string) {
  if (process.env.CRASH_AT === name) process.kill(process.pid, 'SIGKILL');
}

/**
 * The side effect every handler performs: give the customer what they paid for. One row in `credits` per call,
 * so counting rows counts fulfillments. FULFILL_DELAY_MS stands in for the slow part of real fulfillment (an
 * email, a stock call); it is 0 unless a test sets it.
 */
export async function grantCredits(db: Queryable, sessionId: string, source: string) {
  crashPoint('mid-fulfillment');
  const delay = Number(process.env.FULFILL_DELAY_MS ?? 0);
  if (delay > 0) await sleep(delay);
  await db.query('insert into credits (checkout_session_id, amount, source) values ($1, 100, $2)', [
    sessionId,
    source,
  ]);
}
