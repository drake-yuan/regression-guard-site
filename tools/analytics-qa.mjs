#!/usr/bin/env node
/**
 * Local analytics behaviour QA (no external accounts or live data required).
 *
 *   node tools/analytics-qa.mjs
 *
 * Three layers:
 *   1. Unit / API contract - consent model, invalid values, legacy opt-out.
 *   2. Integration - the REAL posthog-js bundle (node_modules/posthog-js/dist/array.js,
 *      the exact file the pinned CDN URL serves) with network interception that
 *      decodes every gzip capture request and inspects the payload that would
 *      leave the browser; Cloudflare / 51LA / Baidu endpoints are intercepted too.
 *   3. Browser acceptance - real clicks/navigation on the built site: consent
 *      UI, withdrawal and re-allow recovery (same page, reload, legacy), races
 *      during SDK loading, SDK failure isolation, provider on/off/fail matrix,
 *      pageview provider lifecycle (Baidu / 51LA / Cloudflare: one SDK script
 *      per page load, no duplicate pageview, withdrawal while loading,
 *      external SDK node, terminal failure), UTM whole-record first/last touch
 *      with 90-day physical expiry, and build-time config validation.
 *
 * The headless browser is only disguised as a regular Chrome (navigator.webdriver
 * cleared + userAgentData brands) so PostHog's own bot filter does not drop the
 * events under test. Production analytics.js contains no such code.
 */
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { join, extname, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PAGES, RELEASE } from './config.mjs';

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    const alt = process.env.PLAYWRIGHT_PATH;
    if (!alt) throw new Error('playwright not found: run npm i -D playwright, or set PLAYWRIGHT_PATH');
    return await import(pathToFileURL(alt).href);
  }
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const packageJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const SDK_VERSION = packageJson.devDependencies && packageJson.devDependencies['posthog-js'];
const SDK_URL = `https://cdn.jsdelivr.net/npm/posthog-js@${SDK_VERSION}/dist/array.js`;
const SDK_SOURCE = readFileSync(join(ROOT, 'node_modules', 'posthog-js', 'dist', 'array.js'), 'utf8');

const BASE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};

const ALLOWED_EVENTS = new Set(['product_intro_clicked', 'download_entry_clicked',
  'download_clicked', 'docs_opened', 'github_opened']);
const ALLOWED_PROPS = new Set(['platform', 'version', 'package_type', 'placement', 'page',
  'language', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content',
  'last_utm_source', 'last_utm_medium', 'last_utm_campaign']);
const TRANSPORT_PROPS = new Set(['token', 'distinct_id', '$insert_id', '$process_person_profile']);

const CF_TOKEN = 'a'.repeat(32);
const PH_KEY = 'phc_publictestkey';
const LA_ID = 'test51laid';
const LA_CK = 'test51lack';
const BD_ID = '0123456789abcdef';

const fails = [];
let passedCount = 0;
const check = (cond, msg) => { if (cond) passedCount++; else fails.push(msg); };

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('RG_')) delete env[k];
  return env;
}

/* Always start from a default (analytics-off) build. */
{
  const r = spawnSync(process.execPath, ['tools/build.mjs'], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('analytics-qa: baseline build failed\n' + r.stdout + r.stderr);
    process.exit(1);
  }
}

