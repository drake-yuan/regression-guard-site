# 官网增长数据体系 · 事件字典与统计口径

- 适用对象：稳改（Regression Guard）官网 https://drake-yuan.github.io/regression-guard-site/
- 代码位置：`tools/config.mjs`（唯一配置入口）、`tools/build.mjs`（构建校验）、`assets/js/analytics.js`（运行时模块）、`tools/analytics-qa.mjs`（三层 QA）
- 本文档与代码同步维护；两者不一致时以代码为准，并视为文档缺陷。
- 最近一次架构修订：Analytics 隐私、授权与 Provider 架构修复（独立 Provider 生命周期、真实 SDK `before_send` 最小化、SDK 版本锁定、UTM v2 整条记录语义、51LA / 百度统计作为可选独立 Provider 接入代码但默认 **NOT CONFIGURED**）。
- 真实账户接入前置修复（2026-12-25）：页面访问类 Provider（Cloudflare / 51LA / 百度统计）改为「每次页面加载最多一个 SDK 脚本」——撤回后同页重新授权复用已加载的 SDK（`INITIALIZED`），不再次注入脚本、不重复调用 `LA.init`；同一页面已存在外部 SDK 节点时状态为 `EXTERNAL` 且不追加第二个；加载失败为该次页面加载的终态。

---

## 1. 三层数据架构

```text
官网访客
   |
   +---- Cloudflare Web Analytics      官网基础流量（页面访问、性能）        [可独立开关]
   +---- PostHog Web                   官网转化事件（5 个白名单点击事件）    [可独立开关]
   +---- GitHub Releases               安装包实际下载量（GitHub 侧聚合）
   |
   +---- 51LA V6（中国市场页面访问，可选，默认 NOT CONFIGURED）
   +---- 百度统计（中国市场页面访问补充，可选，默认 NOT CONFIGURED）
```

| 层 | 职责 | 数据 | 明确不负责 |
|---|---|---|---|
| Cloudflare Web Analytics | 流量与页面表现 | 匿名页面访问、性能指标 | 转化事件、下载量 |
| PostHog Web | 官网转化 | 5 个白名单点击事件及其固定属性 | 页面浏览量口径（以 Cloudflare 为准）、下载成功 |
| GitHub Releases | 实际分发 | Release Asset 下载计数 | 独立用户数、官网行为 |
| 51LA V6 / 百度统计（可选） | 中国市场的页面访问补充 | 页面访问（PV） | 转化事件、下载量、跨站追踪 |

三层职责互补，**不同系统的数据不得相加**。51LA 与百度统计是**可选的页面访问来源**，不是转化事件来源；它们默认未配置（`NOT CONFIGURED`），代码中不包含任何真实 ID。

## 2. 启用条件（双重门控 + Provider 独立）

统计脚本要真正加载并发送数据，必须同时满足：

1. **站点运营方启用**：`tools/config.mjs` 的 `ANALYTICS` 主开关 `enabled` + **对应 Provider 自己的开关** + 该 Provider 的有效公开凭证（或等效的 `RG_*` 环境变量 / 未跟踪 `.env`）。启用但凭证非法时**构建直接失败**；`phx_` Secret Key 一律拒绝；构建日志不回显任何凭证值。
2. **访客明确授权**：`localStorage.rg_analytics_consent === 'analytics_allowed'`（缺省或旧开关 `rg_analytics_opt_out=1` 均视为未授权）。

**每个 Provider 独立**：有自己的配置校验函数（`phConfigured` / `cfConfigured` / `laConfigured` / `bdConfigured`）、自己的加载逻辑、自己的失败处理；一个 Provider 关闭、配置非法或加载失败，**绝不会阻塞或连带禁用另一个**。

访客授权为三态（所有已配置 Provider 共享同一授权状态，不存在一套被允许另一套仍在发送）：

| 状态 | 含义 | 行为 |
|---|---|---|
| `essential_only` | 默认值。未做选择 | 不加载任何第三方脚本，不发送任何事件，不写归因存储 |
| `analytics_allowed` | 访客在隐私页明确允许 | 已配置的 Provider 各自加载；PostHog 事件开始发送 |
| `analytics_denied` | 访客明确拒绝 | 同 essential_only，且立即清除归因存储 |

继续浏览**不等于**同意。旧的手动开关 `localStorage.rg_analytics_opt_out=1` 仍被尊重，等价于拒绝；访客显式选择允许时会移除该旧开关。

