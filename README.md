# Regression Guard — Official Site

Regression Guard is a business change protection product for AI-driven development. After a
coding agent changes code, it independently checks whether the intended business outcome was
achieved and whether business behavior that already worked was unintentionally affected. Every
verdict maps to runtime evidence: **PASS / FAIL / UNKNOWN**, where UNKNOWN is never reported
as a pass.

**Live site: <https://drake-yuan.github.io/regression-guard-site/>**

This repository *is* the site: static HTML, one stylesheet, one dependency-free script.
No bundler, no runtime framework, no third-party requests.

## Hosting

| Platform | URL | Status |
| --- | --- | --- |
| GitHub Pages | `https://drake-yuan.github.io/regression-guard-site/` | **Canonical address**; built and deployed by `.github/workflows/pages.yml` (Actions artifact) from `main` |
| Other mirrors | — | Not enabled. If one is added, the URL above stays the only public address |

There is no `gh-pages` branch. The generated pages stay committed in the repository root, so the
source and the published tree never drift. On every `push` to `main` (or a manual
`workflow_dispatch`) `.github/workflows/pages.yml` re-runs `npm ci`, `npm run check`,
`npm run analytics-qa` and `npm run build`, stages the published files with
`tools/stage-site.mjs` into `_site/`, uploads the Pages artifact and deploys it with
`actions/deploy-pages`. Repository **Settings → Pages → Source** must be **GitHub Actions**.

That workflow is also the only place where the production analytics identifiers enter a build:
it passes the Repository Secrets `RG_ANALYTICS_ENABLED`, `RG_51LA_ID`, `RG_51LA_CK` and
`RG_BAIDU_SITE_ID` to the build step as environment variables (through
`tools/ci-analytics.mjs`, which only emits an `enabled=1|0` flag). The deployed HTML can carry
them while the repository and its history never do; without the secrets analytics simply stays
off. The workflow runs on `push: main` and `workflow_dispatch` only — never on `pull_request`,
so a fork PR cannot see the secrets. Operator's manual: `docs/ANALYTICS-PRODUCTION.md`.

## Product status

Every capability statement on these pages must map to runnable code in the product workspace
before it is written as fact. Check this table before editing any product copy.

| State | Meaning | Examples |
| --- | --- | --- |
| Shipped | Runnable code exists and is exercised locally | Deterministic checks in a local Chromium session; PASS / FAIL / UNKNOWN where UNKNOWN is never a pass; version-bound evidence and a single-file HTML report; human approval gate; Local Workspace (React SPA + loopback host) with deep links, zh/en and dark/light; CLI and MCP over the same application services |
| In validation | Implemented, acceptance not finished | Windows installer / upgrade / rollback / uninstall in a clean machine; WorkBuddy MCP handshake and candidate approval inside a real host session; discovery quality on third-party products; diff → impact → automatic check selection beyond the current slice; fully localized diagnostics detail |
| Planned | No date promised | Additional agent hosts; shared expectation libraries; hosted runners; SSO; model-assisted drafting (bring-your-own-key, never in the verdict path) |
| Not published | Nothing to sell | No pricing tiers, no purchasable plan, no Offer in JSON-LD |

**BYOK status.** A verification run makes zero model calls and has no API key to configure.
Model-assisted drafting is planned, not shipped. Verdicts never pass through a model.

**BLOCKED** is a run status (the gate refused to execute), not a fourth verdict — a refusal is
never reported as FAIL.

**Product visuals.** `assets/img/workspace-{overview,records}.png` (Chinese UI) and
`...-en.png` (English UI) are the accepted v7.0 interface design storyboard (sample data, in-page
banner included); each language shows the workspace in its own language. They are deliberately not runtime screenshots; when real workspace captures replace
them, update the static gate (`tools/checks.mjs`) and the claim wording in the same change.
`brand-mark.png` / `favicon.ico` are the single brand-mark pair, taken verbatim from the v7.0
design package so the site, the tab icon and the Local Workspace share one logo.

## Local development

```bash
npm run build          # src/ + tools/config.mjs -> 19 pages + sitemap/robots/llms.txt
npm run serve          # http://127.0.0.1:8787, zero-dependency static server
npm run qa             # static release gate + browser QA (serve must be running)
```

Any edit under `src/` requires a rebuild. The `.html` files in the root are **generated
artifacts**; editing them by hand will be overwritten on the next build.

