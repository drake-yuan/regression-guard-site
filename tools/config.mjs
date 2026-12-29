/**
 * Site configuration: domain, repository URLs and the page inventory live here only.
 * To move to a custom domain, set baseUrl to https://your-domain/ (trailing slash required)
 * and rerun npm run build; canonical, og:url, sitemap and llms.txt update together.
 */

/**
 * Minimal untracked-config loader (no dependency). If a local `.env` file
 * exists in the repository root, KEY=VALUE lines are read into the environment
 * WITHOUT overriding variables that are already set in the real environment.
 * `.env` is git-ignored; `.env.example` documents the supported keys. Secret
 * keys (phx_...) are never valid here - the build rejects that format outright.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const envPath = join(ROOT, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export const SITE = {
  name: 'Regression Guard',
  tagline: 'Verify what changed. Protect what must not.',
  baseUrl: 'https://drake-yuan.github.io/regression-guard-site/',
  repo: 'https://github.com/drake-yuan/regression-guard-site',
  issues: 'https://github.com/drake-yuan/regression-guard-site/issues',
  earlyAccessUrl:
    'https://github.com/drake-yuan/regression-guard-site/issues/new?template=early-access.yml',
  year: 2026,
};

/**
 * Release configuration — ONE place for every download fact.
 *
 * `published: true` means the v0.3.2 Release assets exist on GitHub and every
 * URL, byte count and SHA-256 below has been verified against the Release.
 * Sizes and checksums come from release-manifest.json / SHA256SUMS.txt.
 */
export const RELEASE = {
  version: '0.3.2',
  tag: 'rg-v0.3.2',
  published: true,
  releaseDate: '2026-12-29',
  repo: 'https://github.com/drake-yuan/regression-guard-site',
  signing: {
    windows: 'unsigned',
    macos: 'unsigned',
    macosNotarized: false,
    linux: 'unsigned',
  },
  platforms: {
    windows: {
      file: 'RegressionGuard-Setup-0.3.2-x64.exe',
      bytes: 136219354,
      size: '129.9 MB',
      sha256: 'fd90edf67e5f4c0f83a1cf5746267968f416253965b579984142fbdd840a688b',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/RegressionGuard-Setup-0.3.2-x64.exe',
    },
    macos: {
      file: 'RegressionGuard-0.3.2-macOS-arm64.dmg',
      bytes: 181673809,
      size: '173.3 MB',
      sha256: 'f70158431fb604b5105b7429a85b27393673f06526963f6c868672cbeb2cefb6',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/RegressionGuard-0.3.2-macOS-arm64.dmg',
    },
    linuxAppImage: {
      file: 'RegressionGuard-0.3.2-linux-x64.AppImage',
      bytes: 176964896,
      size: '168.8 MB',
      sha256: 'bb9003ace31f0f0739e448f1dfc11f6cdaf81c589d3f5a82835504aa3f59052d',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/RegressionGuard-0.3.2-linux-x64.AppImage',
    },
    linuxDeb: {
      file: 'regression-guard_0.3.2_amd64.deb',
      bytes: 137200412,
      size: '130.8 MB',
      sha256: '42318b3fc77e4f5a5915743e622eb595d566fb868904353ff7147367f6098cc9',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/regression-guard_0.3.2_amd64.deb',
    },
    cliWindows: {
      file: 'regression-guard-windows-x64-v0.3.2.zip',
      bytes: 43899129,
      size: '41.9 MB',
      sha256: '46013ca00785032723ffd937fb30b7b84ed82d5049d3aedbd07b58c7146e3708',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/regression-guard-windows-x64-v0.3.2.zip',
    },
    cliMacos: {
      file: 'regression-guard-macos-arm64-v0.3.2.tar.gz',
      bytes: 47870057,
      size: '45.7 MB',
      sha256: '9a0cdada4db6509e2cf75b6c195712509f0878d03fcc27a2240049f9cd7a8500',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/regression-guard-macos-arm64-v0.3.2.tar.gz',
    },
    cliLinux: {
      file: 'regression-guard-linux-x64-v0.3.2.tar.gz',
      bytes: 53219552,
      size: '50.8 MB',
      sha256: '2e4f4b88762c1ce59b1b3169eca57ebae5481cc854e38456d50c07f59c0d853a',
      url: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.2/regression-guard-linux-x64-v0.3.2.tar.gz',
    },
  },
};

