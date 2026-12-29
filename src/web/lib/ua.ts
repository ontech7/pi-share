import type { EventType } from '../../shared/api.ts';
import { IN_APP } from '../../shared/events.ts';
import type { Translate } from './i18n.ts';

/** `inApp`: a WebView, the browser an Android app shows its links in. */
export type Agent = { browser: string; os: string; mobile: boolean; inApp: boolean };

const WEBVIEW = /; wv\)/;

const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\/(\d+)/, 'Edge'],
  [/OPR\/(\d+)/, 'Opera'],
  [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
  [/Firefox\/(\d+)|FxiOS\/(\d+)/, 'Firefox'],
  [/Chrome\/(\d+)|CriOS\/(\d+)/, 'Chrome'],
  [/Version\/(\d+)[\d.]* .*Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/Windows NT/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

const BOTS = /bot|crawl|spider|preview|curl|wget|python|go-http/i;

export function parseAgent(userAgent: string | null): Agent | null {
  if (!userAgent) return null;
  if (BOTS.test(userAgent)) {
    // Whatever the visitor sends shows up in notifications: only a short plain name is kept.
    const name = /([\w-]*bot[\w-]*)/i.exec(userAgent)?.[1] ?? userAgent.split(/[ /]/)[0] ?? '';
    return { browser: /^[\w.-]{1,40}$/.test(name) ? name : 'Bot', os: '', mobile: false, inApp: false };
  }
  let browser = 'Browser';
  for (const [pattern, name] of BROWSERS) {
    const match = pattern.exec(userAgent);
    if (match) {
      const version = match.slice(1).find(Boolean);
      browser = version ? `${name} ${version}` : name;
      break;
    }
  }
  const os = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? '';
  return { browser, os, mobile: /Mobi|Android|iPhone/.test(userAgent), inApp: WEBVIEW.test(userAgent) };
}

type Visit = { type: EventType; userAgent?: string | null; detail?: string | null };

export const openedInApp = ({ type, detail }: Visit) => type === 'open' && detail === IN_APP;

/** Browser and system of an event. Apps may disguise their browser: then only what the page found out tells. */
export function agentLabel(t: Translate, event: Visit): string {
  const agent = parseAgent(event.userAgent ?? null);
  const browser = agent?.inApp || openedInApp(event) ? t('agent.inApp') : agent?.browser;
  return [browser, agent?.os].filter(Boolean).join(' · ');
}

/**
 * Whether a page is in the built-in browser of an Android app, from its own user agent and client hint brands.
 * 'ask': apps like Telegram pass it off as Chrome, but not its service worker, so that one has to be asked.
 */
export function inAppHint(userAgent: string, brands: string[]): 'yes' | 'no' | 'ask' {
  if (WEBVIEW.test(userAgent) || brands.includes('Android WebView')) return 'yes';
  if (!/Android.*Chrome\//.test(userAgent) || brands.includes('Google Chrome')) return 'no';
  return 'ask';
}

/** Order matters: iMessage announces itself as Facebook and Twitter at once, Teams as Skype. */
const PREVIEWERS: [RegExp, string][] = [
  [/facebookexternalhit.*Twitterbot/i, 'iMessage'],
  [/Discordbot/i, 'Discord'],
  [/WhatsApp/i, 'WhatsApp'],
  [/TelegramBot/i, 'Telegram'],
  [/Slack/i, 'Slack'],
  [/SkypeUriPreview|Teams/i, 'Teams'],
  [/facebookexternalhit|Facebot/i, 'Facebook'],
  [/Twitterbot/i, 'X'],
  [/LinkedInBot/i, 'LinkedIn'],
  [/Signal/i, 'Signal'],
  [/Viber/i, 'Viber'],
  [/redditbot/i, 'Reddit'],
  [/Google-PageRenderer|Google-Chat/i, 'Google Chat'],
];

/** The chat app that fetched a link to show its preview, when the user agent says which. */
export function previewApp(userAgent: string | null): string | null {
  if (!userAgent) return null;
  return PREVIEWERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
}
