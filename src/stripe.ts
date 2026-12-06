import Stripe from 'stripe';

/**
 * The Stripe client. With STRIPE_API_BASE set (the tests and `npm run measure`), it talks to the local
 * stand-in in src/standin.ts instead of api.stripe.com, through the same SDK calls.
 */
export function makeStripe(): Stripe {
  const base = process.env.STRIPE_API_BASE;
  const key = process.env.STRIPE_SECRET_KEY ?? 'sk_test_standin';
  if (!base) return new Stripe(key);
  const url = new URL(base);
  return new Stripe(key, {
    host: url.hostname,
    port: Number(url.port),
    protocol: url.protocol === 'https:' ? 'https' : 'http',
    maxNetworkRetries: 0,
  });
}

export type CheckoutSessionEvent = {
  id: string;
  type: string;
  data: { object: { id: string; payment_status?: string; status?: string } };
};
