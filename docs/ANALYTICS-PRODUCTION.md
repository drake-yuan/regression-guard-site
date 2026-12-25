# 官网统计生产启用操作手册（GitHub Actions Repository Secrets）

- 适用对象：维护 `https://drake-yuan.github.io/regression-guard-site/` 的运营者
- 机制：`.github/workflows/pages.yml` 在构建时把 Repository Secrets 作为 `RG_*` 环境变量交给
  `tools/build.mjs`，产物 HTML 的 `window.RG_ANALYTICS_CONFIG` 因此带上启用态配置；仓库文件与提交历史里
  不出现任何真实 ID / CK
- 相关：`tools/ci-analytics.mjs`（开关解析）、`tools/stage-site.mjs`（发布目录）、`tools/config.mjs`
  （`ANALYTICS` 配置读取）、`tools/build.mjs`（构建校验与嵌入）、`assets/js/analytics.js`（运行时加载与撤回）、
  `docs/ANALYTICS-EVENTS.md`（事件字典与披露）

## 1. 需要配置的四个 Repository Secrets

| Secret 名 | 填什么 | 从哪里拿 |
| --- | --- | --- |
| `RG_ANALYTICS_ENABLED` | 固定填 `1`（只有恰好等于 `1` 才算「明确启用」） | 自己填 |
| `RG_51LA_ID` | 51LA V6 控制台该站点应用的 `id` | 51LA 后台「安装代码」`LA.init({id:"…"})` 里的 id |
| `RG_51LA_CK` | 51LA V6 控制台该站点应用的 `ck` | 同上，`ck:"…"` |
| `RG_BAIDU_SITE_ID` | 百度统计站点 id（纯 hex，16–64 位） | 百度统计后台安装代码 `hm.js?<siteId>` 后面那串 |

填的是控制台原样值：不要带引号、空格或换行（带了会被现有的构建校验判为格式错误而让部署失败）。

配置位置：仓库 **Settings → Secrets and variables → Actions**（Repository secrets）。也可以把同名
secret 放在 `github-pages` Environment secrets 上（环境级 secret 优先于仓库级）。

> **这些不是秘密。** 51LA 的 `ck` 与 `id`、百度 `siteId` 都是浏览器运行参数，最终会被部署出来的 HTML 里
> `window.RG_ANALYTICS_CONFIG` 带上，任何访问者都能读到。Secrets 保护的只是「配置不出现在仓库文件与提交
> 历史里」以及「谁有权在仓库设置里改它」。

## 2. Pages 设置（一次性）

仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**（不是
"Deploy from a branch"）。工作流的 `actions/configure-pages` 在「从分支部署」模式下会失败并提示切换。
切换之后由 `.github/workflows/pages.yml` 独占部署；旧的 `pages build and deployment` 动态任务不再运行。

工作流触发：`push` 到 `main`、以及手动 `workflow_dispatch`（Actions → pages → Run workflow）。
**没有 `pull_request` 触发**，fork PR 永远拿不到 Secrets。

## 3. 启用 / 关闭的规则（`tools/ci-analytics.mjs`）

| 情况 | 结果 |
| --- | --- |
| 四个都没填 / `RG_ANALYTICS_ENABLED` 不是 `1` | `enabled = 0`；构建成功；所有 Provider 关闭 |
| 总开关 `1`，但 `RG_51LA_ID` / `RG_51LA_CK` / `RG_BAIDU_SITE_ID` 缺任意一个 | `enabled = 0`；构建成功；**全部** Provider 保持关闭（不会只开一个，不会生成半启用配置） |
| 总开关 `1` 且三个都填了 | `enabled = 1`；`RG_51LA_ENABLED` 与 `RG_BAIDU_ENABLED` 也设为 1；`tools/build.mjs` 用与本地 `.env` 完全相同的校验校验值：合法 → 嵌入 `la51` 与 `baidu` 的启用配置（PostHog / Cloudflare 仍为关闭，因为它们没有配置）；格式非法 → **构建失败**（错误信息不回显值），不会把错误配置悄悄发上线 |
| 缺配置 / 构建失败 | 缺少统计配置本身不会让构建失败（只是关闭）；只有「填了但格式错」才失败 |

开关解析只读这一步的 `env:`；Secret 不进命令行参数、不写进日志（`tools/analytics-qa.mjs` 的 CI 场景断言了
「构建日志不打印标识符」）。

## 4. 构建与部署流程（`.github/workflows/pages.yml`）

```
build job (ubuntu-latest, Node 24)
  actions/checkout
  actions/setup-node (cache: npm)
  npm ci
  npm run check                 ← 默认关闭基线（这一步没有 RG_* 环境变量）
  npx playwright install --with-deps chromium
  npm run analytics-qa          ← 19 场景 / 1778 断言，默认关闭基线
  node tools/ci-analytics.mjs   ← 唯一读取 Secrets 的步骤，只往 $GITHUB_OUTPUT 写 enabled=1|0
  npm run build                 ← env: RG_ANALYTICS_ENABLED / RG_51LA_ENABLED / RG_51LA_ID /
                                    RG_51LA_CK / RG_BAIDU_ENABLED / RG_BAIDU_SITE_ID（来自 Secrets）
  node tools/stage-site.mjs _site
  actions/configure-pages
  actions/upload-pages-artifact (path: _site)

deploy job (environment: github-pages)
  actions/deploy-pages
```

要点：

- 提交进 `main` 的 HTML **始终是关闭态**（`analytics.enabled=false`，不含任何 ID）；只有 Actions 部署的
  artifact 是启用态。所以 `main` 的产物检查和本地 `npm run check` / `npm run analytics-qa` 永远按关闭基线跑。
