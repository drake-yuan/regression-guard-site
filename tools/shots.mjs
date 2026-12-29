#!/usr/bin/env node
/**
 * Browser QA: screenshots, viewport checks and interaction assertions.
 * Playwright is a development tool only, never a site runtime dependency.
 *
 *   npm i -D playwright && npx playwright install chromium
 *   npm run serve                      # in another terminal
 *   npm run shots
 *
 * PLAYWRIGHT_PATH points at an existing install when this repository has no
 * node_modules. BASE overrides the preview origin (e.g. the live Pages URL).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RELEASE } from './config.mjs';

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    const alt = process.env.PLAYWRIGHT_PATH;
    if (!alt) throw new Error('playwright not found: run npm i -D playwright, or set PLAYWRIGHT_PATH');
    return await import(pathToFileURL(alt).href);
  }
}
const mod = await loadPlaywright();
const chromium = (mod.chromium ? mod : mod.default).chromium;

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = join(ROOT, 'shots');
mkdirSync(SHOTS, { recursive: true });

const PAGES = [
  ['/', 'en'],
  ['/zh/', 'zh'],
  ['/download.html', 'en-download'],
  ['/zh/download.html', 'zh-download'],
  ['/docs.html', 'en-docs'],
  ['/zh/docs.html', 'zh-docs'],
  ['/docs/quickstart.html', 'en-docs-quickstart'],
  ['/zh/docs/quickstart.html', 'zh-docs-quickstart'],
  ['/docs/connect-project.html', 'en-docs-connect'],
  ['/zh/docs/connect-project.html', 'zh-docs-connect'],
  ['/docs/baseline.html', 'en-docs-baseline'],
  ['/zh/docs/baseline.html', 'zh-docs-baseline'],
  ['/docs/verify.html', 'en-docs-verify'],
  ['/zh/docs/verify.html', 'zh-docs-verify'],
  ['/access.html', 'en-access'],
  ['/zh/access.html', 'zh-access'],
  ['/privacy.html', 'en-privacy'],
  ['/zh/privacy.html', 'zh-privacy'],
  ['/404.html', '404'],
];
const WIDTHS = [1440, 1080, 1024, 820, 768, 390, 320];

/** Wait on real conditions (fonts + CSS animations) instead of a fixed sleep. */
async function settle(page) {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const anims = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
    if (anims.length) {
      await Promise.race([
        Promise.all(anims.map((a) => a.finished.catch(() => {}))),
        new Promise((r) => setTimeout(r, 1200)),
      ]);
    }
  });
}

/**
 * A lazy-loaded image below the fold is legitimately `complete === false`.
 * Scroll each image into view and wait for the real network load instead of
 * treating "not loaded yet" as "broken".
 */
