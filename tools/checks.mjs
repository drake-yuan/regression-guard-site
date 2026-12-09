#!/usr/bin/env node
/**
 * Static release gate. No browser and no dependencies: run it before every push.
 *
 *   npm run check
 *
 * It verifies the built artifacts, not the templates, so a stale build cannot pass.
 * Assertions cover links/anchors, asset references, canonical + hreflang, JSON-LD,
 * sitemap, font-size floor, the language policy for code comments, and a claim guard
 * that stops the specific over-promises we already removed from coming back.
 */
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, SITE } from './config.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const has = (p) => existsSync(join(ROOT, p));
const problems = [];
let passed = 0;

function expect(cond, msg) {
  if (cond) passed++;
  else problems.push(msg);
}

function idSet(html) {
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
}

function canonicalFor(out) {
  return SITE.baseUrl + (out === 'index.html' ? '' : out.replace(/index\.html$/, ''));
}

/* ---------------- per-page checks ---------------- */
for (const pg of PAGES) {
  const label = pg.out;
  expect(has(pg.out), `${label}: built file missing (run npm run build)`);
  if (!has(pg.out)) continue;

  const html = read(pg.out);
  const dir = dirname(pg.out);
  const ids = idSet(html);
  expect(!/\{\{[^}]+\}\}/.test(html), `${label}: unresolved template placeholder`);

  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1];
    if (/^(https?:|mailto:|javascript:|data:)/.test(href)) continue;
    if (/^#/.test(href)) {
      if (href.length > 1) expect(ids.has(href.slice(1)), `${label}: local anchor ${href} has no target id`);
      continue;
    }
    const [file, hash] = href.split('#');
    let target = normalize(join(dir, file));
    // Directory-form URLs ("./", "zh/", "../") resolve to that directory's
    // index.html; treat them as files before checking their anchor targets.
    const targetPath = join(ROOT, target);
    if (existsSync(targetPath) && statSync(targetPath).isDirectory()) {
      target = join(target, 'index.html');
    }
    if (!has(target)) {
      problems.push(`${label}: link target missing -> ${href}`);
      continue;
    }
    if (hash) expect(idSet(read(target)).has(hash), `${label}: ${href} points to a missing id "${hash}"`);
  }

  /* Same-language routing. A plain in-page link must resolve inside the
     current language directory; only explicit language switches (marked with
     hreflang) may cross. This catches the bug where ZH nav anchors pointed at
     ../index.html and landed on the EN homepage. */
  for (const m of html.matchAll(/<a\b([^>]*)>/g)) {
    const tag = m[1];
    const href = (tag.match(/href="([^"]+)"/) || [])[1];
    if (!href || /^(https?:|mailto:|javascript:|data:|#)/.test(href)) continue;
    if (/\bhreflang=/.test(tag)) continue;
    const [file] = href.split('#');
    const target = normalize(join(dir, file)).split('\\').join('/');
    const resolved = target === '.' ? 'index.html' : target;
    const escaped = pg.lang === 'zh'
      ? /^(index|access|privacy)\.html$/.test(resolved)
      : /^zh\/(index|access|privacy)\.html$/.test(resolved);
    expect(!escaped, `${label}: link "${href}" escapes the ${pg.lang.toUpperCase()} site -> ${resolved}`);
  }
  expect(!/href=""/.test(html), `${label}: empty href (language switch would go nowhere)`);

  for (const m of html.matchAll(/\ssrc="([^"]+)"/g)) {
    const src = m[1];
    if (/^(https?:|data:)/.test(src)) continue;
    expect(has(normalize(join(dir, src))), `${label}: src missing -> ${src}`);
  }

  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/);
  expect(!!canonical, `${label}: no canonical link`);
  if (canonical) {
    expect(canonical[1] === canonicalFor(pg.out), `${label}: canonical is ${canonical[1]}, expected ${canonicalFor(pg.out)}`);
    expect(!/index\.html$/.test(canonical[1]), `${label}: canonical must use the directory form`);
  }

  const hreflangs = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)"/g)].map((m) => m[1]);
  expect(hreflangs.includes(pg.hreflang), `${label}: missing self hreflang ${pg.hreflang}`);
  expect(hreflangs.includes(pg.altLang), `${label}: missing reciprocal hreflang ${pg.altLang}`);
  expect(hreflangs.includes('x-default'), `${label}: missing x-default hreflang`);

  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (pg.jsonld === 'none') {
    expect(ld.length === 0, `${label}: noindex page should not emit JSON-LD`);
  } else {
    expect(ld.length === 1, `${label}: expected exactly one JSON-LD block, got ${ld.length}`);
    if (ld.length === 1) {
      let graph;
      try { graph = JSON.parse(ld[0][1])['@graph']; } catch (e) {
        problems.push(`${label}: JSON-LD is not valid JSON (${e.message})`);
      }
      if (graph) {
        const flat = JSON.stringify(graph);
        expect(!/"offers"\s*:/.test(flat) && !/"@type"\s*:\s*"Offer"/.test(flat),
          `${label}: JSON-LD publishes an Offer before any plan is purchasable`);
        const expectedType = pg.jsonld === 'software' ? 'SoftwareApplication' : 'WebPage';
        expect(graph.some((n) => n['@type'] === expectedType), `${label}: JSON-LD missing ${expectedType}`);
      }
    }
  }
}

