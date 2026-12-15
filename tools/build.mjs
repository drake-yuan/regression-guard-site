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
import { SITE, PAGES } from './config.mjs';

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
        operatingSystem: 'macOS, Windows, Linux',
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

const built = [];
for (const page of PAGES) {
  const depth = page.out.split('/').length - 1;
  const p = '../'.repeat(depth);
  const vars = {
    ...ui[page.lang],
    htmlLang: page.hreflang,
    hreflang: page.hreflang,
    title: page.title,
    desc: page.desc,
    canonical: abs(page.out),
    og: SITE.baseUrl + 'assets/img/og.png',
    // Language switch keeps the same page in the other language; use the
    // directory form for index pages so it matches the canonical URL.
    altUrl: (() => {
      const rel = relLink(page.out, page.alt).replace(/index\.html$/, '');
      return rel || './';
    })(),
    altLang: page.altLang,
    altUrlAbs: abs(page.alt),
    xDefault: abs('index.html'),
    // Page-level links resolve against the current language directory.
    // `p` is only for root-level shared assets, never for pages.
    home: './',
    p,
    sprite,
    repo: SITE.repo,
    issues: SITE.issues,
    earlyAccessUrl: SITE.earlyAccessUrl,
    year: SITE.year,
    robots: page.noindex ? '<meta name="robots" content="noindex,follow">' : '',
    jsonld: structuredData(page),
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

${SITE.name} (Chinese display name: 稳改（Regression Guard）) answers two questions after a coding
agent changes code: did the intended business outcome actually happen, and was business behavior
that already worked unintentionally affected? It is local-first: no account, no telemetry, and a
verification run makes no model calls.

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
  Workspace (React, loopback only) with workbench, projects, change verification, assets, runs,
  evidence, diagnostics and feedback; CLI and MCP interfaces over the same application services.
- Built, acceptance pending: the Windows installer (install / upgrade / rollback / uninstall in a
  clean machine); WorkBuddy MCP handshake and candidate approval inside a real host session;
  discovery quality on third-party products; diff → impact → automatic check selection beyond the
  current slice; fully localized diagnostics detail.
- Planned, no date: additional agent hosts, shared expectation libraries, hosted runners,
  model-assisted drafting behind bring-your-own-key. None of these is shipped.
- BLOCKED is a run status (the gate refused to execute), not a fourth verdict.
- Verdicts never pass through a model.

## What it is not
- Not an AI test generator: a generated test alone does not protect key business behavior.
- Not a Playwright prerequisite or a Playwright replacement: existing checks are reused where
  applicable, and browser automation is one execution layer underneath.
- Not a "no regressions ever" guarantee: UNKNOWN exists precisely because evidence can be insufficient.
- Not a system that supports every agent or every website. WorkBuddy is the only host with an
  implemented integration path, and real-user acceptance is still pending.
- Not a web approval console: the shipped Local Workspace is read-only where approval is concerned,
  because candidate approval belongs to the host-agent session that started the exploration.

## Local data handling
Runs, evidence, snapshots and reports are written to a local data directory the user chooses; the
workspace and MCP server listen on loopback only with host and origin checks; there is no upload
path in a verification run. Feedback written in the workspace stays local until the user explicitly
exports it, and the workspace shows a pre-send checklist instead of submitting anything.

## Pages
- ${abs('index.html')} — product overview (English)
- ${abs('zh/index.html')} — product overview (Chinese)
- ${abs('access.html')} — early access request, capability state and what is still being accepted
- ${abs('privacy.html')} — what this site collects (nothing automatically) and how the local product handles data

## Commercial status
No pricing plan is published and nothing on this site is purchasable. The pilot is a small,
low-friction co-validation with real products. No customer logos, quotes, cases or pilot results
are presented, and no accuracy, ROI or time-saving figure is quoted.

## Honesty rules used on this site
- Workspace visuals are the accepted v7.0 interface design storyboard with sample data, shared by
  both languages; they are never presented as runtime screenshots or customer runs.
- The storyboard and walkthrough outputs are labeled illustrative, never as customer runs.
- A finished run is never described as a pass; a refused run is never described as a failure.

## Source
- ${SITE.repo}
`,
);

console.log('built:');
for (const b of built) console.log(`  ${b.out.padEnd(18)} ${(b.bytes / 1024).toFixed(1)} KB`);
console.log('  sitemap.xml, robots.txt, llms.txt');
