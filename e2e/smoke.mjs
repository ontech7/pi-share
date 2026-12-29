// End-to-end smoke test in a real browser: admin setup, link creation, recipient download
// through the service worker, byte-for-byte check, activity in the admin. Needs `pnpm build` first.
// Screenshots land in e2e/.out/shots. CHROME_PATH overrides the browser binary.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'e2e/.out');
const shots = path.join(out, 'shots');
const downloads = path.join(out, 'downloads');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-'));
const storage = path.join(work, 'storage');
const sockets = fs.mkdtempSync('/tmp/ps-');
const chromePath =
  process.env.CHROME_PATH ??
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const scheme = process.env.COLOR_SCHEME ?? 'dark';
const ADMIN = 'http://127.0.0.1:18080';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(downloads, { recursive: true });
fs.mkdirSync(path.join(storage, 'Work'), { recursive: true });
fs.mkdirSync(path.join(storage, 'Media'), { recursive: true });
fs.mkdirSync(path.join(storage, 'Private'), { recursive: true });
fs.writeFileSync(path.join(storage, 'Work/project.zip'), crypto.randomBytes(5 * 1024 * 1024));
fs.writeFileSync(path.join(storage, 'Work/notes.txt'), 'notes');
fs.writeFileSync(path.join(storage, 'Media/video.bin'), crypto.randomBytes(40 * 1024 * 1024 + 123));
fs.writeFileSync(path.join(storage, 'Private/secret.txt'), 'secret');

const LABEL = 'Smoke test with a label far too long for one line on a phone';

const env = {
  ...process.env,
  STORAGE_ROOT: storage,
  DATA_DIR: path.join(work, 'data'),
  PUBLIC_URL: 'http://localhost:18787',
  ADMIN_LISTEN: '127.0.0.1:18080',
  BROKER_LISTEN: `unix:${sockets}/broker.sock`,
  BROKER_URL: `unix:${sockets}/broker.sock`,
  PUBLIC_LISTEN: '127.0.0.1:18787',
  DENY_PATHS: 'Private',
  ADMIN_LANG: 'en',
  LOG_LEVEL: 'warn',
  // Offline and deterministic by default; E2E_UPDATES=1 checks the real GitHub releases.
  UPDATE_CHECK: process.env.E2E_UPDATES ? 'true' : 'false',
  PROVIDER_LOOKUP: 'false',
  // No tunnel in front: the edge takes the address of the connection itself.
  CLIENT_IP_HEADER: '',
};

const processes = [];
function start(script) {
  const child = spawn(process.execPath, [script], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  processes.push(child);
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  return { child, output: () => output };
}

async function until(check, label, timeout = 15_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await check()) return;
    await sleep(150);
  }
  throw new Error(`timeout: ${label}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`  ✓ ${message}`);
}

const admin = start('src/server/bin/admin.ts');
await until(() => admin.output().includes('admin on'), 'admin start');
const setupCode = /setup code ([A-Z0-9-]+)/.exec(admin.output())?.[1];
start('src/server/bin/edge.ts');
await until(async () => (await fetch('http://127.0.0.1:18787/').catch(() => null))?.status === 404, 'edge start');

const connections = [];

/** A headless Chrome of its own, driven over the DevTools protocol. */
async function launch(name, port, args = []) {
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(work, name)}`,
      '--no-first-run',
      '--lang=en-US',
      '--window-size=1280,900',
      // CI runners (Ubuntu 24.04) forbid the user namespaces Chrome's sandbox needs; the page under test is our own.
      ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      ...args,
    ],
    { stdio: 'ignore', env: { ...process.env, LANG: 'en_US.UTF-8', LANGUAGE: 'en' } },
  );
  processes.push(chrome);

  let version;
  await until(async () => {
    version = await fetch(`http://127.0.0.1:${port}/json/version`)
      .then((r) => r.json())
      .catch(() => null);
    return !!version;
  }, `${name} start`);

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));
  connections.push(ws);
  let nextId = 1;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    } else for (const listener of listeners) listener(message);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return { send, listeners, userAgent: version['User-Agent'] };
}

const main = await launch('profile', 9334);
const { send } = main;