/**
 * Last published, download-verified stable build (rg-v0.3.1). These three URLs
 * were checked with `npm run live`; they stay on the page until v0.3.2 is
 * published, so the download centre never points at a missing file.
 */
export const RELEASES = {
  windows: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.1/RegressionGuard-Setup.exe',
  macos: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.1/RegressionGuard-0.3.1-macOS-arm64.dmg',
  macosCli: 'https://github.com/drake-yuan/regression-guard-site/releases/download/rg-v0.3.1/regression-guard-macos-arm64-v0.3.1.tar.gz',
};

/** v0.3.1 facts verified against the GitHub Release assets (published 2026-12-24). */
export const WINDOWS_RELEASE = {
  version: '0.3.1',
  os: 'Windows 10 / 11',
  arch: 'x64',
  installer: 'Setup.exe',
  file: 'RegressionGuard-Setup.exe',
  size: '129.9 MB',
  bytes: 136206843,
  sha256: '1e22182ab432b85d4123f3cc93f56c07e59c674a25be467da9e54098167b9470',
};

export const MACOS_RELEASE = {
  version: '0.3.1',
  arch: 'Apple Silicon / ARM64',
  dmgFile: 'RegressionGuard-0.3.1-macOS-arm64.dmg',
  dmgSize: '176.5 MB',
  dmgBytes: 185115409,
  dmgSha256: '335984dcf1bbb05e0fd7dbb5c6c2f6670774eacca11c7b493c658d362d41114c',
  cliFile: 'regression-guard-macos-arm64-v0.3.1.tar.gz',
  cliSize: '43.5 MB',
  cliBytes: 45591897,
  cliSha256: '7458395013d16270c2a3ca259c826cf2fefd229ecb6271b13e64b5434f04b3f2',
};

/**
 * Site growth analytics. Single source of truth, OFF by default.
 *
 * Two independent switches must both be true before anything ships:
 *   1. the operator switch below (or the RG_* environment variables),
 *   2. the visitor's explicit consent ('analytics_allowed'), which is the
 *      only state that loads any provider - see assets/js/analytics.js.
 *
 * Every provider is configured and validated on its own: one provider being
 * disabled, misconfigured or failing to load never blocks another.
 *
 * A null/empty id/key means that provider stays off; nothing is injected, no
 * script is loaded and no request is made. Cloudflare Site Tokens, PostHog
 * Project Keys and 51LA / Baidu site ids are public browser identifiers; a
 * PostHog Secret API Key (phx_...) must NEVER be placed here - the build
 * fails outright and analytics.js rejects that format.
 *
 * Environment overrides (checked after the local `.env` file):
 *   RG_ANALYTICS_ENABLED=1
 *   RG_CF_ENABLED=1 / RG_CF_TOKEN
 *   RG_POSTHOG_ENABLED=1 / RG_POSTHOG_PROJECT_KEY / RG_POSTHOG_API_HOST
 *   RG_POSTHOG_SDK_VERSION / RG_POSTHOG_SDK_URL   (pinned, never "latest")
 *   RG_51LA_ENABLED=1 / RG_51LA_ID / RG_51LA_CK / RG_51LA_SDK_URL
 *   RG_BAIDU_ENABLED=1 / RG_BAIDU_SITE_ID
 */
