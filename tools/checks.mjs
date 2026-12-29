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
import { PAGES, SITE, RELEASE, RELEASES, WINDOWS_RELEASE, MACOS_RELEASE, ANALYTICS } from './config.mjs';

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
      ? /^(index|access|privacy|download|docs)\.html$/.test(resolved)
      : /^zh\/(index|access|privacy|download|docs)\.html$/.test(resolved);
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
  // V3: internal release-management wording must never become the download page story.
  '安装、升级和卸载流程完成验收后开放',
  '尚未完成干净环境验收',
  '尚未完成完整宿主验收',
  '暂不开放公开 Setup.exe 下载',
  '受限试用',
  'limited trial',
  'Stage 3A',
  'OP-1',
  'KI-06',
  // V3: absolute security promises the implementation cannot make.
  '任何情况下数据都不会离开设备',
  '绝对安全',
  '永远不会上传',
  '不可能泄漏',
  '100% 本地安全',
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
devFiles.push('assets/css/site.css', 'assets/js/site.js', 'assets/js/analytics.js');
for (const f of devFiles) {
  // Product strings (page titles, demo data) may be Chinese in config.mjs / site.js;
  // only comments are held to the English language policy.
  const comments = [...read(f).matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)].map((m) => m[0]).join('\n');
  expect(!/[\u4e00-\u9fff]/.test(comments), `${f}: code comments must be English`);
}

/* ---------------- V3.0 product-site guards -------------
 * Keep the hero limited to the approved copy/buttons, the unified nav, the
 * productised download centre, the rewritten security page and the cleaned-up
 * docs pages from drifting back. */

// 1) Homepage hero copy and buttons (the rest of the home page is guarded above).
const heroZh = (read('zh/index.html').match(/<section class="mk-hero"[\s\S]*?<\/section>/) || [''])[0];
const heroEn = (read('index.html').match(/<section class="mk-hero"[\s\S]*?<\/section>/) || [''])[0];
expect(heroZh.includes('稳改 · 面向 AI 开发的业务变更保护'), 'zh hero: eyebrow copy is missing');
expect(heroZh.includes('Agent 改了代码。') && heroZh.includes('业务真的按预期工作了吗？'), 'zh hero: headline copy is missing');
expect(heroZh.includes('这次改动要实现的业务结果是否达成；原本正常工作的业务行为有没有受到非预期影响。每个结论都对应实际运行证据。'), 'zh hero: body copy is missing');
expect(/href="#capability">了解产品/.test(heroZh), 'zh hero: primary button must jump to #capability');
expect(/class="mk-btn ghost lg" href="download\.html">获取体验版/.test(heroZh), 'zh hero: secondary button must point at the download page');
expect(/href="#capability">Explore the product/.test(heroEn), 'en hero: primary button must jump to #capability');
expect(/class="mk-btn ghost lg" href="download\.html">Get the preview build/.test(heroEn), 'en hero: secondary button must point at the download page');
expect(!/申请内测|Request early access/.test(heroZh + heroEn), 'hero: the old early-access button came back');