const server = createServer(async (req, res) => {
  const clean = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
  let target = normalize(join(ROOT, clean));
  if (!target.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    let info = await stat(target);
    if (info.isDirectory()) target = join(target, 'index.html');
    const body = await readFile(target);
    res.writeHead(200, {
      'content-type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

const mod = await loadPlaywright();
const chromium = (mod.chromium ? mod : mod.default).chromium;
const browser = await chromium.launch();

/* Disguise headless Chromium as a normal Chrome so the SDK's bot filter runs
 * the real capture path (QA harness only). */
const BOT_BYPASS = () => {
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  Object.defineProperty(Navigator.prototype, 'userAgentData', {
    get: () => ({
      brands: [{ brand: 'Google Chrome', version: '140' }, { brand: 'Chromium', version: '140' }],
      mobile: false,
      platform: 'Windows',
    }),
  });
};

const ALLOW_INIT = `try { localStorage.setItem('rg_analytics_consent','analytics_allowed'); } catch (e) {}`;
/* Preset consent once per tab so a withdrawal inside the scenario is not
 * silently overwritten by the init script on the next navigation. */
const ALLOW_ONCE = `try { if (!sessionStorage.getItem('rg_qa_preset')) { sessionStorage.setItem('rg_qa_preset','1'); localStorage.setItem('rg_analytics_consent','analytics_allowed'); } } catch (e) {}`;
const DENY_INIT = `try { localStorage.setItem('rg_analytics_consent','analytics_denied'); } catch (e) {}`;
const LEGACY_INIT = `try { localStorage.setItem('rg_analytics_opt_out','1'); } catch (e) {}`;

function cfgFor(opts = {}) {
  const { ph = 'on', cf = 'on', la = 'on', bd = 'on', projectKey = PH_KEY } = opts;
  return {
    enabled: true,
    consent: { default: 'essential_only' },
    cloudflare: cf === 'off' ? { enabled: false } : { enabled: true, token: CF_TOKEN },
    posthog: ph === 'off' ? { enabled: false } : {
      enabled: true, projectKey, apiHost: 'https://us.i.posthog.com',
      uiHost: 'https://us.posthog.com', sdkUrl: SDK_URL,
    },
    la51: la === 'off' ? { enabled: false } : {
      enabled: true, id: LA_ID, ck: LA_CK, sdkUrl: 'https://sdk.51.la/js-sdk-pro.min.js',
    },
    baidu: bd === 'off' ? { enabled: false } : { enabled: true, siteId: BD_ID },
  };
}

function decodeBody(req) {
  const buf = req.postDataBuffer();
  if (!buf || !buf.length) return '';
  try { return gunzipSync(buf).toString('utf8'); } catch { return buf.toString('utf8'); }
}

async function open(opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent: BASE_UA });
  context.setDefaultTimeout(8000);
  await context.addInitScript(BOT_BYPASS);
  for (const script of opts.inits || []) await context.addInitScript(script);

  const rec = {
    sdkLoads: 0, cfLoads: 0, laLoads: 0, bdLoads: 0,
    posthogPosts: [], flags: 0, otherPosthog: [], vendorUrls: [],
  };

  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();

    if (/^https:\/\/us\.i\.posthog\.com\//.test(url)) {
      if (url.includes('/flags')) {
        rec.flags++;
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"flags":{}}' });
      }
      if (req.method() !== 'POST' || !/\/e\//.test(url)) {
        rec.otherPosthog.push(`${req.method()} ${url}`);
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
      }
      const raw = decodeBody(req);
      let json = null;
      try { json = JSON.parse(raw); } catch { /* recorded raw only */ }
      rec.posthogPosts.push({ url, raw, json });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
    }

    if (/^https:\/\/cdn\.jsdelivr\.net\/npm\/posthog-js@[^/]+\/dist\/array\.js$/.test(url)) {
      rec.sdkLoads++;
      rec.vendorUrls.push(url);
      if (opts.sdkMode === 'fail') return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
      if (opts.sdkDelayMs) await new Promise((r) => setTimeout(r, opts.sdkDelayMs));
      if (opts.sdkMode === 'throw') {
        return route.fulfill({
          status: 200, contentType: 'text/javascript',
          body: 'window.posthog={init:function(){throw new Error("sdk init failed")},capture:function(){},opt_in_capturing:function(){},opt_out_capturing:function(){}};',
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: SDK_SOURCE });
    }

    if (/^https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js/.test(url)) {
      rec.cfLoads++;
      rec.vendorUrls.push(url);
      if (opts.cfMode === 'fail') return route.fulfill({ status: 404, contentType: 'text/plain', body: '' });
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* cloudflare beacon harness stub */' });
    }

    if (/^https:\/\/sdk\.51\.la\/js-sdk-pro\.min\.js/.test(url)) {
      rec.laLoads++;
      rec.vendorUrls.push(url);
      if (opts.laMode === 'fail') return route.fulfill({ status: 404, contentType: 'text/plain', body: '' });
      if (opts.laDelayMs) await new Promise((r) => setTimeout(r, opts.laDelayMs));
      /* __RG_LA_INITS counts LA.init calls: a second call would count a
       * second pageview in a real 51LA account. */
      return route.fulfill({
        status: 200, contentType: 'text/javascript',
        body: 'window.__RG_LA_LOADS=(window.__RG_LA_LOADS||0)+1;'
          + 'window.LA={init:function(o){window.__RG_LA_INITS=(window.__RG_LA_INITS||0)+1;window.__RG_LA_INIT=JSON.stringify(o);}};',
      });
    }

    if (/^https:\/\/hm\.baidu\.com\/hm\.js\?/.test(url)) {
      rec.bdLoads++;
      rec.vendorUrls.push(url);
      if (opts.bdMode === 'fail') return route.fulfill({ status: 404, contentType: 'text/plain', body: '' });
      if (opts.bdDelayMs) await new Promise((r) => setTimeout(r, opts.bdDelayMs));
      /* __RG_BD_EXEC counts hm.js executions: each execution is one automatic
       * pageview in a real Baidu account. */
      return route.fulfill({
        status: 200, contentType: 'text/javascript',
        body: 'window._hmt=window._hmt||[];window.__RG_BD_EXEC=(window.__RG_BD_EXEC||0)+1;',
      });
    }

    if (/^https:\/\/(github\.com|github\.io|objects\.githubusercontent\.com)\//.test(url)) {
      return route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
    }

    const parsed = new URL(url);
    if (opts.cfg && parsed.origin === BASE && (parsed.pathname === '/' || parsed.pathname.endsWith('.html'))) {
      const res = await route.fetch();
      let body = (await res.text()).replace(
        /window\.RG_ANALYTICS_CONFIG=\{[\s\S]*?\};/,
        `window.RG_ANALYTICS_CONFIG=${JSON.stringify(opts.cfg)};`,
      );
      /* externalScript simulates a manual install: a vendor <script> that
       * sits in the document before analytics.js runs. */
      if (opts.externalScript) body = body.replace('</head>', `${opts.externalScript}</head>`);
      return route.fulfill({ response: res, body });
    }
    return route.continue();
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { context, page, rec, errors };
}

async function waitFor(fn, timeout = 6000) {
  const start = Date.now();
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch { /* page navigating or evaluating */ }
    if (Date.now() - start >= timeout) return null;
    await new Promise((r) => setTimeout(r, 60));
  }
}

async function statesOf(page) {
  return page.evaluate(() => (window.RGAnalytics ? window.RGAnalytics.getProviderStates() : null));
}

async function waitStates(page, expected, timeout = 7000) {
  return waitFor(async () => {
    const s = await statesOf(page);
    if (!s) return null;
    for (const k of Object.keys(expected)) if (s[k] !== expected[k]) return null;
    return s;
  }, timeout);
}

async function waitState(page, key, value, timeout = 7000) {
  return waitFor(async () => {
    const s = await statesOf(page);
    return s && s[key] === value ? s : null;
  }, timeout);
}

/** Script nodes whose src contains `needle` (ours by id, or an external one). */
async function countScripts(page, needle) {
  return page.evaluate((n) => [...document.getElementsByTagName('script')]
    .filter((s) => (s.getAttribute('src') || '').includes(n)).length, needle);
}

/** Numeric window counter written by the vendor SDK stubs (executions / inits). */
async function execCount(page, key) {
  return page.evaluate((k) => (typeof window[k] === 'number' ? window[k] : 0), key);
}

function capturedEvents(rec) {
  const out = [];
  for (const post of rec.posthogPosts) {
    const batch = post.json && Array.isArray(post.json.batch) ? post.json.batch : [];
    for (const item of batch) out.push(item);
  }
  return out;
}

async function waitCaptured(rec, n, timeout = 9000) {
  return waitFor(() => {
    const evs = capturedEvents(rec);
    return evs.length >= n ? evs : null;
  }, timeout);
}

async function allowViaUi(page) {
  await page.locator('[data-rg-consent] summary').first().click();
  await page.locator('[data-rg-consent-option="analytics_allowed"]').click();
}

/** Click a link so the site's delegated listener runs but navigation waits
 *  until the capture request has been observed (keeps the test transport on
 *  the normal fetch path instead of a page-unload beacon). */
async function clickStay(page, selector) {
  await page.evaluate(() => {
    window.__rgQaPreventNav = (e) => { e.preventDefault(); };
    document.addEventListener('click', window.__rgQaPreventNav, false);
  });
  await page.locator(selector).click();
  await page.evaluate(() => {
    if (window.__rgQaPreventNav) document.removeEventListener('click', window.__rgQaPreventNav, false);
    window.__rgQaPreventNav = null;
  });
}

async function chooseConsent(page, state, openDetails = true) {
  if (openDetails) await page.locator('[data-rg-consent] summary').first().click();
  await page.locator(`[data-rg-consent-option="${state}"]`).click();
}

const LEAK_MARKERS = ['LEAKME', 'SECRET123', 'a@b.com', 'sensitive_token', 'x@y.com', 'NOLEAK',
  'utm_term', '$current_url', '$session_entry_url', '$initial_referrer', '$referrer',
  '$raw_user_agent', '$timezone', '$timezone_offset', '$screen_height', '$screen_width',
  '$viewport_height', '$viewport_width', '$browser_language', '$device_id', '$session_id',
  '$set', '$set_once'];

/** Assert every captured PostHog request only carries allowlisted data. */
function verifyPostHogPayload(rec, label, expectKey = PH_KEY) {
  check(rec.flags === 0, `${label}: PostHog /flags/ must never be requested`);
  check(rec.otherPosthog.length === 0, `${label}: unexpected PostHog requests ${JSON.stringify(rec.otherPosthog)}`);
  check(rec.posthogPosts.length > 0, `${label}: expected at least one PostHog capture request`);
  for (const post of rec.posthogPosts) {
    const raw = post.raw;
    check(raw.length > 0, `${label}: PostHog request body is empty`);
    for (const bad of LEAK_MARKERS) {
      check(!raw.includes(bad), `${label}: PostHog request body leaked "${bad}"`);
    }
    check(!/http:\/\/127\.0\.0\.1/.test(raw), `${label}: PostHog body leaked the full page URL`);
    check(!/sensitive_token|secret=|email=/.test(raw), `${label}: PostHog body leaked landing query keys`);
    check(post.json && post.json.api_key === expectKey,
      `${label}: PostHog api_key must be the public project key (got ${post.json && post.json.api_key})`);
    const batch = (post.json && post.json.batch) || [];
    check(batch.length > 0, `${label}: PostHog request has an empty batch`);
    for (const item of batch) {
      for (const k of Object.keys(item)) {
        check(['uuid', 'event', 'properties', 'timestamp'].includes(k),
          `${label}: unexpected top-level field "${k}" on ${item.event}`);
      }
      check(typeof item.uuid === 'string' && item.uuid.length > 0, `${label}: event uuid is missing`);
      check(ALLOWED_EVENTS.has(item.event), `${label}: non-allowlisted event "${item.event}"`);
      check(typeof item.timestamp === 'string' && !Number.isNaN(Date.parse(item.timestamp)),
        `${label}: event timestamp is missing on ${item.event}`);
      const props = item.properties && typeof item.properties === 'object' ? item.properties : {};
      for (const [k, v] of Object.entries(props)) {
        check(ALLOWED_PROPS.has(k) || TRANSPORT_PROPS.has(k),
          `${label}: disallowed property "${k}" sent on ${item.event}`);
        if (k.startsWith('$')) check(TRANSPORT_PROPS.has(k), `${label}: unexpected SDK property "${k}"`);
        check(typeof v === 'string' || typeof v === 'boolean',
          `${label}: property "${k}" must be a plain string/boolean`);
      }
      check(props.token === expectKey, `${label}: transport token does not match the public project key`);
      check(typeof props.$insert_id === 'string' && props.$insert_id.length > 0,
        `${label}: transport $insert_id is missing on ${item.event}`);
      check(props.$process_person_profile === false,
        `${label}: $process_person_profile must be false on ${item.event}`);
      check(typeof props.distinct_id === 'string' && /^[0-9a-f-]{36}$/.test(props.distinct_id),
        `${label}: distinct_id must be a random per-load UUID`);
    }
  }
}

const scenarioResults = [];
async function scenario(label, fn) {
  const before = fails.length;
  const beforePassed = passedCount;
  try {
    await fn();
  } catch (e) {
    fails.push(`${label}: threw ${String(e && e.message ? e.message : e).split('\n')[0]}`);
  }
  const ok = fails.length === before;
  scenarioResults.push({ label, ok, passed: passedCount - beforePassed, failed: fails.length - before });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
}

try {
  /* ===================== 1. Unit / API contract ===================== */
  await scenario('unit: consent defaults, invalid values, legacy opt-out, explicit key wins', async () => {
    const { context, page, rec, errors } = await open({});
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    const r = await page.evaluate(() => {
      const out = {};
      localStorage.clear();
      out.defaultState = window.RGAnalytics.getConsent();
      localStorage.setItem('rg_analytics_consent', 'garbage');
      out.garbage = window.RGAnalytics.getConsent();
      localStorage.setItem('rg_analytics_opt_out', '1');
      out.legacyOnly = window.RGAnalytics.getConsent();
      localStorage.setItem('rg_analytics_consent', 'essential_only');
      out.explicitWins = window.RGAnalytics.getConsent();
      out.bogusReturns = window.RGAnalytics.setConsent('not_a_state');
      out.storedAfterBogus = localStorage.getItem('rg_analytics_consent');
      localStorage.setItem('rg_analytics_opt_out', '1');
      out.allowReturns = window.RGAnalytics.setConsent('analytics_allowed');
      out.legacyAfterAllow = localStorage.getItem('rg_analytics_opt_out');
      out.allowed = window.RGAnalytics.getConsent();
      out.disableReturns = window.RGAnalytics.disable();
      out.afterDisable = window.RGAnalytics.getConsent();
      out.states = window.RGAnalytics.getProviderStates();
      return out;
    });
    check(r.defaultState === 'essential_only', 'unit: default consent must be essential_only');
    check(r.garbage === 'essential_only', 'unit: an unknown stored value must fall back to essential_only');
    check(r.legacyOnly === 'analytics_denied', 'unit: legacy rg_analytics_opt_out=1 must map to analytics_denied');
    check(r.explicitWins === 'essential_only', 'unit: an explicit valid consent key must win over the legacy switch');
    check(r.bogusReturns === 'essential_only' && r.storedAfterBogus === 'essential_only',
      'unit: setConsent must ignore invalid state values without writing them');
    check(r.allowReturns === 'analytics_allowed' && r.legacyAfterAllow === null,
      'unit: allowing analytics must clear the legacy opt-out switch');
    check(r.allowed === 'analytics_allowed', 'unit: explicit allow must persist');
    check(r.disableReturns === 'analytics_denied' && r.afterDisable === 'analytics_denied',
      'unit: disable() must set analytics_denied');
    check(r.states.posthog === 'UNINITIALIZED' && r.states.cloudflare === 'UNINITIALIZED',
      'unit: provider states must stay UNINITIALIZED while nothing started');
    check(rec.posthogPosts.length === 0 && rec.sdkLoads === 0, 'unit: no SDK load during API-only calls');
    check(errors.length === 0, 'unit: no page errors');
    await context.close();
  });

  /* ===================== 2. Real-SDK integration ===================== */

  await scenario('integration: default build is fully off (no analytics config, no requests, UI hidden)', async () => {
    const { context, page, rec, errors } = await open({});
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const cfg = await page.evaluate(() => window.RG_ANALYTICS_CONFIG);
    check(cfg && cfg.enabled === false, 'default: analytics config must be disabled');
    await page.locator('.mk-hero .mk-cta a.primary').click();
    await page.locator('.mk-nav a[href="download.html"]').click();
    await page.waitForURL(/\/download\.html$/);
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    await page.waitForTimeout(400);
    check(rec.posthogPosts.length === 0, 'default: events must not be emitted when disabled');
    check(rec.vendorUrls.length === 0, `default: no third-party analytics requests (got ${JSON.stringify(rec.vendorUrls)})`);
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    const hidden = await page.evaluate(() => {
      const el = document.querySelector('[data-rg-consent]');
      return el ? el.hidden === true : 'missing';
    });
    check(hidden === true, 'default: the consent control must be hidden while analytics are disabled');
    check(errors.length === 0, 'default: no page errors');
    await context.close();
  });

  await scenario('integration: essential_only loads nothing even when every provider is configured', async () => {
    const { context, page, rec, errors } = await open({ cfg: cfgFor() });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.locator('.mk-hero .mk-cta a.primary').click();
    await page.waitForTimeout(300);
    check(capturedEvents(rec).length === 0, 'essential_only: no events before explicit consent');
    check(rec.vendorUrls.length === 0, `essential_only: no provider may load (got ${JSON.stringify(rec.vendorUrls)})`);
    check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'essential_only'),
      'essential_only: getConsent() must default to essential_only');
    const states = await statesOf(page);
    check(states && Object.values(states).every((s) => s === 'UNINITIALIZED'),
      `essential_only: all providers must stay UNINITIALIZED (got ${JSON.stringify(states)})`);
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    const ui = await page.evaluate(() => {
      const block = document.querySelector('[data-rg-consent]');
      const status = document.querySelector('[data-rg-consent-status]');
      return {
        visible: !!block && block.hidden === false,
        status: status ? status.textContent : '',
        pressed: [...document.querySelectorAll('[data-rg-consent-option]')]
          .map((b) => `${b.getAttribute('data-rg-consent-option')}=${b.getAttribute('aria-pressed')}`).join(','),
      };
    });
    check(ui.visible, 'essential_only: the consent control must be visible when analytics are enabled');
    check(/essential only/i.test(ui.status), 'essential_only: status must say essential only');
    check(/analytics_allowed=false/.test(ui.pressed), 'essential_only: the allow button must not be pressed');
    check(errors.length === 0, 'essential_only: no page errors');
    await context.close();
  });

  await scenario('integration: real SDK allow flow - exact minimal payload, allowlisted props, all providers once', async () => {
    const landing = '/?utm_source=newsletter&utm_medium=email&utm_campaign=launch&utm_content=hero'
      + '&utm_term=beta&sensitive_token=SECRET123&secret=LEAKME&email=a@b.com';
    const { context, page, rec, errors } = await open({ cfg: cfgFor() });
    await page.goto(BASE + landing, { waitUntil: 'load' });
    check(rec.vendorUrls.length === 0, 'allow: nothing loads before the visitor allows analytics');
    check(await page.evaluate(() => localStorage.getItem('rg_analytics_utm')) === null,
      'allow: UTM must not be stored while consent is essential_only');

    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    await allowViaUi(page);
    const states = await waitStates(page, {
      posthog: 'INITIALIZED', cloudflare: 'INITIALIZED', la51: 'INITIALIZED', baidu: 'INITIALIZED',
    });
    check(!!states, `allow: all configured providers must initialize (got ${JSON.stringify(await statesOf(page))})`);
    check(rec.sdkLoads === 1 && rec.cfLoads === 1 && rec.laLoads === 1 && rec.bdLoads === 1,
      `allow: each provider must load exactly once (sdk ${rec.sdkLoads}, cf ${rec.cfLoads}, la ${rec.laLoads}, bd ${rec.bdLoads})`);
    check(rec.vendorUrls.includes(SDK_URL), 'allow: PostHog SDK must be the pinned versioned URL');
    check(rec.vendorUrls.includes('https://sdk.51.la/js-sdk-pro.min.js'), 'allow: 51LA must use the official SDK URL');
    check(rec.vendorUrls.includes(`https://hm.baidu.com/hm.js?${BD_ID}`), 'allow: Baidu must load hm.js with the site id');
    const laInit = await page.evaluate(() => {
      try { return JSON.parse(window.__RG_LA_INIT || 'null'); } catch (e) { return null; }
    });
    check(laInit && laInit.id === LA_ID && laInit.ck === LA_CK && laInit.autoTrack === false && laInit.hashMode === false,
      `allow: LA.init must use official minimal params (got ${JSON.stringify(laInit)})`);
    const hmtLen = await page.evaluate(() => (Array.isArray(window._hmt) ? window._hmt.length : -1));
    check(hmtLen === 0, `allow: no manual Baidu _trackPageview may be pushed (got ${hmtLen})`);

    await page.goto(BASE + landing, { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    const stored = await page.evaluate(() => localStorage.getItem('rg_analytics_utm'));
    check(!!stored, 'allow: landing with UTM after consent must store attribution');
    const parsedStored = stored ? JSON.parse(stored) : null;
    check(parsedStored && parsedStored.v === 2 && parsedStored.first && parsedStored.last,
      'allow: attribution record must be v2 with first/last');
    check(stored && !/LEAKME|a@b\.com|sensitive_token|SECRET123|secret/.test(stored),
      'allow: stored attribution must not contain unknown/sensitive parameters');

    await page.locator('.mk-hero .mk-cta a.primary').click();
    await clickStay(page, '.mk-hero .mk-cta a.ghost');
    check(!!(await waitCaptured(rec, 2)), 'allow: product_intro_clicked and download_entry_clicked must reach PostHog');

    await page.goto(BASE + '/download.html', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    // The v0.3.2 buttons are pending until its Release exists, so they carry no
    // download_clicked attributes. Once published all seven buttons are live.
    const wantDownloads = RELEASE.published
      ? [
        ['windows', 'installer', RELEASE.version],
        ['macos', 'dmg', RELEASE.version],
        ['linux', 'appimage', RELEASE.version],
        ['linux', 'deb', RELEASE.version],
        ['windows', 'cli_mcp', RELEASE.version],
        ['macos', 'cli_mcp', RELEASE.version],
        ['linux', 'cli_mcp', RELEASE.version],
      ]
      : [
        ['windows', 'installer', '0.3.1'],
        ['macos', 'dmg', '0.3.1'],
        ['macos', 'cli_mcp', '0.3.1'],
      ];
    const liveDownloadButtons = page.locator('.mk-dl2 a[data-rg-event="download_clicked"]');
    const liveCount = await liveDownloadButtons.count();
    const expectedLive = RELEASE.published ? wantDownloads.length : 0;
    check(liveCount === expectedLive,
      `allow: expected ${expectedLive} live download buttons, got ${liveCount}`);
    if (RELEASE.published) {
      for (let i = 0; i < liveCount; i += 1) await liveDownloadButtons.nth(i).click();
      check(!!(await waitCaptured(rec, 2 + wantDownloads.length)), 'allow: the download clicks must reach PostHog');
    } else {
      // Exercise the same event contract synthetically while the Release assets
      // are still pending, so the analytics path stays covered without pretending
      // a disabled button was clicked.
      for (const [platform, packageType, version] of wantDownloads) {
        await page.evaluate(([p, t, v]) => window.RGAnalytics.track('download_clicked',
          { platform: p, package_type: t, version: v }), [platform, packageType, version]);
      }
      check(!!(await waitCaptured(rec, 2 + wantDownloads.length)), 'allow: the download events must reach PostHog');
    }

    await clickStay(page, '.mk-links a[href="docs.html"]');
    check(!!(await waitCaptured(rec, 3 + wantDownloads.length)), 'allow: docs_opened must reach PostHog');
    await page.goto(BASE + '/docs.html', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    await page.locator('.mk-foot a[href*="issues/new"]').click();
    check(!!(await waitCaptured(rec, 4 + wantDownloads.length)), 'allow: github_opened must reach PostHog');

    const events = capturedEvents(rec);
    const names = events.map((e) => e.event);
    check(names.filter((n) => n === 'product_intro_clicked').length === 1, 'allow: product_intro_clicked must fire once');
    check(names.filter((n) => n === 'download_entry_clicked').length === 1, 'allow: download_entry_clicked must fire once');
    check(names.filter((n) => n === 'download_clicked').length === wantDownloads.length,
      'allow: download_clicked must fire once per live download');
    check(names.filter((n) => n === 'docs_opened').length === 1, 'allow: docs_opened must fire once');
    check(names.filter((n) => n === 'github_opened').length === 1, 'allow: github_opened must fire once');
    check(events.length === 4 + wantDownloads.length, `allow: expected exactly ${4 + wantDownloads.length} events, got ${events.length}`);
    const gotDownloads = events.filter((e) => e.event === 'download_clicked')
      .map((e) => [e.properties.platform, e.properties.package_type, e.properties.version]).sort();
    check(JSON.stringify(gotDownloads) === JSON.stringify(wantDownloads.sort()),
      `allow: download attributes mismatch: ${JSON.stringify(gotDownloads)}`);

    for (const item of events) {
      const p = item.properties;
      check(p.language === 'en', `allow: ${item.event} must carry the page language`);
      check(p.page === '/privacy.html' || p.page === '/' || p.page === '/download.html' || p.page === '/docs.html',
        `allow: ${item.event} page must be a pathname only, got ${p.page}`);
      check(p.utm_source === 'newsletter' && p.utm_campaign === 'launch' && p.utm_content === 'hero',
        `allow: ${item.event} first-touch UTM missing`);
      check(p.last_utm_source === 'newsletter' && p.last_utm_medium === 'email' && p.last_utm_campaign === 'launch',
        `allow: ${item.event} last-touch UTM missing`);
      check(!('utm_term' in p), `allow: ${item.event} must not carry utm_term`);
    }
    verifyPostHogPayload(rec, 'allow');

    /* Reload while allowed: SDK initialises again from saved consent. */
    const beforeReload = rec.sdkLoads;
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'analytics_allowed'),
      'allow: consent state must persist across navigation');
    check(!!(await waitStates(page, { posthog: 'INITIALIZED' })), 'allow: SDK must initialise again after reload');
    check(rec.sdkLoads === beforeReload + 1, 'allow: SDK loads once per page load while allowed');
    check(errors.length === 0, 'allow: no page errors');
    await context.close();
  });

  await scenario('integration: withdrawal is immediate, real SDK opts out, keys deleted, reload loads nothing', async () => {
    const { context, page, rec, errors } = await open({ cfg: cfgFor({ la: 'off', bd: 'off' }), inits: [ALLOW_ONCE] });
    await page.goto(BASE + '/?utm_source=camp&utm_campaign=launch', { waitUntil: 'load' });
    check(!!(await waitStates(page, { posthog: 'INITIALIZED' })), 'withdraw: SDK must start initialised while allowed');
    const before = await page.evaluate(() => ({
      attr: !!localStorage.getItem('rg_analytics_utm'),
      mirror: localStorage.getItem('rg_analytics_ph_consent'),
    }));
    check(before.attr, 'withdraw: attribution must be stored while allowed');
    check(before.mirror === '1', `withdraw: SDK consent mirror must be written while allowed (got ${before.mirror})`);

    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    await chooseConsent(page, 'essential_only');
    check(!!(await waitStates(page, { posthog: 'DISABLED' })), 'withdraw: PostHog state must become DISABLED immediately');
    const after = await page.evaluate(() => ({
      consent: localStorage.getItem('rg_analytics_consent'),
      attr: localStorage.getItem('rg_analytics_utm'),
      mirror: localStorage.getItem('rg_analytics_ph_consent'),
      outAt: localStorage.getItem('rg_analytics_ph_consent_out_at'),
      optedOut: window.posthog && typeof window.posthog.has_opted_out_capturing === 'function'
        ? window.posthog.has_opted_out_capturing() : 'missing',
      keys: Object.keys(localStorage),
    }));
    check(after.consent === 'essential_only', 'withdraw: consent key must be essential_only');
    check(after.attr === null, 'withdraw: stored attribution must be deleted immediately');
    check(after.mirror === null && after.outAt === null,
      `withdraw: SDK consent mirror keys must be deleted (got ${JSON.stringify(after.keys)})`);
    check(after.optedOut === true, `withdraw: the real SDK must report opted out (got ${after.optedOut})`);

    const postsBefore = rec.posthogPosts.length;
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    await page.waitForTimeout(600);
    check(rec.posthogPosts.length === postsBefore, 'withdraw: track() after withdrawal must not send anything');

    const loadsBefore = rec.sdkLoads;
    const cfBefore = rec.cfLoads;
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.locator('.mk-hero .mk-cta a.primary').click();
    await page.waitForTimeout(600);
    check(rec.sdkLoads === loadsBefore, 'withdraw: next page load must not request the SDK again');
    check(rec.cfLoads === cfBefore, 'withdraw: next page load must not request the beacon again');
    check(rec.posthogPosts.length === postsBefore, 'withdraw: no events after withdrawal');
    check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'essential_only'),
      'withdraw: getConsent must return essential_only after withdrawal');
    check(errors.length === 0, 'withdraw: no page errors');
    await context.close();
  });

  await scenario('integration: allowed -> denied -> allowed recovers (same page, reload, legacy opt-out)', async () => {
    const { context, page, rec, errors } = await open({ cfg: cfgFor({ la: 'off', bd: 'off' }), inits: [ALLOW_ONCE] });
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    check(!!(await waitStates(page, { posthog: 'INITIALIZED' })), 're-allow: initial allow must initialise the SDK');
    const loadsAfterFirst = rec.sdkLoads;

    /* same page: allowed -> denied */
    await chooseConsent(page, 'analytics_denied');
    check(!!(await waitStates(page, { posthog: 'DISABLED' })), 're-allow: deny must disable the SDK');
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    await page.waitForTimeout(500);
    check(rec.posthogPosts.length === 0, 're-allow: denied must not send events');

    /* same page: denied -> allowed (reuse the loaded SDK via opt_in_capturing) */
    await chooseConsent(page, 'analytics_allowed', false);
    check(!!(await waitStates(page, { posthog: 'INITIALIZED' })), 're-allow: same-page allow must recover INITIALIZED');
    check(rec.sdkLoads === loadsAfterFirst, 're-allow: same-page recovery must not reload the SDK');
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    check(!!(await waitCaptured(rec, 1)), 're-allow: recovered SDK must send events again');
    const recovered = capturedEvents(rec)[0];
    check(recovered && recovered.event === 'download_clicked' && recovered.properties.platform === 'windows',
      're-allow: recovered event must be the allowlisted download event');
    verifyPostHogPayload(rec, 're-allow same page');

    /* denied then reload: nothing loads; then allow again -> fresh SDK load works */
    await chooseConsent(page, 'analytics_denied', false);
    check(!!(await waitStates(page, { posthog: 'DISABLED' })), 're-allow: deny before reload must disable the SDK');
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(300);
    check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'analytics_denied'),
      're-allow: denied must persist across reload');
    check(rec.sdkLoads === loadsAfterFirst, 're-allow: reload while denied must not load the SDK');
    check(rec.posthogPosts.length === 1, 're-allow: reload while denied must not send events');
    await allowViaUi(page);
    check(!!(await waitStates(page, { posthog: 'INITIALIZED' })), 're-allow: allow after reload must initialise a fresh SDK');
    check(rec.sdkLoads === loadsAfterFirst + 1, 're-allow: fresh page must load the SDK once');
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'macos', package_type: 'dmg', version: '0.3.1' }));
    check(!!(await waitCaptured(rec, 2)), 're-allow: fresh SDK must send events after re-allowing');
    verifyPostHogPayload(rec, 're-allow after reload');

    /* reload while allowed: initialise fresh and send */
    await page.reload({ waitUntil: 'load' });
    check(!!(await waitStates(page, { posthog: 'INITIALIZED' })), 're-allow: reload while allowed must initialise');
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'macos', package_type: 'cli_mcp', version: '0.3.1' }));
    check(!!(await waitCaptured(rec, 3)), 're-allow: reload while allowed must send events');
    verifyPostHogPayload(rec, 're-allow reload allowed');
    check(errors.length === 0, 're-allow: no page errors');
    await context.close();

    /* legacy opt-out migration */
    const legacy = await open({ cfg: cfgFor({ la: 'off', bd: 'off' }), inits: [LEGACY_INIT] });
    await legacy.page.goto(BASE + '/', { waitUntil: 'load' });
    check(await legacy.page.evaluate(() => window.RGAnalytics.getConsent() === 'analytics_denied'),
      'legacy: rg_analytics_opt_out=1 must be read as analytics_denied');
    await legacy.page.locator('.mk-hero .mk-cta a.primary').click();
    await legacy.page.waitForTimeout(300);
    check(legacy.rec.vendorUrls.length === 0 && legacy.rec.posthogPosts.length === 0,
      'legacy: nothing may load or send while the legacy opt-out is set');
    await legacy.page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    await allowViaUi(legacy.page);
    check(!!(await waitStates(legacy.page, { posthog: 'INITIALIZED' })), 'legacy: explicit allow must override the legacy switch');
    const legacyState = await legacy.page.evaluate(() => ({
      consent: localStorage.getItem('rg_analytics_consent'),
      legacy: localStorage.getItem('rg_analytics_opt_out'),
    }));
    check(legacyState.consent === 'analytics_allowed' && legacyState.legacy === null,
      'legacy: allowing must remove the legacy opt-out key');
    await legacy.page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    check(!!(await waitCaptured(legacy.rec, 1)), 'legacy: SDK must recover after overriding the legacy opt-out');
    verifyPostHogPayload(legacy.rec, 'legacy migration');
    check(legacy.errors.length === 0, 'legacy: no page errors');
    await legacy.context.close();
  });

  await scenario('integration: races during SDK loading and SDK/init failure isolation', async () => {
    /* 1) allow -> withdrawal while the SDK request is still in flight */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ la: 'off', bd: 'off' }), inits: [ALLOW_INIT], sdkDelayMs: 900,
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      check(!!(await waitState(page, 'posthog', 'LOADING')), 'race: PostHog must enter LOADING while the SDK is in flight');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
      await page.waitForTimeout(1500);
      check(!!(await waitStates(page, { posthog: 'DISABLED' })),
        'race: a load that finishes after withdrawal must stay DISABLED');
      check(rec.posthogPosts.length === 0, 'race: withdrawal during load must prevent any event being sent');
      check(rec.sdkLoads === 1, 'race: the in-flight SDK request was already made once');
      const keys = await page.evaluate(() => ({
        mirror: localStorage.getItem('rg_analytics_ph_consent'),
        attr: localStorage.getItem('rg_analytics_utm'),
        consent: localStorage.getItem('rg_analytics_consent'),
      }));
      check(keys.mirror === null && keys.attr === null && keys.consent === 'essential_only',
        `race: withdrawal during load must clear mirror/attribution keys (got ${JSON.stringify(keys)})`);
      check(errors.length === 0, 'race: no page errors');
      await context.close();
    }

    /* 2) allow -> deny -> allow while the SDK is still loading */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ la: 'off', bd: 'off' }), inits: [ALLOW_INIT], sdkDelayMs: 900,
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      check(!!(await waitState(page, 'posthog', 'LOADING')), 'race2: SDK must be LOADING');
      await page.evaluate(() => {
        window.RGAnalytics.setConsent('analytics_denied');
        window.RGAnalytics.setConsent('analytics_allowed');
      });
      check(!!(await waitStates(page, { posthog: 'INITIALIZED' }, 4000)),
        'race2: re-allowing while the SDK is still loading must initialize it when it arrives');
      check(rec.sdkLoads === 1, 'race2: the SDK must not be requested twice');
      await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
      check(!!(await waitCaptured(rec, 1)), 'race2: events must be sent after the late initialisation');
      verifyPostHogPayload(rec, 'race2');
      check(errors.length === 0, 'race2: no page errors');
      await context.close();
    }

    /* 3) SDK request fails: FAILED, other providers keep working, site stays functional */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor(), inits: [ALLOW_INIT], sdkMode: 'fail',
      });
      await page.goto(BASE + '/', { waitUntil: 'load' });
      const states = await waitStates(page, {
        posthog: 'FAILED', cloudflare: 'INITIALIZED', la51: 'INITIALIZED', baidu: 'INITIALIZED',
      });
      check(!!states, `fail: PostHog must be FAILED while other providers initialise (got ${JSON.stringify(await statesOf(page))})`);
      await page.locator('.mk-hero .mk-cta a.ghost').click();
      await page.waitForURL(/\/download\.html$/);
      const winControl = page.locator('#windows .mk-dl2-act .mk-btn').first();
      const winHref = RELEASE.published
        ? await winControl.getAttribute('href')
        : await winControl.getAttribute('class');
      check(RELEASE.published
        ? /RegressionGuard-Setup.*\.exe$/.test(winHref || '')
        : /is-pending/.test(winHref || ''),
      'fail: Windows download control must stay intact');
      check(rec.posthogPosts.length === 0, 'fail: no PostHog requests when the SDK failed to load');
      check(errors.length === 0, 'fail: no uncaught page errors');
      await context.close();
    }

    /* 4) SDK loads but init throws: FAILED, Cloudflare unaffected */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor(), inits: [ALLOW_INIT], sdkMode: 'throw',
      });
      await page.goto(BASE + '/', { waitUntil: 'load' });
      const states = await waitStates(page, { posthog: 'FAILED', cloudflare: 'INITIALIZED' });
      check(!!states, `init-throw: PostHog init throwing must yield FAILED (got ${JSON.stringify(await statesOf(page))})`);
      check(rec.cfLoads === 1, 'init-throw: Cloudflare must still load');
      check(errors.length === 0, 'init-throw: no uncaught page errors');
      await context.close();
    }
  });

  await scenario('integration: provider independence matrix (PostHog x Cloudflare on/fail/off)', async () => {
    const modes = ['on', 'fail', 'off'];
    for (const ph of modes) {
      for (const cf of modes) {
        const { context, page, rec, errors } = await open({
          cfg: cfgFor({ ph, cf, la: 'off', bd: 'off' }),
          inits: [ALLOW_INIT],
          sdkMode: ph === 'fail' ? 'fail' : 'ok',
          cfMode: cf === 'fail' ? 'fail' : 'ok',
        });
        await page.goto(BASE + '/', { waitUntil: 'load' });
        const expectPh = ph === 'on' ? 'INITIALIZED' : ph === 'fail' ? 'FAILED' : 'UNINITIALIZED';
        const expectCf = cf === 'on' ? 'INITIALIZED' : cf === 'fail' ? 'FAILED' : 'UNINITIALIZED';
        const settled = await waitFor(async () => {
          const s = await statesOf(page);
          return s && s.posthog === expectPh && s.cloudflare === expectCf ? s : null;
        }, 5000);
        const tag = `matrix(ph=${ph},cf=${cf})`;
        check(!!settled, `${tag}: expected states ph=${expectPh} cf=${expectCf} (got ${JSON.stringify(await statesOf(page))})`);
        check(rec.sdkLoads === (ph === 'off' ? 0 : 1), `${tag}: sdk loads expected ${ph === 'off' ? 0 : 1}, got ${rec.sdkLoads}`);
        check(rec.cfLoads === (cf === 'off' ? 0 : 1), `${tag}: cf loads expected ${cf === 'off' ? 0 : 1}, got ${rec.cfLoads}`);
        check(rec.laLoads === 0 && rec.bdLoads === 0, `${tag}: disabled providers must never load`);
        const s = await statesOf(page);
        check(s.la51 === 'UNINITIALIZED' && s.baidu === 'UNINITIALIZED', `${tag}: disabled providers must stay UNINITIALIZED`);
        check(rec.posthogPosts.length === 0, `${tag}: no events without an explicit capture call`);
        check(errors.length === 0, `${tag}: no page errors`);
        await context.close();
      }
    }
  });

  await scenario('integration: 51LA-only, Baidu-only, and secret-key/disabled-config rejection', async () => {
    /* 51LA only */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', bd: 'off' }), inits: [ALLOW_INIT] });
      await page.goto(BASE + '/', { waitUntil: 'load' });
      check(!!(await waitStates(page, { la51: 'INITIALIZED' })), 'la51-only: provider must initialise independently');
      check(rec.laLoads === 1 && rec.sdkLoads === 0 && rec.cfLoads === 0 && rec.bdLoads === 0,
        'la51-only: only the 51LA SDK may load');
      const args = await page.evaluate(() => { try { return JSON.parse(window.__RG_LA_INIT || 'null'); } catch (e) { return null; } });
      check(args && args.id === LA_ID && args.ck === LA_CK && args.autoTrack === false && args.hashMode === false,
        'la51-only: LA.init must receive only the official params');
      const s = await statesOf(page);
      check(s.posthog === 'UNINITIALIZED' && s.cloudflare === 'UNINITIALIZED' && s.baidu === 'UNINITIALIZED',
        'la51-only: other providers must stay UNINITIALIZED');
      check(errors.length === 0, 'la51-only: no page errors');
      await context.close();
    }

    /* Baidu only */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', la: 'off' }), inits: [ALLOW_INIT] });
      await page.goto(BASE + '/', { waitUntil: 'load' });
      check(!!(await waitStates(page, { baidu: 'INITIALIZED' })), 'baidu-only: provider must initialise independently');
      check(rec.bdLoads === 1 && rec.sdkLoads === 0 && rec.cfLoads === 0 && rec.laLoads === 0,
        'baidu-only: only hm.js may load');
      check(rec.vendorUrls.includes(`https://hm.baidu.com/hm.js?${BD_ID}`), 'baidu-only: must use the official hm.js loader');
      const hmt = await page.evaluate(() => (Array.isArray(window._hmt) ? window._hmt.length : -1));
      check(hmt === 0, 'baidu-only: no manual _trackPageview (no double pageview)');
      check(errors.length === 0, 'baidu-only: no page errors');
      await context.close();
    }

    /* runtime secret key rejection + disabled providers with invalid values */
    {
      const cfg = cfgFor({ projectKey: 'phx_this_is_a_secret_key', la: 'off', bd: 'off' });
      cfg.cloudflare = { enabled: false, token: 'not-a-valid-token' };
      const { context, page, rec, errors } = await open({ cfg, inits: [ALLOW_INIT] });
      await page.goto(BASE + '/', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      check(rec.sdkLoads === 0, 'secret: a phx_ key must never cause the SDK to load');
      check(rec.cfLoads === 0, 'secret: a disabled provider with an invalid value must not load');
      const s = await statesOf(page);
      check(s.posthog === 'UNINITIALIZED' && s.cloudflare === 'UNINITIALIZED',
        'secret: invalid/disabled providers must stay UNINITIALIZED');
      await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
      await page.waitForTimeout(300);
      check(rec.posthogPosts.length === 0, 'secret: no events may be sent with a rejected key');
      check(errors.length === 0, 'secret: no page errors');
      await context.close();
    }
  });

  /* ====== Pageview provider lifecycle (Baidu / 51LA / Cloudflare) ====== */

  await scenario('integration: Baidu lifecycle - allow -> withdraw -> allow on one page never loads hm.js twice', async () => {
    const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', la: 'off' }) });
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    check(rec.bdLoads === 0 && rec.vendorUrls.length === 0, 'bd-life: nothing may load before explicit consent');
    check((await statesOf(page)).baidu === 'UNINITIALIZED', 'bd-life: UNINITIALIZED before consent');

    await allowViaUi(page);
    check(!!(await waitStates(page, { baidu: 'INITIALIZED' })), 'bd-life: allow must initialise Baidu');
    check(rec.bdLoads === 1, `bd-life: hm.js must load once on allow (got ${rec.bdLoads})`);
    check(rec.vendorUrls.includes(`https://hm.baidu.com/hm.js?${BD_ID}`), 'bd-life: hm.js must be requested with the configured site id');
    check(await countScripts(page, 'hm.baidu.com') === 1, 'bd-life: one hm.js script node after allow');
    check(await execCount(page, '__RG_BD_EXEC') === 1, 'bd-life: hm.js executed exactly once on allow');
    check(await page.evaluate(() => (Array.isArray(window._hmt) ? window._hmt.length : -1)) === 0,
      'bd-life: no manual _trackPageview may be pushed');

    /* repeated allow on the same page is idempotent */
    await page.evaluate(() => {
      window.RGAnalytics.setConsent('analytics_allowed');
      window.RGAnalytics.setConsent('analytics_allowed');
    });
    await page.waitForTimeout(400);
    check(rec.bdLoads === 1, `bd-life: repeated allow must not request hm.js again (got ${rec.bdLoads})`);
    check(await countScripts(page, 'hm.baidu.com') === 1, 'bd-life: repeated allow must not add a second node');
    check((await statesOf(page)).baidu === 'INITIALIZED', 'bd-life: repeated allow keeps INITIALIZED');

    /* withdraw: node removed, state DISABLED, nothing requested afterwards */
    await chooseConsent(page, 'essential_only', false);
    check(!!(await waitStates(page, { baidu: 'DISABLED' })), 'bd-life: withdrawal must set DISABLED');
    check(await countScripts(page, 'hm.baidu.com') === 0, 'bd-life: withdrawal must remove the hm.js node');
    const urlsAtWithdraw = rec.vendorUrls.length;
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    await page.waitForTimeout(500);
    check(rec.bdLoads === 1 && rec.vendorUrls.length === urlsAtWithdraw, 'bd-life: nothing may be requested after withdrawal');
    check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'essential_only'), 'bd-life: consent must read essential_only after withdrawal');

    /* allow again on the same page: recover the loaded SDK, never a second hm.js */
    await chooseConsent(page, 'analytics_allowed', false);
    check(!!(await waitStates(page, { baidu: 'INITIALIZED' })), 'bd-life: re-allow must report INITIALIZED again');
    await page.waitForTimeout(500);
    check(rec.bdLoads === 1, `bd-life: re-allow on the same page must not load hm.js again (got ${rec.bdLoads})`);
    check(await execCount(page, '__RG_BD_EXEC') === 1, 'bd-life: hm.js must not execute a second time (no duplicate pageview)');
    check(await countScripts(page, 'hm.baidu.com') === 0, 'bd-life: the removed node is not re-appended (a second hm.js would count twice)');
    check((await statesOf(page)).baidu === 'INITIALIZED', 'bd-life: state stays INITIALIZED after the recovered allow');

    /* withdraw -> reload: the new page load starts from scratch and loads nothing */
    await chooseConsent(page, 'essential_only', false);
    check(!!(await waitStates(page, { baidu: 'DISABLED' })), 'bd-life: second withdrawal must set DISABLED');
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(400);
    check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'essential_only'), 'bd-life: withdrawal must persist across reload');
    check(rec.bdLoads === 1, `bd-life: reload after withdrawal must not request hm.js (got ${rec.bdLoads})`);
    check((await statesOf(page)).baidu === 'UNINITIALIZED', 'bd-life: reload after withdrawal starts UNINITIALIZED');

    /* a new page load is a new lifecycle: allow loads hm.js exactly once */
    await allowViaUi(page);
    check(!!(await waitStates(page, { baidu: 'INITIALIZED' })), 'bd-life: allow after reload must initialise a fresh lifecycle');
    check(rec.bdLoads === 2, `bd-life: the fresh page load requests hm.js once more (got ${rec.bdLoads})`);
    check(await execCount(page, '__RG_BD_EXEC') === 1, 'bd-life: the fresh page executes hm.js exactly once');
    check(errors.length === 0, 'bd-life: no page errors');
    await context.close();
  });

  await scenario('integration: Baidu denied cold start, and withdrawal while hm.js is still in flight', async () => {
    /* denied cold start: nothing loads; a later explicit allow is a fresh, legitimate load */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', la: 'off' }), inits: [DENY_INIT] });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      check(rec.bdLoads === 0 && rec.vendorUrls.length === 0, 'bd-denied: a denied cold start must not request hm.js');
      check((await statesOf(page)).baidu === 'UNINITIALIZED', 'bd-denied: state must stay UNINITIALIZED');
      check(await page.evaluate(() => window.RGAnalytics.getConsent() === 'analytics_denied'), 'bd-denied: the stored denied state must be respected');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      check(!!(await waitStates(page, { baidu: 'INITIALIZED' })), 'bd-denied: explicit allow after denied must initialise');
      check(rec.bdLoads === 1, `bd-denied: the allowed page load requests hm.js once (got ${rec.bdLoads})`);
      check(errors.length === 0, 'bd-denied: no page errors');
      await context.close();
    }
    /* withdrawal while hm.js is in flight */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', la: 'off' }), inits: [ALLOW_INIT], bdDelayMs: 900 });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'domcontentloaded' });
      check(!!(await waitState(page, 'baidu', 'LOADING')), 'bd-flight: hm.js must be LOADING while in flight');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      check(!!(await waitStates(page, { baidu: 'DISABLED' })), 'bd-flight: withdrawal while loading must set DISABLED');
      await page.waitForTimeout(1400);
      check(rec.bdLoads === 1, 'bd-flight: the in-flight request is the only one');
      check((await statesOf(page)).baidu === 'DISABLED', 'bd-flight: a late arrival must not turn withdrawn into INITIALIZED');
      check(await countScripts(page, 'hm.baidu.com') === 0, 'bd-flight: no hm.js node remains on the page');
      /* re-allow: the SDK that arrived is reused, never re-requested */
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      check(!!(await waitStates(page, { baidu: 'INITIALIZED' })), 'bd-flight: re-allow after the late arrival must recover INITIALIZED');
      await page.waitForTimeout(500);
      check(rec.bdLoads === 1, `bd-flight: re-allow must not request hm.js a second time (got ${rec.bdLoads})`);
      check(await execCount(page, '__RG_BD_EXEC') === 1, 'bd-flight: hm.js executed once in this page load');
      /* withdraw again: no new request */
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_denied'));
      check(!!(await waitStates(page, { baidu: 'DISABLED' })), 'bd-flight: deny must set DISABLED again');
      await page.waitForTimeout(300);
      check(rec.bdLoads === 1, 'bd-flight: deny after recovery must not request hm.js');
      check(errors.length === 0, 'bd-flight: no page errors');
      await context.close();
    }
  });

  await scenario('integration: Baidu respects an external hm.js node and treats a failed load as terminal', async () => {
    /* external hm.js already on the page (manual install by another source) */
    {
      const extId = 'f'.repeat(32);
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ ph: 'off', cf: 'off', la: 'off' }),
        inits: [ALLOW_INIT],
        externalScript: `<script src="https://hm.baidu.com/hm.js?${extId}"></script>`,
      });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      const s = await statesOf(page);
      check(s.baidu === 'EXTERNAL', `bd-ext: an existing hm.js node must be reported EXTERNAL (got ${s.baidu})`);
      check(rec.bdLoads === 1, `bd-ext: RG must not append a second hm.js (got ${rec.bdLoads})`);
      check(rec.vendorUrls.length === 1 && !rec.vendorUrls.includes(`https://hm.baidu.com/hm.js?${BD_ID}`),
        `bd-ext: the only hm.js request is the external one (got ${JSON.stringify(rec.vendorUrls)})`);
      check(await countScripts(page, 'hm.baidu.com') === 1, 'bd-ext: exactly one hm.js node on the page');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      await page.waitForTimeout(300);
      check((await statesOf(page)).baidu === 'EXTERNAL' && rec.bdLoads === 1, 'bd-ext: repeated allow still appends nothing');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      await page.waitForTimeout(200);
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      await page.waitForTimeout(300);
      check(rec.bdLoads === 1 && (await statesOf(page)).baidu === 'EXTERNAL', 'bd-ext: withdraw/re-allow never injects a second hm.js');
      check(errors.length === 0, 'bd-ext: no page errors');
      await context.close();
    }
    /* hm.js fails to load: FAILED is terminal for this page load; no retry */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ ph: 'off', cf: 'off', la: 'off' }), inits: [ALLOW_INIT], bdMode: 'fail',
      });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      check(!!(await waitStates(page, { baidu: 'FAILED' })), 'bd-fail: a 404 hm.js must yield FAILED');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      await page.waitForTimeout(200);
      check((await statesOf(page)).baidu === 'FAILED', 'bd-fail: withdrawal does not rewrite a failed provider');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      await page.waitForTimeout(400);
      check((await statesOf(page)).baidu === 'FAILED', 'bd-fail: re-allow keeps FAILED (no retry in the same page)');
      check(rec.bdLoads === 1, `bd-fail: hm.js is requested once, not retried (got ${rec.bdLoads})`);
      check(errors.length === 0, 'bd-fail: a failed analytics script must not raise page errors');
      await context.close();
    }
    /* failure isolation: Baidu failing does not stop 51LA */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ ph: 'off', cf: 'off' }), inits: [ALLOW_INIT], bdMode: 'fail',
      });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      const states = await waitStates(page, { baidu: 'FAILED', la51: 'INITIALIZED' });
      check(!!states, `bd-fail: 51LA must still initialise while Baidu fails (got ${JSON.stringify(await statesOf(page))})`);
      check(rec.bdLoads === 1 && rec.laLoads === 1, 'bd-fail: each provider requested its own SDK once');
      check(errors.length === 0, 'bd-fail: no page errors');
      await context.close();
    }
  });

  await scenario('integration: 51LA lifecycle - one SDK, one LA.init, withdraw/re-allow, in-flight, external, failure', async () => {
    /* allow -> repeat allow -> withdraw -> re-allow on the same page */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', bd: 'off' }) });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      check(rec.laLoads === 0 && rec.vendorUrls.length === 0, 'la-life: nothing may load before explicit consent');
      await allowViaUi(page);
      check(!!(await waitStates(page, { la51: 'INITIALIZED' })), 'la-life: allow must initialise 51LA');
      check(rec.laLoads === 1, `la-life: the SDK must load once (got ${rec.laLoads})`);
      check(await execCount(page, '__RG_LA_INITS') === 1, 'la-life: LA.init must be called once on allow');
      check(await countScripts(page, 'sdk.51.la') === 1, 'la-life: one SDK script node after allow');

      await page.evaluate(() => {
        window.RGAnalytics.setConsent('analytics_allowed');
        window.RGAnalytics.setConsent('analytics_allowed');
      });
      await page.waitForTimeout(400);
      check(rec.laLoads === 1 && await execCount(page, '__RG_LA_INITS') === 1, 'la-life: repeated allow must not reload or re-init');
      check((await statesOf(page)).la51 === 'INITIALIZED', 'la-life: repeated allow keeps INITIALIZED');

      await chooseConsent(page, 'essential_only', false);
      check(!!(await waitStates(page, { la51: 'DISABLED' })), 'la-life: withdrawal must set DISABLED');
      check(await countScripts(page, 'sdk.51.la') === 0, 'la-life: withdrawal must remove the SDK node');
      const urlsAfterWithdraw = rec.vendorUrls.length;
      await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
      await page.waitForTimeout(500);
      check(rec.laLoads === 1 && rec.vendorUrls.length === urlsAfterWithdraw, 'la-life: nothing may be requested after withdrawal');

      await chooseConsent(page, 'analytics_allowed', false);
      check(!!(await waitStates(page, { la51: 'INITIALIZED' })), 'la-life: re-allow must recover INITIALIZED');
      await page.waitForTimeout(500);
      check(rec.laLoads === 1, `la-life: re-allow must not load the SDK a second time (got ${rec.laLoads})`);
      check(await execCount(page, '__RG_LA_INITS') === 1, 'la-life: LA.init must never be called twice on one page');
      check(await countScripts(page, 'sdk.51.la') === 0, 'la-life: the removed node is not re-appended');
      const initArgs = await page.evaluate(() => { try { return JSON.parse(window.__RG_LA_INIT || 'null'); } catch (e) { return null; } });
      check(initArgs && initArgs.id === LA_ID && initArgs.ck === LA_CK && initArgs.autoTrack === false && initArgs.hashMode === false,
        `la-life: the single LA.init call must use only the official params (got ${JSON.stringify(initArgs)})`);

      await chooseConsent(page, 'essential_only', false);
      check(!!(await waitStates(page, { la51: 'DISABLED' })), 'la-life: second withdrawal must set DISABLED');
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(400);
      check(rec.laLoads === 1, `la-life: reload after withdrawal must not request the SDK (got ${rec.laLoads})`);
      check((await statesOf(page)).la51 === 'UNINITIALIZED', 'la-life: reload after withdrawal starts UNINITIALIZED');
      await allowViaUi(page);
      check(!!(await waitStates(page, { la51: 'INITIALIZED' })), 'la-life: allow after reload initialises a fresh lifecycle');
      check(rec.laLoads === 2, `la-life: the fresh page load requests the SDK once more (got ${rec.laLoads})`);
      check(await execCount(page, '__RG_LA_INITS') === 1, 'la-life: the fresh page calls LA.init exactly once');
      check(errors.length === 0, 'la-life: no page errors');
      await context.close();
    }
    /* denied cold start */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', bd: 'off' }), inits: [DENY_INIT] });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(400);
      check(rec.laLoads === 0 && rec.vendorUrls.length === 0, 'la-denied: a denied cold start must not request the SDK');
      check((await statesOf(page)).la51 === 'UNINITIALIZED', 'la-denied: state must stay UNINITIALIZED');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      check(!!(await waitStates(page, { la51: 'INITIALIZED' })), 'la-denied: explicit allow must initialise');
      check(rec.laLoads === 1 && await execCount(page, '__RG_LA_INITS') === 1, 'la-denied: one load and one LA.init after allow');
      check(errors.length === 0, 'la-denied: no page errors');
      await context.close();
    }
    /* withdrawal while the SDK is in flight: LA.init is NOT called while withdrawn */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', bd: 'off' }), inits: [ALLOW_INIT], laDelayMs: 900 });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'domcontentloaded' });
      check(!!(await waitState(page, 'la51', 'LOADING')), 'la-flight: the SDK must be LOADING while in flight');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      check(!!(await waitStates(page, { la51: 'DISABLED' })), 'la-flight: withdrawal while loading must set DISABLED');
      await page.waitForTimeout(1400);
      check(rec.laLoads === 1, 'la-flight: the in-flight request is the only one');
      check((await statesOf(page)).la51 === 'DISABLED', 'la-flight: a late arrival while withdrawn must stay DISABLED');
      check(await execCount(page, '__RG_LA_INITS') === 0, 'la-flight: LA.init must not be called while consent is withdrawn');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      check(!!(await waitStates(page, { la51: 'INITIALIZED' })), 'la-flight: re-allow must initialise the SDK that arrived');
      await page.waitForTimeout(400);
      check(rec.laLoads === 1 && await execCount(page, '__RG_LA_INITS') === 1, 'la-flight: re-allow reuses the loaded SDK, LA.init once');
      check(errors.length === 0, 'la-flight: no page errors');
      await context.close();
    }
    /* external SDK node: RG never appends another one and never calls LA.init */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ ph: 'off', cf: 'off', bd: 'off' }),
        inits: [ALLOW_INIT],
        externalScript: '<script src="https://sdk.51.la/js-sdk-pro.min.js"></script>',
      });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      const s = await statesOf(page);
      check(s.la51 === 'EXTERNAL', `la-ext: an existing 51LA node must be reported EXTERNAL (got ${s.la51})`);
      check(rec.laLoads === 1, `la-ext: RG must not append a second 51LA SDK (got ${rec.laLoads})`);
      check(await execCount(page, '__RG_LA_INITS') === 0, 'la-ext: RG must not call LA.init on an SDK it does not own');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      await page.waitForTimeout(150);
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      await page.waitForTimeout(300);
      check(rec.laLoads === 1 && (await statesOf(page)).la51 === 'EXTERNAL', 'la-ext: withdraw/re-allow never injects a second SDK');
      check(errors.length === 0, 'la-ext: no page errors');
      await context.close();
    }
    /* SDK load failure is terminal for the page load */
    {
      const { context, page, rec, errors } = await open({
        cfg: cfgFor({ ph: 'off', cf: 'off', bd: 'off' }), inits: [ALLOW_INIT], laMode: 'fail',
      });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      check(!!(await waitStates(page, { la51: 'FAILED' })), 'la-fail: a 404 SDK must yield FAILED');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      await page.waitForTimeout(200);
      check((await statesOf(page)).la51 === 'FAILED', 'la-fail: withdrawal does not rewrite a failed provider');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      await page.waitForTimeout(400);
      check((await statesOf(page)).la51 === 'FAILED' && rec.laLoads === 1, 'la-fail: re-allow keeps FAILED, no retry');
      check(await execCount(page, '__RG_LA_INITS') === 0, 'la-fail: LA.init must not run when the SDK never loaded');
      check(errors.length === 0, 'la-fail: no page errors');
      await context.close();
    }
  });

  await scenario('integration: Cloudflare beacon lifecycle - one beacon per page load', async () => {
    const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', la: 'off', bd: 'off' }), inits: [ALLOW_INIT] });
    await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
    check(!!(await waitStates(page, { cloudflare: 'INITIALIZED' })), 'cf-life: allow must initialise the beacon');
    check(rec.cfLoads === 1, `cf-life: the beacon must load once (got ${rec.cfLoads})`);
    await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
    check(!!(await waitStates(page, { cloudflare: 'DISABLED' })), 'cf-life: withdrawal must set DISABLED');
    check(await countScripts(page, 'cloudflareinsights.com') === 0, 'cf-life: withdrawal must remove the beacon node');
    await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
    check(!!(await waitStates(page, { cloudflare: 'INITIALIZED' })), 'cf-life: re-allow must recover INITIALIZED');
    await page.waitForTimeout(400);
    check(rec.cfLoads === 1, `cf-life: re-allow on the same page must not add a second beacon (got ${rec.cfLoads})`);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(300);
    check(rec.cfLoads === 2, `cf-life: a new page load is a fresh lifecycle, one beacon (got ${rec.cfLoads})`);
    check(errors.length === 0, 'cf-life: no page errors');
    await context.close();
  });

  await scenario('integration: provider switches - master switch off loads neither China provider; both on stay independent', async () => {
    /* master switch off with both China providers configured */
    {
      const cfg = cfgFor({ ph: 'off', cf: 'off' });
      cfg.enabled = false;
      const { context, page, rec, errors } = await open({ cfg, inits: [ALLOW_INIT] });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      check(rec.bdLoads === 0 && rec.laLoads === 0 && rec.vendorUrls.length === 0, 'master-off: neither Baidu nor 51LA may load');
      const s = await statesOf(page);
      check(s.baidu === 'UNINITIALIZED' && s.la51 === 'UNINITIALIZED', 'master-off: both providers stay UNINITIALIZED');
      const ran = await page.evaluate(() => (typeof window.__RG_BD_EXEC !== 'undefined')
        || (typeof window.__RG_LA_INITS !== 'undefined'));
      check(ran === false, 'master-off: neither SDK executed');
      check(errors.length === 0, 'master-off: no page errors');
      await context.close();
    }
    /* both on: one SDK each, withdrawal disables both, re-allow recovers both without reload */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off', la: 'on', bd: 'on' }), inits: [ALLOW_INIT] });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      check(!!(await waitStates(page, { la51: 'INITIALIZED', baidu: 'INITIALIZED' })), 'both-on: both providers must initialise together');
      check(rec.laLoads === 1 && rec.bdLoads === 1, 'both-on: each loads exactly one SDK');
      await page.evaluate(() => window.RGAnalytics.setConsent('essential_only'));
      check(!!(await waitStates(page, { la51: 'DISABLED', baidu: 'DISABLED' })), 'both-on: withdrawal disables both');
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      check(!!(await waitStates(page, { la51: 'INITIALIZED', baidu: 'INITIALIZED' })), 'both-on: re-allow recovers both');
      await page.waitForTimeout(400);
      check(rec.laLoads === 1 && rec.bdLoads === 1, 'both-on: recovery does not reload either SDK');
      check(await execCount(page, '__RG_LA_INITS') === 1 && await execCount(page, '__RG_BD_EXEC') === 1,
        'both-on: both SDKs ran exactly once on this page');
      check(errors.length === 0, 'both-on: no page errors');
      await context.close();
    }
    /* one provider failing does not stop the other, both directions */
    {
      const { context, page, rec, errors } = await open({ cfg: cfgFor({ ph: 'off', cf: 'off' }), inits: [ALLOW_INIT], laMode: 'fail' });
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      const states = await waitStates(page, { la51: 'FAILED', baidu: 'INITIALIZED' });
      check(!!states, `both-on: Baidu must still initialise while 51LA fails (got ${JSON.stringify(await statesOf(page))})`);
      check(rec.bdLoads === 1 && rec.laLoads === 1, 'both-on: each requested its own SDK once (51LA down)');
      check(errors.length === 0, 'both-on: no page errors (51LA down)');
      await context.close();
    }
  });

  /* ===================== 3. Browser acceptance: UTM semantics ===================== */
  await scenario('acceptance: UTM v2 whole-record first/last, no-UTM no-overwrite, 90-day physical expiry, legacy migration', async () => {
    const { context, page, rec, errors } = await open({
      cfg: cfgFor({ cf: 'off', la: 'off', bd: 'off' }), inits: [ALLOW_ONCE],
    });
    const readStore = () => page.evaluate(() => {
      const raw = localStorage.getItem('rg_analytics_utm');
      return raw ? { raw, rec: JSON.parse(raw) } : { raw: null, rec: null };
    });
    const DAY = 24 * 60 * 60 * 1000;

    /* A: first landing with full UTM + unknown/sensitive parameters */
    await page.goto(BASE + '/?utm_source=first&utm_medium=community&utm_campaign=early&utm_content=cta'
      + '&utm_term=beta&secret=LEAKME&email=a@b.com&sensitive_token=SECRET123', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    let store = await readStore();
    check(store.rec && store.rec.v === 2, 'utm: stored record must be v2');
    if (store.rec) {
      check(JSON.stringify(store.rec.first) === JSON.stringify({
        utm_source: 'first', utm_medium: 'community', utm_campaign: 'early',
        utm_content: 'cta', utm_term: 'beta',
      }), `utm: first touch must store only valid standard UTM values (got ${JSON.stringify(store.rec.first)})`);
      check(JSON.stringify(store.rec.last) === JSON.stringify(store.rec.first),
        'utm: the first landing must set last touch to the same whole record');
      check(typeof store.rec.firstTs === 'number' && store.rec.firstTs > 0
        && typeof store.rec.lastTs === 'number' && store.rec.lastTs > 0,
        'utm: firstTs and lastTs must be per-record write timestamps');
    }
    check(store.raw && !/LEAKME|a@b\.com|sensitive_token|SECRET123|secret/.test(store.raw),
      'utm: stored record must not contain unknown/sensitive parameters');
    const firstRecord = store.rec;

    /* event payload carries first and last touch from the landing */
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    check(!!(await waitCaptured(rec, 1)), 'utm: first event must reach PostHog');
    let ev = capturedEvents(rec)[0];
    check(ev.properties.utm_source === 'first' && ev.properties.utm_medium === 'community'
      && ev.properties.utm_campaign === 'early' && ev.properties.utm_content === 'cta',
    `utm: event must carry first-touch UTM props (got ${JSON.stringify(ev.properties)})`);
    check(ev.properties.last_utm_source === 'first' && ev.properties.last_utm_medium === 'community'
      && ev.properties.last_utm_campaign === 'early',
    'utm: event must carry last-touch UTM props');
    check(!('utm_term' in ev.properties), 'utm: utm_term must never be sent');
    verifyPostHogPayload(rec, 'utm-first');

    /* B: second landing with fewer UTM fields replaces last_touch as a WHOLE record */
    await page.goto(BASE + '/?utm_source=second&utm_medium=social', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    store = await readStore();
    check(JSON.stringify(store.rec.first) === JSON.stringify(firstRecord.first)
      && store.rec.firstTs === firstRecord.firstTs,
    'utm: first touch must never be overwritten by a later landing');
    check(JSON.stringify(store.rec.last) === JSON.stringify({ utm_source: 'second', utm_medium: 'social' }),
      `utm: last touch must be replaced as a whole record, no leftover campaign/content (got ${JSON.stringify(store.rec.last)})`);
    check(store.rec.lastTs >= firstRecord.lastTs, 'utm: lastTs must advance on the new landing');

    /* payload for the new landing must not retain last_utm_campaign from A */
    await page.evaluate(() => window.RGAnalytics.track('download_clicked', { platform: 'windows', package_type: 'installer', version: '0.3.1' }));
    check(!!(await waitCaptured(rec, 2)), 'utm: second event must reach PostHog');
    ev = capturedEvents(rec)[1];
    check(ev.properties.last_utm_source === 'second' && ev.properties.last_utm_medium === 'social'
      && !('last_utm_campaign' in ev.properties),
    `utm: last-touch replacement must not merge old fields (got ${JSON.stringify(ev.properties)})`);
    check(ev.properties.utm_source === 'first', 'utm: first-touch stays attached to later events');
    verifyPostHogPayload(rec, 'utm-second');

    /* C: a landing without UTM parameters overwrites nothing */
    const beforeNoUtm = await readStore();
    await page.goto(BASE + '/?email=x@y.com&secret=NOLEAK', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    const afterNoUtm = await readStore();
    check(afterNoUtm.raw === beforeNoUtm.raw, 'utm: a landing without UTM parameters must not rewrite the record');
    check(afterNoUtm.raw && !/x@y\.com|NOLEAK/.test(afterNoUtm.raw), 'utm: unknown landing params must never be stored');

    /* D: both parts expired -> record physically removed from storage on read */
    const oldTs = Date.now() - 91 * DAY;
    await page.evaluate(({ oldTs }) => {
      localStorage.setItem('rg_analytics_utm', JSON.stringify({
        v: 2, first: { utm_source: 'stale' }, last: { utm_source: 'stale' }, firstTs: oldTs, lastTs: oldTs,
      }));
    }, { oldTs });
    await page.goto(BASE + '/?no=1', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    check((await readStore()).raw === null, 'utm: an entirely expired record must be physically deleted from localStorage');
    check(await page.evaluate(() => Object.keys(localStorage).every((k) => k !== 'rg_analytics_utm')),
      'utm: no expired storage key may remain');

    /* E: only first expired -> first removed, last kept, record rewritten */
    const freshTs = Date.now() - 5000;
    await page.evaluate(({ oldTs, freshTs }) => {
      localStorage.setItem('rg_analytics_utm', JSON.stringify({
        v: 2,
        first: { utm_source: 'stale-first' },
        last: { utm_source: 'fresh-last' },
        firstTs: oldTs, lastTs: freshTs,
      }));
    }, { oldTs, freshTs });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    store = await readStore();
    check(store.rec && store.rec.first === null && store.rec.firstTs === 0,
      'utm: an expired first touch must be dropped from the record');
    check(store.rec && JSON.stringify(store.rec.last) === JSON.stringify({ utm_source: 'fresh-last' })
      && store.rec.lastTs === freshTs, 'utm: an unexpired last touch must be kept with its timestamp');
    check(store.raw && !store.raw.includes('stale-first'), 'utm: expired first-touch values must be physically removed');

    /* F: only last expired -> last removed, first kept */
    await page.evaluate(({ oldTs, freshTs }) => {
      localStorage.setItem('rg_analytics_utm', JSON.stringify({
        v: 2,
        first: { utm_source: 'fresh-first' },
        last: { utm_source: 'stale-last' },
        firstTs: freshTs, lastTs: oldTs,
      }));
    }, { oldTs, freshTs });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    store = await readStore();
    check(store.rec && store.rec.last === null && store.rec.lastTs === 0,
      'utm: an expired last touch must be dropped from the record');
    check(store.rec && JSON.stringify(store.rec.first) === JSON.stringify({ utm_source: 'fresh-first' })
      && store.rec.firstTs === freshTs, 'utm: an unexpired first touch must be kept');
    check(store.raw && !store.raw.includes('stale-last'), 'utm: expired last-touch values must be physically removed');

    /* G: legacy v1 record is migrated to v2 on read (shared ts becomes both write timestamps) */
    const legacyTs = Date.now() - 2000;
    await page.evaluate(({ legacyTs }) => {
      localStorage.setItem('rg_analytics_utm', JSON.stringify({
        first: { utm_source: 'legacy' }, last: { utm_source: 'legacy' }, ts: legacyTs,
      }));
    }, { legacyTs });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    store = await readStore();
    check(store.rec && store.rec.v === 2
      && JSON.stringify(store.rec.first) === JSON.stringify({ utm_source: 'legacy' })
      && JSON.stringify(store.rec.last) === JSON.stringify({ utm_source: 'legacy' })
      && store.rec.firstTs === legacyTs && store.rec.lastTs === legacyTs,
    `utm: legacy v1 record must be migrated to v2 with its timestamp (got ${store.raw})`);

    /* H: expired legacy v1 record is deleted */
    await page.evaluate(({ oldTs }) => {
      localStorage.setItem('rg_analytics_utm', JSON.stringify({
        first: { utm_source: 'legacy-old' }, last: { utm_source: 'legacy-old' }, ts: oldTs,
      }));
    }, { oldTs });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    check((await readStore()).raw === null, 'utm: an expired legacy v1 record must be physically deleted');

    /* I: invalid UTM values are dropped while valid ones are kept */
    const longValue = 'a'.repeat(200);
    await page.goto(BASE + `/?utm_source=${longValue}&utm_medium=ok&utm_campaign=bad$value`, { waitUntil: 'load' });
    await waitStates(page, { posthog: 'INITIALIZED' });
    store = await readStore();
    check(store.rec && JSON.stringify(store.rec.first) === JSON.stringify({ utm_medium: 'ok' })
      && JSON.stringify(store.rec.last) === JSON.stringify({ utm_medium: 'ok' }),
    `utm: invalid UTM values must be dropped (got ${JSON.stringify(store.rec && store.rec.first)})`);
    check(errors.length === 0, 'utm: no page errors');
    await context.close();
  });

  /* ===================== 3.5 CI Repository Secrets contract ===================== */
  await scenario('ci: Repository Secrets contract - missing, partial, complete, malformed', ciSecretsContract);

  /* ===================== 4. Static artifact privacy scan ===================== */
  await scenario('acceptance: default build artifacts leak no analytics identifiers or third-party tags', async () => {
    const builtPages = PAGES.map((p) => p.out);
    check(builtPages.length >= 19, `scan: expected at least 19 built pages, got ${builtPages.length}`);
    const forbidden = ['phc_', 'phx_', CF_TOKEN, 'static.cloudflareinsights.com', 'cdn.jsdelivr.net/npm/posthog-js',
      'sdk.51.la', 'hm.baidu.com', 'api_key', 'secret=LEAKME'];
    for (const rel of builtPages) {
      const html = readFileSync(join(ROOT, rel), 'utf8');
      for (const bad of forbidden) {
        check(!html.includes(bad), `scan: ${rel} must not contain "${bad}" in the default build`);
      }
      check(html.includes('assets/js/analytics.js'), `scan: ${rel} must link analytics.js`);
    }
    const js = readFileSync(join(ROOT, 'assets/js/analytics.js'), 'utf8');
    for (const bad of ['document.cookie', 'location.href', 'document.referrer', 'navigator.userAgent',
      'innerText', 'body.innerText', '.identify(', 'sessionStorage']) {
      check(!js.includes(bad), `scan: analytics.js must not read "${bad}"`);
    }
    /* _hmt is only initialised as an array; a manual push would add a second
     * pageview next to the automatic one hm.js sends on load. */
    check(!/_hmt\s*\.\s*push\s*\(/.test(js) && !/_hmt\s*\[/.test(js),
      'scan: analytics.js must never push a manual Baidu _trackPageview (it would double count with the automatic one)');
    check((js.match(/window\.LA\.init\(/g) || []).length === 1,
      'scan: LA.init must have exactly one call site (at most once per page load)');
    check((js.match(/BAIDU_SDK_PREFIX\s*\+/g) || []).length === 1,
      'scan: hm.js must have exactly one injection site (one hm.js per page load)');
    const build = readFileSync(join(ROOT, 'tools/build.mjs'), 'utf8');
    for (const host of ['static.cloudflareinsights.com/beacon.min.js', 'cdn.jsdelivr.net/npm/posthog-js', 'sdk.51.la', 'hm.baidu.com']) {
      // build.mjs may validate the pinned PostHog sdkUrl (jsdelivr) but must not inject any tag.
      check(!new RegExp(`<script[^>]*${host.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`).test(build),
        `scan: build.mjs must not emit a static script tag for ${host}`);
    }
  });
} finally {
  await browser.close();
  server.close();
}

/* ===================== 5. Build-time config validation (no browser) ===================== */
function buildWith(env) {
  return spawnSync(process.execPath, ['tools/build.mjs'], {
    cwd: ROOT, env: { ...cleanEnv(), ...env }, encoding: 'utf8',
  });
}
async function readBuilt(file) {
  return readFile(join(ROOT, file), 'utf8');
}
async function buildValidation() {
  const secret = 'phx_a1b2c3d4e5f6g7h8';
  let r = buildWith({ RG_ANALYTICS_ENABLED: '1', RG_POSTHOG_ENABLED: '1', RG_POSTHOG_PROJECT_KEY: secret });
  check(r.status !== 0, 'build: a secret-format PostHog key must fail the build');
  check(!`${r.stdout}${r.stderr}`.includes(secret), 'build: the secret key value must never appear in build output');

  r = buildWith({ RG_ANALYTICS_ENABLED: '1', RG_CF_ENABLED: '1', RG_CF_TOKEN: 'not-a-valid-token' });
  check(r.status !== 0, 'build: an invalid Cloudflare Site Token must fail the build');
  check(!`${r.stdout}${r.stderr}`.includes('not-a-valid-token'), 'build: the invalid token value must not be echoed');

  r = buildWith({
    RG_ANALYTICS_ENABLED: '1', RG_POSTHOG_ENABLED: '1', RG_POSTHOG_PROJECT_KEY: PH_KEY,
    RG_POSTHOG_SDK_URL: 'https://cdn.jsdelivr.net/npm/posthog-js/dist/array.js',
  });
  check(r.status !== 0, 'build: an unpinned PostHog SDK URL must fail the build');
  check(!`${r.stdout}${r.stderr}`.includes('cdn.jsdelivr.net/npm/posthog-js/dist/array.js'),
    'build: the rejected SDK URL must not be echoed');

  r = buildWith({
    RG_ANALYTICS_ENABLED: '1', RG_POSTHOG_ENABLED: '1', RG_POSTHOG_PROJECT_KEY: PH_KEY,
    RG_POSTHOG_SDK_VERSION: 'latest',
  });
  check(r.status !== 0, 'build: a "latest" PostHog SDK version must fail the build');

  r = buildWith({ RG_ANALYTICS_ENABLED: '1', RG_51LA_ENABLED: '1', RG_51LA_ID: LA_ID });
  check(r.status !== 0, 'build: 51LA enabled without a ck must fail the build');
  r = buildWith({ RG_ANALYTICS_ENABLED: '1', RG_51LA_ENABLED: '1', RG_51LA_ID: 'x', RG_51LA_CK: LA_CK });
  check(r.status !== 0, 'build: an invalid 51LA id must fail the build');

  r = buildWith({ RG_ANALYTICS_ENABLED: '1', RG_BAIDU_ENABLED: '1', RG_BAIDU_SITE_ID: 'not-hex' });
  check(r.status !== 0, 'build: an invalid Baidu site id must fail the build');

  const fullEnv = {
    RG_ANALYTICS_ENABLED: '1',
    RG_CF_ENABLED: '1', RG_CF_TOKEN: CF_TOKEN,
    RG_POSTHOG_ENABLED: '1', RG_POSTHOG_PROJECT_KEY: PH_KEY,
    RG_51LA_ENABLED: '1', RG_51LA_ID: LA_ID, RG_51LA_CK: LA_CK,
    RG_BAIDU_ENABLED: '1', RG_BAIDU_SITE_ID: BD_ID,
  };
  r = buildWith(fullEnv);
  check(r.status === 0, `build: a valid full public configuration must build (status ${r.status}: ${r.stderr})`);
  const out = `${r.stdout}${r.stderr}`;
  for (const v of [CF_TOKEN, PH_KEY, LA_ID, LA_CK, BD_ID]) {
    check(!out.includes(v), `build: configured value must never be printed in build output (${v.slice(0, 6)}...)`);
  }
  const index = await readBuilt('index.html');
  check(index.includes(`"sdkUrl":"${SDK_URL}"`), 'build: the pinned PostHog SDK URL must be embedded in the runtime config');
  check(index.includes(`"la51":{"enabled":true`) && index.includes(`"baidu":{"enabled":true`),
    'build: 51LA and Baidu enabled config must be embedded once configured');
  const STATIC_TAG_RE = /<script\b[^>]*\bsrc="https?:\/\/(?:static\.cloudflareinsights\.com|cdn\.jsdelivr\.net\/npm\/posthog-js|sdk\.51\.la|hm\.baidu\.com)/;
  for (const host of ['static.cloudflareinsights.com', 'cdn.jsdelivr.net/npm/posthog-js', 'sdk.51.la', 'hm.baidu.com']) {
    check(!STATIC_TAG_RE.test(index), `build: no static analytics <script src> tag may be emitted for ${host}`);
  }
  for (const page of ['index.html', 'zh/index.html', 'privacy.html', 'zh/privacy.html', 'docs/verify.html']) {
    const html = await readBuilt(page);
    check(html.includes('assets/js/analytics.js') && !STATIC_TAG_RE.test(html),
      `build: ${page} must load analytics only at runtime through analytics.js`);
  }
}

/* CI Repository Secrets contract (browser layer, runs before the scan).
 *
 * The Pages workflow passes Repository Secrets to the build as env through
 * tools/ci-analytics.mjs. These checks exercise that exact contract on the
 * built HTML itself (no config rewrite): missing secrets stay off, incomplete
 * secrets stay off (never half enabled), a malformed value fails the build
 * validation, and a complete set turns both pageview providers on with the
 * same consent behaviour as any other enabled build. */
async function ciSecretsContract() {
  const mod = await import(pathToFileURL(join(ROOT, 'tools', 'ci-analytics.mjs')).href);
  const resolve = mod.resolveAnalyticsSwitches;
  const full = {
    RG_ANALYTICS_ENABLED: '1',
    RG_51LA_ID: LA_ID, RG_51LA_CK: LA_CK, RG_BAIDU_SITE_ID: BD_ID,
  };
  /* Exactly what the workflow does: the resolver's single flag drives every
   * RG_*_ENABLED switch, the identifiers come straight from the secrets. */
  const workflowEnv = (secrets) => {
    const flag = resolve(secrets).enabled;
    return {
      RG_ANALYTICS_ENABLED: flag,
      RG_51LA_ENABLED: flag,
      RG_51LA_ID: secrets.RG_51LA_ID || '',
      RG_51LA_CK: secrets.RG_51LA_CK || '',
      RG_BAIDU_ENABLED: flag,
      RG_BAIDU_SITE_ID: secrets.RG_BAIDU_SITE_ID || '',
    };
  };
  const offHtml = (html) => html.includes('"enabled":false')
    && !/"la51":\{"enabled":true/.test(html) && !/"baidu":\{"enabled":true/.test(html)
    && !/"posthog":\{"enabled":true/.test(html) && !/"cloudflare":\{"enabled":true/.test(html);

  /* unit: the switch rule - nothing turns on unless everything is in place */
  check(resolve({}).enabled === '0', 'ci: no secrets must resolve to off');
  check(resolve({ RG_ANALYTICS_ENABLED: '1' }).missing.length === 3,
    'ci: the master switch alone must report all three identifiers as missing');
  check(resolve({ RG_ANALYTICS_ENABLED: '1', RG_51LA_ID: LA_ID, RG_51LA_CK: LA_CK }).enabled === '0',
    'ci: a missing Baidu site id must keep every provider off');
  check(resolve({ RG_ANALYTICS_ENABLED: '1', RG_BAIDU_SITE_ID: BD_ID }).enabled === '0',
    'ci: missing 51LA secrets must keep every provider off');
  check(resolve({ RG_51LA_ID: LA_ID, RG_51LA_CK: LA_CK, RG_BAIDU_SITE_ID: BD_ID }).enabled === '0',
    'ci: identifiers without the explicit master switch must stay off');
  check(resolve(full).enabled === '1', 'ci: master switch plus all identifiers must resolve to on');

  try {
    /* A. no secrets: the build succeeds and stays analytics-off */
    let r = buildWith(workflowEnv({}));
    check(r.status === 0, `ci: a build without secrets must succeed (status ${r.status})`);
    check(offHtml(await readBuilt('index.html')), 'ci: a build without secrets must embed an all-off analytics config');
    check(offHtml(await readBuilt('zh/privacy.html')), 'ci: every page without secrets must embed an all-off config');
    {
      const { context, page, rec } = await open({});
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(400);
      check(rec.vendorUrls.length === 0, 'ci: a build without secrets must load no analytics SDK');
      check(await page.evaluate(() => document.querySelector('[data-rg-consent]')?.hidden === true),
        'ci: the consent UI stays hidden while the build has analytics off');
      await context.close();
    }

    /* C. incomplete secrets: still off, never a half-enabled config */
    r = buildWith(workflowEnv({ ...full, RG_BAIDU_SITE_ID: '' }));
    check(r.status === 0, 'ci: a build with incomplete secrets must still succeed');
    check(offHtml(await readBuilt('index.html')),
      'ci: incomplete secrets must keep every provider off (no half-enabled config)');
    r = buildWith(workflowEnv({ RG_ANALYTICS_ENABLED: '1', RG_BAIDU_SITE_ID: BD_ID }));
    check(r.status === 0 && offHtml(await readBuilt('index.html')),
      'ci: a Baidu site id alone must not enable Baidu (no partial config)');

    /* D. malformed identifiers: the existing build validation fails, no echo */
    r = buildWith(workflowEnv({ ...full, RG_BAIDU_SITE_ID: 'not-hex-at-all' }));
    check(r.status !== 0, 'ci: a malformed Baidu site id must fail the build');
    check(!`${r.stdout}${r.stderr}`.includes('not-hex-at-all'), 'ci: the malformed value must not be echoed');
    r = buildWith(workflowEnv({ ...full, RG_51LA_CK: 'x' }));
    check(r.status !== 0, 'ci: a malformed 51LA ck must fail the build');
    check(!`${r.stdout}${r.stderr}`.includes(LA_ID), 'ci: a failing build must not echo the identifiers it did get');

    /* B + E. complete secrets: the built HTML itself is the enabled site */
    r = buildWith(workflowEnv(full));
    check(r.status === 0, `ci: a build with complete secrets must succeed (status ${r.status})`);
    const log = `${r.stdout}${r.stderr}`;
    for (const v of [LA_ID, LA_CK, BD_ID]) {
      check(!log.includes(v), 'ci: the build log must never print a configured identifier');
    }
    let html = await readBuilt('index.html');
    check(html.includes('"enabled":true') && html.includes(`"la51":{"enabled":true,"id":"${LA_ID}"`)
      && html.includes(`"baidu":{"enabled":true,"siteId":"${BD_ID}"`),
    'ci: a build with complete secrets must embed both enabled pageview providers');
    check(html.includes('"posthog":{"enabled":false') && html.includes('"cloudflare":{"enabled":false'),
      'ci: the CI build must never enable PostHog or Cloudflare');
    check(html.includes('"sdkUrl":"https://sdk.51.la/js-sdk-pro.min.js"'),
      'ci: the 51LA build must keep the official SDK URL');
    html = await readBuilt('zh/privacy.html');
    check(html.includes('"enabled":true') && html.includes(`"siteId":"${BD_ID}"`),
      'ci: every built page (zh privacy) must carry the enabled config');
    {
      const { context, page, rec, errors } = await open({});
      await page.goto(BASE + '/privacy.html', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      check(rec.vendorUrls.length === 0, 'ci: the enabled build must load nothing before the visitor allows analytics');
      const s0 = await statesOf(page);
      check(s0 && s0.la51 === 'UNINITIALIZED' && s0.baidu === 'UNINITIALIZED',
        'ci: providers must stay UNINITIALIZED before consent');
      check(await page.evaluate(() => document.querySelector('[data-rg-consent]')?.hidden === false),
        'ci: the consent UI must be available on an enabled build');

      await allowViaUi(page);
      check(!!(await waitStates(page, { la51: 'INITIALIZED', baidu: 'INITIALIZED' })),
        'ci: after consent both providers must initialise from the built config');
      check(rec.laLoads === 1 && rec.bdLoads === 1
        && rec.vendorUrls.includes(`https://hm.baidu.com/hm.js?${BD_ID}`),
      'ci: after consent each SDK must load once with its site id');
      const laInit = await page.evaluate(() => {
        try { return JSON.parse(window.__RG_LA_INIT || 'null'); } catch { return null; }
      });
      check(laInit && laInit.id === LA_ID && laInit.ck === LA_CK,
        'ci: LA.init must use the embedded id and ck');

      /* repeated allow is idempotent */
      await page.evaluate(() => window.RGAnalytics.setConsent('analytics_allowed'));
      await page.waitForTimeout(600);
      check(rec.laLoads === 1 && rec.bdLoads === 1, 'ci: a repeated allow must not reload either SDK');
      const inits = await page.evaluate(() => window.__RG_LA_INITS || 0);
      check(inits === 1, `ci: a repeated allow must not call LA.init again (got ${inits})`);

      /* withdraw through the consent UI: no further request */
      await chooseConsent(page, 'essential_only', false);
      check(!!(await waitStates(page, { la51: 'DISABLED', baidu: 'DISABLED' })),
        'ci: withdrawal must disable both providers');
      const total = rec.vendorUrls.length;
      await page.waitForTimeout(600);
      check(rec.vendorUrls.length === total, 'ci: no analytics request may follow a withdrawal');

      /* reload with the stored essential_only consent: nothing loads again */
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(600);
      check(rec.vendorUrls.length === total, 'ci: a reload after withdrawal must load no SDK');

      /* refuse: still nothing, and the refusal survives a reload */
      await chooseConsent(page, 'analytics_denied');
      await page.waitForTimeout(400);
      check(rec.vendorUrls.length === total, 'ci: refusing must not load any SDK');
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(500);
      check(rec.vendorUrls.length === total, 'ci: a denied cold start (reload) must stay at zero requests');
      check(errors.length === 0, 'ci: no page errors on the enabled build');
      await context.close();
    }
  } finally {
    /* Back to the analytics-off baseline for the scan scenario that follows. */
    spawnSync(process.execPath, ['tools/build.mjs'], { cwd: ROOT, env: cleanEnv(), stdio: 'ignore' });
  }
}

try {
  await scenario('build: config validation rejects invalid/secret/unpinned values without echoing them', buildValidation);
} catch (e) {
  fails.push(`build: threw ${e.message}`);
  scenarioResults.push({ label: 'build: config validation', ok: false, passed: 0, failed: 1 });
  console.log('  FAIL build: config validation');
} finally {
  /* Restore the default, analytics-off build so the working tree stays honest. */
  spawnSync(process.execPath, ['tools/build.mjs'], { cwd: ROOT, env: cleanEnv(), stdio: 'ignore' });
}

if (fails.length) {
  console.log('\nAnalytics QA failures:');
  fails.forEach((m) => console.log('  x ' + m));
  console.log(`\n${passedCount} assertions passed, ${fails.length} FAILED across ${scenarioResults.length} scenarios.`);
  process.exit(1);
}
console.log(`\nAll local analytics QA checks passed (${passedCount} assertions across ${scenarioResults.length} scenarios:`);
for (const g of scenarioResults) console.log(`  - ${g.label} (${g.passed})`);
console.log('layers: unit/API contract, real-SDK integration with network interception, browser acceptance, build validation, artifact privacy scan)');