const env = (name) => (typeof process !== 'undefined' && process.env ? process.env[name] || '' : '');
const envFlag = (name) => env(name) === '1';
const phApiHost = env('RG_POSTHOG_API_HOST') || 'https://us.i.posthog.com';

/* PostHog Web SDK version pin. The loader URL is versioned on purpose: an
 * unpinned /static/array.js changes behaviour (auto properties, consent keys,
 * request shape) under the site at any time. Upgrading means editing these two
 * values together and re-running analytics-sdk-qa + analytics-qa. */
const PH_SDK_VERSION = env('RG_POSTHOG_SDK_VERSION') || '1.467.12';
const PH_SDK_URL = env('RG_POSTHOG_SDK_URL')
  || `https://cdn.jsdelivr.net/npm/posthog-js@${PH_SDK_VERSION}/dist/array.js`;

/* 51LA V6 and Baidu Analytics are pageview-only providers for the China
 * market. Both use the official install code: a public site id from the
 * vendor console and the vendor's documented script URL. No ids are guessed
 * or prefilled here. */
const LA51_SDK_URL = 'https://sdk.51.la/js-sdk-pro.min.js';

export const ANALYTICS = {
  enabled: envFlag('RG_ANALYTICS_ENABLED'),
  cloudflare: {
    enabled: envFlag('RG_CF_ENABLED'),
    token: env('RG_CF_TOKEN') || null,
  },
  posthog: {
    enabled: envFlag('RG_POSTHOG_ENABLED'),
    projectKey: env('RG_POSTHOG_PROJECT_KEY') || null,
    apiHost: phApiHost,
    uiHost: phApiHost.replace('.i.posthog.com', '.posthog.com'),
    sdkVersion: PH_SDK_VERSION,
    sdkUrl: PH_SDK_URL,
  },
  la51: {
    enabled: envFlag('RG_51LA_ENABLED'),
    id: env('RG_51LA_ID') || null,
    ck: env('RG_51LA_CK') || null,
    sdkUrl: LA51_SDK_URL,
  },
  baidu: {
    enabled: envFlag('RG_BAIDU_ENABLED'),
    siteId: env('RG_BAIDU_SITE_ID') || null,
  },
  // Visitor consent model. 'essential_only' is the only valid default: the
  // build rejects any other value, analytics only start after the visitor
  // explicitly allows them on the privacy page, and they can be withdrawn at
  // any time (immediately effective).
  consent: {
    default: 'essential_only',
  },
  // GitHub aggregates Release asset downloads itself; the site sends no event.
  githubReleases: {
    enabled: true,
    repo: 'drake-yuan/regression-guard-site',
    tag: 'rg-v0.3.2',
  },
};

/**
 * Page inventory. src is the template (with {{placeholders}}); out is the built path
 * relative to the repository root, which is also the site root. key is the stable name
 * links are computed from (URLs are never hard-coded in templates).
 * alt / altLang drive reciprocal hreflang links; jsonld selects the structured-data type;
 * navKey marks which top-level nav item is the current page.
 */
