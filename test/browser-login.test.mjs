import test from "node:test";
import assert from "node:assert/strict";
import { CloudflareWorkersAIPlugin } from "../index.mjs";
import {
  CF_PERMISSION_GROUPS,
  browserCloudflareLogin,
  chooseAccount,
  cookieHeaderOf,
  cookiesForCloudflare,
  mintDashboardToken,
  tokenPayload,
} from "../src/browser-login.mjs";

const ACCOUNT_ID = "a".repeat(32);

test("browser auth method is offered first and authorize returns immediately", async () => {
  const plugin = await CloudflareWorkersAIPlugin({}, { accountId: ACCOUNT_ID, verifyToken: false });
  assert.equal(plugin.auth.methods[0].type, "oauth");
  assert.match(plugin.auth.methods[0].label, /浏览器登录/);
  const flow = await plugin.auth.methods[0].authorize();
  assert.equal(flow.url, "https://dash.cloudflare.com/login");
  assert.equal(flow.method, "auto");
  assert.equal(flow.opened, true);
  assert.equal(typeof flow.callback, "function");
});

test("cookiesForCloudflare keeps only cloudflare.com cookies", () => {
  const cookies = cookiesForCloudflare([
    { name: "vses2", value: "x", domain: ".cloudflare.com" },
    { name: "other", value: "y", domain: ".example.com" },
    { name: "empty", value: "", domain: ".cloudflare.com" },
    { name: "dash", value: "z", domain: "dash.cloudflare.com" },
  ]);
  assert.deepEqual(cookies, [
    { name: "vses2", value: "x" },
    { name: "dash", value: "z" },
  ]);
  assert.equal(cookieHeaderOf(cookies), "vses2=x; dash=z");
});

test("chooseAccount prefers the configured account and falls back to the first valid one", () => {
  const accounts = [
    { id: "b".repeat(32), name: "B" },
    { id: ACCOUNT_ID, name: "A" },
    { id: "not-an-account", name: "bad" },
  ];
  assert.equal(chooseAccount(accounts, ACCOUNT_ID).name, "A");
  assert.equal(chooseAccount(accounts, "c".repeat(32)).name, "B");
  assert.equal(chooseAccount([], ACCOUNT_ID), null);
});

test("tokenPayload scopes the token to the account with Workers AI and usage permissions", () => {
  const payload = tokenPayload(ACCOUNT_ID);
  assert.equal(payload.name, "magpie-cloudflare-workers-ai");
  assert.equal(payload.policies.length, 1);
  assert.equal(payload.policies[0].effect, "allow");
  assert.deepEqual(payload.policies[0].resources, { [`com.cloudflare.api.account.${ACCOUNT_ID}`]: "*" });
  assert.deepEqual(payload.policies[0].permission_groups.map((g) => g.id), CF_PERMISSION_GROUPS.map((g) => g.id));
  assert.ok(payload.policies[0].permission_groups.some((g) => g.id === "bacc64e0f6c34fc0883a1223f938a104"));
  assert.throws(() => tokenPayload("bad"), /32 hex/);
});

test("mintDashboardToken posts the dashboard session headers and returns the new token", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({
      success: true,
      result: { id: "token-id", name: "magpie-cloudflare-workers-ai", value: "cf-token-value" },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const minted = await mintDashboardToken({
    atok: "atok-value",
    cookies: [{ name: "vses2", value: "session", domain: ".cloudflare.com" }],
    accountId: ACCOUNT_ID,
    userAgent: "test-agent",
    fetchImpl,
  });
  assert.equal(minted.token, "cf-token-value");
  assert.equal(minted.tokenId, "token-id");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://dash.cloudflare.com/api/v4/user/tokens");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-atok"], "atok-value");
  assert.equal(calls[0].init.headers["x-cross-site-security"], "dash");
  assert.equal(calls[0].init.headers.cookie, "vses2=session");
  assert.equal(calls[0].init.headers["user-agent"], "test-agent");
  assert.equal(calls[0].init.redirect, "manual");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.policies[0].resources[`com.cloudflare.api.account.${ACCOUNT_ID}`], "*");
});

test("mintDashboardToken surfaces Cloudflare errors without leaking the session", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    success: false,
    errors: [{ message: "Authentication error" }],
  }), { status: 403, headers: { "content-type": "application/json" } });
  await assert.rejects(
    () => mintDashboardToken({
      atok: "atok-value",
      cookies: [{ name: "vses2", value: "session", domain: ".cloudflare.com" }],
      accountId: ACCOUNT_ID,
      fetchImpl,
    }),
    /Authentication error/,
  );
});

test("mintDashboardToken rejects a non-string atok", async () => {
  await assert.rejects(
    () => mintDashboardToken({
      atok: true,
      cookies: [{ name: "vses2", value: "session", domain: ".cloudflare.com" }],
      accountId: ACCOUNT_ID,
      fetchImpl: async () => { throw new Error("should not be called"); },
    }),
    /缺少 atok/,
  );
});

test("browserCloudflareLogin reports a missing Chromium browser", async () => {
  await assert.rejects(
    () => browserCloudflareLogin({ findBrowserImpl: () => null }),
    /没有可用的 Chromium 浏览器/,
  );
});