### 2.1 Provider 生命周期

`window.RGAnalytics.getProviderStates()` 返回 `{posthog, cloudflare, la51, baidu}`，每个取值为：

| 状态 | 含义 |
|---|---|
| `UNINITIALIZED` | 尚未启动（未配置 / 未授权 / 首次加载前） |
| `LOADING` | 脚本请求已发出，等待加载 |
| `INITIALIZED` | 已加载并初始化成功（同一页面重新授权复用已加载的 SDK 时也回到此状态） |
| `FAILED` | 加载失败（网络错误 / 404）或初始化抛错；静默降级，页面功能不受影响；**该次页面加载内为终态，不重试**（刷新页面才是新的生命周期） |
| `DISABLED` | 曾启动/初始化，因撤回授权或加载期间撤回而被停用 |
| `EXTERNAL` | 仅 51LA / 百度：页面上已存在其他来源创建的 SDK 脚本节点（如手工安装代码），RG 不追加第二个 SDK、不调用 `LA.init`，也不认为该 SDK 归自己管理 |

`init` / `withdraw` 均幂等：重复授权不会重复插入脚本或重复绑定点击监听（不会重复 PV、重复事件）。

#### 2.1.1 每次页面加载最多一个 SDK（页面访问类 Provider）

Cloudflare beacon、51LA V6、百度统计 `hm.js` 都是「脚本一执行就自动计一次页面访问、且没有客户端停止 API」的服务。因此它们的规则是**每次页面加载（page lifecycle）最多一个 SDK 脚本**：

| 场景 | 行为 | 状态 |
|---|---|---|
| 首次授权 | 追加一个脚本（51LA 加载成功后调用一次 `LA.init`） | `LOADING` → `INITIALIZED` |
| 同一页面重复授权 | 无操作：不追加脚本、不再次 `LA.init` | 保持 `INITIALIZED` |
| 撤回 | 移除脚本节点；本页面加载内不再追加、不再请求 | `DISABLED` |
| 撤回后同一页面重新授权 | **复用已加载的 SDK**，不重新请求、不重复 `LA.init`；被移除的节点不会重新加回（重新插入同一脚本元素会再发一次请求） | `DISABLED` → `INITIALIZED` |
| 加载期间（`LOADING`）撤回 | 状态置 `DISABLED`；in-flight 请求不会因移除节点而取消，仍可能到达并执行；到达时若仍撤回，保持 `DISABLED`（51LA 不调用 `LA.init`）；之后重新授权则复用该 SDK → `INITIALIZED`（51LA 此时才调用一次 `LA.init`） | `DISABLED` |
| 加载失败（404 / 网络错误） | 本次页面加载内不再重试；撤回不改变 `FAILED` | `FAILED` |
| 页面刷新 | 新的页面加载 = 新生命周期：按 `localStorage.rg_analytics_consent` 重新决定是否加载（撤回后刷新不加载） | `UNINITIALIZED` → … |
| 页面已有外部 SDK 节点 | 不追加第二个脚本（两个同站点的 `hm.js` / 51LA SDK 会各计一次 PV）、不调用 `LA.init` | `EXTERNAL`（撤回/重新授权不改变该状态） |

刷新后重新加载是合法的重新授权：刷新前的撤回状态已写入存储，刷新后不加载；刷新后访客再次授权 → 新页面加载一次 SDK。

### 2.2 撤回机制（如实披露）

撤回（改回 essential_only 或拒绝）**立即生效**：

| Provider | 撤回时发生什么 | 局限（已写入隐私页） |
|---|---|---|
| PostHog | 调用 `posthog.opt_out_capturing()`；删除 SDK 授权镜像键 `rg_analytics_ph_consent` 与 `rg_analytics_ph_consent_out_at`；移除点击监听、清空缓冲、删除 `rg_analytics_utm` | 已发出的请求无法收回；SDK 已加载但被 opt-out，重新允许时同一页面直接 `opt_in_capturing({captureEventName:false})` 恢复 |
| Cloudflare | 移除 `#rg-cf-beacon` 脚本节点，本页面加载内不再追加、不再请求 | 官方 beacon 无客户端停止 API；当前页面加载中已经发出的页面访问无法收回；同页重新授权复用已加载的 beacon，不重新请求（不会产生第二次页面访问） |
| 51LA V6 | 移除 `#rg-51la-sdk` 脚本节点，本页面加载内不再追加、不再请求 | 官方 SDK 未提供文档化的客户端停止调用；已发出的页面访问无法收回；同页重新授权复用已加载的 SDK，`LA.init` 整个页面加载只调用一次 |
| 百度统计 | 移除 `#rg-baidu-hm` 脚本节点，本页面加载内不再追加、不再请求 | 官方 `hm.js` 未提供文档化的客户端停止调用；已发出的页面访问无法收回；永远不推送手动 `_trackPageview`；同页重新授权复用已加载的 `hm.js`，不重新请求 |

