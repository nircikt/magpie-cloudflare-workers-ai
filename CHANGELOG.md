# Changelog

## 0.1.0 (2026-12-15)

Hardened fork of `@magpie-community/opencode-cloudflare-workers-ai-auth` 0.0.8.

- Added a static fallback catalog generated from Cloudflare's official model pages: 43 text-generation models, including `@cf/deepseek-ai/deepseek-v4.1-flash-1214`, with explicit capability booleans, context windows, prices and paid-only flags. `config()` no longer calls the network.
- `provider.models()` merges the live models.dev catalog over the static baseline; successful discovery is cached for 10 minutes, failures for 30 seconds, with inflight dedupe.
- Login now validates the token via `/user/tokens/verify`, requires a 32-hex Account ID, returns account identity (`uid`/`accountId`) and writes `type` last.
- Relay hardening: explicit 401 for missing sign-in, 499 for cancelled requests, 504 for timeouts, 503 for network failures, normalized 429/401/403/404/410/5xx/200-JSON-error responses, `Retry-After` on every 429, SSE idle watchdog, `include_usage` injection, and compression-header stripping on every rebuilt response.
- Unknown chat models return a model-level 404 instead of throwing; set `allowUnknownModels: true` to bypass.
- Usage reads real daily Neurons from GraphQL, caches per account (60s success / 5s failure), dedupes inflight calls and keeps paid accounts routable.
- Added 26 regression tests and `scripts/check.mjs` with 506 contract assertions.
