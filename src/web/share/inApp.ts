import { inAppHint, parseAgent } from '../lib/ua.ts';
import type { FromWorker, ToWorker } from './messages.ts';

const PATIENCE = 2_500;

/**
 * Whether the page is in the built-in browser of an Android app. Those hand downloads over to the app, which
 * asks the network for a URL that only our service worker can answer, so every download stops as it starts.
 * The answer may need the worker to be installed first: on a slow network it takes a while.
 */
export async function detectInApp(): Promise<boolean> {
  const { userAgentData } = navigator as { userAgentData?: { brands: { brand: string }[] } };
  const hint = inAppHint(navigator.userAgent, userAgentData?.brands.map(({ brand }) => brand) ?? []);
  if (hint !== 'ask') return hint === 'yes';
  const userAgent = await askWorker().catch(() => null);
  return parseAgent(userAgent)?.inApp ?? false;
}

/** The answer if it comes soon enough to open the link with it, otherwise no. */
export function inTime(answer: Promise<boolean>): Promise<boolean> {
  return Promise.race([answer, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), PATIENCE))]);
}

async function askWorker(): Promise<string | null> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  const workers = navigator.serviceWorker;
  const listening = new AbortController();
  const { signal } = listening;
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const ask = (worker: ServiceWorker | null) => worker?.postMessage({ type: 'who' } satisfies ToWorker);
      workers.addEventListener(
        'message',
        ({ data }: MessageEvent<FromWorker>) => {
          if (data.type === 'agent') resolve(data.userAgent);
        },
        { signal },
      );
      // A worker from before this question existed does not answer: its update does, once it takes over.
      workers.addEventListener('controllerchange', () => ask(workers.controller), { signal });
      workers
        .register('/sw.js', { scope: '/' })
        .then((registration) => {
          registration.update().catch(() => undefined);
          return workers.ready;
        })
        .then((registration) => ask(registration.active))
        .catch(reject);
    });
  } finally {
    listening.abort();
  }
}