/* ---------------- claim guard ----------------
 * These phrases were removed because the implementation does not support them.
 * If a future release genuinely ships the capability, update this list deliberately
 * instead of quietly reintroducing the claim in copy.
 */
const BANNED_CLAIMS = [
  'costs cents, not dollars',
  '几美分到几十美分',
  'usually happens in the same session',
  '绝大多数情况下',
  '30-minute setup',
  '30 分钟接入',
  'triggered by a hook after each change',
  '由改动后的 Hook 触发',
  'What the early access build includes',
  '内测版包含什么',
  'the interface estimates it from your actual token usage',
  '界面上按你的实际 token 用量估算',
];
const allPages = PAGES.map((p) => p.out);
for (const page of allPages) {
  const html = read(page);
  for (const claim of BANNED_CLAIMS) {
    expect(!html.includes(claim), `${page}: removed over-promise came back -> "${claim}"`);
  }
}

expect(/verdicts never pass through a model/i.test(read('index.html')), 'index.html: BYOK copy must state that verdicts never pass through a model');
expect(read('zh/index.html').includes('判定不经过模型'), 'zh/index.html: BYOK copy must state that verdicts never pass through a model');
expect(read('index.html').includes('ILLUSTRATIVE'), 'index.html: demo data must be labeled ILLUSTRATIVE');
expect(read('zh/index.html').includes('示例数据，非真实运行结果'), 'zh/index.html: demo data must be labeled as illustrative');

/* ---------------- V2 product-story guards ----------------
 * The V2 rewrite aligns the site with the Step 7 product brief. These assertions
 * keep the new information architecture, the four-act storyboard, the maturity
 * boundary and the removed commercial over-promises from drifting apart. */
const enHome = read('index.html');
const zhHome = read('zh/index.html');

// Brand display must be consistent across both languages and every page.
for (const page of allPages) {
  const html = read(page);
  expect(html.includes('确信（Regression Guard）'), `${page}: brand display "确信（Regression Guard）" is missing`);
}

// Version-gated identity: brand display, the ten-part IA and the four acts.
const REQUIRED_COPY = [
  [enHome, 'en', ['product concept', 'Four acts', 'First-time business discovery',
    'Continuous regression protection', 'Three core benefits', 'Early Design Partners',
    'APPROVE', 'EDIT', 'REJECT', 'NEED MORE EVIDENCE', 'CheckAsset', 'Beachhead not yet locked']],
  [zhHome, 'zh', ['产品概念', '四幕故事', '首次业务发现', '持续回归保护', '三项核心收益',
    '早期设计合作伙伴', '批准', '修改', '否决', '需要更多证据', '首发市场尚未定案']],
];
for (const [html, lang, needles] of REQUIRED_COPY) {
  for (const needle of needles) {
    expect(html.includes(needle), `${lang} home: missing required V2 copy "${needle}"`);
  }
}

// All ten IA anchors must exist so navigation and footer links stay valid.
for (const id of ['top', 'problem', 'how', 'demo', 'loop', 'assets', 'benefits', 'verdict', 'security', 'audience', 'pilots', 'faq']) {
  expect(enHome.includes(`id="${id}"`), `index.html: V2 section anchor #${id} is missing`);
  expect(zhHome.includes(`id="${id}"`), `zh/index.html: V2 section anchor #${id} is missing`);
}