撤回发生在 SDK 仍在加载（`LOADING`）时：状态立即置 `DISABLED`；加载完成回调会再次检查授权状态，撤回期间到达不会初始化（51LA 不调用 `LA.init`），状态保持 `DISABLED`。再次允许时：已加载的 PostHog 复用并 `opt_in`；页面访问类 Provider 复用已到达的 SDK 并回到 `INITIALIZED`（不发起第二次请求）。

### 2.3 PostHog 数据最小化（真实 SDK `before_send`）

不依赖"只靠 denylist"：`assets/js/analytics.js` 在 `posthog.init` 中设置

- `before_send: sanitizePostHogEvent` —— 在每个请求发出**之前**按白名单重建事件：
  - 只有 5 个白名单事件通过，其余事件直接丢弃（返回 `null`）。
  - `properties` 从零重建：只保留 13 个站点白名单属性（见 §3），再加上 4 个传输必需字段：
    `token`（公开项目 Token）、`distinct_id`（每次页面加载随机生成的 UUID，`persistence: 'memory'`）、`$insert_id`（随机事件 ID）、`$process_person_profile: false`（不创建用户画像）。
  - 页面 URL、来源页、User-Agent、时区、屏幕/视口、语言自动属性、会话 ID、`$set` / `$set_once` 等 SDK 自动装配的属性全部被剥离。
  - 事件顶层只保留 `uuid` / `event` / `properties` / `timestamp`。
- `property_denylist` 作为第二道防线保留。
- 关闭：`autocapture`、`capture_pageview`、`capture_pageleave`、`capture_dead_clicks`、`capture_heatmaps`、`capture_performance`、`capture_exceptions`、`rageclick`、Session Replay、surveys、conversations、product tours、web experiments、外部依赖加载、`person_profiles: 'never'`、`advanced_disable_flags: true`（不请求 `/flags/`）、`respect_dnt: true`、`persistence: 'memory'`。
- SDK 初始即 `opt_out_capturing_by_default: true`；访客允许时调用 `opt_in_capturing({captureEventName: false})`（不发送 `$opt_in` 事件），因此"允许 → 拒绝 → 再次允许"始终可以恢复。
- SDK 版本锁定：`https://cdn.jsdelivr.net/npm/posthog-js@1.467.12/dist/array.js`（`build.mjs` 与 `analytics.js` 都校验必须是 `@x.y.z` 版本化 URL，禁止未锁版本的 `latest` / `/static/array.js`）；升级流程见 README「Analytics」小节。

### 2.4 浏览器本地存储键

| 键 | 写入时机 | 内容 | 撤回/拒绝时 |
|---|---|---|---|
| `rg_analytics_consent` | 访客在隐私页作出选择 | `essential_only` / `analytics_allowed` / `analytics_denied` | 保留（访客选择本身） |
| `rg_analytics_ph_consent` | 仅允许时，由 PostHog SDK 镜像写入 | `"1"`（`consent_persistence_name`） | 立即删除 |
| `rg_analytics_ph_consent_out_at` | 仅 SDK 执行 opt-out 时 | 时间戳 | 立即删除 |
| `rg_analytics_utm` | 仅允许时 | UTM v2 记录（见 §4） | 立即删除 |
| `rg_analytics_opt_out`（旧） | 历史版本遗留 | `"1"` 等价拒绝 | 访客显式允许时删除 |

用户入口：隐私页「产品使用数据与遥测」章节的统计设置控件（`data-rg-consent`），中英文语义一致；站点未启用统计时该控件自动隐藏。

## 3. 事件清单

事件名与任务书表格的映射：`docs_navigation_clicked` → `docs_opened`，`github_link_clicked` → `github_opened`（沿用现有代码命名，语义一致）。

