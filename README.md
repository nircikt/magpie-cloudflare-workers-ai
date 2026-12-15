# magpie-cloudflare-workers-ai

Cloudflare Workers AI provider 插件，支持 magpie 与 OpenCode 1.x/2.x。

内置 43 个官方 Text Generation 模型目录，支持浏览器登录自动创建 API Token、流式对话、工具调用、多账号、每日 Neurons 额度读取与完整的错误归一化。

## 功能

- 官方文档静态模型目录：43 个模型，包含 `@cf/deepseek-ai/deepseek-v4.1-flash-1214` 等最新模型，能力、上下文、价格、付费标记齐全。
- `config()` 零网络：离线启动也有完整模型列表。
- 实时目录合并：models.dev 结果覆盖静态目录，成功缓存 10 分钟、失败 30 秒，并发请求去重。
- 浏览器登录：打开一次性 Chromium 窗口登录 Cloudflare 控制台，自动读取会话并创建仅含 Workers AI Write / Account Settings Read / Account Analytics Read 权限的 API Token，成功后自动关闭窗口。
- 登录校验：`/user/tokens/verify` 验证 Token，强制 32 位 hex Account ID，多账号自动轮替。
- 错误归一：429 必带 `Retry-After`（免费额度耗尽到次日 UTC 午夜，其它 30 秒）、401 标记过期、403 付费计划转模型级 404、410 弃用转 404、网络失败 503、超时 504、取消 499、200 JSON 业务错误转 502。
- SSE 空闲看门狗：长时间无 `data:` 帧时主动报错。
- 流式自动补 `stream_options.include_usage`。
- 每日 Neurons 用量：GraphQL 读取真实 `totalNeurons`，每账号 60 秒成功缓存 / 5 秒失败缓存，并发去重。
- 未登录请求直接返回 401，不向 Cloudflare 发请求。

## 安装

```sh
magpie plugin add github:nircikt/magpie-cloudflare-workers-ai
```

或使用本地目录：

```sh
magpie plugin add D:/work/magpie-cloudflare-workers-ai
```

登录（推荐浏览器登录）：

```sh
magpie plugin login cloudflare-workers-ai
```

选择「浏览器登录（自动创建 Workers AI API Token）」，在弹出的临时浏览器窗口里登录 Cloudflare 账号即可。窗口会在 Token 创建成功后自动关闭；登录失败时会保留窗口并在顶部显示原因。

也可以选择手动填写 API Token：

- **API Token**：需要 `Account → Workers AI → Edit` 权限；读取套餐名加 `Account Settings → Read`；读取真实已用 Neurons 加 `Account Analytics → Read`。
- **Account ID**：32 位十六进制，登录框留空则使用插件选项 `accountId`。

## 选项

- `accountId`：32 位 hex，登录框留空时的默认 Account ID。
- `apiKey`：可选静态 Token。
- `baseTemplate`：默认 `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1`。
- `timeoutMs`：上游连接/首字节超时，默认 60000。
- `idleTimeoutMs`：SSE 空闲看门狗，默认 120000，设 0 关闭。
- `discoveryTTLMs`：模型目录缓存成功 TTL，默认 600000。
- `allowUnknownModels`：设为 `true` 时允许目录外模型，默认严格返回 404。
- `includeUsage`：设为 `false` 时不自动补 `include_usage`。
- `verifyToken`：设为 `false` 时跳过登录 Token 校验。

## 额度

Workers AI 每日共享 10,000 Neurons 免费额度，00:00 UTC 重置。

- `usage` 通过 GraphQL Analytics 读取当天真实 `totalNeurons`；没有 Analytics 权限时显示 `≤10,000/day`。
- 免费额度耗尽返回 429 code 3036，自动带 `Retry-After` 到下一天 00:00 UTC，不会把账号打下线。
- 付费计划超量照常路由，不卡账号。

## 开发

```sh
node --test test/*.test.mjs   # 单元/回归测试
node scripts/check.mjs        # 发布前自检
```

`src/static-catalog.mjs` 由官方模型文档生成；`tools/` 保留抓取脚本与原文快照用于审计，不进入发布包。

## 数据来源

- 能力、上下文、价格、是否付费：Cloudflare Workers AI 官方模型页。
- 输出长度上限：models.dev。
- 目录以官方文档为兜底，models.dev 为实时增量，动态覆盖静态。

MIT License.
