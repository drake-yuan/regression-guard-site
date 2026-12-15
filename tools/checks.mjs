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
  // Local Workspace / product-stage round: statements the current code cannot back.
  'works with every coding agent',
  'supports every coding agent',
  '支持所有 Coding Agent',
  '支持所有 Agent',
  'works with any website',
  '适用于任何网站',
  'guarantees no regression',
  'guaranteed no regressions',
  '保证零回归',
  'never breaks existing behavior',
  'Windows installer is verified',
  '安装包已验收',
  'fully validated with real users',
  '已完成真实用户验收',
  'workspace prototype',
  '工作区原型',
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
expect(read('zh/index.html').includes('设计稿示意'), 'zh/index.html: workspace visuals must be labeled as design storyboards');
expect(/ILLUSTRATIVE EXAMPLE/.test(read('index.html')), 'index.html: the walkthrough output must be labeled ILLUSTRATIVE EXAMPLE');
expect(/示例输出/.test(read('zh/index.html')), 'zh/index.html: the walkthrough output must be labeled as sample output');

/* ---------------- V2 product-story guards ----------------
 * The V2 rewrite aligns the site with the Step 7 product brief. These assertions
 * keep the new information architecture, the four-act storyboard, the maturity
 * boundary and the removed commercial over-promises from drifting apart. */
const enHome = read('index.html');
const zhHome = read('zh/index.html');

// Brand display: English brand everywhere; Chinese pages use the new brand
// (Chinese display = WenGai / Regression Guard); the retired old brand must be
// gone from every page in both languages. Brand strings are kept in data only,
// never in comments, because comments are held to the English-language policy.
const ZH_BRAND = '\u7a33\u6539\uff08Regression Guard\uff09';
const OLD_BRAND = '\u786e\u4fe1';
const zhOutputs = PAGES.filter((p) => p.lang === 'zh').map((p) => p.out);
for (const page of allPages) {
  const html = read(page);
  expect(html.includes('Regression Guard'), `${page}: English brand "Regression Guard" is missing`);
  expect(!html.includes(OLD_BRAND), `${page}: retired Chinese brand must not appear in any page`);
}
for (const page of zhOutputs) {
  expect(read(page).includes(ZH_BRAND),
    `${page}: Chinese brand display must be the new brand + Regression Guard`);
}

// The Local Workspace ships, so the home page must show ITS screenshots, and
// must say both things at once: the interface is real, the records are sample
// data. A prototype image standing in for the shipped UI is a regression.
const WORKSPACE_SHOTS = ['workspace-overview', 'workspace-records'];
const SHOT_SUFFIX = { en: '-en', zh: '' };
for (const [html, lang] of [[enHome, 'en'], [zhHome, 'zh']]) {
  for (const shot of WORKSPACE_SHOTS) {
    const file = `assets/img/${shot}${SHOT_SUFFIX[lang]}.png`;
    expect(html.includes(file), `${lang} home: workspace visual ${file} is missing`);
    // Each language shows the workspace in its own UI language.
    expect(!html.includes(`assets/img/${shot}${SHOT_SUFFIX[lang === 'en' ? 'zh' : 'en']}.png`),
      `${lang} home: workspace-${shot} uses the other language's UI visual`);
  }
  // Both languages share ONE visual asset set, and it is never sold as a
  // runtime screenshot.
  expect((html.match(/workspace-img[^>]*loading="lazy"/g) || []).length >= 1,
    `${lang} home: workspace visuals below the fold should be lazy-loaded`);
  expect(/DESIGN STORYBOARD|设计稿示意|design storyboard/i.test(html),
    `${lang} home: workspace visuals must be labeled as design storyboards`);
  expect(/ILLUSTRATIVE|示例数据/.test(html), `${lang} home: workspace visuals must be labeled sample data`);
  expect(!/REAL INTERFACE|REAL UI|真实界面/i.test(html),
    `${lang} home: visuals must not be presented as runtime screenshots`);
  expect(!/workspace\.png/.test(html), `${lang} home: the retired prototype image workspace.png reappeared`);
  expect(/rg console/.test(html), `${lang} home: the workspace section must name the command that opens it`);
}

// Version-gated identity: brand, the two-stage lifecycle and the maturity boundary.
const REQUIRED_COPY = [
  [enHome, 'en', ['product concept', 'Four steps', 'Stage A', 'First-time business discovery',
    'Stage B', 'Ongoing change verification', 'Five steps', 'Two stages',
    'APPROVE', 'EDIT', 'REJECT', 'NEED MORE EVIDENCE', 'CheckAsset', 'Beachhead not yet locked',
    'Capture the change', 'Understand target and protected behavior',
    'Analyze impact and select checks', 'Execute and collect evidence',
    'Produce a trusted verdict', 'PASS / FAIL / UNKNOWN',
    'Available now', 'In validation', 'Planned', 'BLOCKED', 'Local Workspace',
    'designed to sit inside coding-agent workflows']],
  [zhHome, 'zh', ['产品概念', '首次业务发现', '稳改（Regression Guard）', '阶段 A', '阶段 B',
    '五步验证', '每次变更验证', '四步', '持续回归保护', '三项核心能力',
    '设计合作伙伴', '批准', '修改', '否决', '需要更多证据', '首发市场尚未定案',
    '捕获变更上下文', '理解目标与保护预期', '分析影响并选定检查', '执行并采集证据',
    '给出可信判定', 'PASS / FAIL / UNKNOWN', '形成可复用资产',
    '当前已有', '正在验证', '规划中', '本地工作区']],
];
for (const [html, lang, needles] of REQUIRED_COPY) {
  for (const needle of needles) {
    expect(html.includes(needle), `${lang} home: missing required V2 copy "${needle}"`);
  }
}