| 事件 | 触发条件（真实 DOM 行为） | 固定属性 |
|---|---|---|
| `product_intro_clicked` | 首页 Hero「了解产品」CTA（锚点 `#capability`） | `placement=hero` + 公共属性 |
| `download_entry_clicked` | 首页 Hero「获取体验版」CTA（进入下载页） | `placement=hero` + 公共属性 |
| `download_clicked` | 下载页 Windows / macOS DMG / macOS CLI-MCP 真实下载按钮 | `platform`、`version`、`package_type`、`placement` + 公共属性 |
| `docs_opened` | 点击使用文档入口（`docs.html` 链接：导航/页脚/正文） | `placement=nav|footer|content` + 公共属性 |
| `github_opened` | 点击 GitHub 外链（仓库、公开 Issue 入口；排除 Release 资产直链） | `placement=nav|footer|content` + 公共属性 |

**公共属性**（每个事件都携带，若值存在）：`page`（站点路由 pathname）、`language`（`en` / `zh-CN`）、`utm_source`、`utm_medium`、`utm_campaign`、`utm_content`（first_touch）、`last_utm_source`、`last_utm_medium`、`last_utm_campaign`（last_touch）。

**传输字段**（SDK 投递必需，不含身份信息）：`token`、`distinct_id`（每次页面加载随机 UUID）、`$insert_id`、`$process_person_profile: false`。

完整 13 个站点属性：`platform`、`version`、`package_type`、`placement`、`page`、`language`、`utm_source`、`utm_medium`、`utm_campaign`、`utm_content`、`last_utm_source`、`last_utm_medium`、`last_utm_campaign`。`utm_term` 只作为原始落地来源参数保存在本地归因记录中，不随事件发送；last_touch 的 `utm_content` 同样不随事件发送（控制属性规模）。

**download_clicked 的属性契约**（由 `tools/build.mjs` 统一生成，中英文与 pending 状态不漂移）：

| 按钮 | platform | package_type | placement |
|---|---|---|---|
| Windows Setup.exe | `windows` | `installer` | `os_card` |
| macOS DMG | `macos` | `dmg` | `os_card` |
| macOS CLI/MCP tar.gz | `macos` | `cli_mcp` | `cli_section` |

`version` 取自构建配置（当前 `0.3.1`）。

**实现机制与保证**：

- 单一 `document` 级事件委托监听，一次点击至多分发一个事件；撤回时移除监听。
- pending（未配置下载地址）按钮是 `<span is-pending>`，不是 `<a>`，**不会产生下载事件**。
- 属性白名单硬编码于 `analytics.js`，自由文本、页面正文、URL 查询串无法进入事件；真实 SDK 的 `before_send` 在发请求前再次重建事件，保证实际出站载荷只有上述字段。
- 所有事件处理与 Provider 启停都包裹在 try/catch 中，统计异常不影响跳转；SDK 加载失败静默降级。
- 未初始化前的点击事件进入有界缓冲（≤20 条），SDK 就绪后一次性 flush；无重试、无重复上报。
- QA 使用真实 `posthog-js@1.467.12` 包（与 CDN 固定 URL 同一文件），拦截并解压每条出站请求，逐字段校验属性白名单与泄露扫描。

**明确不实现的事件**（无真实提交接收端）：`experience_request_submitted`、`interview_interest_submitted`、`feedback_submitted`。点击 GitHub Issue 入口只记录 `github_opened`，绝不记录"提交成功"。将来引入真实提交端时，在服务端确认成功后再单独实现。

## 4. UTM 归因规则（v2 整条记录）

识别的标准参数：`utm_source`、`utm_medium`、`utm_campaign`、`utm_content`、`utm_term`。

存储：`localStorage.rg_analytics_utm`，v2 结构 `{v:2, first, last, firstTs, lastTs}`。

