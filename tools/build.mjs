#!/usr/bin/env node
/**
 * Static site build: templates + copy in src/ -> .html in the repository root.
 *
 * Why a build at all: navigation, footer and head metadata (canonical,
 * hreflang, og) must be identical across all 7 pages. Hand-copying them 7 times
 * guarantees one page loses an hreflang link - an error invisible in a browser.
 * The build only does string replacement: no dependencies, no bundling, no
 * minification. Output is directly hostable, and the repository root is the
 * site root, which matches GitHub Pages defaults.
 *
 * Usage: node tools/build.mjs   (or npm run build)
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE, PAGES, RELEASE, RELEASES, WINDOWS_RELEASE, MACOS_RELEASE, ANALYTICS } from './config.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const write = (p, s) => {
  mkdirSync(dirname(join(ROOT, p)), { recursive: true });
  writeFileSync(join(ROOT, p), s);
};

const ui = JSON.parse(read('src/ui.json'));
const layout = read('src/layout.html');
const sprite = read('src/sprite.svg').trim();

/* Canonical absolute URL. Index pages use their directory form (/ and /zh/)
 * so that /index.html and / do not compete as two URLs for the same page. */
const abs = (out) => SITE.baseUrl + (out === 'index.html' ? '' : out.replace(/index\.html$/, ''));

/** Relative path from one built page to another */
function relLink(fromOut, toOut) {
  const fromDir = dirname(fromOut);
  return relative(fromDir === '.' ? '' : fromDir, toOut).split('\\').join('/');
}

/** Built output path of a page, looked up by language + stable key */
function outOf(lang, key) {
  const pg = PAGES.find((p) => p.lang === lang && p.key === key);
  if (!pg) throw new Error(`missing page ${lang}:${key}`);
  return pg.out;
}

