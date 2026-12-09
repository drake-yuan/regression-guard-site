/**
 * Site configuration: domain, repository URLs and the page inventory live here only.
 * To move to a custom domain, set baseUrl to https://your-domain/ (trailing slash required)
 * and rerun npm run build; canonical, og:url, sitemap and llms.txt update together.
 */

export const SITE = {
  name: 'Regression Guard',
  tagline: 'Verify the change. Protect what matters.',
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
    title: 'Regression Guard — evidence-backed protection for the business behavior AI changes',
    desc: 'Regression Guard helps developers using AI coding agents discover and protect critical business behavior. Explore a real app in a host-agent session, review evidence-backed rule candidates you confirm, then reuse approved checks on every change with PASS, FAIL or UNKNOWN. Product concept; WorkBuddy is the first host.',
    jsonld: 'software',
  },
  {
    src: 'index.zh.html',
    out: 'zh/index.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'index.html',
    altLang: 'en',
    title: '确信（Regression Guard）— 让 AI 放心写，让每次代码修改都更有把握',
    desc: '确信（Regression Guard）帮助使用 AI Coding Agent 的开发者发现并保护关键业务行为：Host Agent 探索真实应用，你确认有证据的规则候选，之后每次变更复用已批准的检查，给出 PASS / FAIL / UNKNOWN。产品概念；首发 Host 为 WorkBuddy。',
    jsonld: 'software',
  },
  {
    src: 'access.en.html',
    out: 'access.html',
    lang: 'en',
    hreflang: 'en',
    alt: 'zh/access.html',
    altLang: 'zh-CN',
    title: 'Early Design Partners — Regression Guard',
    desc: 'Regression Guard is inviting a small group of design partners. What the engine can do today, what is still being validated with real users, what we ask for and what we never collect.',
    jsonld: 'webpage',
  },
  {
    src: 'access.zh.html',
    out: 'zh/access.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'access.html',
    altLang: 'en',
    title: '早期设计合作伙伴 — 确信（Regression Guard）',
    desc: '确信（Regression Guard）正在小范围邀请早期设计合作伙伴。这一页写清：引擎当前能做什么、哪些能力仍待真实用户验收、申请要提供什么、我们绝不收集什么。',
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
    desc: 'What this website collects (nothing automatically), what an early pilot request contains, and why your model key and source code never reach us.',
    jsonld: 'webpage',
  },
  {
    src: 'privacy.zh.html',
    out: 'zh/privacy.html',
    lang: 'zh',
    hreflang: 'zh-CN',
    alt: 'privacy.html',
    altLang: 'en',
    title: '隐私说明 — 确信（Regression Guard）',
    desc: '这个网站收集什么（不会自动收集任何东西）、早期试点申请里包含什么、为什么模型 Key 与源码不会经过我们。',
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
