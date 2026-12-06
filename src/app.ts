import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { HandlerName } from './handlers/index.ts';

const SERVER = fileURLToPath(new URL('./server.ts', import.meta.url));

export type App = { url: string; process: ChildProcess; stop(): Promise<void> };

/** Starts src/server.ts as its own process, so a test can kill it mid-request like a real crash. */
export async function startApp(options: {
  handler: HandlerName;
  databaseUrl: string;
  stripeApi: string;
  secret: string;
  env?: Record<string, string>;
}): Promise<App> {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      HANDLER: options.handler,
      DATABASE_URL: options.databaseUrl,
      STRIPE_API_BASE: options.stripeApi,
      STRIPE_WEBHOOK_SECRET: options.secret,
      ...options.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr?.on('data', (chunk) => {
    errors += chunk;
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      const match = /listening (\d+)/.exec(chunk.toString());
      if (match) resolve(Number(match[1]));
    });
    child.once('exit', (code) => reject(new Error(`server exited (${code}): ${errors}`)));
  });
  return {
    url: `http://127.0.0.1:${port}`,
    process: child,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      await once(child, 'exit');
    },
  };
}