| 规则 | 行为 |
|---|---|
| first_touch | 首次带有效 UTM 的落地确定时**以整条记录写入一次**，此后永不覆盖、永不字段级合并 |
| last_touch | 每次带有效 UTM 的新落地**整条替换**为本次落地值；不保留上一次落地的任何残留字段 |
| 无 UTM 的落地（含直接访问、站内跳转、语言切换） | 不覆盖 first_touch 与 last_touch，不重写记录 |
| 值校验 | 仅接受 `[A-Za-z0-9._-]{1,80}`，超长/非法值丢弃；未知参数不读取、不存储 |
| 90 天 TTL | `firstTs` 与 `lastTs` 各自记录写入时间；读取时分别判断 `now - ts > 90 天`，过期部分置空并**物理写回**（从存储中移除该部分；两部分都过期时整键 `removeItem`） |
| 旧版兼容 | v1 `{first, last, ts}` 读取时映射为 v2（共享 `ts` 同时作为 `firstTs`/`lastTs`）并写回 v2；过期 v1 记录同样删除；损坏的 JSON 记录在下次读取时清理 |
| 授权边界 | 仅 `analytics_allowed` 时读取、写入、过期清理；撤回/拒绝立即删除整个键 |
| 事件携带 | `utm_*` = first_touch（4 个字段）；`last_utm_*` = last_touch（`source/medium/campaign` 3 个字段）；`utm_term` 与 last_touch 的 content 不入事件 |
| 用途边界 | 仅用于匿名来源分析，不做个人身份识别，不做跨站追踪 |

## 5. 隐私边界（硬性）

- 不启用 Session Replay、热图、自动点击采集、自动页面访问、功能开关请求（`advanced_disable_flags: true`）。
- 不构建用户画像（`person_profiles: 'never'`）、不调用 `identify()`、不用邮箱作匿名 ID。
- 本站自身不写 Cookie：PostHog `persistence: 'memory'`；Cloudflare Web Analytics 不使用 Cookie。51LA 与百度统计的官方 SDK 会在本站域名写入第一方 Cookie 与 `localStorage`（见 §5.1），这是 SDK 自身行为。
- 本站自有事件不采集：源代码、Diff、业务契约、Prompt、Agent 对话、项目路径、页面正文、Token、API Key、环境变量、表单正文、邮箱、完整 URL 查询参数、未知参数。
- 不使用浏览器指纹；不使用第三方 Cookie 或跨站追踪。
- 真实 SDK 出站请求经 `before_send` 重建，QA 对请求体做泄露扫描（`LEAKME`/敏感参数/完整 URL/自动属性均不得出现）。该过滤只覆盖 PostHog 事件，不覆盖页面访问类 SDK（见 §5.1）。
- 仓库与默认构建产物不包含任何真实统计 ID；51LA 与百度统计默认 `NOT CONFIGURED`。

### 5.1 第三方页面访问 SDK 的页面地址与 Cookie（如实披露）

`hm.js`（百度统计）与 51LA V6 SDK 加载后按其官方默认行为上报，本站无法在发送前改写：

| 项 | 百度统计 `hm.js` | 51LA V6 |
|---|---|---|
| 自动页面访问携带的地址 | `hm.gif?...&u=<当前页面完整地址>&si=<siteId>`（`u` 含该页查询参数） | `collect-v6.51.la/v6/collect` 的 `cu` 字段 = 当前页面完整地址（含查询参数） |
| 第一方 Cookie（本站域名） | `Hm_lvt_<siteid>`、`Hm_lpvt_<siteid>`、`HMACCOUNT`；另有第三方域 Cookie `HMACCOUNT_BFESS`（`.hm.baidu.com`） | `__51uvsct__<id>`、`__51vcke__<id>`、`__51vuft__<id>`、`__vtins__<id>` |
| `localStorage` | `Hm_lvt_<siteid>` | 无 |
| 撤回授权后 | 移除 `#rg-baidu-hm` 节点、不再发起新请求；已发请求撤不回，已写 Cookie 本站不代删 | 移除 `#rg-51la-sdk` 节点、不再发起新请求；已发请求撤不回，已写 Cookie 本站不代删 |

- 实测口径：2026-12-25 本地 Chromium + 真实账户（`analytics-qa` 的拦截桩不产生这些真实请求；实测证据见 `.workbuddy/analytics-real-account-2026-12-26/`，不进版本库）。
- 由此，隐私页的「不采集完整 URL / 未知查询参数」仅对本站自有事件（PostHog）成立；页面访问类 SDK 的地址与 Cookie 已在隐私页正文写明。
- 站外链接不应携带敏感查询参数；本站页面不依赖任何查询参数。

## 6. 核心指标与口径

