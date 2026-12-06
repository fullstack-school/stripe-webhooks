import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from './db.ts';
import { HANDLERS, type HandlerName } from './handlers/index.ts';
import type { WebhookEvent } from './handlers/types.ts';
import { makeStripe } from './stripe.ts';

const name = (process.env.HANDLER ?? 'effect-key') as HandlerName;
const secret = process.env.STRIPE_WEBHOOK_SECRET;
const databaseUrl = process.env.DATABASE_URL;
if (!(name in HANDLERS) || !secret || !databaseUrl) {
  console.error(
    'Set HANDLER (none, check-then-insert, claim-first, effect-key), STRIPE_WEBHOOK_SECRET and DATABASE_URL',
  );
  process.exit(2);
}

const stripe = makeStripe();
const handler = HANDLERS[name]({ db: connect(databaseUrl), stripe });

async function rawBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

// #region webhookRoute
async function webhook(req: IncomingMessage, res: ServerResponse) {
  let event: WebhookEvent;
  try {
    // the raw bytes, exactly as sent: a parsed and re-serialized body fails the signature
    const signature = req.headers['stripe-signature'] ?? '';
    event = stripe.webhooks.constructEvent(
      await rawBody(req),
      signature,
      secret as string,
    ) as unknown as WebhookEvent;
  } catch {
    res.writeHead(400).end('bad signature');
    return;
  }
  try {
    await handler.onEvent(event);
    res.writeHead(200).end('ok');
  } catch (err) {
    // 500 tells Stripe to deliver the event again later
    console.error(err instanceof Error ? err.message : err);
    res.writeHead(500).end('error');
  }
}
// #endregion webhookRoute

async function successPage(sessionId: string, res: ServerResponse) {
  try {
    await handler.onSuccessPage(sessionId);
    res.writeHead(200).end('Thanks for your order');
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    res.writeHead(500).end('error');
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/webhook') return void webhook(req, res);
  if (req.method === 'GET' && url.pathname === '/success') {
    return void successPage(url.searchParams.get('session_id') ?? '', res);
  }
  res.writeHead(404).end();
});

server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
  console.log(`listening ${(server.address() as AddressInfo).port} handler=${name}`);
});