Publishing is a deliberate, human step — nothing here commits or pushes automatically:

```bash
npm run build && npm run qa
git add -A && git commit -m "build: publish site" && git push
npm run live                   # after the Pages build reports "built"
```

GitHub Pages takes 20–40 seconds to deploy; the first request may return an empty body or a
previous version. `npm run live` verifies the deployed origin (HTTP status, canonical,
hreflang, JSON-LD, retired claims and a light render pass) and fails if the served content is
stale. `BASE=` overrides the origin, so the same script can check a local preview.

## Layout

| Path | Purpose |
| --- | --- |
| `src/layout.html` | Shared shell: head, sticky nav, footer, icon-sprite mount point |
| `src/pages/*.html` | Page bodies (EN + ZH for `index` / `download` / `docs-*` / `access` / `privacy`, plus `404`) |
| `src/ui.json` | Nav (product / download / docs / privacy + language), footer, download CTA and skip-link strings in both languages |
| `src/sprite.svg` | 25 stroked icon symbols, referenced as `<use href="#mi-*">` |
| `tools/config.mjs` | Single config source: domain, repository URLs, `RELEASES` download URLs (null until a public address exists), `ANALYTICS` switches (off by default), Windows/macOS release facts, page inventory, hreflang, JSON-LD types |
| `tools/build.mjs` | Build script, dependency-free |
| `tools/checks.mjs` | Static release gate: links, anchors, assets, canonical/hreflang, JSON-LD, sitemap, claim guard |
| `tools/shots.mjs` | Browser QA: 19 pages x 7 widths (desktop, tablet, mobile) plus keyboard/ARIA interaction and route assertions |
| `tools/a11y.mjs` | Optional axe-core WCAG audit; skipped when the optional package is absent |
| `tools/live.mjs` | Post-deploy verification against the live Pages origin |
| `tools/analytics-qa.mjs` | Three-layer analytics QA: unit/API contract, real posthog-js SDK with network interception, browser acceptance (consent recovery, provider matrix, UTM expiry, build config validation, artifact privacy scan) |
| `tools/serve.mjs` | Local preview server |
| `tools/snap.mjs` | Section screenshots for visual inspection |
| `tools/assets.mjs` | Generates `og.png` and the touch icon |
| `assets/css/site.css` | Single source of truth for styles (dark brand surface + light product surface) |
| `assets/js/site.js` | Dependency-free: sticky nav, mobile menu, tabs, FAQ, active-section highlight, sidebar TOC highlight, copy buttons |
| `assets/js/analytics.js` | Dependency-free, off by default: three-state consent visitor manager shared by independent providers (PostHog events, Cloudflare / 51LA / Baidu pageviews), pinned PostHog SDK with `before_send` allowlist rebuild, whole-record UTM v2 attribution with 90-day physical expiry, per-provider lifecycle states, silent failure |
| `assets/img/` | Workspace design storyboards, social image, brand mark pair — brand assets, not MIT |
| `index.html` `zh/` `download.html` `docs.html` `docs/` `privacy.html` `access.html` `404.html` | **Generated** — do not edit |

`src/` and `tools/` are excluded in `robots.txt`, but remain directly fetchable. This is a public
repository; nothing here is secret.

## Adding a page

1. Add an entry to `PAGES` in `tools/config.mjs` (`key` / `src` / `out` / `lang` / `title` / `desc` / `jsonld`, plus `navKey` when it is a top-level nav page).
2. Create `src/pages/<name>.<lang>.html`. Links are never hard-coded: the build computes
   `{{p}}`, `{{home}}`, `{{downloadUrl}}`, `{{docsUrl}}`, `{{docsQuick}}`, `{{docsConnect}}`,
   `{{docsBaseline}}`, `{{docsVerify}}`, `{{privacyUrl}}` and `{{accessUrl}}` relative to the
   page being built, so nested pages stay in their own language tree.
3. Run `npm run build`. Sitemap, hreflang, JSON-LD and the `aria-current="page"` nav state follow automatically.

An unresolved `{{key}}` in a template throws during the build — a missing placeholder cannot
reach production silently.

## Download URL