| 指标 | 定义 | 分母说明 |
|---|---|---|
| 官网访问量 | Cloudflare Web Analytics 的页面访问口径 | 可选对照：51LA / 百度统计的 PV（仅在中国市场启用时）；不同系统不得相加 |
| 产品介绍点击率 | `product_intro_clicked`（placement=hero）次数 / **首页 Hero CTA 曝光对应的页面访问数** | 无曝光事件，不能计算真实按钮曝光率；只能以首页访问量近似，须在报表中注明 |
| 下载入口点击率 | `download_entry_clicked` 次数 / 对应页面访问数 | 同上 |
| Windows 下载量 | GitHub Release `rg-v0.3.1` 资产 `RegressionGuard-Setup.exe` 的下载计数 | 同一 IP 多次下载会重复计数 |
| macOS 下载量 | 资产 `RegressionGuard-0.3.1-macOS-arm64.dmg` 下载计数 | 同上 |
| CLI/MCP 下载量 | 资产 `regression-guard-macos-arm64-v0.3.1.tar.gz` 下载计数 | 同上 |
| 来源转化率 | 特定 `utm_source` 首次来源的记录中，发生目标点击（如 `download_clicked`）的比例 | 以 PostHog first_touch 属性分组计算 |

**常见误读**：

1. ❌ 把 `download_clicked` 当作下载成功 —— 它只是下载按钮点击，实际下载以 GitHub Release 资产计数为准。
2. ❌ 把 GitHub 下载量除以某个系数当作独立用户数 —— 无依据。
3. ❌ 把多层系统数据（Cloudflare / 51LA / 百度 / PostHog / GitHub）相加得出"总流量" —— 口径不同，不可相加。
4. ❌ 把 `github_opened` 当作体验申请提交量 —— 内测申请走公开 GitHub Issue，站内无提交端，没有提交成功事件。
5. ❌ 把页面访问量当按钮曝光量 —— 站点没有曝光事件，点击率的分母只能是页面访问（近似），必须在报表注明。
6. ❌ 认为"默认关闭"等于"用户已授权" —— 运营方启用与访客授权是两个独立门控，缺一不可。
7. ❌ 认为 51LA / 百度统计已经接入上线 —— 代码已支持独立 Provider，但默认 **NOT CONFIGURED**，填入真实控制台 ID 之前不会加载。

## 7. 配置与部署

配置说明见 `.env.example` 与 README「Analytics」小节；隐私承诺见隐私页 `#telemetry` 章节（中英文）。统计配置变化时，隐私页先于功能上线更新。QA 覆盖见 README「QA」小节与 `tools/analytics-qa.mjs`（19 组场景，真实 SDK + 网络拦截 + 构建校验 + CI Secrets 合同）。

### 7.1 本地（`D:\Code\regression-guard-site`，不提交）

`cp .env.accounts.local .env`（或自建 `.env`，已被 `.gitignore` 的 `.env` / `.env.*` 排除），按需打开：

```dotenv
RG_ANALYTICS_ENABLED=1
RG_51LA_ENABLED=1
RG_51LA_ID=<51LA 控制台 app id>
RG_51LA_CK=<51LA 控制台 ck>
RG_BAIDU_ENABLED=1
RG_BAIDU_SITE_ID=<百度统计 hm.js? 后的 hex site id>
```

`npm run build` 后 `.env` 的现象：产物 `window.RG_ANALYTICS_CONFIG` 变成启用态；`npm run check` / `npm run analytics-qa` 的默认关闭基线会被 `.env` 覆盖而失败 —— 所以测完 `rm .env && npm run build` 回到关闭态再跑门禁。真实 ID 不支持也不允许出现在 Git 跟踪文件 / 提交历史里。

### 7.2 生产：GitHub Actions Repository Secrets 注入

生产**不**通过提交启用态产物来启用统计（那会把 ID 写进 Git 历史）。链路是：

```
push main / workflow_dispatch
  → .github/workflows/pages.yml
      1. npm ci
      2. npm run check            （默认关闭基线，无 RG_* 环境变量）
      3. npx playwright install --with-deps chromium
      4. npm run analytics-qa     （默认关闭基线）
      5. node tools/ci-analytics.mjs   ← 只在这一步读 Secrets，只输出 enabled=1|0
      6. npm run build            ← env 注入（Secrets 仅作 env，不进命令行、不打印）
      7. node tools/stage-site.mjs _site
      8. actions/configure-pages + upload-pages-artifact (_site)
  → deploy job: actions/deploy-pages
```