const fill = (tpl, vars, where) => {
  const out = tpl.replace(/\{\{([\w.]+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  const left = [...out.matchAll(/\{\{([\w.]+)\}\}/g)].map((m) => m[1]);
  if (left.length) {
    throw new Error(`${where}: undefined placeholder ${[...new Set(left)].join(', ')}`);
  }
  return out;
};

/** Structured data: only assert things visible on the page, so JSON-LD never disagrees with the copy */
function structuredData(page) {
  if (page.jsonld === 'none') return '';
  const org = {
    '@type': 'Organization',
    '@id': abs('') + '#org',
    name: SITE.name,
    url: abs(''),
    sameAs: [SITE.repo],
  };
  const site = {
    '@type': 'WebSite',
    '@id': abs('') + '#site',
    url: abs(''),
    name: SITE.name,
    inLanguage: ['en', 'zh-CN'],
    publisher: { '@id': abs('') + '#org' },
  };
  let graph;
  if (page.jsonld === 'software') {
    graph = [
      org,
      site,
      {
        '@type': 'SoftwareApplication',
        name: SITE.name,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Windows 10, Windows 11, macOS (Apple Silicon), Ubuntu 24.04',
        description: page.desc,
        url: abs(page.out),
        // Intentionally no `offers`. Search engines read Offer as a live price;
        // until a plan is actually purchasable, publishing one would be a false
        // commercial statement. Re-add only when billing goes live.
      },
    ];
  } else {
    graph = [
      org,
      site,
      {
        '@type': 'WebPage',
        '@id': abs(page.out) + '#page',
        url: abs(page.out),
        name: page.title,
        description: page.desc,
        inLanguage: page.hreflang,
        isPartOf: { '@id': abs('') + '#site' },
      },
    ];
  }
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2);
  return `<script type="application/ld+json">\n${json}\n</script>`;
}

/* Growth analytics: each provider stays off until its own valid public
 * identifier is configured, and each is validated independently so one
 * provider's misconfiguration never silently disables another. When a
 * provider is switched ON with an invalid value the build FAILS - a silently
 * dropped tag would look like analytics are running when they are not. Error
 * messages describe the expected format and never echo the configured value.
 * The visitor consent model is the single gate at runtime: nothing is
 * injected statically for any provider. */
const CF_TOKEN_RE = /^[a-f0-9]{32}$/i;
const PH_KEY_RE = /^phc_[A-Za-z0-9]+$/;
const PH_HOST_RE = /^https:\/\/[a-z0-9.-]+\.i\.posthog\.com$/;
const LA51_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const BAIDU_ID_RE = /^[a-f0-9]{16,64}$/i;
const analyticsMaster = ANALYTICS.enabled === true;

if (ANALYTICS.consent && ANALYTICS.consent.default !== 'essential_only') {
  throw new Error('analytics config: consent.default must be "essential_only"; a pre-granted default would make browsing equal to consent');
}

if (analyticsMaster && ANALYTICS.cloudflare.enabled === true
  && !CF_TOKEN_RE.test(ANALYTICS.cloudflare.token || '')) {
  throw new Error('analytics config: cloudflare.enabled requires a valid 32-character hex Site Token in ANALYTICS.cloudflare.token (or RG_CF_TOKEN); the configured value is not echoed');
}
if (analyticsMaster && ANALYTICS.posthog.enabled === true) {
  const key = ANALYTICS.posthog.projectKey || '';
  if (/^phx_/.test(key)) {
    throw new Error('analytics config: posthog.projectKey is a secret key (the phx_... format); only the public phc_... project key may appear in a browser build. The configured value is not echoed');
  }
  if (!PH_KEY_RE.test(key)) {
    throw new Error('analytics config: posthog.projectKey must be a public phc_... project key (or RG_POSTHOG_PROJECT_KEY); the configured value is not echoed');
  }
  if (!PH_HOST_RE.test(String(ANALYTICS.posthog.apiHost || ''))) {
    throw new Error('analytics config: posthog.apiHost must be an https PostHog ingest host such as https://us.i.posthog.com or https://eu.i.posthog.com');
  }
  const pinned = `https://cdn.jsdelivr.net/npm/posthog-js@${ANALYTICS.posthog.sdkVersion}/dist/array.js`;
  if (!/^\d+\.\d+\.\d+$/.test(String(ANALYTICS.posthog.sdkVersion || ''))
    || ANALYTICS.posthog.sdkUrl !== pinned) {
    throw new Error(`analytics config: posthog.sdkUrl must be the version-pinned URL ${pinned} (RG_POSTHOG_SDK_VERSION / RG_POSTHOG_SDK_URL); an unpinned "latest" loader is not allowed`);
  }
}
if (analyticsMaster && ANALYTICS.la51.enabled === true) {
  if (!LA51_ID_RE.test(String(ANALYTICS.la51.id || '')) || !LA51_ID_RE.test(String(ANALYTICS.la51.ck || ''))) {
    throw new Error('analytics config: la51.enabled requires the public id and ck copied from the 51LA V6 console (RG_51LA_ID / RG_51LA_CK); the configured values are not echoed');
  }
  if (ANALYTICS.la51.sdkUrl !== 'https://sdk.51.la/js-sdk-pro.min.js') {
    throw new Error('analytics config: la51.sdkUrl must be the official SDK URL https://sdk.51.la/js-sdk-pro.min.js');
  }
}
if (analyticsMaster && ANALYTICS.baidu.enabled === true) {
  if (!BAIDU_ID_RE.test(String(ANALYTICS.baidu.siteId || ''))) {
    throw new Error('analytics config: baidu.enabled requires the hex site id from the 百度统计 install code (RG_BAIDU_SITE_ID); the configured value is not echoed');
  }
}

const cfToken = analyticsMaster && ANALYTICS.cloudflare.enabled === true ? ANALYTICS.cloudflare.token : null;
const phKey = analyticsMaster && ANALYTICS.posthog.enabled === true ? ANALYTICS.posthog.projectKey : null;
const la51Id = analyticsMaster && ANALYTICS.la51.enabled === true ? ANALYTICS.la51.id : null;
const la51Ck = analyticsMaster && ANALYTICS.la51.enabled === true ? ANALYTICS.la51.ck : null;
const baiduId = analyticsMaster && ANALYTICS.baidu.enabled === true ? ANALYTICS.baidu.siteId : null;
/* Every provider is loaded at RUNTIME by assets/js/analytics.js, gated on the
 * visitor's consent ('analytics_allowed'). The build only embeds the validated
 * public configuration; no third-party tag is emitted statically. */
const analyticsConfig = {
  enabled: analyticsMaster,
  consent: { default: 'essential_only' },
  cloudflare: cfToken ? { enabled: true, token: cfToken } : { enabled: false },
  posthog: phKey
    ? {
        enabled: true,
        projectKey: phKey,
        apiHost: ANALYTICS.posthog.apiHost,
        uiHost: ANALYTICS.posthog.uiHost,
        sdkUrl: ANALYTICS.posthog.sdkUrl,
      }
    : { enabled: false },
  la51: la51Id ? { enabled: true, id: la51Id, ck: la51Ck, sdkUrl: ANALYTICS.la51.sdkUrl } : { enabled: false },
  baidu: baiduId ? { enabled: true, siteId: baiduId } : { enabled: false },
};
const analyticsBoot = `<script>window.RG_ANALYTICS_CONFIG=${JSON.stringify(analyticsConfig)};</script>`;

const built = [];
for (const page of PAGES) {
  const depth = page.out.split('/').length - 1;
  const p = '../'.repeat(depth);
  const d = ui[page.lang];
  // Every page link resolves against the page being built, so nested pages
  // (docs/quickstart.html, zh/docs/verify.html) land in their own language tree.
  const rel = (key, lang = page.lang) => relLink(page.out, outOf(lang, key));
  const cur = (k) => (page.navKey === k ? ' aria-current="page"' : '');
  // Download URL is configured once in config.mjs: a real URL becomes a link,
  // null becomes an honest disabled button with a pending tag.
  const dlButton = (href, label, liveHint, pendingHint, cls, meta) =>
    href
      ? {
          cta: `<a class="mk-btn ${cls}" href="${href}" target="_blank" rel="noopener"${meta}>${label}<svg class="icon mk-ext" aria-hidden="true"><use href="#mi-external"/></svg></a>`,
          hint: liveHint,
        }
      : {
          cta: `<span class="mk-btn ${cls} is-pending" aria-disabled="true">${label}</span>`,
          hint: pendingHint,
        };
  const dlMeta = (platform, packageType, version) =>
    ` data-rg-event="download_clicked" data-rg-platform="${platform}" data-rg-package-type="${packageType}" data-rg-version="${version}"`;
  // ── v0.3.2 download centre ────────────────────────────────────────────────
  // Every link comes from RELEASE in config.mjs. While `published` is false the
  // v0.3.2 buttons are honest pending controls (no dead URLs) and the last
  // published stable build (v0.3.1) stays downloadable.
  const relCfg = RELEASE;
  const relHref = (key) => (relCfg.published ? relCfg.platforms[key].url : null);
  const relMeta = (key) => {
    const p = relCfg.platforms[key];
    return [p.file, p.size || null, p.sha256 ? `SHA-256 ${p.sha256}` : null].filter(Boolean).join(' · ');
  };
  const meta = (platform, packageType, version) => ` data-rg-event="download_clicked" data-rg-platform="${platform}" data-rg-package-type="${packageType}" data-rg-version="${version}"`;
  const btn = (href, label, cls, attrs) =>
    href
      ? `<a class="mk-btn ${cls}" href="${href}" target="_blank" rel="noopener"${attrs}>${label}<svg class="icon mk-ext" aria-hidden="true"><use href="#mi-external"/></svg></a>`
      : `<span class="mk-btn ${cls} is-pending" aria-disabled="true">${label}</span>`;
  const v032 = relCfg.version;
  const win = btn(relHref('windows'), d.dl_win_btn, 'primary lg', meta('windows', 'installer', v032));
  const mac = btn(relHref('macos'), d.dl_mac_btn, 'ghost lg', meta('macos', 'dmg', v032));
  const linApp = btn(relHref('linuxAppImage'), d.dl_linux_appimage_btn, 'primary lg', meta('linux', 'appimage', v032));
  const linDeb = btn(relHref('linuxDeb'), d.dl_linux_deb_btn, 'ghost lg', meta('linux', 'deb', v032));
  const cliWin = btn(relHref('cliWindows'), d.dl_cli_btn, 'ghost', meta('windows', 'cli_mcp', v032));
  const cliMac = btn(relHref('cliMacos'), d.dl_cli_btn, 'ghost', meta('macos', 'cli_mcp', v032));
  const cliLin = btn(relHref('cliLinux'), d.dl_cli_btn, 'ghost', meta('linux', 'cli_mcp', v032));
  const asset = (key) => relCfg.platforms[key];
  const shaRows = Object.entries(relCfg.platforms)
    .map(([key, item]) => `<tr><td><code>${item.file}</code></td><td>${d.dl_platform_names[key] || key}</td><td>${item.size || '—'}</td><td><code class="mk-sha-cell">${item.sha256 || '—'}</code></td></tr>`)
    .join(String.fromCharCode(10));
  const relBase = `${relCfg.repo}/releases/download/${relCfg.tag}`;
  const dlVars = {
    relVersion: relCfg.version,
    relDate: relCfg.releaseDate,
    relState: relCfg.published ? d.dl_state_published : d.dl_state_pending,
    // While the Release does not exist yet, point at the releases index (no 404 link).
    relTagUrl: relCfg.published ? `${relCfg.repo}/releases/tag/${relCfg.tag}` : `${relCfg.repo}/releases`,
    relReleasesUrl: `${relCfg.repo}/releases`,
    // Checksum files ship with the Release; before publication point at the
    // releases index so the page never emits a link to a missing v0.3.2 asset.
    shaSumsUrl: relCfg.published ? `${relBase}/SHA256SUMS.txt` : `${relCfg.repo}/releases`,
    manifestUrl: relCfg.published ? `${relBase}/release-manifest.json` : `${relCfg.repo}/releases`,
    winCta: win,
    macCta: mac,
    linuxAppCta: linApp,
    linuxDebCta: linDeb,
    cliWinCta: cliWin,
    cliMacCta: cliMac,
    cliLinuxCta: cliLin,
    winFile: asset('windows').file,
    winSize: asset('windows').size || '—',
    macFile: asset('macos').file,
    macSizeLine: asset('macos').size ? ` · ${asset('macos').size}` : '',
    linuxAppFile: asset('linuxAppImage').file,
    linuxAppSize: asset('linuxAppImage').size || '—',
    linuxDebFile: asset('linuxDeb').file,
    linuxDebSize: asset('linuxDeb').size || '—',
    cliWinFile: asset('cliWindows').file,
    cliWinSize: asset('cliWindows').size || '—',
    cliMacFile: asset('cliMacos').file,
    cliMacSize: asset('cliMacos').size || '—',
    cliLinuxFile: asset('cliLinux').file,
    cliLinuxSize: asset('cliLinux').size || '—',
    shaRows,
  };

  // Docs shell: one sidebar per language, rendered for the current page so the
  // current entry carries aria-current. Shared markup, never copied per page.
  const docsNav = d.docs_nav || [];
  const sideItems = docsNav
    .map(([key, label]) => `<a href="${rel(key)}"${page.key === key ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('\n');
  const docsSide = docsNav.length && page.key.startsWith('docs-')
    ? `<aside class="mk-docside" aria-label="${d.docs_side_label}">
<div class="mk-docside-title">${d.docs_side_title}</div>
<nav class="mk-docside-nav">
${sideItems}
</nav>
</aside>
<details class="mk-docmenu">
<summary>${d.docs_menu_label}</summary>
<nav class="mk-docside-nav">
${sideItems}
</nav>
</details>`
    : '';
  const docsPager = (() => {
    if (!docsNav.length || !page.key.startsWith('docs-') || page.key === 'docs-index') return '';
    const keys = docsNav.map(([k]) => k);
    const i = keys.indexOf(page.key);
    if (i < 0) return '';
    const link = (j, dir) =>
      `<a class="${dir}" href="${rel(keys[j])}"><span>${d[dir === 'prev' ? 'docs_prev' : 'docs_next']}</span><b>${docsNav[j][1]}</b></a>`;
    const cells = [];
    if (i > 0) cells.push(link(i - 1, 'prev'));
    if (i < keys.length - 1) cells.push(link(i + 1, 'next'));
    return cells.length ? `<nav class="mk-docpager" aria-label="${d.docs_side_label}">
${cells.join('\n')}
</nav>` : '';
  })();
  const vars = {
    ...d,
    ...dlVars,
    winVersion: WINDOWS_RELEASE.version,
    winArch: WINDOWS_RELEASE.arch,
    winInstaller: WINDOWS_RELEASE.installer,
    winFile: WINDOWS_RELEASE.file,
    winOs: WINDOWS_RELEASE.os,
    winSize: WINDOWS_RELEASE.size,
    winSha: WINDOWS_RELEASE.sha256,
    macVersion: MACOS_RELEASE.version,
    macArch: MACOS_RELEASE.arch,
    macFile: MACOS_RELEASE.dmgFile,
    macSize: MACOS_RELEASE.dmgSize,
    macSha: MACOS_RELEASE.dmgSha256,
    macCliFile: MACOS_RELEASE.cliFile,
    macCliSize: MACOS_RELEASE.cliSize,
    macCliSha: MACOS_RELEASE.cliSha256,
    docsSide,
    docsPager,
    htmlLang: page.hreflang,
    hreflang: page.hreflang,
    title: page.title,
    desc: page.desc,
    canonical: abs(page.out),
    og: SITE.baseUrl + 'assets/img/og.png',
    // Language switch keeps the same page in the other language; use the
    // directory form for index pages so it matches the canonical URL.
    altUrl: (() => {
      const r = relLink(page.out, page.alt).replace(/index\.html$/, '');
      return r || './';
    })(),
    altLang: page.altLang,
    altUrlAbs: abs(page.alt),
    xDefault: abs('index.html'),
    // Every in-site link is relative to the page being built; never hard-coded.
    home: rel('index'),
    downloadUrl: rel('download'),
    docsUrl: rel('docs-index'),
    docsQuick: rel('docs-quickstart'),
    docsConnect: rel('docs-connect'),
    docsBaseline: rel('docs-baseline'),
    docsVerify: rel('docs-verify'),
    privacyUrl: rel('privacy'),
    accessUrl: rel('access'),
    curProduct: cur('product'),
    curDownload: cur('download'),
    curDocs: cur('docs'),
    curPrivacy: cur('privacy'),
    p,
    sprite,
    repo: SITE.repo,
    issues: SITE.issues,
    earlyAccessUrl: SITE.earlyAccessUrl,
    year: SITE.year,
    robots: page.noindex ? '<meta name="robots" content="noindex,follow">' : '',
    jsonld: structuredData(page),
    analyticsBoot,
  };
  // Fill the page body first, then the layout: {{p}} / {{home}} inside the body must resolve too
  vars.body = fill(read('src/pages/' + page.src).trim(), vars, page.src);
  const html = fill(layout, vars, page.out);
  write(page.out, html);
  built.push({ out: page.out, bytes: Buffer.byteLength(html) });
}

/* ---------------- sitemap.xml ---------------- */
const sitemapPages = PAGES.filter((pg) => !pg.noindex);
const urls = sitemapPages
  .map((pg) => {
    // A complete hreflang cluster: self-reference, the other language, and x-default.
    const alternates = [
      `    <xhtml:link rel="alternate" hreflang="${pg.hreflang}" href="${abs(pg.out)}"/>`,
      `    <xhtml:link rel="alternate" hreflang="${pg.altLang}" href="${abs(pg.alt)}"/>`,
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${abs('index.html')}"/>`,
    ].join('\n');
    return [
      '  <url>',
      `    <loc>${abs(pg.out)}</loc>`,
      `    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>`,
      `    <changefreq>${pg.out.endsWith('index.html') ? 'weekly' : 'monthly'}</changefreq>`,
      `    <priority>${pg.lang === 'en' && pg.out === 'index.html' ? '1.0' : '0.7'}</priority>`,
      alternates,
      '  </url>',
    ].join('\n');
  })
  .join('\n');
write(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`,
);

/* ---------------- robots.txt ---------------- */
write(
  'robots.txt',
  `User-agent: *
Allow: /
Disallow: /src/
Disallow: /tools/

Sitemap: ${SITE.baseUrl}sitemap.xml
`,
);

/* ---------------- llms.txt ---------------- */
write(
  'llms.txt',
  `# ${SITE.name}

> ${SITE.tagline}

${SITE.name} (Chinese display name: 稳改（Regression Guard）) is a business change protection product for
AI-driven development. After a coding agent changes code, it independently checks two things: whether
the business outcome this change was meant to deliver was achieved, and whether business behavior that
already worked was unintentionally affected. Every verdict maps to runtime evidence. It is local-first:
no account, no telemetry, and a normal verification run makes no model calls and needs no model API key.

## The loop
- Stage A, first-time business discovery (four steps): bounded exploration of an app the user is
  authorized to use, an evidence-backed rule candidate that separates fact, inference and unknown,
  a human decision (APPROVE / EDIT / REJECT / NEED MORE EVIDENCE), and the approved rule becoming a
  reusable CheckAsset.
- Stage B, ongoing change verification (five steps): capture the change, understand target and
  protected behavior, analyze impact and select approved checks, execute and collect evidence, and
  produce PASS / FAIL / UNKNOWN.

## Status, stated precisely
- Available now: deterministic local checks; PASS / FAIL / UNKNOWN where UNKNOWN is never a pass;
  evidence and a single-file HTML report bound to a code version; a human approval gate; a Local
  Workspace (loopback only) with workbench, projects, change verification, assets, runs, evidence,
  diagnostics and feedback; CLI and MCP interfaces over the same application services.
- Version 0.3.2 is the current candidate build: Windows 10 / 11 x64 (Inno Setup 7 per-user
  installer, no admin rights), macOS 14+ Apple Silicon (DMG, unsigned and not notarized, marked
  experimental) and Ubuntu 24.04 LTS x86_64 (AppImage and DEB). The v0.3.2 Release assets are not
  published yet; the download page states that and keeps the last published stable build (v0.3.1,
  Windows and macOS) downloadable, without pointing at a missing file.
- All three packages are unsigned; macOS is not notarized. Linux support is claimed for Ubuntu
  24.04 LTS x86_64 only. User data lives outside the program folder (Windows
  %LOCALAPPDATA%\\RegressionGuard\\data; macOS/Linux ~/.regression-guard) and is kept on upgrade and
  uninstall.
- Coding agents: Claude Code has passed a real host end-to-end run; WorkBuddy is experimental; other
  hosts are not verified yet.
- Planned, no date: additional agent hosts, shared expectation libraries, hosted runners,
  model-assisted drafting behind bring-your-own-key, evidence sharing for team review. None of these
  is shipped.
- BLOCKED is a run status (the gate refused to execute), not a fourth verdict.
- Verdicts never pass through a model.

## What it is not
- Not a code review agent and not a code static-analysis tool.
- Not an AI test generator: a generated test alone does not protect key business behavior.
- Not a Playwright prerequisite or a Playwright replacement: existing checks are reused where
  applicable, and browser automation is one execution layer underneath.
- Not a "no regressions ever" guarantee: UNKNOWN exists precisely because evidence can be insufficient.
- Not another AI chat site to open separately: it is integrated into the coding agent you already use
  through an MCP server and skills.
- Not a system that supports every agent or every website. Only hosts that passed end-to-end
  verification are listed as verified.
- Not a web approval console: the shipped Local Workspace is read-only where approval is concerned,
  because candidate approval belongs to the host-agent session that started the exploration.

## Local data handling
Runs, evidence, snapshots and reports are written to a local data directory the user chooses; the
workspace and MCP server accept local access only and check request origin; there is no upload path
in a normal verification run. Feedback written in the workspace stays local until the user explicitly
exports it, and the workspace shows a pre-send checklist instead of submitting anything.

## Pages
- ${abs('index.html')} — product overview (English)
- ${abs('zh/index.html')} — product overview (Chinese)
- ${abs('download.html')} — download centre: Windows, macOS (experimental) and Linux v0.3.2 candidate builds, install steps, checksums, signing status and release notes
- ${abs('zh/download.html')} — 下载客户端（中文）
- ${abs('docs.html')} — user guides index and FAQ (English)
- ${abs('zh/docs.html')} — 使用文档（中文）
- ${abs('privacy.html')} — security and privacy: local execution, data handling and capability limits
- ${abs('zh/privacy.html')} — 安全与隐私（中文）
- ${abs('access.html')} — early access request and what is still being accepted

## Commercial status
No pricing plan is published and nothing on this site is purchasable. No customer logos, quotes,
cases or pilot results are presented, and no accuracy, ROI or time-saving figure is quoted.

## Honesty rules used on this site
- Workspace visuals are the accepted v7.0 interface design storyboard with sample data; each
  language shows the interface in its own language. They are never presented as runtime screenshots
  or customer runs.
- The storyboard and walkthrough outputs are labeled illustrative, never as customer runs.
- A finished run is never described as a pass; a refused run is never described as a failure.
- No absolute security promise is made: no "data never leaves the device under any circumstances".

## Source
- ${SITE.repo}
`,
);

console.log('built:');
for (const b of built) console.log(`  ${b.out.padEnd(18)} ${(b.bytes / 1024).toFixed(1)} KB`);
console.log('  sitemap.xml, robots.txt, llms.txt');