`RELEASES.windows` and `RELEASES.macos` in `tools/config.mjs` are the only places package URLs are
written. While a value is `null`, that card renders a disabled, clearly-marked "opening soon"
button (no invented link, no empty href). Put a real URL there and rebuild: the button becomes a
real download link and `tools/checks.mjs` flips its assertion to require that URL. Both the Windows
build and the Experimental Apple Silicon macOS build currently use the pending state; the macOS
card carries the same download button, marked Experimental.

## Docs & privacy layout

Docs pages and the security page share a two-pane shell (`.mk-docshell`): a sticky directory on the
left (`212px`) and the article on the right. The shell uses the same 1200px wrap and 24px gutter as the
homepage, and starts at the same visual offset as jumping to a homepage anchor (`#capability`), so the
left edge and the top of the page line up with the product sections. Below 900px the sidebar collapses
into a native `<details>` menu above the article; the 7-width browser QA includes tablet widths
(`1024` / `768`) to keep that true.

## Conventions

**Language policy.** Developer-facing material — README, commit messages, code comments,
issue templates, tool output — is English. Site copy is bilingual: `index.html` / `access.html` /
`privacy.html` are English, `zh/*` are Simplified Chinese, with reciprocal `hreflang` links.
Product strings that are legitimately Chinese (page titles, descriptions, demo data) may live
inside `tools/config.mjs` and `assets/js/site.js`; `tools/checks.mjs` enforces this by scanning
**comments only**.

**Honesty rules.** These are commitments printed on the pages; do not soften them when editing copy:

- **Capability claims are tiered.** Shipped / in validation / planned. Never present in-validation
  or planned work as something an early-access user will receive.
- **No unmeasured numbers.** No setup times, success rates or per-run model costs without
  measured data. `tools/checks.mjs` blacklists the specific over-promises already removed.
- **All demo data is labeled illustrative.** The home page storyboard and the three demo tabs are
  constructed examples, not records of a real run.
- **No customer logo wall.** There are no customers who can be named, so none are shown.
- **No pricing is published.** No plan is purchasable, no payment happens on this site, and no
  price tier is shown.
- **JSON-LD carries no `Offer` until billing exists.** Search engines read `Offer` as a live
  price; the static gate fails the build if one reappears.
- **With BYOK, verdicts never pass through a model.** A self-supplied key may eventually help
  propose expectations; execution and verdict computation are deterministic, and the current
  engine makes zero model calls.
- **Early access uses no signup form.** Requests are public GitHub issues, so the applicant keeps
  a searchable thread. The access page states explicitly that source code, repo tokens, model API keys,
  production credentials and customer data are never requested.
- **Security copy states boundaries, not absolutes.** No "data never leaves the device under any
  circumstances"; the security page lists what the current version does and what it does not include.
- **The site collects nothing automatically by default.** Analytics requires two independent gates:
  the operator must configure at least one provider with a valid public value in `ANALYTICS`
  (`tools/config.mjs`, or `RG_*` environment variables / an untracked `.env`; see `.env.example`),
  AND the visitor must explicitly allow analytics on the privacy page
  (`rg_analytics_consent = analytics_allowed`; default is essential_only, withdrawal is immediate).
  Each provider is configured and validated on its own; one being off, misconfigured or failing never
  blocks another. Invalid or secret-format values fail the build; no cookies, no font CDN, no
  third-party request in the default build — verifiable request by request in the browser network
  panel. Hosting logs belong to GitHub. Event dictionary and metric definitions:
  `docs/ANALYTICS-EVENTS.md`. Local analytics behaviour QA: `npm run analytics-qa`.

## Analytics

Providers (all off until configured AND allowed by the visitor):

| Provider | Role | Official loader | Default state |
| --- | --- | --- | --- |
| PostHog Web | 5 allowlisted conversion events | `cdn.jsdelivr.net/npm/posthog-js@<pinned>/dist/array.js` | off; `before_send` rebuilds each payload from the 13-property allowlist |
| Cloudflare Web Analytics | pageviews | `static.cloudflareinsights.com/beacon.min.js` | off |
| 51LA V6 | pageviews (China market candidate) | `sdk.51.la/js-sdk-pro.min.js` | off by default; no id/ck in the repository. Production can enable it through Repository Secrets at build time (`docs/ANALYTICS-PRODUCTION.md`) |
| Baidu Analytics | pageviews (China market supplement) | `hm.baidu.com/hm.js?<siteId>` | off by default; no site id in the repository. Production can enable it through Repository Secrets at build time (`docs/ANALYTICS-PRODUCTION.md`) |