async function verifyImages(page, note) {
  const count = await page.evaluate(() => document.images.length);
  for (let idx = 0; idx < count; idx++) {
    const src = await page.evaluate((i) => {
      const img = document.images[i];
      if (!img) return '';
      img.scrollIntoView({ block: 'center' });
      return img.currentSrc || img.src;
    }, idx);
    try {
      await page.waitForFunction(
        (i) => { const img = document.images[i]; return img && img.complete && img.naturalWidth > 0; },
        idx, { timeout: 4000 },
      );
    } catch {
      // A timeout is not proof of a broken image; confirm the final state.
      const loaded = await page.evaluate((i) => {
        const img = document.images[i];
        return !!img && img.complete && img.naturalWidth > 0;
      }, idx);
      if (!loaded) note(`image never finished loading: ${src}`);
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function blockButtonContainment(page, label, out) {
  // Full-width buttons must stay inside their parent box. A content-box
  // width:100% plus horizontal padding once pushed CTAs past the card border.
  const offenders = await page.evaluate(() => [...document.querySelectorAll('.mk-btn.block')]
    .map((btn) => {
      const parent = btn.parentElement;
      if (!parent) return null;
      const b = btn.getBoundingClientRect();
      const p = parent.getBoundingClientRect();
      return { text: btn.textContent.trim().slice(0, 32), right: Math.round(b.right - p.right), left: Math.round(p.left - b.left) };
    })
    .filter((r) => r && (r.right > 1 || r.left > 1)));
  offenders.forEach((o) => out.push(
    `${label}: .mk-btn.block "${o.text}" overhangs its container by ${o.right}px right / ${o.left}px left`,
  ));
}

async function flowImageSpacing(page, label, out) {
  // Regression: a flow strip once sat flush against the concept panel below it
  // (~10px), reading as cramped. With the two-stage story there are two flows,
  // each followed by its own visual: stage A -> review package, stage B -> the
  // workspace prototype. Check the gap WITHIN each stage, never across stages.
  const gaps = await page.evaluate(() => {
    const result = [];
    for (const [section, visual] of [['#how', '.mk-shotbar'], ['#verify', '.mk-workspace-img']]) {
      const root = document.querySelector(section);
      if (!root) continue;
      const last = [...root.querySelectorAll('.mk-flow-step small')].pop();
      const img = root.querySelector(visual);
      if (!last || !img) continue;
      result.push([section, Math.round(img.getBoundingClientRect().top - last.getBoundingClientRect().bottom)]);
    }
    return result;
  });
  for (const [section, gap] of gaps) {
    if (gap < 32) out.push(`${label}: ${section} flow-to-visual gap is only ${gap}px (expected >= 32px)`);
  }
}

async function v2ProductStory(page, label, out) {
  // The two-stage story must render four discovery steps and five verification
  // steps, three capabilities and three product-stage columns, the lifecycle
  // bridge, real workspace screenshots, and the early-access CTA; no purchasable
  // price tier may appear.
  // The workspace shots are lazy-loaded, so scroll them in and wait for the
  // real network load before judging "did the screenshots appear".
  await page.evaluate(() => {
    document.querySelectorAll('#workspace img').forEach((img) => img.scrollIntoView({ block: 'center' }));
  });
  await page.waitForFunction(() => [...document.querySelectorAll('#workspace img')]
    .every((img) => img.complete && img.naturalWidth > 0), { timeout: 8000 }).catch(() => {});
  await page.evaluate(() => window.scrollTo(0, 0));

  const state = await page.evaluate(() => ({
    discovery: document.querySelectorAll('#how .mk-flow-step').length,
    verification: document.querySelectorAll('#verify .mk-flow-step').length,
    lifecycle: !!document.querySelector('#lifecycle .mk-lifecycle'),
    capabilities: (document.querySelector('#capability .mk-grid') || {}).children?.length || 0,
    stageColumns: document.querySelectorAll('#stage .mk-grid .mk-card').length,
    workspaceShots: document.querySelectorAll('#workspace img.mk-workspace-img').length,
    shotsLoaded: [...document.querySelectorAll('#workspace img.mk-workspace-img')]
      .filter((img) => img.complete && img.naturalWidth > 0).length,
    pilotCta: !!document.querySelector('#pilots a.mk-btn[href="access.html"]'),
    priceTiers: (document.body.innerText.match(/\$\s?(?:0|19|59)\b/g) || []).length,
    storyGap: (() => {
      const root = document.querySelector('#how');
      const last = root && [...root.querySelectorAll('.mk-flow-step small')].pop();
      const shot = root && root.querySelector('.mk-shotbar');
      return last && shot ? Math.round(shot.getBoundingClientRect().top - last.getBoundingClientRect().bottom) : null;
    })(),
  }));
  if (state.discovery !== 4) out.push(`${label}: expected 4 discovery steps in #how, found ${state.discovery}`);
  if (state.verification !== 5) out.push(`${label}: expected 5 verification steps in #verify, found ${state.verification}`);
  if (!state.lifecycle) out.push(`${label}: two-stage lifecycle bridge is missing`);
  if (state.capabilities !== 3) out.push(`${label}: expected 3 capability cards, found ${state.capabilities}`);
  if (state.stageColumns !== 3) out.push(`${label}: expected 3 product-stage columns, found ${state.stageColumns}`);
  if (state.workspaceShots !== 2) out.push(`${label}: expected 2 workspace visuals, found ${state.workspaceShots}`);
  if (state.shotsLoaded !== state.workspaceShots) {
    out.push(`${label}: ${state.workspaceShots - state.shotsLoaded} workspace visual(s) did not load`);
  }
  if (!state.pilotCta) out.push(`${label}: early-pilot CTA is missing from #pilots`);
  if (state.priceTiers) out.push(`${label}: ${state.priceTiers} price tier(s) visible on the homepage`);
  if (state.storyGap !== null && state.storyGap < 32) {
    out.push(`${label}: storyboard-to-concept gap is only ${state.storyGap}px (expected >= 32px)`);
  }
}

async function languageRouting(page, label, out, lang) {
  // Regression: ZH navigation once resolved against the repository root, so
  // clicking a nav item opened the EN page. The unified nav now opens the
  // privacy page of the same language, and the #pilots CTA must stay in it too.
  const zh = lang === 'zh';
  const nav = page.locator('.mk-links a[href*="privacy.html"]').first();
  if (await nav.count() !== 1) {
    out.push(`${label}: language nav link for privacy is missing`);
    return;
  }
  await Promise.all([
    page.waitForURL(/privacy\.html$/, { timeout: 10000 }).catch(() => {}),
    nav.click(),
  ]);
  await page.waitForLoadState('domcontentloaded');
  const anchor = await page.evaluate(() => ({
    lang: document.documentElement?.lang || '',
    path: location.pathname,
    heading: (document.querySelector('main h1') || {}).textContent?.trim() || '',
  }));
  if (anchor.lang !== (zh ? 'zh-CN' : 'en')) {
    out.push(`${label}: clicking the ${lang} privacy nav link landed on lang=${anchor.lang}`);
  }
  const rightPrivacy = zh ? /\/zh\/privacy\.html$/.test(anchor.path) : /\/privacy\.html$/.test(anchor.path) && !anchor.path.includes('/zh/');
  if (!rightPrivacy) out.push(`${label}: privacy nav link landed on ${anchor.path}`);
  const headingIsRightLang = zh ? /[\u4e00-\u9fff]/.test(anchor.heading) : !/[\u4e00-\u9fff]/.test(anchor.heading);
  if (!headingIsRightLang) out.push(`${label}: privacy heading language mismatch: "${anchor.heading}"`);

  await page.goto(BASE + (zh ? '/zh/' : '/'), { waitUntil: 'load' });
  // Match by section, not by href: a stale build may point this CTA at the
  // EN page, which is exactly what this check must report rather than miss.
  // (The first href="access.html" in the DOM is the hidden mobile-menu CTA of a stale build.)
  const ctaLink = page.locator('#pilots a.mk-btn[href="access.html"]').first();
  if (await ctaLink.count() !== 1) {
    out.push(`${label}: no early-pilot CTA found in the #pilots section`);
    return;
  }
  await Promise.all([
    page.waitForURL(/\/access\.html$/, { timeout: 10000 }).catch(() => {}),
    ctaLink.click(),
  ]);
  await page.waitForLoadState('domcontentloaded');
  const cta = await page.evaluate(() => ({
    lang: document.documentElement?.lang || '',
    path: location.pathname,
    h1: document.querySelector('h1')?.textContent.trim() || '',
  }));
  const rightCta = zh
    ? /\/zh\/access\.html$/.test(cta.path)
    : /\/access\.html$/.test(cta.path) && !cta.path.includes('/zh/');
  if (!rightCta) out.push(`${label}: access CTA landed on ${cta.path}, expected the ${lang} access page`);
  if (cta.lang !== (zh ? 'zh-CN' : 'en')) out.push(`${label}: access CTA landed on lang=${cta.lang}`);
  if (zh && !/[\u4e00-\u9fff]/.test(cta.h1)) out.push(`${label}: access page heading is not Chinese: "${cta.h1}"`);
}

async function siteChrome(page, label, out, lang) {
  // Unified nav: four items plus the language switch, no extra CTA, the current
  // page marked, footer without the source-repository entry. Hero buttons must
  // really work: primary jumps to #capability, secondary opens the download page.
  const zh = lang === 'zh';
  const note = (msg) => out.push(`${label}: ${msg}`);
  await page.goto(BASE + (zh ? '/zh/' : '/'), { waitUntil: 'load' });

  const chrome = await page.evaluate(() => {
    const nav = document.querySelector('.mk-links');
    const items = nav ? [...nav.querySelectorAll('a:not(.mk-menu-lang)')].map((a) => a.getAttribute('href') || '') : [];
    const footer = document.querySelector('footer.mk-foot');
    const footerLinks = footer ? [...footer.querySelectorAll('a')].map((a) => a.getAttribute('href') || '') : [];
    const cta = document.querySelector('.mk-hero .mk-cta');
    const primary = cta ? cta.querySelector('a.primary') : null;
    const secondary = cta ? cta.querySelector('a.ghost') : null;
    return {
      items,
      current: nav ? !!nav.querySelector('a[aria-current="page"]') : false,
      extraCta: !!document.querySelector('.mk-nav-act a.mk-btn.primary'),
      footerSource: footerLinks.some((h) => /github\.com\/drake-yuan\/regression-guard-site\/?$/.test(h)),
      heroPrimary: primary ? primary.getAttribute('href') || '' : '',
      heroSecondary: secondary ? secondary.getAttribute('href') || '' : '',
    };
  });
  if (chrome.items.length !== 4) note(`nav should have 4 items, found ${chrome.items.length}`);
  if (!chrome.items.some((h) => h.includes('download'))) note('nav has no download link');
  if (!chrome.items.some((h) => /docs\.html$/.test(h))) note('nav has no docs link');
  if (!chrome.items.some((h) => /privacy\.html$/.test(h))) note('nav has no privacy link');
  if (!chrome.items.some((h) => h.includes('#capability'))) note('nav has no product link');
  if (!chrome.current) note('no nav item carries aria-current="page" on the product page');
  if (chrome.extraCta) note('an extra download/access CTA button is back in the nav');
  if (chrome.footerSource) note('footer still links to the source repository');
  if (chrome.heroPrimary !== '#capability') note(`hero primary button points at ${chrome.heroPrimary}, expected #capability`);
  if (!/download\.html$/.test(chrome.heroSecondary)) note(`hero secondary button points at ${chrome.heroSecondary}, expected the download page`);

  // Secondary hero button must actually open the download page in this language.
  const heroSecondary = page.locator('.mk-hero .mk-cta a.ghost').first();
  if (await heroSecondary.count() === 1) {
    await Promise.all([
      page.waitForURL(/\/download\.html$/, { timeout: 10000 }).catch(() => {}),
      heroSecondary.click(),
    ]);
    await page.waitForLoadState('domcontentloaded');
    const dest = await page.evaluate(() => ({ lang: document.documentElement?.lang || '', path: location.pathname }));
    const ok = zh
      ? /\/zh\/download\.html$/.test(dest.path) && dest.lang === 'zh-CN'
      : /\/download\.html$/.test(dest.path) && !dest.path.includes('/zh/') && dest.lang === 'en';
    if (!ok) note(`hero secondary button landed on ${dest.path} (lang=${dest.lang})`);
  }
  await page.goto(BASE + (zh ? '/zh/' : '/'), { waitUntil: 'load' });
}

async function downloadChecks(page, label, out, zh) {
  const note = (msg) => out.push(`${label}: ${msg}`);
  const info = await page.evaluate(() => {
    const win = document.querySelector('#windows');
    const mac = document.querySelector('#macos');
    const lin = document.querySelector('#linux');
    const cli = document.querySelector('#cli');
    const cardText = (el) => (el ? el.innerText : '');
    const nav = document.querySelector('header.mk-nav');
    const eye = document.querySelector('.mk-dl2 .mk-eyebrow');
    const h1 = document.querySelector('main h1');
    const wrap = document.querySelector('main .mk-wrap');
    const cs = wrap ? getComputedStyle(wrap) : null;
    return {
      win: cardText(win),
      mac: cardText(mac),
      lin: cardText(lin),
      cli: cardText(cli),
      h1: h1 ? h1.textContent.trim() : '',
      topGap: nav && eye ? Math.round(eye.getBoundingClientRect().top - nav.getBoundingClientRect().bottom) : -1,
      wrapLeft: wrap ? Math.round(wrap.getBoundingClientRect().left + parseFloat(cs.paddingLeft)) : -1,
      h1Left: h1 ? Math.round(h1.getBoundingClientRect().left) : -1,
      pkgLinks: [...document.querySelectorAll('a[href]')]
        .map((a) => a.getAttribute('href') || '')
        .filter((h) => /\.(exe|zip|msi|dmg|pkg|AppImage|deb|tar\.gz)(\?|#|$)/i.test(h)),
      pendingCount: document.querySelectorAll('.mk-btn.is-pending').length,
      detect: document.querySelectorAll('.mk-dl2-current').length === 3,
      sections: ['install', 'verify', 'notes', 'cli', 'previous'].filter((id) => document.getElementById(id)).length,
      pageText: (document.querySelector('main') || document.body).innerText,
      navCurrent: (() => {
        const a = document.querySelector('.mk-links a[aria-current="page"]');
        return a ? a.getAttribute('href') || '' : '';
      })(),
    };
  });
  if (info.topGap < 30 || info.topGap > 46) note(`download header sits ${info.topGap}px below the nav`);
  if (info.wrapLeft !== info.h1Left) note(`download content left ${info.h1Left} != homepage column left ${info.wrapLeft}`);
  if (!info.pageText.includes(`v${RELEASE.version}`)) note(`page is missing v${RELEASE.version}`);
  if (!info.win.includes('Windows 10 / 11')) note('Windows card is missing the Windows 10 / 11 requirement');
  if (!/Experimental|实验/i.test(info.mac)) note('macOS card is not marked Experimental');
  if (!info.mac.includes('Apple Silicon')) note('macOS card is missing the Apple Silicon requirement');
  if (!info.lin.includes('Ubuntu 24.04')) note('Linux card is missing the Ubuntu 24.04 boundary');
  if (!info.lin.includes('AppImage') || !info.lin.includes('DEB')) note('Linux card is missing AppImage / DEB');
  if (!/CLI/.test(info.cli)) note('CLI / MCP section is missing');
  if (info.sections !== 5) note(`download page is missing sections (${info.sections}/5 present)`);
  if (!info.detect) note('quiet current-OS labels are missing');
  if (/已为你匹配|Looks like you are on/i.test(info.pageText)) note('detected-OS banner must not be shown');
  if (!/SHA-?256/i.test(info.pageText)) note('checksum section is missing from the page');
  if (!/未签名|unsigned/i.test(info.pageText)) note('unsigned state is not stated on the page');
  const futureHit = info.pageText.match(/coming soon|publishing soon|即将推出|即将开放/i);
  if (futureHit) note(`released download page must not promise a future launch (matched "${futureHit[0]}" in "${info.pageText.slice(Math.max(0, futureHit.index - 40), futureHit.index + 40).replace(/\n/g, ' ')}")`);
  if (!RELEASE.published) {
    const v032Links = info.pkgLinks.filter((h) => h.includes(RELEASE.tag));
    if (v032Links.length) note(`page links v${RELEASE.version} assets while RELEASE.published is false: ${v032Links.join(', ')}`);
    if (info.pendingCount !== 7) note(`expected 7 pending v${RELEASE.version} buttons, found ${info.pendingCount}`);
  } else {
    if (info.pendingCount !== 0) note(`released page still has ${info.pendingCount} pending buttons`);
    for (const [key, rel] of Object.entries(RELEASE.platforms)) {
      if (!info.pkgLinks.includes(rel.url)) note(`released page is missing the ${key} download URL`);
    }
  }
  if (!/download\.html$/.test(info.navCurrent)) note('download page does not mark the download nav item as current');
}

/*
 * The docs pages (and the security page) share a two-pane shell: a left
 * directory and a right content column. They must start on the same left edge
 * and the same top offset as a homepage section anchor (#capability), never a
 * narrow centered column with empty bands on the left and above.
 */
async function docsChecks(page, label, out, isIndex) {
  const note = (msg) => out.push(`${label}: ${msg}`);
  const info = await page.evaluate(() => {
    const wrap = document.querySelector('main .mk-wrap');
    const side = document.querySelector('.mk-docside');
    const sideNav = side ? side.querySelector('.mk-docside-nav') : null;
    const menu = document.querySelector('.mk-docmenu');
    const nav = document.querySelector('header.mk-nav');
    const h1 = document.querySelector('main h1');
    const cs = wrap ? getComputedStyle(wrap) : null;
    return {
      sideCount: sideNav ? sideNav.querySelectorAll('a').length : 0,
      sideCurrent: sideNav ? sideNav.querySelectorAll('a[aria-current="page"]').length : 0,
      menuLinks: menu ? menu.querySelectorAll('a').length : 0,
      sideVisible: side ? window.getComputedStyle(side).display !== 'none' : false,
      sideLeft: side ? Math.round(side.getBoundingClientRect().left) : -1,
      wrapLeft: wrap ? Math.round(wrap.getBoundingClientRect().left + parseFloat(cs.paddingLeft)) : -1,
      pagerCount: document.querySelectorAll('.mk-docpager a').length,
      topGap: nav && h1 ? Math.round(h1.getBoundingClientRect().top - nav.getBoundingClientRect().bottom) : -1,
      topCurrent: (() => {
        const a = document.querySelector('.mk-links a[aria-current="page"]');
        return a ? (a.textContent || '').trim() : '';
      })(),
    };
  });
  if (info.sideCount !== 5) note(`docs sidebar should list 5 destinations, found ${info.sideCount}`);
  if (info.sideCurrent !== 1) note(`docs sidebar should mark exactly one current entry, found ${info.sideCurrent}`);
  if (info.menuLinks !== 5) note(`mobile docs menu should list 5 destinations, found ${info.menuLinks}`);
  if (!info.sideVisible) note('docs sidebar is not visible on desktop');
  if (info.sideLeft !== info.wrapLeft) note(`docs sidebar left ${info.sideLeft} != homepage column left ${info.wrapLeft}`);
  if (info.topGap < 55 || info.topGap > 82) note(`docs title sits ${info.topGap}px below the nav; expected the anchored-section offset range`);
  if (isIndex && info.pagerCount !== 0) note(`docs index should not carry a pager (${info.pagerCount})`);
  if (!isIndex && info.pagerCount < 1) note('docs pager (previous/next) is missing');
  if (!/文档|Docs/i.test(info.topCurrent)) note(`top nav does not mark the docs item as current ("${info.topCurrent}")`);
}

async function privacyLayoutChecks(page, label, out) {
  const note = (msg) => out.push(`${label}: ${msg}`);
  const info = await page.evaluate(() => {
    const wrap = document.querySelector('main .mk-wrap');
    const side = document.querySelector('.mk-docside');
    const sideNav = side ? side.querySelector('.mk-docside-nav') : null;
    const nav = document.querySelector('header.mk-nav');
    const h1 = document.querySelector('main h1');
    const cs = wrap ? getComputedStyle(wrap) : null;
    return {
      sideCount: sideNav ? sideNav.querySelectorAll('a[href^="#"]').length : 0,
      sideVisible: side ? window.getComputedStyle(side).display !== 'none' : false,
      sideLeft: side ? Math.round(side.getBoundingClientRect().left) : -1,
      wrapLeft: wrap ? Math.round(wrap.getBoundingClientRect().left + parseFloat(cs.paddingLeft)) : -1,
      topGap: nav && h1 ? Math.round(h1.getBoundingClientRect().top - nav.getBoundingClientRect().bottom) : -1,
    };
  });
  if (info.sideCount < 5) note(`privacy page directory has only ${info.sideCount} entries`);
  if (!info.sideVisible) note('privacy page directory is not visible on desktop');
  if (info.sideLeft !== info.wrapLeft) note(`privacy directory left ${info.sideLeft} != homepage column left ${info.wrapLeft}`);
  if (info.topGap < 55 || info.topGap > 82) note(`privacy title sits ${info.topGap}px below the nav; expected the anchored-section offset range`);
}

async function nestedDocsRouting(page, label, out, zh) {
  // Relative links inside /docs/*.html must stay in the same language tree.
  const note = (msg) => out.push(`${label}: ${msg}`);
  const base = zh ? '/zh/docs/quickstart.html' : '/docs/quickstart.html';
  await page.goto(BASE + base, { waitUntil: 'load' });

  const cases = [
    ['.mk-docside a[href$="verify.html"]', zh ? /\/zh\/docs\/verify\.html$/ : /\/docs\/verify\.html$/],
    ['.mk-links a[href$="../download.html"]', zh ? /\/zh\/download\.html$/ : /\/download\.html$/],
    ['.mk-links a[href$="#capability"]', zh ? /\/zh\/index\.html#capability$/ : /\/index\.html#capability$/],
  ];
  for (const [selector, expected] of cases) {
    const link = page.locator(selector).first();
    if (await link.count() !== 1) {
      note(`nested docs: link ${selector} not found on ${base}`);
      continue;
    }
    await Promise.all([
      page.waitForURL(expected, { timeout: 8000 }).catch(() => {}),
      link.click(),
    ]);
    await page.waitForLoadState('domcontentloaded');
    const landed = page.url();
    if (!expected.test(landed)) note(`nested docs: ${selector} landed on ${landed}`);
    await page.goto(BASE + base, { waitUntil: 'load' });
  }
}

async function homeInteractions(page, label, out) {
  const note = (msg) => out.push(`${label}: ${msg}`);

  await page.keyboard.press('Tab');
  const firstStop = await page.evaluate(() => document.activeElement && document.activeElement.className);
  if (!String(firstStop).includes('skip-link')) note(`first Tab stop is "${firstStop}", expected skip-link`);

  await verifyImages(page, note);

  const tabCount = await page.locator('.mk-tab').count();
  if (tabCount !== 3) {
    note(`expected 3 demo tabs, found ${tabCount}`);
  } else {
    const selected = await page.locator('.mk-tab[aria-selected="true"]').count();
    if (selected !== 1) note(`aria-selected count is ${selected}, expected exactly 1`);

    await page.locator('#tab-reuse').click();
    if (await page.locator('#tab-reuse').getAttribute('aria-selected') !== 'true') note('click did not select tab-reuse');
    if (await page.locator('#demoPanel').getAttribute('aria-labelledby') !== 'tab-reuse') note('panel aria-labelledby not updated');

    const roving = await page.evaluate(() => [...document.querySelectorAll('.mk-tab')]
      .map((t) => ({ id: t.id, tabIndex: t.tabIndex })));
    if (roving.find((t) => t.id === 'tab-reuse').tabIndex !== 0 ||
        roving.filter((t) => t.tabIndex === -1).length !== 2) note('roving tabindex is broken');

    for (const [key, expected] of [['ArrowRight', 'tab-evidence'], ['Home', 'tab-understand'], ['End', 'tab-evidence']]) {
      await page.keyboard.press(key);
      const got = await page.locator('.mk-tab[aria-selected="true"]').getAttribute('id');
      if (got !== expected) note(`${key} selected ${got}, expected ${expected}`);
    }
  }

  const faq = page.locator('.mk-faq details');
  if (await faq.count() >= 2) {
    await faq.nth(1).locator('summary').click();
    // `toggle` events are async: wait until the accordion converges on one open item,
    // rather than sampling immediately after the click.
    try {
      await page.waitForFunction(() => {
        const items = [...document.querySelectorAll('.mk-faq details')];
        return items[1] && items[1].open && items.filter((d) => d.open).length === 1;
      }, null, { timeout: 2500 });
    } catch {
      const openCount = await page.locator('.mk-faq details[open]').count();
      note(`FAQ accordion did not converge on one open item (${openCount} open)`);
    }
  } else {
    note('FAQ items not found');
  }
}

async function menuInteractions(page, label, out) {
  const note = (msg) => out.push(`${label}: ${msg}`);
  const btn = page.locator('#menuToggle');
  const links = page.locator('#navLinks');

  await btn.click();
  if (await btn.getAttribute('aria-expanded') !== 'true') note('aria-expanded did not become true');
  if (!(await links.evaluate((el) => el.classList.contains('open')))) note('menu panel did not open');
  if (!(await links.isVisible())) note('menu panel is not visible');

  await page.keyboard.press('Escape');
  if (await btn.getAttribute('aria-expanded') !== 'false') note('Escape did not close the menu');

  await btn.click();
  await page.mouse.click(8, 700);
  if (await btn.getAttribute('aria-expanded') !== 'false') note('outside click did not close the menu');
}

const browser = await chromium.launch();
const report = [];
const interactionFailures = [];

try {
  for (const [path, tag] of PAGES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(String(e)));
      const external = [];
      page.on('request', (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith('data:')) external.push(r.url()); });
      const failedRequests = [];
      page.on('requestfailed', (r) => failedRequests.push(r.url()));

      const response = await page.goto(BASE + path, { waitUntil: 'load' });
      await settle(page);
      await blockButtonContainment(page, `${tag}@${width}`, interactionFailures);

      const stats = await page.evaluate(() => {
        let minFs = 99;
        const sizes = new Set();
        document.querySelectorAll('body *').forEach((el) => {
          if (!el.children.length && el.textContent.trim()) {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return;
            const fs = parseFloat(cs.fontSize);
            sizes.add(fs);
            if (fs < minFs) minFs = fs;
          }
        });
        const imgs = [...document.images];
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          docHeight: document.documentElement.scrollHeight,
          minFs,
          sizes: [...sizes].sort((a, b) => a - b),
          brokenImages: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
          title: document.title,
          h1: document.querySelector('h1') ? document.querySelector('h1').textContent.trim().slice(0, 60) : null,
        };
      });

      if (width === 1440 && (tag === 'en' || tag === 'zh')) {
        await homeInteractions(page, `${tag}@${width}`, interactionFailures);
        await languageRouting(page, `${tag}@${width}`, interactionFailures, tag);
        await siteChrome(page, `${tag}@${width}`, interactionFailures, tag);
        // siteChrome ends on the homepage; go back before DOM asserts.
        await page.goto(BASE + (tag === 'zh' ? '/zh/' : '/'), { waitUntil: 'load' });
        await flowImageSpacing(page, `${tag}@${width}`, interactionFailures);
        await v2ProductStory(page, `${tag}@${width}`, interactionFailures);
      }
      if (width === 1440 && /download\.html$/.test(path)) {
        await downloadChecks(page, `${tag}@${width}`, interactionFailures, tag.startsWith('zh'));
      }
      if (width === 1440 && /docs/.test(path)) {
        await docsChecks(page, `${tag}@${width}`, interactionFailures, /\/(zh\/)?docs\.html$/.test(path));
      }
      if (width === 1440 && /privacy\.html$/.test(path)) {
        await privacyLayoutChecks(page, `${tag}@${width}`, interactionFailures);
      }
      if (width === 1440 && /docs\/quickstart\.html$/.test(path)) {
        await nestedDocsRouting(page, `${tag}@${width}`, interactionFailures, tag.startsWith('zh'));
      }
      if (width === 390 && (tag === 'en' || tag === 'zh-download')) {
        await menuInteractions(page, `${tag}@${width}`, interactionFailures);
      }

      if (width === 1440 || width === 390) {
        // Interaction checks navigate away (security link, access CTA). Return
        // to the page under test so the saved screenshot matches its label.
        await page.goto(BASE + path, { waitUntil: 'load' });
        await settle(page);
        await page.screenshot({ path: join(SHOTS, `${tag}-${width}.png`), fullPage: width === 1440 });
      }
      report.push({
        path, tag, width, ...stats, status: response ? response.status() : 0,
        errors, external: [...new Set(external)], failedRequests,
      });
      await page.close();
    }
  }
} finally {
  await browser.close();
}

let fail = 0;
for (const r of report) {
  const bad = [];
  if (r.status !== 200) bad.push(`status ${r.status}`);
  if (r.overflow > 0) bad.push(`overflow ${r.overflow}px`);
  if (r.minFs < 12) bad.push(`min font ${r.minFs}px`);
  if (r.brokenImages) bad.push(`${r.brokenImages} broken images`);
  if (r.errors.length) bad.push(`${r.errors.length} console errors`);
  if (r.external.length) bad.push(`${r.external.length} external requests`);
  if (r.failedRequests.length) bad.push(`${r.failedRequests.length} failed requests`);
  if (bad.length) fail++;
  console.log(
    `${r.path.padEnd(18)} ${String(r.width).padStart(4)}  ` +
    `h=${String(r.docHeight).padStart(5)}  min=${r.minFs}  ${bad.length ? 'x ' + bad.join(' / ') : 'ok'}`,
  );
  if (r.errors.length) console.log('    errors:', r.errors.slice(0, 3).join(' | '));
  if (r.external.length) console.log('    external:', r.external.slice(0, 3).join(' | '));
}

if (interactionFailures.length) {
  console.log('\nInteraction assertions:');
  interactionFailures.forEach((m) => console.log('  x ' + m));
}
const total = fail + interactionFailures.length;
console.log(total ? `\n${total} check(s) failed` : '\nAll browser checks passed');
process.exit(total ? 1 : 0);
