// The optional completion call to a local automation. It carries no result
// text, only the job's names and the id of the result note, and it is signed so
// the receiver can tell it came from this listener. A failed call is logged
// and never changes the job.
import { createHmac, randomUUID } from 'node:crypto';
import type { WebhookConfig } from './config.js';

export const WEBHOOK_TRIES = 3;
export const WEBHOOK_TIMEOUT_MS = 10_000;

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export function signWebhook(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export interface WebhookDeps {
  fetch?: FetchFn;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Sends the call. Returns a short code for the log: `sent`, `no_secret`, or
 *  `failed_<status|error>`. */
export async function sendWebhook(
  config: WebhookConfig, payload: Record<string, unknown>, deps: WebhookDeps = {},
): Promise<string> {
  const secret = (deps.env ?? process.env)[config.secret_env];
  if (!secret) return 'no_secret';
  const call = deps.fetch ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const body = JSON.stringify({ delivery: randomUUID(), ...payload });
  let last = 'failed_error';
  for (let attempt = 0; attempt < WEBHOOK_TRIES; attempt += 1) {
    if (attempt > 0) await sleep(1000 * 2 ** attempt);
    const timestamp = String(Math.floor(now() / 1000));
    try {
      const res = await call(config.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'X-Zas-Timestamp': timestamp,
          'X-Zas-Signature': signWebhook(secret, timestamp, body),
        },
        body,
      });
      await res.body?.cancel().catch(() => {});
      if (res.status >= 200 && res.status < 300) return 'sent';
      last = `failed_${res.status}`;
      // A redirect is not followed and not retried: the address is the config's.
      if (res.status >= 300 && res.status < 500 && res.status !== 429) return last;
    } catch {
      last = 'failed_error';
    }
  }
  return last;
}
