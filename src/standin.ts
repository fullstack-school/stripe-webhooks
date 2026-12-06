import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local stand-in for the two Stripe API reads the handlers make, so tests run with no Stripe account:
 * GET /v1/checkout/sessions/:id and GET /v1/subscriptions/:id. It holds the current state of each object
 * (what the real API would return now), counts reads, and can answer 429 the way Stripe's rate limiter does.
 */
export type StripeObject = { id: string; object: string; [field: string]: unknown };

export async function startStandin() {
  const objects = new Map<string, StripeObject>();
  const reads = new Map<string, number>();
  let rateLimitNext = 0;

  const server = createServer((req, res) => {
    const match = /^\/v1\/(checkout\/sessions|subscriptions)\/([^/?]+)/.exec(req.url ?? '');
    res.setHeader('content-type', 'application/json');
    if (req.method !== 'GET' || !match) {
      res.writeHead(404).end(JSON.stringify({ error: { type: 'invalid_request_error' } }));
      return;
    }
    const id = decodeURIComponent(match[2]);
    reads.set(id, (reads.get(id) ?? 0) + 1);
    if (rateLimitNext > 0) {
      rateLimitNext--;
      res.setHeader('stripe-rate-limited-reason', 'endpoint-rate');
      res.writeHead(429).end(
        JSON.stringify({
          error: {
            type: 'invalid_request_error',
            code: 'rate_limit',
            message: 'Too many requests',
          },
        }),
      );
      return;
    }
    const found = objects.get(id);
    if (!found) {
      res.writeHead(404).end(
        JSON.stringify({
          error: { type: 'invalid_request_error', message: `No such object: ${id}` },
        }),
      );
      return;
    }
    res.writeHead(200).end(JSON.stringify(found));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    set(object: StripeObject) {
      objects.set(object.id, object);
    },
    reads: (id: string) => reads.get(id) ?? 0,
    rateLimit(count: number) {
      rateLimitNext = count;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type Standin = Awaited<ReturnType<typeof startStandin>>;