Repository Secrets（Settings → Secrets and variables → Actions → **Repository secrets** 或同名 **Environment secrets** 配在 `github-pages` 环境上）：

| Secret | 含义 | 是否必填 |
|---|---|---|
| `RG_ANALYTICS_ENABLED` | 显式总开关；仅当值恰好为 `1` 才可能启用 | 必填（要启用就填 `1`） |
| `RG_51LA_ID` | 51LA 控制台 app id | 启用 51LA 所需 |
| `RG_51LA_CK` | 51LA 控制台 ck（浏览器端初始化参数，等同公开） | 启用 51LA 所需 |
| `RG_BAIDU_SITE_ID` | 百度统计 `hm.js?` 后的站点 id | 启用百度统计所需 |

规则（`tools/ci-analytics.mjs` 的 `resolveAnalyticsSwitches`，与本地同一套 `tools/config.mjs` + `tools/build.mjs` 校验）：

| 情况 | 结果 |
|---|---|
| 四个全无 / 总开关不是 `1` | `enabled=0`，构建成功，所有 Provider 关闭（无半启用） |
| 总开关 `1` 但三个 ID 缺任一 | `enabled=0`，构建成功，**全部**保持关闭（不会只开一个） |
| 总开关 `1` 且三个 ID 齐全 | `enabled=1`，build 用现有校验校验值：合法 → 嵌入 `la51` + `baidu`（其余 Provider 仍关闭）；格式错 → **构建失败**，错误信息不回显值 |
| 两个开关（`RG_51LA_ENABLED` / `RG_BAIDU_ENABLED`） | 不由人工配，工作流把 `enabled` 原样传给两者 |

**注意：这些 Secrets 不是秘密**。它们最终会出现在部署出来的 HTML（`window.RG_ANALYTICS_CONFIG`）里，属于浏览器可见的公开标识；Secrets 保护的只是「仓库里/提交历史里不出现配置」与「谁能在仓库设置里改它」。任何能看网页的人都能读到 ID。

Pages 亦需把 **Settings → Pages → Build and deployment → Source** 设为 **GitHub Actions**（`configure-pages` 在旧版「从分支部署」下会失败并给出该提示）；切换后由本工作流独占部署，旧的 `pages build and deployment` 动态任务不再跑。工作流**只在 `push: main` 与 `workflow_dispatch` 触发，没有 `pull_request`**，因此 fork PR 拿不到 Secrets。

### 7.3 生产验证（跑完 `run` 之后）

1. 看 Actions run：`build` 与 `deploy` 两个 job 都 success，`deploy` 输出的页面 URL；`pages` 环境的 deployment sha = 当次 `main` 的 SHA。
2. 打开 `https://drake-yuan.github.io/regression-guard-site/` → 查看源码里 `window.RG_ANALYTICS_CONFIG`：`enabled:true` 且 `la51.enabled` / `baidu.enabled` 为 `true` 才代表启用态上线（否则是关闭态，检查 Secrets 名与 Pages Source）。
3. 用真实浏览器（无痕窗口）先在隐私页**不点允许**：Network 里不应出现 `sdk.51.la` / `hm.baidu.com`；再点「允许统计」：应看到 `https://sdk.51.la/js-sdk-pro.min.js` 与 `https://hm.baidu.com/hm.js?<siteId>`（以及 `collect-v6.51.la` / `hm.gif`），每页各 1 次；再点「仅必要」：不再出现新请求；刷新后按 `rg_analytics_consent` 存储的值生效。
4. 看后台：51LA 控制台「实时/趋势」与百度统计「实时访客/今日趋势」是否出现 `drake-yuan.github.io` 的访问。**SDK 200 ≠ 后台入库**；51LA `collect` 返回 HTTP 212 的语义未获官方确认，只能以后台是否有数据判定。平台统计有分钟级延迟，等几分钟再刷。两者各自计数，不要相加。

### 7.4 关闭 / 回滚

- 关闭：删 `RG_ANALYTICS_ENABLED` 或改成非 `1`（或删掉任一 ID）→ **重跑 workflow**（改一个无关文件并 push，或 Actions → pages → Run workflow）→ 重新部署的产物是关闭态。
- 回滚：Actions → 选上一次成功的 pages run → Re-run；或 `git revert` 对应提交后推 `main`。已部署的 artifact 可重复部署，不需要强推。
- 本地恢复关闭态：`rm .env && npm run build`。