Withdrawal is immediate for every started provider: PostHog is opted out and its mirrored consent
keys (`rg_analytics_ph_consent`, `rg_analytics_ph_consent_out_at`) are deleted; Cloudflare, 51LA and
Baidu script nodes are removed and future loads are blocked. Those three vendors publish no
client-side stop call, so a pageview already sent during the current page load cannot be recalled
(stated in the privacy policy and `docs/ANALYTICS-EVENTS.md`).

**Vendor pageview SDKs disclose the page address and set cookies.** Cloudflare, 51LA and Baidu are
the vendors' own official scripts. Once allowed, the Baidu and 51LA SDKs send the current page
address (including its query string, e.g. UTM parameters in the link) to their servers and write
first-party cookies / local storage on this site's domain (Baidu: `Hm_lvt_*`, `Hm_lpvt_*`,
`HMACCOUNT`, `localStorage Hm_lvt_*`; 51LA: `__51uvsct__*`, `__51vcke__*`, `__51vuft__*`,
`__vtins__*`). The site cannot rewrite that and does not delete vendor-written cookies on
withdrawal. The privacy page and `docs/ANALYTICS-EVENTS.md` §5.1 state this; PostHog events are
different — their payloads never carry the full URL.

Cloudflare, 51LA and Baidu are pageview-only SDKs that count once per script execution, so each is
loaded **at most one script per page load**: a repeated allow, a withdraw followed by a re-allow on
the same page, or a withdraw while the script is still in flight never appends a second script
(51LA's `LA.init` also runs at most once per page load); a re-allow reuses the SDK that already
loaded and reports `INITIALIZED` again. A failed load is terminal for that page load. When the page
already carries an SDK node from another source (a manual install), the provider reports `EXTERNAL`
and nothing is appended. Rules and state table: `docs/ANALYTICS-EVENTS.md` §2.1.

**PostHog SDK pin and upgrade process.** `ANALYTICS.posthog.sdkVersion` / `sdkUrl` in
`tools/config.mjs` default to `1.467.12` and `https://cdn.jsdelivr.net/npm/posthog-js@1.467.12/dist/array.js`;
`tools/build.mjs` rejects any `sdkUrl` that is not exactly that versioned URL, and
`assets/js/analytics.js` re-checks the same shape at runtime. Upgrading:

1. `npm install --save-dev --save-exact posthog-js@<new-version>` (updates `package.json` + lockfile).
2. Set `RG_POSTHOG_SDK_VERSION=<new-version>` (or edit the default in `tools/config.mjs`); keep
   `RG_POSTHOG_SDK_URL` empty so the versioned URL is derived, or set it to the exact derived URL.
3. `npm run build` and `npm run analytics-qa` — the QA loads the real `node_modules/posthog-js`
   bundle and fails if the SDK starts sending non-allowlisted properties or changes the payload shape.
4. If the SDK's `before_send` contract or consent key behaviour changes, update `assets/js/analytics.js`
   and the privacy page text in the same change.

### Local real-account config (untracked)

Real 51LA / Baidu ids live only in a local file that git ignores (`.env.*`, so
`.env.accounts.local` works and `.env.example` stays tracked). Copy it to `.env`, switch on only
what you are testing, build, and delete `.env` again:

```bash
cp .env.accounts.local .env            # then set RG_ANALYTICS_ENABLED=1 and the provider switch
npm run build                          # embeds the public ids into window.RG_ANALYTICS_CONFIG
rm .env && npm run build               # back to the analytics-off baseline
```

The default gates (`npm run check`, `npm run analytics-qa`) require an analytics-off build, so
never run them while `.env` enables a provider — an enabled `.env` overrides the env vars the QA
spawns the build with. `docs/ANALYTICS-REAL-ACCOUNT-INTEGRATION-REPORT.md` records the local
verification done with the real accounts.

### Production: Repository Secrets (build-time, never committed)

`.github/workflows/pages.yml` reads four Repository Secrets in one step and hands the build the
same `RG_*` variables a local `.env` would set:

| Secret | Meaning |
| --- | --- |
| `RG_ANALYTICS_ENABLED` | explicit master switch; must be exactly `1` |
| `RG_51LA_ID` | 51LA console app id |
| `RG_51LA_CK` | 51LA console ck (browser-side init value, public once live) |
| `RG_BAIDU_SITE_ID` | hex site id after `hm.js?` in the Baidu install code |

`tools/ci-analytics.mjs` turns them into one `enabled=1|0` flag: on only when the master switch is
`1` **and** all three identifiers are present; anything missing keeps every provider off (never a
half-enabled config); a malformed identifier fails the build validation with no echo. Secrets are
passed as `env:` only — never on a command line, never printed, and the workflow has no
`pull_request` trigger. The ids are public browser identifiers: the deployed HTML carries them in
`window.RG_ANALYTICS_CONFIG`. Step-by-step operator's manual: `docs/ANALYTICS-PRODUCTION.md`.

## QA

```bash
npm run check          # static gate, no browser needed
npx playwright install chromium   # once, for the browser checks
npm run analytics-qa   # real SDK + network interception; no server needed
npm run serve          # in another terminal
npm run shots
npm run a11y           # optional, needs npm i -D @axe-core/playwright
```

| Layer | Assertions |
| --- | --- |
| `analytics-qa.mjs` | 19 scenario groups (adds the Repository Secrets contract: missing / partial / complete / malformed) (unit/API consent contract, default-off isolation, essential_only zero requests, real-SDK allow flow with exact minimal payload, withdrawal, allowed→denied→allowed recovery on the same page / reload / legacy opt-out, races during SDK loading and init failure, PostHog × Cloudflare on/fail/off matrix, 51LA-only / Baidu-only / secret-key rejection, **Baidu lifecycle** (allow→withdraw→allow, repeated allow, denied cold start, withdraw while in flight, external hm.js node, terminal failure, reload), **51LA lifecycle** (one SDK, one `LA.init`, withdraw/re-allow, in-flight withdraw, external node, failure, reload), **Cloudflare beacon lifecycle**, **provider switches** (master switch off loads neither; both on stay independent), UTM v2 whole-record + 90-day physical expiry + legacy migration, default-build artifact privacy scan, build-time config validation without echoing values) |
| `checks.mjs` | Every internal link and anchor resolves; every `src` / SVG symbol exists; canonical uses the directory form; self + reciprocal + x-default hreflang; JSON-LD parses, has the right type and **no `Offer`**; sitemap hreflang and directory-form URLs; no sub-12px font sizes; English code comments; banned capability/cost claims, internal release-management wording and absolute security promises cannot return; hero copy + buttons, unified nav (4 items + language switch, `aria-current="page"`), footer without the source-repo link, download facts (`v0.3.1` / `Setup.exe` / macOS `Experimental` / pending state), all seven security sections and the docs back-link guard |
| `shots.mjs` | 19 pages x 7 widths (1440 / 1080 / 1024 / 820 / 768 / 390 / 320): status 200, zero horizontal overflow, rendered min font >= 12px, zero broken images, zero console errors, zero external requests, zero failed requests; skip link is the first Tab stop; demo tabs enforce a single `aria-selected`, `aria-labelledby`, roving tabindex and Arrow/Home/End keys; FAQ accordion keeps one item open; mobile menu `aria-expanded`, Escape and outside click; nav/download/privacy routing stays in the current language; hero buttons resolve; download cards, docs shell (left directory + right content, column/top alignment with a homepage anchor) verified |
| `a11y.mjs` | Optional axe-core WCAG 2.0/2.1 A+AA scan. Not a required dependency, so the zero-dependency build is preserved; structural a11y is always covered by `shots.mjs` |

Browser checks wait on real conditions (font readiness and CSS animation completion) instead of a
fixed sleep, and always close the browser in a `finally` block. Any violation exits non-zero.
Screenshots land in `shots/` (gitignored).

## License

**Code is MIT** — see `LICENSE`: build tooling, `src/layout.html`, `src/sprite.svg`,
`assets/css/site.css`, `assets/js/site.js`, and the HTML/CSS structure of the generated pages.

**Brand assets are not MIT** and may not be reused to market another product without permission:
the product name and wordmark, `assets/img/workspace-*.png` (Local Workspace design storyboards), `assets/img/og.png`,
`assets/img/apple-touch-icon.png`, `assets/img/favicon.ico`, and all site/product copy in
`src/pages/*.html`, `src/ui.json` and the generated pages.

This is a public GitHub Pages site, so those assets can still be viewed and downloaded. The
notice above states the license; it is not a technical access restriction.

© 2026 Regression Guard