const pages = [];

async function openPage(url, browserContextId, { send, listeners, userAgent } = main) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, sessionId);
  await send('Emulation.setLocaleOverride', { locale: 'en-US' }, sessionId);
  await send('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: 'en-US,en' }, sessionId);
  const page = {
    errors: [],
    async go(target) {
      await send('Page.navigate', { url: target }, sessionId);
      await sleep(800);
    },
    async eval(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails)
        throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    },
    async text(fragment, timeout) {
      await until(
        () => page.eval(`document.body.innerText.includes(${JSON.stringify(fragment)})`),
        `text "${fragment}"`,
        timeout,
      );
    },
    async type(selector, value) {
      await page.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await send('Input.insertText', { text: value }, sessionId);
    },
    async fill(selector, index, value) {
      await page.eval(`(() => {
        const input = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    },
    async click(label) {
      const clicked = await page.eval(
        `(() => { const el = [...document.querySelectorAll('button, a')].find((e) => e.textContent.trim().includes(${JSON.stringify(label)})); if (!el) return false; el.click(); return true; })()`,
      );
      if (!clicked) throw new Error(`nothing to click with "${label}"`);
      await sleep(300);
    },
    async shot(name, { width = 1280, height = 900, mobile = false } = {}) {
      await send(
        'Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile },
        sessionId,
      );
      await sleep(300);
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
      await send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
    },
  };
  listeners.push((message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === 'Runtime.exceptionThrown')
      page.errors.push(message.params.exceptionDetails.exception?.description);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      page.errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
    }
  });
  pages.push(page);
  await page.go(url);
  return page;
}

try {
  console.log('admin');
  const panel = await openPage(`${ADMIN}/`);
  await panel.text('First run');
  await panel.shot('01-setup');
  await panel.fill('input', 0, setupCode);
  await panel.fill('input', 1, 'a long admin password');
  await panel.fill('input', 2, 'a long admin password');
  await panel.click('Create password');
  await panel.text('No links yet');
  assert(true, 'setup with the code from the logs');
  await panel.shot('02-empty');

  await panel.click('New link');
  await panel.text('Work');
  assert(!(await panel.eval(`document.body.innerText.includes('Private')`)), 'denied folder is hidden');
  await panel.click('Work');
  await panel.text('project.zip');
  await panel.click('project.zip');
  await panel.click('notes.txt');
  await panel.click('Disk');
  await panel.click('Media');
  await panel.text('video.bin');
  await panel.click('video.bin');
  await panel.shot('03-picker');
  await panel.click('Continue');
  // long enough to be cut on a phone, so the shots show the zip keeping its extension
  await panel.fill('dialog input', 0, LABEL);
  await panel.click('Generate');
  const password = await panel.eval(`document.querySelectorAll('dialog input')[1].value`);
  await panel.click('Create link');
  await panel.text('Link ready');
  const url = await panel.eval(
    `[...document.querySelectorAll('dialog p')].map((p) => p.textContent).find((t) => t.includes('/d/'))`,
  );
  assert(/\/d\/[\w-]+#[\w-]{43}$/.test(url), 'link carries the key in the fragment');
  await panel.shot('04-ready');
  await panel.click('Close');

  console.log('recipient');
  const { browserContextId } = await send('Target.createBrowserContext');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId });
  const share = await openPage(url, browserContextId);
  await share.text('This link is protected');
  await share.fill('input[type=password]', 0, 'wrong password');
  await share.click('Unlock');
  await share.text('Wrong password', 20_000);
  assert(true, 'wrong password is refused');
  await share.fill('input[type=password]', 0, password);
  await share.click('Unlock');
  await share.text('Files shared with you', 20_000);
  await share.shot('05-recipient');
  await share.shot('05-recipient-mobile', { width: 390, height: 844, mobile: true });
  assert(
    await share.eval(
      `[...document.querySelectorAll('[title$=".zip"]')].some((el) => el.title.length > 40 && el.lastElementChild.textContent.endsWith('.zip'))`,
    ),
    'a long zip name keeps its extension in view',
  );
  await until(() => share.eval(`!!navigator.serviceWorker.controller`), 'service worker control');
  assert(true, 'service worker controls the page');

  await share.eval(
    `[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Download')[2].click()`,
  );
  await share.text('Downloaded and verified', 60_000);
  await until(() => fs.existsSync(path.join(downloads, 'video.bin')), 'video on disk');
  assert(
    sha(path.join(downloads, 'video.bin')) === sha(path.join(storage, 'Media/video.bin')),
    'downloaded file matches the original',
  );

  await share.click('Download all');
  await until(
    () => share.eval(`document.body.innerText.split('Downloaded and verified').length > 2`),
    'zip verified',
    60_000,
  );
  await until(() => fs.existsSync(path.join(downloads, `${LABEL}.zip`)), 'zip on disk');
  await share.shot('06-verified');
  assert(share.errors.length === 0, `recipient page without errors ${share.errors.join(' | ')}`);

  console.log('activity');
  // What Discord does when the link is pasted into a chat: fetch the page for its preview.
  await fetch(`http://localhost:18787${new URL(url).pathname}`, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' },
  });
  await panel.go(`${ADMIN}${await panel.eval('location.pathname')}`);
  await panel.text('Downloaded and verified');
  await panel.text('Probably pasted into Discord');
  assert(true, 'a link previewed by a chat app is flagged');
  const counts = await panel.eval(`[...document.querySelectorAll('dl dd')].map((d) => d.textContent)`);
  assert(JSON.stringify(counts) === JSON.stringify(['1', '2', '2', '1', '1']), `counters ${counts.join(', ')}`);
  await panel.shot('07-activity');

  console.log('live folder');
  await panel.go(`${ADMIN}/`);
  await panel.click('New link');
  await panel.text('Work');
  await panel.eval(`document.querySelector('[aria-label="Folder Work"]').click()`);
  await panel.text('1 selected');
  await panel.shot('08-folder-picker');
  await panel.click('Continue');
  await panel.click('Follow the changes');
  await panel.type('dialog textarea', 'not a network');
  await panel.eval(`document.querySelector('dialog textarea').blur()`);
  await panel.text('Not addresses or ranges');
  assert(
    await panel.eval(
      `[...document.querySelectorAll('dialog button')].find((b) => b.textContent.includes('Create link')).disabled`,
    ),
    'an invalid network blocks the link',
  );
  await panel.eval(`(() => {
    const area = document.querySelector('dialog textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, '');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await panel.type('dialog textarea', '127.0.0.1\n::1');
  await panel.shot('08-folder-networks');
  await panel.click('Create link');
  await panel.text('Link ready');
  const folderUrl = await panel.eval(
    `[...document.querySelectorAll('dialog p')].map((p) => p.textContent).find((t) => t.includes('/d/'))`,
  );
  await panel.click('Close');
  fs.writeFileSync(path.join(storage, 'Work/later.txt'), 'added after the link');
  await sleep(3_500); // folder listings are cached for a few seconds

  const folderContext = await send('Target.createBrowserContext');
  await send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloads,
    browserContextId: folderContext.browserContextId,
  });
  const folder = await openPage(folderUrl, folderContext.browserContextId);
  await folder.text('Files shared with you', 20_000);
  await folder.text('later.txt');
  assert(await folder.eval(`document.body.innerText.includes('project.zip')`), 'folder opens on its files');
  await folder.shot('08-folder');
  await folder.shot('08-folder-mobile', { width: 390, height: 844, mobile: true });
  await until(() => folder.eval(`!!navigator.serviceWorker.controller`), 'service worker control');
  await folder.click('Download all');
  await folder.text('Downloaded and verified', 60_000);
  await until(() => fs.existsSync(path.join(downloads, 'Work.zip')), 'folder zip on disk');
  assert(folder.errors.length === 0, `folder page without errors ${folder.errors.join(' | ')}`);

  console.log('networks');
  const restricted = await panel.eval(`fetch('/api/links', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-pi-share': '1' },
    body: JSON.stringify({ paths: ['Work/notes.txt'], label: 'VPN only', allowedNetworks: ['203.0.113.0/24'] }),
  }).then((r) => r.json())`);
  const outside = await openPage(restricted.url, folderContext.browserContextId);
  await outside.text('Not available from this network', 20_000);
  assert(true, 'a link restricted to other networks tells the recipient why');
  await outside.shot('14-network-refused');
  await outside.shot('14-network-refused-mobile', { width: 390, height: 844, mobile: true });
  await panel.go(`${ADMIN}/links/${restricted.id}`);
  await panel.text('203.0.113.0/24');
  await panel.text('from a network the link does not allow');
  await panel.shot('15-network-activity');

  console.log('built-in browser of an app');
  // Telegram for Android: its page passes for Chrome, its service worker still says it is a WebView.
  const android = (device, chrome) =>
    `Mozilla/5.0 (Linux; Android 15; ${device}) AppleWebKit/537.36 (KHTML, like Gecko) ${chrome} Mobile Safari/537.36`;
  const telegram = await launch('telegram', 9335, [
    `--user-agent=${android('Pixel 9 Build/AP4A.250105.002; wv', 'Version/4.0 Chrome/159.0.0.0')}`,
  ]);
  telegram.userAgent = android('K', 'Chrome/159.0.0.0');
  const locked = await panel.eval(`fetch('/api/links', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-pi-share': '1' },
    body: JSON.stringify({ paths: ['Work/notes.txt'], label: 'From a chat', password: 'from a chat' }),
  }).then((r) => r.json())`);
  const inApp = await openPage(locked.url, undefined, telegram);
  await inApp.text('Open this link in Chrome', 20_000);
  assert(
    !(await inApp.eval(`document.body.innerText.includes('This link is protected')`)),
    'the built-in browser of an app is sent to a real one, before any password',
  );
  await inApp.shot('19-in-app');
  await inApp.shot('19-in-app-mobile', { width: 390, height: 844, mobile: true });
  await inApp.eval(`(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    window.copied = null;
    document.execCommand = () => { window.copied = document.activeElement.value; return true; };
  })()`);
  await inApp.click('Copy the link');
  assert((await inApp.eval('window.copied')) === locked.url, 'the copied link is whole, key included');
  await inApp.text('Copied');
  await sleep(1_800);
  await inApp.eval(`(() => { document.execCommand = () => false; })()`);
  await inApp.click('Copy the link');
  await inApp.text(locked.url);
  assert(true, 'an app that forbids copying gets the link to select');
  await inApp.shot('19-in-app-by-hand-mobile', { width: 390, height: 844, mobile: true });
  await inApp.click('Try here anyway');
  await inApp.text('This link is protected');
  assert(
    !(await inApp.eval(`location.href`)).includes('#') && inApp.errors.length === 0,
    `built-in browser page without errors nor key in its address ${inApp.errors.join(' | ')}`,
  );
  await panel.go(`${ADMIN}/links/${locked.id}`);
  await panel.text("App's built-in browser · Android");
  assert(!(await panel.eval(`document.body.innerText.includes('in_app')`)), 'the activity names it in plain words');
  await panel.shot('20-in-app-activity');

  // The same phone in the real Chrome, whose worker has nothing to confess.
  const phone = await openPage(locked.url, (await send('Target.createBrowserContext')).browserContextId, {
    ...main,
    userAgent: telegram.userAgent,
  });
  await phone.text('This link is protected', 20_000);
  assert(true, 'a real browser on Android goes straight to the link');

  console.log('settings');
  await panel.go(`${ADMIN}/settings`);
  await panel.text('Public page on');
  await panel.shot('09-settings-mobile', { width: 390, height: 844, mobile: true });
  await panel.click('New links');
  await panel.text('Where every new link starts from');
  await panel.click('Follow the changes');
  await panel.text('Saved');
  await panel.shot('10-settings');
  await panel.shot('10-settings-mobile', { width: 390, height: 844, mobile: true });
  const saved = await panel.eval(`fetch('/api/preferences').then((r) => r.json())`);
  assert(saved.onChange === 'follow', 'settings page saves the defaults for new links');

  await panel.click('Appearance');
  await panel.text('Saved in this browser only');
  const theme = () =>
    panel.eval(
      `({ attr: document.documentElement.dataset.theme ?? null, bg: getComputedStyle(document.body).backgroundColor })`,
    );
  const pick = (name) =>
    panel.eval(
      `[...document.querySelectorAll('button[aria-pressed]')].find((b) => b.textContent === '${name}').click()`,
    );
  const background = { light: 'rgb(245, 246, 248)', dark: 'rgb(10, 11, 15)' };
  const other = scheme === 'dark' ? 'light' : 'dark';
  await pick(other === 'light' ? 'Light' : 'Dark');
  const forced = await theme();
  assert(
    forced.attr === other && forced.bg === background[other],
    `the ${other} theme wins over a ${scheme} system ${JSON.stringify(forced)}`,
  );
  await panel.shot(`10-appearance-${other}`);
  await pick('System');
  const system = await theme();
  assert(
    system.attr === null && system.bg === background[scheme],
    `system goes back to following the device ${JSON.stringify(system)}`,
  );
  await panel.shot('10-appearance-system-mobile', { width: 390, height: 844, mobile: true });

  await panel.click('Activity');
  await panel.text('Show the provider');
  await panel.shot('13-activity');
  await panel.click('Notifications');
  await panel.text('Notify me when');
  await panel.eval(`document.querySelector('[role=switch][aria-label="Notify via Telegram"]').click()`);
  await panel.text('Bot token');
  await panel.shot('16-notifications');
  await panel.shot('16-notifications-mobile', { width: 390, height: 1600, mobile: true });

  await panel.click('Integrations');
  await panel.text('New token');
  await panel.fill('input[placeholder="pi-agent"]', 0, 'pi-agent');
  await panel.click('Never');
  await panel.text('never expires works until you revoke it');
  await panel.shot('17-token-new');
  await panel.click('1 year');
  await panel.click('Create token');
  await panel.text('Copy it now');
  await panel.shot('17-token-created-mobile', { width: 390, height: 844, mobile: true });
  const token = await panel.eval(`document.querySelector('code.select-all').textContent`);
  assert(/^pis_[\w-]{43}$/.test(token), 'a new token is shown once');
  const byToken = await fetch(`${ADMIN}/api/links`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ paths: ['Work/notes.txt'], password: '1234', label: 'From pi-agent' }),
  });
  assert(byToken.status === 201, `a token creates a link (${byToken.status})`);
  const tokenLink = await byToken.json();
  assert(tokenLink.createdBy === 'pi-agent' && tokenLink.expiresAt, 'token link has its creator and default expiry');
  await panel.go(`${ADMIN}/settings/integrations`);
  await panel.text('Used');
  await panel.shot('18-tokens');
  await panel.shot('18-tokens-mobile', { width: 390, height: 844, mobile: true });
  await panel.go(`${ADMIN}/links/${tokenLink.id}`);
  await panel.text('By pi-agent');
  await panel.go(`${ADMIN}/settings`);

  await panel.click('Updates');
  await panel.text('Installed version');
  const updates = await panel.eval(`fetch('/api/updates').then((r) => r.json())`);
  assert(/^\d+\.\d+\.\d+$/.test(updates.current), `updates page knows the running version ${updates.current}`);
  await panel.shot('11-updates');
  if (process.env.E2E_UPDATES) {
    await panel.click('Check now');
    await panel.text('Latest release');
    await sleep(1500);
    await panel.shot('12-updates-checked');
    await panel.shot('12-updates-checked-mobile', { width: 390, height: 844, mobile: true });
  }

  assert(panel.errors.length === 0, `admin without errors ${panel.errors.join(' | ')}`);
  console.log('\nsmoke test passed');
} catch (error) {
  console.error('\nsmoke test FAILED:', error.message);
  for (const page of pages) await page.shot('failure').catch(() => undefined);
  process.exitCode = 1;
} finally {
  for (const ws of connections) ws.close();
  await Promise.all(
    processes.map((child) => {
      if (child.exitCode !== null) return undefined;
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      return exited;
    }),
  );
  // Chrome's helper processes can still be writing to the profile: leftovers in a temp dir are not a failure.
  for (const dir of [work, sockets]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      console.warn(`could not remove ${dir}: ${error.message}`);
    }
  }
}