export const PAGES = [
  {
    key: 'index',
    src: 'index.en.html',
    out: 'index.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/index.html',
    altLang: 'zh-CN',
    navKey: 'product',
    title: 'Regression Guard — did the agent’s change work, and does the business still work as expected?',
    desc: 'Regression Guard independently checks two things after a code change: whether the business outcome the change was meant to deliver was achieved, and whether business behavior that already worked was unintentionally affected. Every verdict maps to runtime evidence. Local-first: deterministic checks, evidence bound to a code version, PASS / FAIL / UNKNOWN where UNKNOWN is never a pass, and a Local Workspace.',
    jsonld: 'software',
  },
  {
    key: 'index',
    src: 'index.zh.html',
    out: 'zh/index.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'index.html',
    altLang: 'en',
    navKey: 'product',
    title: '稳改（Regression Guard）— Agent 改了代码，业务真的按预期工作了吗？',
    desc: '稳改（Regression Guard）在代码变更后独立检查两件事：这次改动要实现的业务结果是否达成，原本正常工作的业务行为有没有受到非预期影响；每个结论都对应实际运行证据。本地优先：确定性检查、绑定代码版本的证据、PASS / FAIL / UNKNOWN（UNKNOWN 永不当作通过），以及本地工作区。',
    jsonld: 'software',
  },
  {
    key: 'download',
    src: 'download.en.html',
    out: 'download.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/download.html',
    altLang: 'zh-CN',
    navKey: 'download',
    title: 'Download Regression Guard for Windows, macOS and Linux',
    desc: 'Download Regression Guard (稳改): Windows 10/11 x64 installer, Apple Silicon macOS DMG, Ubuntu 24.04 x64 AppImage and DEB, plus standalone CLI/MCP packages. Installation steps, checksums, signing status and version notes.',
    jsonld: 'webpage',
  },
  {
    key: 'download',
    src: 'download.zh.html',
    out: 'zh/download.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'download.html',
    altLang: 'en',
    navKey: 'download',
    title: '下载稳改 — Windows · macOS · Linux 客户端',
    desc: '下载稳改（Regression Guard）：Windows 10/11 x64 安装包、Apple Silicon macOS DMG、Ubuntu 24.04 x64 的 AppImage 与 DEB，以及独立 CLI / MCP 包。含安装步骤、校验值、签名状态与版本说明。',
    jsonld: 'webpage',
  },
  {
    key: 'docs-index',
    src: 'docs-index.en.html',
    out: 'docs.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/docs.html',
    altLang: 'zh-CN',
    navKey: 'docs',
    title: 'Docs — Regression Guard',
    desc: 'Regression Guard user guides: quickstart, connect your project, build a business baseline, verify a code change, and frequently asked questions.',
    jsonld: 'webpage',
  },
  {
    key: 'docs-index',
    src: 'docs-index.zh.html',
    out: 'zh/docs.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'docs.html',
    altLang: 'en',
    navKey: 'docs',
    title: '使用文档 — 稳改（Regression Guard）',
    desc: '稳改使用文档：快速开始、接入你的项目、建立业务基线、验证代码修改，以及常见问题。',
    jsonld: 'webpage',
  },
  {
    key: 'docs-quickstart',
    src: 'docs-quickstart.en.html',
    out: 'docs/quickstart.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/docs/quickstart.html',
    altLang: 'zh-CN',
    navKey: 'docs',
    title: 'Quickstart — Regression Guard Docs',
    desc: 'Install Regression Guard for Windows, start the app, check the install, and take the first step in your own project.',
    jsonld: 'webpage',
  },
  {
    key: 'docs-quickstart',
    src: 'docs-quickstart.zh.html',
    out: 'zh/docs/quickstart.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'docs/quickstart.html',
    altLang: 'en',
    navKey: 'docs',
    title: '快速开始 — 稳改使用文档',
    desc: '安装稳改 Windows 版、启动应用、确认安装成功，并在自己的项目里迈出第一步。',
    jsonld: 'webpage',
  },
  {
    key: 'docs-connect',
    src: 'docs-connect.en.html',
    out: 'docs/connect-project.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/docs/connect-project.html',
    altLang: 'zh-CN',
    navKey: 'docs',
    title: 'Connect your project — Regression Guard Docs',
    desc: 'Initialise Regression Guard in your project, connect it to your coding agent over MCP, let the agent find one business behavior, and review what it found.',
    jsonld: 'webpage',
  },
  {
    key: 'docs-connect',
    src: 'docs-connect.zh.html',
    out: 'zh/docs/connect-project.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'docs/connect-project.html',
    altLang: 'en',
    navKey: 'docs',
    title: '接入你的项目 — 稳改使用文档',
    desc: '在项目中初始化稳改，通过 MCP 接入你的 Coding Agent，让它识别一条业务功能，并由你检查识别结果。',
    jsonld: 'webpage',
  },
  {
    key: 'docs-baseline',
    src: 'docs-baseline.en.html',
    out: 'docs/baseline.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/docs/baseline.html',
    altLang: 'zh-CN',
    navKey: 'docs',
    title: 'Build a business baseline — Regression Guard Docs',
    desc: 'What a business baseline is, why you need one, and how to compile an approved business rule into a reusable baseline.',
    jsonld: 'webpage',
  },
  {
    key: 'docs-baseline',
    src: 'docs-baseline.zh.html',
    out: 'zh/docs/baseline.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'docs/baseline.html',
    altLang: 'en',
    navKey: 'docs',
    title: '建立业务基线 — 稳改使用文档',
    desc: '什么是业务基线、为什么需要它，以及怎么把一条批准的业务规则编译成可复用的基线。',
    jsonld: 'webpage',
  },
  {
    key: 'docs-verify',
    src: 'docs-verify.en.html',
    out: 'docs/verify.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/docs/verify.html',
    altLang: 'zh-CN',
    navKey: 'docs',
    title: 'Verify a code change — Regression Guard Docs',
    desc: 'How to verify a change after code was modified, how to read the result, and what PASS, FAIL, UNKNOWN and BLOCKED mean.',
    jsonld: 'webpage',
  },
  {
    key: 'docs-verify',
    src: 'docs-verify.zh.html',
    out: 'zh/docs/verify.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'docs/verify.html',
    altLang: 'en',
    navKey: 'docs',
    title: '验证代码修改 — 稳改使用文档',
    desc: '改完代码后怎么启动验证、怎么读结果，以及 PASS、FAIL、UNKNOWN 与 BLOCKED 分别意味着什么。',
    jsonld: 'webpage',
  },
  {
    key: 'access',
    src: 'access.en.html',
    out: 'access.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/access.html',
    altLang: 'zh-CN',
    title: 'Early Access — Regression Guard',
    desc: 'Regression Guard is inviting a small group of design partners. What runs today, what is built but not yet accepted, what is planned, what we ask for and what we never collect.',
    jsonld: 'webpage',
  },
  {
    key: 'access',
    src: 'access.zh.html',
    out: 'zh/access.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'access.html',
    altLang: 'en',
    title: '申请内测 — 稳改（Regression Guard）',
    desc: '稳改（Regression Guard）正在小范围邀请设计合作伙伴。这一页写清：当前能跑什么、哪些已实现但仍待验收、哪些只是规划、申请要提供什么、我们绝不收集什么。',
    jsonld: 'webpage',
  },
  {
    key: 'privacy',
    src: 'privacy.en.html',
    out: 'privacy.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/privacy.html',
    altLang: 'zh-CN',
    navKey: 'privacy',
    title: 'Security & privacy — Regression Guard',
    desc: 'How Regression Guard handles your local data: local execution, fitting into an existing coding-agent workflow, no model calls in a normal run, verification data stored in a local directory you choose, no default upload, and the limits of the current version.',
    jsonld: 'webpage',
  },
  {
    key: 'privacy',
    src: 'privacy.zh.html',
    out: 'zh/privacy.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'privacy.html',
    altLang: 'en',
    navKey: 'privacy',
    title: '安全与隐私 — 稳改（Regression Guard）',
    desc: '稳改如何处理你的本地数据：本地运行、融入现有 Code Agent 工作流、常规验证不调用模型、验证数据保存在本地目录、没有默认的数据上传，以及当前版本的能力边界。',
    jsonld: 'webpage',
  },
  {
    key: '404',
    src: '404.html',
    out: '404.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/index.html',
    altLang: 'zh-CN',
    title: 'Page not found — Regression Guard',
    desc: 'This page does not exist. The verification report you were looking for is not here.',
    jsonld: 'none',
    noindex: true,
  },
];