// 2) Unified navigation on every page: product / download / docs / privacy + language switch.
for (const pg of PAGES) {
  const html = read(pg.out);
  const header = (html.match(/<header class="mk-nav"[\s\S]*?<\/header>/) || [''])[0];
  expect(header.length > 0, `${pg.out}: header is missing`);
  expect(/href="[^"]*#capability"/.test(header), `${pg.out}: nav is missing the product link`);
  expect(/href="[^"]*download\.html"/.test(header), `${pg.out}: nav is missing the download link`);
  expect(/href="[^"]*docs\.html"/.test(header), `${pg.out}: nav is missing the docs link`);
  expect(/href="[^"]*privacy\.html"/.test(header), `${pg.out}: nav is missing the privacy link`);
  const headerPlain = header.replace(/<a[^>]*hreflang=[^>]*>[\s\S]*?<\/a>/g, '');
  expect(!/href="[^"]*access\.html"/.test(headerPlain), `${pg.out}: nav still links to the access page`);
  expect((header.match(/class="mk-btn/g) || []).length === 1, `${pg.out}: nav must carry only the language switch, no extra CTA button`);
  expect(!/申请内测|Request early access/.test(header), `${pg.out}: nav reintroduced an early-access item`);
  if (pg.navKey) {
    expect((header.match(/aria-current="page"/g) || []).length === 1, `${pg.out}: the current nav item must carry aria-current="page"`);
  } else {
    expect(!/aria-current="page"/.test(header), `${pg.out}: a nav item is marked current on a page outside the nav`);
  }

  // 3) Footer: no source-repo entry, no duplicated relative links.
  const footer = (html.match(/<footer class="mk-foot"[\s\S]*?<\/footer>/) || [''])[0];
  expect(footer.length > 0, `${pg.out}: footer is missing`);
  expect(!footer.includes(`href="${SITE.repo}"`), `${pg.out}: footer still links to the source repository`);
  expect(!/GitHub 源码|Source on GitHub/.test(footer), `${pg.out}: footer still carries the GitHub source label`);
  expect(/href="[^"]*privacy\.html"/.test(footer), `${pg.out}: footer is missing the privacy link`);
  const footerHrefs = [...footer.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).filter((h) => !/^https?:/.test(h));
  expect(new Set(footerHrefs).size === footerHrefs.length, `${pg.out}: footer repeats the same relative link`);
}

// 4) Download centre v0.3.2: platform cards (Windows / macOS / Linux), install
// steps, checksums, signing status and release notes. Every asset URL comes from
// RELEASE in config.mjs. While RELEASE.published is false the v0.3.2 buttons
// must be honest pending controls (no dead links) and the last published stable
// build (v0.3.1) stays linked.
for (const [file, lang] of [['zh/download.html', 'zh'], ['download.html', 'en']]) {
  const html = read(file);
  const zh = lang === 'zh';
  expect(html.includes(`v${RELEASE.version}`), `${file}: version v${RELEASE.version} is missing`);
  expect(html.includes('Windows 10 / 11') && html.includes('x64'), `${file}: Windows 10 / 11 x64 requirement is missing`);
  expect(html.includes('Apple Silicon'), `${file}: Apple Silicon requirement is missing`);
  expect(html.includes('Ubuntu 24.04'), `${file}: Ubuntu 24.04 support boundary is missing`);
  expect(zh ? html.includes('实验版') : html.includes('experimental'), `${file}: macOS must be marked experimental`);
  expect(html.includes(zh ? '选择你的操作系统' : 'Choose your operating system'), `${file}: OS chooser heading is missing`);
  expect(html.includes(zh ? '下载稳改，让代码修改更有把握。' : 'Download Regression Guard. Make every code change verifiable.'),
    `${file}: download hero headline is missing`);

  // Three platform cards + the four content sections.
  for (const os of ['windows', 'macos', 'linux']) {
    expect(html.includes(`data-os="${os}"`), `${file}: platform card for ${os} is missing`);
  }
  for (const id of ['install', 'verify', 'notes', 'cli', 'previous']) {
    expect(html.includes(`id="${id}"`), `${file}: download section #${id} is missing`);
  }
  expect(html.includes('AppImage') && html.includes('DEB'), `${file}: Linux AppImage / DEB entry is missing`);
  expect(/SHA-?256/i.test(html), `${file}: SHA-256 checksum details are missing`);
  expect(html.includes('SHA256SUMS.txt') && html.includes('release-manifest.json'), `${file}: checksum/manifest references are missing`);

  // Honest signing state: unsigned everywhere, macOS not notarized; never a fake badge.
  expect(zh ? html.includes('未签名') : html.includes('unsigned'), `${file}: unsigned state is not stated`);
  expect(zh ? html.includes('未公证') : html.includes('not notarized'), `${file}: macOS notarization state is not stated`);
  expect(!/notarized:true|signed:true/i.test(html), `${file}: page claims a signature/notarization it does not have`);
  expect(!/已签名|signed and notarized/i.test(html), `${file}: page claims the packages are signed`);

  // v0.3.2 buttons: real links only once the Release exists.
  if (!RELEASE.published) {
    expect(!html.includes(`/download/${RELEASE.tag}/`), `${file}: links a v${RELEASE.version} asset while RELEASE.published is false`);
    expect(!html.includes(`/releases/tag/${RELEASE.tag}`), `${file}: links the v${RELEASE.version} tag while it does not exist`);
    expect((html.match(/is-pending/g) || []).length >= 7, `${file}: pending v${RELEASE.version} buttons are missing`);
  } else {
    for (const [key, rel] of Object.entries(RELEASE.platforms)) {
      expect(html.includes(`href="${rel.url}"`), `${file}: configured ${key} release URL is not linked`);
    }
  }
  // The last published stable build stays downloadable while v0.3.2 is pending.
  expect(html.includes(`href="${RELEASES.windows}"`), `${file}: v0.3.1 Windows URL is not linked`);
  expect(html.includes(`href="${RELEASES.macos}"`), `${file}: v0.3.1 macOS URL is not linked`);
  expect(html.includes(`href="${RELEASES.macosCli}"`), `${file}: v0.3.1 CLI/MCP URL is not linked`);

  // OS detection is a hint only: it never triggers a download.
  expect(html.includes('id="dlDetect"'), `${file}: OS detection hint is missing`);
  expect(!/auto-?download/i.test(html), `${file}: page claims an automatic download`);
}

// 5) Security & privacy: the seven sections, honest boundaries, no absolute promises.
const pvZh = read('zh/privacy.html');
const pvEn = read('privacy.html');
for (const needle of ['你的代码与验证证据，留在本地。', '稳改以本地运行和本地数据存储为基础',
  '本地运行，数据由你掌控', '融入现有开发工作流，而不是再增加一个 AI 网站', '常规验证不调用模型',
  '验证数据保存在你指定的本地目录', '没有默认的数据上传', '本地服务的访问保护', '当前版本的能力边界',
  '显式选择加入']) {
  expect(pvZh.includes(needle), `zh/privacy.html: missing required security section copy "${needle}"`);
}
for (const needle of ['Your code and verification evidence stay local.', 'local execution and local data storage',
  'Runs locally, data stays under your control', 'Fits into your existing workflow, not another AI website',
  'No model calls in a normal verification run', 'Verification data is stored in a local directory you choose',
  'No default data upload', 'Access protection for local services', 'What the current version does not include',
  'opt-in per project']) {
  expect(pvEn.includes(needle), `privacy.html: missing required security section copy "${needle}"`);
}

// 6) Docs: internal navigation kept, repeated end-of-article CTA stack removed.
const DOC_PAGES = PAGES.filter((p) => p.key && p.key.startsWith('docs-'));
for (const d of DOC_PAGES) {
  const html = read(d.out);
  expect(html.includes('mk-docshell'), `${d.out}: docs shell (left directory, right content) is missing`);
  expect(html.includes('class="mk-docside"'), `${d.out}: docs sidebar is missing`);
  expect((html.match(/class="mk-docside-nav"/g) || []).length >= 2, `${d.out}: docs sidebar needs the desktop and mobile listings`);
  expect((html.match(/aria-current="page"/g) || []).length === 3, `${d.out}: top-nav + desktop/mobile sidebar must each carry one current entry`);
  expect(/<details class="mk-docmenu"/.test(html), `${d.out}: mobile docs menu is missing`);
  expect(!/mk-docnav|mk-docfoot/.test(html), `${d.out}: old pill nav / footer CTA is back`);
  expect(!/mk-doc-meta/.test(html), `${d.out}: the “更新于 …” meta line is back`);
  if (d.key !== 'docs-index') {
    expect(html.includes('class="mk-docpager"'), `${d.out}: previous/next pager is missing`);
  }
  for (const banned of ['返回产品首页', '下载与版本信息', '下一步：探索业务与确认规则',
    'Back to the homepage', 'Download and version information']) {
    expect(!html.includes(banned), `${d.out}: duplicated end-of-doc CTA reappeared -> "${banned}"`);
  }
}
// Security & privacy must use the same shell and must not repeat a date/brand meta line.
for (const [file, lang] of [['zh/privacy.html', 'zh'], ['privacy.html', 'en']]) {
  const html = read(file);
  expect(html.includes('mk-docshell'), `${file}: privacy page is not on the shared shell layout`);
  expect(html.includes('class="mk-docside"'), `${file}: privacy page has no in-page directory`);
  expect(!/mk-doc-meta/.test(html), `${file}: the date/brand meta line is back`);
}

/* ---------------- growth analytics guards ----------------
 * Third-party analytics stay off until explicitly configured AND the visitor
 * has explicitly allowed them. These assertions keep the emitted pages free
 * of accidental tags, keep PostHog secret keys out of browser code, keep the
 * consent gate intact, and keep the whitelist-only event contract intact. */
expect(ANALYTICS.enabled === false, 'config.mjs: analytics master switch must default to off');
expect(ANALYTICS.cloudflare.enabled === false, 'config.mjs: Cloudflare analytics must default to off');
expect(ANALYTICS.posthog.enabled === false, 'config.mjs: PostHog analytics must default to off');
expect(ANALYTICS.consent && ANALYTICS.consent.default === 'essential_only',
  'config.mjs: visitor consent must default to essential_only');
expect(has('assets/js/analytics.js'), 'missing assets/js/analytics.js');
expect(has('.env.example'), 'missing .env.example (no-secret configuration example)');
const gitignore = read('.gitignore');
expect(/^\.env$/m.test(gitignore), '.gitignore: the local .env file must never be committed');

const analyticsJs = read('assets/js/analytics.js');
for (const event of ['product_intro_clicked', 'download_entry_clicked', 'download_clicked',
  'docs_opened', 'github_opened']) {
  expect(analyticsJs.includes(event), `analytics.js: missing allowed event ${event}`);
}
for (const prop of ['platform', 'version', 'package_type', 'placement', 'page', 'language',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content',
  'last_utm_source', 'last_utm_medium', 'last_utm_campaign']) {
  expect(analyticsJs.includes(prop), `analytics.js: missing allowed property ${prop}`);
}
expect(ANALYTICS.la51 && ANALYTICS.la51.enabled === false,
  'config.mjs: 51LA must default to off until a real site id is configured');
expect(ANALYTICS.baidu && ANALYTICS.baidu.enabled === false,
  'config.mjs: Baidu Analytics must default to off until a real site id is configured');
expect(!/allowOptOut/.test(read('tools/config.mjs')),
  'config.mjs: dead allowOptOut key must stay removed from the config');
expect(/PH_SDK_VERSION = env\('RG_POSTHOG_SDK_VERSION'\) \|\| '\d+\.\d+\.\d+'/.test(read('tools/config.mjs')),
  'config.mjs: the PostHog SDK version must be pinned to an exact semver');

expect(/PH_KEY_RE\s*=\s*\/\^phc_/.test(analyticsJs), 'analytics.js: must reject non-public PostHog keys');
expect(!/phx_/.test(analyticsJs), 'analytics.js: must not reference a PostHog secret key format');
expect(/CF_TOKEN_RE\s*=\s*\/\^\[a-f0-9\]\{32\}/.test(analyticsJs),
  'analytics.js: the Cloudflare beacon must only load for a valid hex Site Token');
expect(analyticsJs.includes('PH_SDK_URL_RE = /^https:\\/\\/cdn\\.jsdelivr\\.net\\/npm\\/posthog-js@\\d+\\.\\d+\\.\\d+\\/dist\\/array\\.js$/'),
  'analytics.js: the PostHog SDK URL must be pinned to a versioned jsDelivr path');
expect(analyticsJs.includes('before_send: sanitizePostHogEvent'),
  'analytics.js: every PostHog event must pass through the before_send rebuild filter');
expect(analyticsJs.includes('property_denylist: PH_DENYLIST'),
  'analytics.js: the SDK property denylist must stay configured');
expect(analyticsJs.includes('advanced_disable_flags: true'),
  'analytics.js: feature-flag /flags/ requests must be disabled');
expect(analyticsJs.includes('opt_out_capturing_by_default: true'),
  'analytics.js: the SDK must start opted out until the visitor allows analytics');
expect(analyticsJs.includes('opt_in_capturing({ captureEventName: false })'),
  'analytics.js: re-allowing analytics must re-enable the SDK without emitting $opt_in');
expect(analyticsJs.includes("PH_CONSENT_KEY = 'rg_analytics_ph_consent'"),
  'analytics.js: the SDK consent mirror key must be the documented one');
expect(analyticsJs.includes('function sanitizePostHogEvent(cr)') && analyticsJs.includes('$process_person_profile'),
  'analytics.js: the before_send filter must rebuild properties from the allowlist');
expect(analyticsJs.includes('disable_session_recording: true'), 'analytics.js: session recording must be off');
expect(analyticsJs.includes('autocapture: false'), 'analytics.js: autocapture must be off');
expect(analyticsJs.includes('capture_pageview: false'), 'analytics.js: automatic pageviews must be off');
expect(analyticsJs.includes('capture_pageleave: false'), 'analytics.js: automatic pageleave must be off');
expect(analyticsJs.includes('person_profiles: \'never\''), 'analytics.js: person profiles must be off');
expect(analyticsJs.includes('persistence: \'memory\''), 'analytics.js: must not persist PostHog cookies');
expect(!/\.identify\s*\(/.test(analyticsJs), 'analytics.js: must never identify a person');
expect(analyticsJs.includes("CONSENT_VALUES = ['essential_only', 'analytics_allowed', 'analytics_denied']"),
  'analytics.js: the three-state visitor consent model is missing');
expect(analyticsJs.includes("CONSENT_KEY = 'rg_analytics_consent'"),
  'analytics.js: missing the visitor consent storage key');
expect(analyticsJs.includes("LEGACY_OPT_OUT_KEY = 'rg_analytics_opt_out'"),
  'analytics.js: the legacy opt-out switch must stay respected');
expect(analyticsJs.includes("ATTR_STORE = 'rg_analytics_utm'"), 'analytics.js: missing attribution storage');
expect(/ATTR_TTL\s*=\s*90 \* 24 \* 60 \* 60 \* 1000/.test(analyticsJs),
  'analytics.js: attribution storage must expire after 90 days');
expect(analyticsJs.includes('ATTR_VERSION = 2'), 'analytics.js: attribution record must use the v2 whole-record shape');
expect(analyticsJs.includes("LA51_SDK_URL = 'https://sdk.51.la/js-sdk-pro.min.js'"),
  'analytics.js: 51LA must use the official V6 SDK URL');
expect(analyticsJs.includes("BAIDU_SDK_PREFIX = 'https://hm.baidu.com/hm.js?'"),
  'analytics.js: Baidu Analytics must use the official hm.js loader');
expect(analyticsJs.includes('function cfConfigured()') && analyticsJs.includes('function laConfigured()')
  && analyticsJs.includes('function bdConfigured()'),
  'analytics.js: each pageview provider must own its own configuration check');
expect(analyticsJs.includes('getProviderStates: providerStates'),
  'analytics.js: the public interface must expose provider lifecycle states');
expect(!/_trackPageview\s*\(/.test(analyticsJs),
  'analytics.js: must not push a manual Baidu pageview (it would double count with auto PV)');
expect(analyticsJs.includes('window.RGAnalytics'), 'analytics.js: missing the public RGAnalytics interface');
expect(analyticsJs.includes('opt_out_capturing'), 'analytics.js: withdrawal must stop an already-initialised SDK');
expect(/getConsent\(\) !== 'analytics_allowed'/.test(analyticsJs),
  'analytics.js: events must be gated on the current consent state at send time');
expect(/window\.localStorage\.removeItem\(ATTR_STORE\)/.test(analyticsJs),
  'analytics.js: withdrawal must delete stored attribution data');
expect(/localStorage\.removeItem\(PH_CONSENT_KEY\)/.test(analyticsJs),
  'analytics.js: withdrawal must delete the SDK consent mirror key');
expect(!/document\.body\.innerText|location\.href/.test(analyticsJs),
  'analytics.js: must not read page text or full URLs with query strings');

const buildJs = read('tools/build.mjs');
expect(/analytics config: cloudflare\.enabled requires a valid/.test(buildJs),
  'build.mjs: an enabled Cloudflare provider with an invalid Site Token must fail the build');
expect(/analytics config: posthog\.projectKey is a secret key/.test(buildJs),
  'build.mjs: a secret-format PostHog key must fail the build');
expect(/analytics config: posthog\.projectKey must be a public/.test(buildJs),
  'build.mjs: a malformed PostHog project key must fail the build');
expect(/analytics config: posthog\.sdkUrl must be the version-pinned URL/.test(buildJs),
  'build.mjs: an unpinned PostHog SDK URL must fail the build');
expect(/analytics config: la51\.enabled requires the public id and ck/.test(buildJs),
  'build.mjs: an enabled 51LA provider with invalid id/ck must fail the build');
expect(/analytics config: la51\.sdkUrl must be the official SDK URL/.test(buildJs),
  'build.mjs: a non-official 51LA SDK URL must fail the build');
expect(/analytics config: baidu\.enabled requires the hex site id/.test(buildJs),
  'build.mjs: an enabled Baidu provider with an invalid site id must fail the build');
expect(/analytics config: consent\.default must be "essential_only"/.test(buildJs),
  'build.mjs: a pre-granted consent default must fail the build');
expect(/the configured value is not echoed/.test(buildJs),
  'build.mjs: config validation errors must never echo the configured value');
expect(!/analyticsHead/.test(buildJs),
  'build.mjs: the Cloudflare beacon must not be injected statically; it is consent-gated at runtime');

for (const pg of PAGES) {
  const html = read(pg.out);
  expect(!html.includes('static.cloudflareinsights.com'), `${pg.out}: Cloudflare beacon emitted without consent gating`);
  expect(!html.includes('static/array.js'), `${pg.out}: PostHog SDK emitted without consent gating`);
  expect(html.includes('assets/js/analytics.js'), `${pg.out}: analytics module is not linked`);
  expect(html.includes('RG_ANALYTICS_CONFIG'), `${pg.out}: runtime analytics config is missing`);
}
const RELEASE_EVENT_KEYS = {
  windows: ['windows', 'installer'],
  macos: ['macos', 'dmg'],
  linuxAppImage: ['linux', 'appimage'],
  linuxDeb: ['linux', 'deb'],
  cliWindows: ['windows', 'cli_mcp'],
  cliMacos: ['macos', 'cli_mcp'],
  cliLinux: ['linux', 'cli_mcp'],
};
for (const file of ['download.html', 'zh/download.html']) {
  const html = read(file);
  const attrs = [...html.matchAll(/data-rg-event="([^"]+)"\s+data-rg-platform="([^"]+)"\s+data-rg-package-type="([^"]+)"\s+data-rg-version="([^"]+)"/g)];
  const expected = [
    `download_clicked:macos:cli_mcp:${MACOS_RELEASE.version}`,
    `download_clicked:macos:dmg:${MACOS_RELEASE.version}`,
    `download_clicked:windows:installer:${WINDOWS_RELEASE.version}`,
  ];
  if (RELEASE.published) {
    for (const [key, [platform, type]] of Object.entries(RELEASE_EVENT_KEYS)) {
      expected.push(`download_clicked:${platform}:${type}:${RELEASE.version}`);
    }
  }
  expect(attrs.length === expected.length, `${file}: expected ${expected.length} download event attribute sets, got ${attrs.length}`);
  const combos = attrs.map((m) => `${m[1]}:${m[2]}:${m[3]}:${m[4]}`).sort();
  expect(combos.join('|') === expected.sort().join('|'), `${file}: download event attributes do not match the platform/package contract`);
}
for (const [file, en] of [['privacy.html', true], ['zh/privacy.html', false]]) {
  const html = read(file);
  const section = (html.match(/<h2 id="telemetry">[\s\S]*?(?=<h2 id="scope">)/) || [''])[0];
  expect(section.length > 0, `${file}: missing #telemetry section`);
  const needles = en
    ? ['Cloudflare Web Analytics', 'PostHog Cloud', 'GitHub Releases', 'Session Replay',
      'essential only', 'analytics_allowed', 'analytics_denied', 'rg_analytics_consent',
      'rg_analytics_utm', '90 days', 'data-rg-consent', 'Cross-border', 'retention',
      'Error diagnosis', 'product analysis', 'this page is updated before',
      '51LA', 'Baidu Analytics', 'rg_analytics_ph_consent', '1.467.12',
      'distinct_id', 'versioned URL', 'whole record', 'no client-side stop call',
      'Third-party pageview SDKs', 'query string', 'Hm_lvt_', '__vtins__', 'sets no cookies']
    : ['Cloudflare Web Analytics', 'PostHog Cloud', 'GitHub Releases', 'Session Replay',
      '仅必要', 'analytics_allowed', 'analytics_denied', 'rg_analytics_consent',
      'rg_analytics_utm', '90 天', 'data-rg-consent', '跨境传输', '保留期限',
      '错误诊断', '产品分析', '本页会在对应功能上线之前先行更新',
      '51LA', '百度统计', 'rg_analytics_ph_consent', '1.467.12',
      'distinct_id', '带版本号', '整条记录', '未提供客户端停止调用',
      '第三方页面访问 SDK', '查询参数', 'Hm_lvt_', '__vtins__', '不使用 Cookie'];
  for (const needle of needles) {
    expect(section.includes(needle), `${file}: #telemetry section is missing "${needle}"`);
  }
  expect(!/no analytics scripts|没有统计脚本/.test(html), `${file}: stale "no analytics scripts" claim`);
  // The two language versions must expose the same consent contract.
  expect(html.includes('data-rg-consent-option="analytics_allowed"'), `${file}: consent control missing the allow option`);
  expect(html.includes('data-rg-consent-option="essential_only"'), `${file}: consent control missing the essential-only option`);
  expect(html.includes('data-rg-consent-option="analytics_denied"'), `${file}: consent control missing the refuse option`);
}

/* The pageview SDKs are vendor scripts: once allowed they send the page address (with its query
 * string) and write first-party cookies. The privacy text and the event dictionary must say so,
 * and must not slide back to an absolute "no cookies / full URLs are never recorded" claim. */
const privacyClaims = [
  ['privacy.html', [/no accounts, no cookies/i, /full URLs and unknown query parameters are never recorded/i,
    /\(Cloudflare Web Analytics and PostHog\)\./]],
  ['zh/privacy.html', [/没有账号、没有 Cookie/, /完整 URL 与未知查询参数不会被记录/,
    /已允许官网统计（Cloudflare Web Analytics 与 PostHog）/]],
];
for (const [file, banned] of privacyClaims) {
  const html = read(file);
  for (const re of banned) expect(!re.test(html), `${file}: absolute claim came back -> ${re}`);
}
const eventsDoc = read('docs/ANALYTICS-EVENTS.md');
expect(eventsDoc.includes('### 5.1'), 'docs/ANALYTICS-EVENTS.md: missing the third-party SDK disclosure section');
for (const needle of ['Hm_lvt_', 'Hm_lpvt_', 'HMACCOUNT', '__vtins__', 'collect-v6.51.la', '查询参数']) {
  expect(eventsDoc.includes(needle), `docs/ANALYTICS-EVENTS.md: third-party SDK disclosure is missing "${needle}"`);
}

/* ---------------- report ---------------- */
if (problems.length) {
  for (const p of problems) console.log('  ✗ ' + p);
  console.log(`\n${passed} assertions passed, ${problems.length} FAILED`);
  process.exit(1);
}
console.log(`All ${passed} static assertions passed`);
