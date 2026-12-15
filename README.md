# magpie-cloudflare-workers-ai

Cloudflare Workers AI provider for magpie and OpenCode 1.x/2.x: browser login with automatic API token creation, 43 official text-generation models, offline static catalog, normalized errors, SSE watchdog and daily Neurons usage.

Install:

```sh
magpie plugin add github:nircikt/magpie-cloudflare-workers-ai
```

Log in (recommended):

```sh
magpie plugin login cloudflare-workers-ai
```

Choose browser login and sign in to the Cloudflare dashboard in the temporary Chromium window. The window closes after the scoped API token is created. Manual login accepts an API Token with Workers AI Edit (plus Account Settings Read for plan name and Account Analytics Read for real usage) and a 32-hex Account ID; a blank ID uses the `accountId` option.

Verify with: `magpie plugin list`, `magpie providers`, `magpie provider test cloudflare-workers-ai`, `magpie models`.

Provider options: `accountId`, `apiKey`, `baseTemplate`, `timeoutMs` (default 60000), `idleTimeoutMs` (default 120000, 0 disables), `discoveryTTLMs` (default 600000), `allowUnknownModels`, `includeUsage`, `verifyToken`.

Daily free quota is 10,000 shared Neurons, resetting at 00:00 UTC. `usage` reads real daily `totalNeurons` through GraphQL, or shows `≤10,000/day` without Analytics access. Quota exhaustion returns 429 code 3036 with `Retry-After` until the next reset; the account stays online.

Development: `node --test test/*.test.mjs && node scripts/check.mjs`. The static catalog comes from Cloudflare's official model pages and models.dev; audit snapshots and fetch scripts stay in `tools/`.

MIT License.