/**
 * Site configuration: domain, repository URLs and the page inventory live here only.
 * To move to a custom domain, set baseUrl to https://your-domain/ (trailing slash required)
 * and rerun npm run build; canonical, og:url, sitemap and llms.txt update together.
 */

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
 * Page inventory. src is the template (with {{placeholders}}); out is the built path
 * relative to the repository root, which is also the site root.
 * alt / altLang drive reciprocal hreflang links; jsonld selects the structured-data type.
 */
export const PAGES = [
  {
    src: 'index.en.html',
    out: 'index.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/index.html',
    altLang: 'zh-CN',
    title: 'Regression Guard — did the agent’s change work, and what did it break?',
    desc: 'Regression Guard verifies the business outcome an AI coding-agent change was supposed to deliver, and whether existing business behavior was unintentionally affected. Local-first: deterministic checks, evidence bound to a code version, PASS / FAIL / UNKNOWN where UNKNOWN is never a pass, and a real Local Workspace. Windows installer and host integration are still being validated.',
    jsonld: 'software',
  },
  {
    src: 'index.zh.html',
    out: 'zh/index.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'index.html',
    altLang: 'en',
    title: '稳改（Regression Guard）— Agent 改完，功能做对了吗？改坏了什么？',
    desc: '稳改（Regression Guard）在代码变更后验证目标业务结果是否达成，并检查原有业务行为是否被非预期影响。本地优先：确定性检查、绑定代码版本的证据、PASS / FAIL / UNKNOWN（UNKNOWN 永不当作通过），以及真实的本地工作区。Windows 安装包与 Host 集成仍在验收中。',
    jsonld: 'software',
  },
  {
    src: 'access.en.html',
    out: 'access.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/access.html',
    altLang: 'zh-CN',
    title: 'Early Access — Regression Guard',
    desc: 'Regression Guard is inviting a small group of design partners. What runs today, what is built but not yet accepted (Windows installer, WorkBuddy host session), what is planned, what we ask for and what we never collect.',
    jsonld: 'webpage',
  },
  {
    src: 'access.zh.html',
    out: 'zh/access.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'access.html',
    altLang: 'en',
    title: '申请内测 — 稳改（Regression Guard）',
    desc: '稳改（Regression Guard）正在小范围邀请设计合作伙伴。这一页写清：当前能跑什么、哪些已实现但仍待验收（Windows 安装包、WorkBuddy Host 会话）、哪些只是规划、申请要提供什么、我们绝不收集什么。',
    jsonld: 'webpage',
  },
  {
    src: 'privacy.en.html',
    out: 'privacy.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/privacy.html',
    altLang: 'zh-CN',
    title: 'Privacy — Regression Guard',
    desc: 'What this website collects (nothing automatically), what an early access request contains, how the local product handles your data (loopback only, no telemetry, no upload path), and what stays on your machine.',
    jsonld: 'webpage',
  },
  {
    src: 'privacy.zh.html',
    out: 'zh/privacy.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'privacy.html',
    altLang: 'en',
    title: '隐私说明 — 稳改（Regression Guard）',
    desc: '这个网站收集什么（不会自动收集任何东西）、内测申请里包含什么、本地产品如何处理你的数据（只监听回环、无遥测、无上传通道），以及哪些内容始终留在你的机器上。',
    jsonld: 'webpage',
  },
  {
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
