import Stripe from 'stripe';

const stripe = new Stripe('sk_test_unused');

// #region deliver
/**
 * Delivers an event the way Stripe does: the JSON body plus a Stripe-Signature header signed with the
 * endpoint's secret. Each call signs again with a fresh timestamp, as Stripe does for every retry.
 * Returns the HTTP status, or 'reset' if the server died before answering.
 */
export async function deliver(endpoint: string, event: object, secret: string) {
  const payload = JSON.stringify(event);
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  try {
    const res = await fetch(`${endpoint}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body: payload,
    });
    await res.text();
    return res.status;
  } catch {
    return 'reset' as const;
  }
}
// #endregion deliver

export async function visitSuccessPage(endpoint: string, sessionId: string) {
  const res = await fetch(`${endpoint}/success?session_id=${encodeURIComponent(sessionId)}`);
  await res.text();
  return res.status;
}

let counter = 0;
const nextId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A snapshot event, shaped like Stripe's: id, type, created in seconds, the object in data.object. */
export function event(type: string, object: Record<string, unknown>, id = nextId('evt')) {
  return {
    id,
    object: 'event',
    api_version: '2026-11-18',
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: { object },
  };
}

export function paidSession(id = nextId('cs_test')) {
  return { id, object: 'checkout.session', payment_status: 'paid', status: 'complete' };
}

export function subscription(id: string, status: string) {
  return { id, object: 'subscription', status };
}

export { nextId };
