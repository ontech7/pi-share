import { describe, expect, it } from 'vitest';
import { IN_APP } from '../src/shared/events.ts';
import { translator } from '../src/web/lib/i18n.ts';
import { agentLabel, inAppHint, parseAgent, previewApp } from '../src/web/lib/ua.ts';

describe('chat previews', () => {
  it('name the app behind the preview, iMessage and Teams included', () => {
    expect(previewApp('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)')).toBe('Discord');
    expect(previewApp('WhatsApp/2.23.20.0 A')).toBe('WhatsApp');
    expect(previewApp('TelegramBot (like TwitterBot)')).toBe('Telegram');
    expect(previewApp('Mozilla/5.0 (Macintosh) facebookexternalhit/1.1 Facebot Twitterbot/1.0')).toBe('iMessage');
    expect(previewApp('Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5')).toBe('Teams');
    expect(previewApp('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)')).toBe('Slack');
    expect(previewApp('curl/8.0')).toBeNull();
  });

  it('keep only a short plain name for bots, since it ends up in notifications', () => {
    expect(parseAgent('Discordbot/2.0')?.browser).toBe('Discordbot');
    expect(parseAgent('visit-evil.example.com/please curl')?.browser).toBe('visit-evil.example.com');
    expect(parseAgent(`${'x'.repeat(60)} curl`)?.browser).toBe('Bot');
    expect(parseAgent('Click:http://evil curl')?.browser).toBe('Bot');
    expect(previewApp(null)).toBeNull();
  });
});

describe('built-in browsers of apps', () => {
  // Telegram for Android, 29 December 2026: what its page says, and what its service worker says.
  const page =
    'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.8154.107 Mobile Safari/537.36';
  const worker =
    'Mozilla/5.0 (Linux; Android 15; NX721J Build/AQ3A.240812.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.8154.107 Mobile Safari/537.36';
  const firefox = 'Mozilla/5.0 (Android 15; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0';
  const desktop =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

  it('are told apart from the browser they are built on', () => {
    expect(parseAgent(worker)).toMatchObject({ browser: 'Chrome 159', os: 'Android', inApp: true });
    expect(parseAgent(page)).toMatchObject({ browser: 'Chrome 159', inApp: false });
  });

  it('are recognised from the page alone only when it is honest about it', () => {
    expect(inAppHint(worker, [])).toBe('yes');
    expect(inAppHint(page, ['Chromium', 'Android WebView'])).toBe('yes');
    expect(inAppHint(page, [])).toBe('ask');
    expect(inAppHint(page, ['Chromium', 'Google Chrome'])).toBe('no');
    expect(inAppHint(desktop, [])).toBe('no');
    expect(inAppHint(firefox, [])).toBe('no');
  });

  it('are named as such in the activity, also when only the page could tell', () => {
    const t = translator('en');
    expect(agentLabel(t, { type: 'download_started', userAgent: worker })).toBe("App's built-in browser · Android");
    expect(agentLabel(t, { type: 'open', userAgent: page, detail: IN_APP })).toBe("App's built-in browser · Android");
    expect(agentLabel(t, { type: 'open', userAgent: page, detail: null })).toBe('Chrome 159 · Android');
    expect(agentLabel(t, { type: 'open', userAgent: null })).toBe('');
    // The reason of a failed download is the visitor's own text: it must not pass for what the page found out.
    expect(agentLabel(t, { type: 'download_failed', userAgent: page, detail: IN_APP })).toBe('Chrome 159 · Android');
  });
});
