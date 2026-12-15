# magpie-cloudflare-workers-ai

Cloudflare Workers AI provider 插件（magpie / OpenCode 1.x & 2.x）。

这是社区包 `@magpie-community/opencode-cloudflare-workers-ai-auth`（0.0.8）的**加固分叉**：
同渠道、同 provider id（`cloudflare-workers-ai`），但修复了一批契约与健壮性 bug，并全量补充官方模型目录。

> 与官方社区包共用同一 provider id。二者只装一个：装了我们这个就不用装社区那个，反之亦然。
> 换过来时凭据（API Token + Account ID）可直接沿用。

## 与社区 0.0.8 的差异

| 维度 | 社区 0.0.8 | 本包 0.1.0 |
|---|---|---|
| 启动模型目录 | 每次 `config()` 都请求 models.dev，离线/失败时 0 models | 内置官方文档静态兜底目录，`config()` 零网络、永远有模型 |
| 目录规模 | 随 models.dev（当前个别模型/滞后） | 43 个官方 Text Generation 模型（含 DeepSeek V4.1 Flash 1214 等最新），能力/上下文/价格/付费标记来自官方模型页 |
| 实时目录 | models.dev，失败立即用旧缓存 | models.dev + 静态兜底合并，动态覆盖静态；成功 10 分钟、失败 30 秒的缓存与去重 |
| 未登录 | `loader()` 返回 `{}` → 宿主用占位 key 直连 | 显式 `401 + X-Magpie-Sign-In: expired + sign_in_required`，零上游请求 |
| 错误 | 绝大多数原样透传（含 gzip 头、200 JSON 错误信封会被当正文吞掉） | 归一化：429 必带 Retry-After（spent-alloc 到次日 UTC 午夜 / 其它 30s）、401→expired、403 付费计划→404 模型级、410 弃用→404、上游 5xx→kept、200 JSON 业务错误→502、重包一律删压缩头 |
| 取消/超时 | 无 | Request 已 abort → 499 零上游；上游墙/丢包 → 504；网络失败 → 503 kept + Retry-After 5 |
| SSE | 直通（挂死可能被当作成功流） | 直通 + 可选空闲看门狗：长时间无 `data:` 帧会抛错而不是静默截断 |
| 流式用量 | 未补 | `stream:true` 自动补 `stream_options.include_usage` |
| 登录校验 | 任意字符串都通过 | `authorize()` 会调 `/user/tokens/verify` 拒掉失效 token（网络不通不阻断登录），强制 32 位 hex Account ID，`type` 放在对象末尾 |
| 多账号 | metadata 无 accountId/uid | 成功对象带 `uid=accountId` + `accountId` 显示名，过期自动顶替 |
| 用量 | 未缓存、无并发去重 | 每账号 60s 成功 / 5s 失败缓存 + inflight 去重；Free 计划标 `free`，用量百分比计入线路 |

## 安装（magpie）

```sh
# 方式一：GitHub 直接装（本仓库）
magpie plugin add github:nircikt/magpie-cloudflare-workers-ai

# 方式二：本地目录
magpie plugin add D:/work/magpie-cloudflare-workers-ai
```

装完后：`/providers` → Cloudflare Workers AI → 登录 → 填 **API Token**（需 `Workers AI:Edit` 权限）和 **Account ID**（32 位 hex，登录框留空则用插件 `accountId` 选项）。

模型直接可用，最新 DeepSeek / GLM / Kimi / Qwen 等都在列表里，付费模型带 `(Paid)` 标记。

## 选项（`plugin add` 时传入或改 plugin 配置）

- `accountId`：32 位 hex，账号未在登录框填时的默认值。
- `apiKey`：可选静态 Token（一般仍建议走登录）。
- `baseTemplate`：默认 `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1`。
- `timeoutMs`：上游连接/首字节超时，默认 60000。
- `idleTimeoutMs`：SSE 空闲看门狗，默认 120000；设 0 关闭。
- `discoveryTTLMs`：目录缓存成功 TTL，默认 600000。
- `allowUnknownModels`：`true` 时放行目录里没有的模型（默认严格，返回 404 模型级错误）。
- `includeUsage`：`false` 时不自动补 `include_usage`。
- `verifyToken`：`false` 时跳过登录时的 token 校验。

## 限额处理

Workers AI 每天共享 10,000 Neurons 免费额度，00:00 UTC 重置：

- `usage` 通过 GraphQL Analytics 读当天真实 `totalNeurons`（token 需 `Account Analytics → Read`），否则显示“≤10,000/day”提示。
- 免费额度耗尽返回 429 code 3036 → 自动带 `Retry-After` 到下一天 00:00 UTC，不会把账号打下线。
- 付费计划超量照常路由（`aside`），不卡账号。

## 开发

```sh
node --test test/*.test.mjs   # 单元/回归测试
node scripts/check.mjs        # 发布前自检（契约真值 + 全源码扫描 + 编码纪律）
```

`src/static-catalog.mjs` 由官方模型文档生成（见 `tools/`，含抓取脚本与原文快照，仅用于审计，不入包）。

## 数据与来源

- 能力、上下文、价格、是否付费：Cloudflare Workers AI 官方模型页（2026-12-15 抓取）。
- 输出长度上限：models.dev。
- 目录以官方文档为兜底，models.dev 为实时增量，动态覆盖静态。

MIT License。
