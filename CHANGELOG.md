# Changelog

## 0.2.1 (2026-12-15)

- Fixed browser login passing a boolean instead of the real dashboard `atok` header, which made Cloudflare answer `Invalid request headers`.
- Added a guard that rejects non-string atok values before any token-creation request.

## 0.2.0 (2026-12-15)

- Added browser login: opens an isolated Chromium window, waits for Cloudflare dashboard sign-in, creates a scoped API token (Workers AI Write, Account Settings Read, Account Analytics Read) through the dashboard session, and closes the window on success.
- Manual API token login remains available as the second method.

## 0.1.1 (2026-12-15)

- Documentation cleanup: standalone project docs.

## 0.1.0 (2026-12-15)

Initial release.

- Static fallback catalog from Cloudflare official model pages: 43 text-generation models with capability booleans, context windows, prices and paid flags.
- `config()` is offline; `provider.models()` merges live models.dev results over the static catalog with 10 min success / 30 s failure caches and inflight dedupe.
- Login validates tokens with `/user/tokens/verify`, requires a 32-hex Account ID, returns account identity and writes `type` last.
- Relay normalization: 401 for missing sign-in, 499 for cancelled requests, 504 for timeouts, 503 for network failures, 429 with `Retry-After`, 401→expired, paid-plan/410→model-level 404, 200 JSON errors→502, SSE idle watchdog, `include_usage`, compression-header stripping.
- Per-account usage cache, inflight dedupe and real daily Neurons via GraphQL.
- 26 regression tests and `scripts/check.mjs` with 506 assertions.