// All ten IA anchors must exist so navigation and footer links stay valid.
for (const id of ['top', 'problem', 'capability', 'how', 'verify', 'lifecycle', 'workspace', 'demo', 'loop', 'assets', 'verdict', 'stage', 'security', 'audience', 'pilots', 'faq']) {
  expect(enHome.includes(`id="${id}"`), `index.html: V2 section anchor #${id} is missing`);
  expect(zhHome.includes(`id="${id}"`), `zh/index.html: V2 section anchor #${id} is missing`);
}

// Four acts in both languages.
// Two flows per home: four steps in stage A, five steps in stage B (nine total).
for (const [html, lang] of [[enHome, 'en'], [zhHome, 'zh']]) {
  const steps = html.match(/class="mk-flow-step"/g) || [];
  expect(steps.length === 9, `${lang} home: expected 4 discovery + 5 verification steps, got ${steps.length}`);
  expect((html.match(/class="mk-flow four"/g) || []).length === 1, `${lang} home: stage A must use the four-column layout`);
  expect((html.match(/class="mk-flow"/g) || []).length === 1, `${lang} home: stage B must use the five-step flow`);
}

// Commercial honesty: no purchasable price tiers or prices may return to the homepage.
for (const [html, lang] of [[enHome, 'en'], [zhHome, 'zh']]) {
  expect(!/\$\s?(0|19|59)\b/.test(html), `${lang} home: a price tier reappeared on the homepage`);
  expect(!/\b(Pro|Team)\b[\s\S]{0,120}\/ month/.test(html), `${lang} home: a monthly plan reappeared on the homepage`);
  expect(!/href="#pricing"/.test(html), `${lang} home: the old #pricing section anchor reappeared`);
}

// Product stage on the home page: shipped / in validation / planned are three
// separate columns, and the shipped column may not contain acceptance claims.
for (const [html, lang] of [[enHome, 'en'], [zhHome, 'zh']]) {
  const shipped = html.indexOf(lang === 'en' ? 'Available now' : '当前已有');
  const validating = html.indexOf(lang === 'en' ? 'In validation' : '正在验证');
  const planned = html.indexOf(lang === 'en' ? '>Planned<' : '>规划中<');
  expect(shipped > -1 && validating > shipped && planned > validating,
    `${lang} home: product stage columns must appear once, in order shipped → in validation → planned`);
}

// Capability maturity: plan-only items must stay out of the shipped column.
const accessEn = read('access.html');
const accessZh = read('zh/access.html');
expect(accessEn.includes('Built, acceptance pending'), 'access.html: maturity split "Built, acceptance pending" is missing');
expect(accessEn.includes('Available now'), 'access.html: shipped column is missing');
expect(accessZh.includes('已实现，待验收'), 'zh/access.html: maturity split is missing');
expect(accessZh.includes('当前已有'), 'zh/access.html: shipped column is missing');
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
for (const img of ['assets/img/og.png', 'assets/img/apple-touch-icon.png',
  'assets/img/brand-mark.png', 'assets/img/favicon.ico',
  'assets/img/workspace-overview.png', 'assets/img/workspace-overview-en.png',
  'assets/img/workspace-records.png', 'assets/img/workspace-records-en.png']) {
  expect(has(img) && statSync(join(ROOT, img)).size > 0, `missing or empty brand asset ${img}`);
}

// Single source of truth: the header/footer logo must reference the SAME file
// as the favicon, so the tab icon and the on-page R can never drift apart.
for (const p of PAGES.map((x) => x.out)) {
  const html = read(p);
  const logoTag = html.match(/<img class="logo"[^>]*>/);
  expect(logoTag && /brand-mark\.png/.test(logoTag[0]),
    `${p}: brand logo must be an <img> referencing assets/img/brand-mark.png`);
  expect(html.includes('assets/img/favicon.ico'),
    `${p}: favicon must reference assets/img/favicon.ico (the workspace favicon)`);
  expect(!/favicon\.svg/.test(html),
    `${p}: retired favicon.svg tile found; the brand mark is the single logo source`);
  expect(!/<span class="logo"/.test(html),
    `${p}: stale text-based CSS logo found; it must use the shared brand mark`);
}
// Brand consistency: favicon.ico and brand-mark.png ship as one pair from the
// v7.0 design package, and the manifest must point at the same pair.
const manifest = read('site.webmanifest');
expect(manifest.includes('assets/img/favicon.ico') && manifest.includes('assets/img/apple-touch-icon.png'),
  'site.webmanifest: icons must reference favicon.ico and apple-touch-icon.png');
expect(!manifest.includes('favicon.svg'), 'site.webmanifest: retired favicon.svg tile found');
// The per-page footer no longer carries a standalone disclaimer sentence; the
// honesty labels live on the visuals themselves.
for (const page of allPages) {
  expect(!html_footer_note(page), `${page}: the retired footer disclaimer reappeared`);
}
function html_footer_note(rel) {
  return /ft_note/.test(read(rel));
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