// Four acts in both languages.
expect((enHome.match(/class="mk-flow-step"/g) || []).length === 4, 'index.html: expected exactly four storyboard acts');
expect((zhHome.match(/class="mk-flow-step"/g) || []).length === 4, 'zh/index.html: expected exactly four storyboard acts');

// Commercial honesty: no purchasable price tiers or prices may return to the homepage.
for (const [html, lang] of [[enHome, 'en'], [zhHome, 'zh']]) {
  expect(!/\$\s?(0|19|59)\b/.test(html), `${lang} home: a price tier reappeared on the homepage`);
  expect(!/\b(Pro|Team)\b[\s\S]{0,120}\/ month/.test(html), `${lang} home: a monthly plan reappeared on the homepage`);
  expect(!/href="#pricing"/.test(html), `${lang} home: the old #pricing section anchor reappeared`);
}

// Capability maturity: plan-only items must stay out of the shipped column.
const accessEn = read('access.html');
const accessZh = read('zh/access.html');
expect(accessEn.includes('Being validated — not shipped'), 'access.html: maturity split "Being validated" is missing');
expect(accessZh.includes('正在验证 — 尚未交付'), 'zh/access.html: maturity split is missing');
expect(accessEn.includes('Planned — no date promised'), 'access.html: planned column is missing');
expect(accessZh.includes('规划中 — 不承诺时间'), 'zh/access.html: planned column is missing');

/* ---------------- global artifacts ---------------- */
for (const f of ['sitemap.xml', 'robots.txt', 'llms.txt', '.nojekyll', 'LICENSE', 'README.md']) {
  expect(has(f), `missing artifact ${f}`);
}
if (has('sitemap.xml')) {
  const sm = read('sitemap.xml');
  const indexable = PAGES.filter((p) => !p.noindex).length;
  expect((sm.match(/xhtml:link/g) || []).length >= indexable * 3,
    'sitemap: each indexable URL needs self + reciprocal + x-default hreflang');
  expect(!/index\.html<\/loc>/.test(sm), 'sitemap: loc must use directory-form URLs');
}
if (has('robots.txt')) {
  expect(read('robots.txt').includes('Sitemap:'), 'robots.txt: missing Sitemap directive');
}
for (const img of ['assets/img/workspace.png', 'assets/img/og.png', 'assets/img/apple-touch-icon.png', 'assets/img/favicon.svg']) {
  expect(has(img) && statSync(join(ROOT, img)).size > 0, `missing or empty brand asset ${img}`);
}

/* ---------------- design-system + language guards ---------------- */
const css = read('assets/css/site.css');
const tooSmall = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
  .filter((m) => parseFloat(m[1]) < 12)
  .map((m) => m[0]);
expect(tooSmall.length === 0, `site.css hardcodes sub-12px font sizes: ${tooSmall.join(', ')}`);

// A width:100% button in a content-box world adds its padding on top, so it
// overhangs the pricing card. Keep this coupled to the rule, not to a screenshot.
const blockRule = css.match(/\.mk-btn\.block\{[^}]*\}/);
expect(blockRule && /box-sizing:border-box/.test(blockRule[0]),
  'site.css: .mk-btn.block must use border-box so width:100% includes its padding');

const devFiles = readdirSync(join(ROOT, 'tools')).filter((f) => f.endsWith('.mjs')).map((f) => `tools/${f}`);
devFiles.push('assets/css/site.css', 'assets/js/site.js');
for (const f of devFiles) {
  // Product strings (page titles, demo data) may be Chinese in config.mjs / site.js;
  // only comments are held to the English language policy.
  const comments = [...read(f).matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)].map((m) => m[0]).join('\n');
  expect(!/[\u4e00-\u9fff]/.test(comments), `${f}: code comments must be English`);
}

/* ---------------- report ---------------- */
if (problems.length) {
  for (const p of problems) console.log('  ✗ ' + p);
  console.log(`\n${passed} assertions passed, ${problems.length} FAILED`);
  process.exit(1);
}
console.log(`All ${passed} static assertions passed`);
