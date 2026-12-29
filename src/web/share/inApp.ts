import { inAppHint, parseAgent } from '../lib/ua.ts';
import type { FromWorker, ToWorker } from './messages.ts';

const ANSWER_TIMEOUT = 2_500;

/**
 * Whether the page is in the built-in browser of an Android app. Those hand downloads over to the app, which
 * asks the network for a URL that only our service worker can answer, so every download stops as it starts.
 */
export async function isInApp(): Promise<boolean> {
  const { userAgentData } = navigator as { userAgentData?: { brands: { brand: string }[] } };
  const hint = inAppHint(navigator.userAgent, userAgentData?.brands.map(({ brand }) => brand) ?? []);
  if (hint !== 'ask') return hint === 'yes';
  const userAgent = await askWorker().catch(() => null);
  return parseAgent(userAgent)?.inApp ?? false;
}

async function askWorker(): Promise<string | null> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  const workers = navigator.serviceWorker;
  const listening = new AbortController();
  const { signal } = listening;
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const ask = (worker: ServiceWorker | null) => worker?.postMessage({ type: 'who' } satisfies ToWorker);
      setTimeout(() => resolve(null), ANSWER_TIMEOUT);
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
        .then(() => workers.ready)
        .then((registration) => ask(registration.active))
        .catch(reject);
    });
  } finally {
    listening.abort();
  }
}