- 部署 artifact 不是私密文件：它公开托管在 GitHub Pages 上，HTML 里的 ID 对所有人可见。
- 本地开发/验证方式不变：`cp .env.accounts.local .env` → 打开开关 → `npm run build` → 测完
  `rm .env && npm run build`（详见 `docs/ANALYTICS-EVENTS.md` §7.1）。

## 5. 如何验证正式域名

1. **看 Actions**：Actions → pages → 本次 run，`build` 与 `deploy` 都成功；`deploy` 输出页面 URL；
   `github-pages` environment 的 deployment sha 等于当次 `main` 的 SHA。
2. **看产物配置**：浏览器打开 `https://drake-yuan.github.io/regression-guard-site/` → 查看源码 →
   `window.RG_ANALYTICS_CONFIG` 应是
   `{"enabled":true,…,"la51":{"enabled":true,"id":"…","ck":"…","sdkUrl":"https://sdk.51.la/js-sdk-pro.min.js"},"baidu":{"enabled":true,"siteId":"…"}}`，
   而 `posthog` / `cloudflare` 仍为 `enabled:false`。`enabled:false` 说明 Secrets 没齐或没生效。
3. **看浏览器 Network（无痕窗口）**：
   - 打开任意页面、**不点允许**：不应出现 `sdk.51.la` / `hm.baidu.com` / `collect-v6.51.la` 的任何请求；
   - 进 `/privacy.html`（或 `/zh/privacy.html`）→「统计设置」展开 → 点**允许统计**：应出现
     `https://sdk.51.la/js-sdk-pro.min.js`（200）与 `https://hm.baidu.com/hm.js?<siteId>`（200），随后
     `https://hm.baidu.com/hm.gif?...&si=<siteId>&u=...` 与 `http://collect-v6.51.la/v6/collect?dt=4`；每页各只加载 1 次；
   - 重复点允许：不应再出现新的 SDK 请求；
   - 点「仅必要」或「拒绝」：不再出现新的 `hm.gif` / `collect` 请求；刷新后按 `rg_analytics_consent` 的值生效；
   - 控制台看 Console：应无报错。
4. **看后台（数据入库 ≠ SDK 200）**：
   - 51LA 控制台 → 站点 →「实时/趋势」：是否出现 `drake-yuan.github.io` 的 PV/UV；
   - 百度统计 →「实时访客 / 今日趋势」：是否出现 `drake-yuan.github.io` 的访问；
   - 两个平台各自计数，**不要相加**，也不要求数字相同；统计有分钟级延迟，等待几分钟再刷；
   - 51LA `collect` 接口返回 **HTTP 212**（非 200、空 body），其语义未获 51LA 官方文档确认，不能据此判定成功或失败，只能以后台是否出现数据为准；
   - 只有后台确实看到数据才写「已入库」；看不到就写 `NOT VERIFIED`，不要凭 SDK 请求成功推断。

> 验收时你自己的访问也会被计入后台（只要你在隐私页点了允许），记录时写清测试时间即可。

## 6. 关闭 / 回滚

- **关闭统计**：把 `RG_ANALYTICS_ENABLED` 删掉或改成非 `1`（或删掉任一 ID）→ 重新触发工作流（Actions →
  pages → Run workflow，或 push 任意无关改动）→ 新部署的 artifact 回到全关闭态。浏览器端不再加载任何统计脚本。
- **回滚整个部署**：Actions → 找到上一次成功的 pages run → **Re-run all jobs**（会重新部署那次 commit 的构建）；
  或 `git revert <commit>` 后推 `main`。不需要强推、不需要改写历史。
- **本地回到关闭态**：`rm .env && npm run build`（然后 `npm run check`、`npm run analytics-qa`）。

## 7. 故障排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| workflow 里 `configure-pages` 失败，提示 Pages source 不是 GitHub Actions | 仓库 Pages 仍是从分支部署 | Settings → Pages → Source 改成 GitHub Actions，再重跑 |
| 线上 `RG_ANALYTICS_CONFIG.enabled` 仍是 `false` | Secrets 名写错 / 总开关不是 `1` / 缺了某个 ID | 看 build job 里 `node tools/ci-analytics.mjs` 的日志（它只打印缺了哪个 Secret 的名字） |
| build job 在 `npm run build` 失败，报 `analytics config: …` | Secret 值格式不对（带了引号/空格/换行，或不是 hex 等） | 按 §1 重新粘贴控制台原值；错误信息不会回显值 |
| 线上有 `hm.js` 但后台没有数据 | 平台延迟；域名/站点绑定问题；51LA 212 语义未确认 | 等几分钟再看；确认控制台登记的站点域名包含 `drake-yuan.github.io` |
| `npm run check` 在本地失败，提示 `config.mjs: analytics master switch must default to off` | 本地还有启用态 `.env` | 删掉/清空 `.env` 后重新 `npm run build` |

## 8. 相关不变的隐私约束（不要绕过）

- 未授权（`essential_only`，默认）不加载任何统计 SDK；`analytics_denied` 同理；只有访客在隐私页明确
  「允许统计」才会加载。
- 撤回授权立即移除脚本节点、本站不再发新请求；已发出的请求撤不回，供应商 SDK 写入的 Cookie 本站不代删
  （隐私页中英文与 `docs/ANALYTICS-EVENTS.md` §5.1 已写明）。
- 51LA / 百度 SDK 会把含查询参数的当前页面地址发给各自服务器并把第一方 Cookie 写到本站域名——这段披露
  与 `tools/checks.mjs` 的守卫不得删除。
- PostHog / Cloudflare 未配置，保持关闭；本手册的 Secrets 流程不启用它们。