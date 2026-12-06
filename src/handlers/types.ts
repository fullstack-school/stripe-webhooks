import type Stripe from 'stripe';
import type { Db } from '../db.ts';

/** The part of a Stripe event the handlers read. */
export type WebhookEvent = {
  id: string;
  type: string;
  data: { object: { id: string; payment_status?: string | null; status?: string | null } };
};

export type Deps = { db: Db; stripe: Stripe };

export type Handler = {
  /** Called for every verified POST /webhook. Throwing answers 500, so Stripe delivers it again later. */
  onEvent(event: WebhookEvent): Promise<void>;
  /** Called by GET /success?session_id=…, the page Checkout redirects the customer to. */
  onSuccessPage(sessionId: string): Promise<void>;
};

export const CHECKOUT_PAID = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
];

export const SUBSCRIPTION_CHANGED = [
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
];
