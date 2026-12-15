// 受控 Chromium 登录 Cloudflare 控制台并自动创建 Workers AI API Token。
//
// 流程：
//   1. 启动一次性 Chromium profile（不碰日常浏览器数据），打开 dash.cloudflare.com。
//   2. 用户在该窗口登录 Cloudflare（邮箱/Google/2FA 都由用户自己完成）。
//   3. 轮询页面里的 window.bootstrap.atok 与会话，读取账号列表。
//   4. 用页面会话调用 dash.cloudflare.com/api/v4/user/tokens 创建一个
//      仅含 Workers AI Write + Account Settings Read + Account Analytics Read 的 Token。
//   5. 成功后关闭窗口；失败时保留窗口并在页面顶部显示原因。

import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { createServer } from "node:net";

const WIN_EXES = [
  "chrome.exe", "360ChromeX.exe", "360chrome.exe", "360se.exe", "QQBrowser.exe",
  "Brave.exe", "vivaldi.exe", "opera.exe", "SogouExplorer.exe", "2345Explorer.exe",
  "liebao.exe", "Maxthon.exe", "UCBrowser.exe", "Quark.exe", "msedge.exe",
];

export function registryAppPath(exe) {
  if (process.platform !== "win32") return "";
  for (const root of ["HKCU", "HKLM"]) {
    for (const tail of [
      `SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
      `SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
    ]) {
      try {
        const out = execFileSync("reg", ["query", `${root}\\${tail}`, "/ve"], { encoding: "utf8", timeout: 5000, windowsHide: true });
        const line = out.split("\n").find((l) => /REG_SZ/i.test(l));
        const path = line?.split("REG_SZ")[1]?.trim();
        if (path && existsSync(path)) return path;
      } catch {}
    }
  }
  return "";
}

const CHROMIUM_EXES = new Set([
  "chrome.exe", "chromium.exe", "msedge.exe", "360chromex.exe", "360chrome.exe", "360se.exe",
  "qqbrowser.exe", "brave.exe", "vivaldi.exe", "opera.exe", "sogouexplorer.exe", "2345explorer.exe",
  "liebao.exe", "maxthon.exe", "ucbrowser.exe", "quark.exe",
]);

export function isChromiumExe(path) {
  const base = String(path ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return CHROMIUM_EXES.has(base);
}

function regValue(key, value = "/ve") {
  if (process.platform !== "win32") return "";
  const args = value === "/ve" ? ["query", key, "/ve"] : ["query", key, "/v", value];
  try {
    const out = execFileSync("reg", args, { encoding: "utf8", timeout: 5000, windowsHide: true });
    const line = out.split("\n").find((l) => /REG_SZ/i.test(l));
    return line?.split("REG_SZ")[1]?.trim() ?? "";
  } catch {
    return "";
  }
}

export function exeFromCommand(cmd) {
  const s = String(cmd ?? "");
  const quoted = s.match(/"([^"]+\.exe)"/i);
  if (quoted) return quoted[1];
  const bare = s.match(/([^\s"]+\.exe)/i);
  return bare ? bare[1] : "";
}

export function defaultBrowser({ platform = process.platform, lookup = registryAppPath, exists = existsSync, readReg = regValue } = {}) {
  if (platform !== "win32") return null;
  const progId =
    readReg("HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice", "ProgId") ||
    readReg("HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice", "ProgId");
  if (!progId) return null;
  let exe = "";
  for (const root of ["HKCR", "HKLM\\SOFTWARE\\Classes", "HKCU\\Software\\Classes"]) {
    exe = exeFromCommand(readReg(`${root}\\${progId}\\shell\\open\\command`));
    if (exe && exists(exe)) break;
    exe = "";
  }
  if (!exe) {
    const hint = /edge/i.test(progId) ? "msedge.exe"
      : /chrome/i.test(progId) ? "chrome.exe"
      : /quark/i.test(progId) ? "Quark.exe"
      : /firefox/i.test(progId) ? "firefox.exe"
      : "";
    if (hint) {
      exe = lookup(hint);
      if (!exe && hint === "msedge.exe") {
        const pf = process.env["PROGRAMFILES(X86)"] || process.env["ProgramFiles(x86)"] || "";
        const pf64 = process.env.PROGRAMFILES || "";
        const local = process.env.LOCALAPPDATA || "";
        for (const p of [
          win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
          win32.join(pf64, "Microsoft", "Edge", "Application", "msedge.exe"),
          win32.join(local, "Microsoft", "Edge", "Application", "msedge.exe"),
        ]) if (exists(p)) { exe = p; break; }
      }
    }
  }
  if (exe && exists(exe)) return { name: `默认浏览器(${progId})`, path: exe };
  return null;
}

export function browserCandidates({ platform = process.platform, env = process.env, lookup = registryAppPath } = {}) {
  const h = env.HOME || env.USERPROFILE || "";
  const local = env.LOCALAPPDATA || "";
  const roaming = env.APPDATA || "";
  const pf = env.PROGRAMFILES || "";
  const pf86 = env["PROGRAMFILES(X86)"] || env["ProgramFiles(x86)"] || "";
  const add = (list, name, path) => { if (path) list.push({ name, path }); };

  if (platform === "win32") {
    const list = [];
    for (const exe of WIN_EXES) {
      const fromRegistry = lookup(exe);
      if (fromRegistry) add(list, exe.replace(/\.exe$/i, ""), fromRegistry);
    }
    add(list, "Chrome", win32.join(pf, "Google", "Chrome", "Application", "chrome.exe"));
    add(list, "Chrome", win32.join(pf86, "Google", "Chrome", "Application", "chrome.exe"));
    add(list, "Chrome", win32.join(local, "Google", "Chrome", "Application", "chrome.exe"));
    add(list, "Chromium", win32.join(local, "Chromium", "Application", "chrome.exe"));
    add(list, "Chromium", win32.join(pf, "Chromium", "Application", "chrome.exe"));
    add(list, "360极速浏览器X", win32.join(local, "360ChromeX", "Chrome", "Application", "360ChromeX.exe"));
    add(list, "360浏览器", win32.join(local, "360Chrome", "Chrome", "Application", "360chrome.exe"));
    add(list, "360安全浏览器", win32.join(roaming, "secoresdk", "360se6", "Application", "360se.exe"));
    add(list, "QQ浏览器", win32.join(local, "Tencent", "QQBrowser", "Application", "QQBrowser.exe"));
    add(list, "Brave", win32.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"));
    add(list, "Brave", win32.join(local, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"));
    add(list, "Vivaldi", win32.join(local, "Vivaldi", "Application", "vivaldi.exe"));
    add(list, "Opera", win32.join(local, "Programs", "Opera", "opera.exe"));
    add(list, "Opera", win32.join(roaming, "Opera Software", "Opera Stable", "opera.exe"));
    add(list, "搜狗浏览器", win32.join(local, "SogouExplorer", "SogouExplorer.exe"));
    add(list, "2345浏览器", win32.join(local, "2345Explorer", "2345Explorer.exe"));
    add(list, "猎豹浏览器", win32.join(local, "liebao", "liebao.exe"));
    add(list, "Maxthon", win32.join(roaming, "Maxthon3", "Bin", "Maxthon.exe"));
    add(list, "UC浏览器", win32.join(local, "UCBrowser", "Application", "UCBrowser.exe"));
    add(list, "夸克浏览器", win32.join(local, "Quark", "Quark.exe"));
    add(list, "Edge", win32.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"));
    add(list, "Edge", win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"));
    return dedupe(list);
  }

  if (platform === "darwin") {
    return [
      ["Chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
      ["Chromium", "/Applications/Chromium.app/Contents/MacOS/Chromium"],
      ["Brave", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
      ["Edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
    ].map(([name, path]) => ({ name, path }));
  }

  return [
    ["Chrome", posix.join(h, ".config/google-chrome/chrome")],
    ["Chromium", posix.join(h, ".config/chromium/chrome")],
    ["Edge", posix.join(h, ".config/microsoft-edge/msedge")],
  ].map(([name, path]) => ({ name, path }));
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((x) => {
    const key = x.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function findBrowser({ platform = process.platform, env = process.env, exists = existsSync, lookup = registryAppPath, readReg } = {}) {
  const def = defaultBrowser({ platform, lookup, exists, ...(readReg ? { readReg } : {}) });
  if (def && isChromiumExe(def.path)) return def;
  return browserCandidates({ platform, env, lookup }).find((b) => exists(b.path)) ?? null;
}

export async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function cdpSend(ws, id, method, params = {}) {
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      let msg;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (msg.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (msg.error) reject(new Error(msg.error.message || "CDP error"));
      else resolve(msg.result);
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function cdpConnect(pageWsUrl) {
  const ws = new WebSocket(pageWsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP WebSocket 连不上")), { once: true });
  });
  return ws;
}

export async function cdpEvaluate(pageWsUrl, expression) {
  const ws = await cdpConnect(pageWsUrl);
  try {
    const result = await cdpSend(ws, 1, "Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.text || "页面脚本执行失败");
    return result?.result?.value;
  } finally {
    try { ws.close(); } catch {}
  }
}

export async function cdpCookies(pageWsUrl) {
  const ws = await cdpConnect(pageWsUrl);
  try {
    await cdpSend(ws, 1, "Network.enable");
    const result = await cdpSend(ws, 2, "Network.getAllCookies");
    return result?.cookies ?? [];
  } finally {
    try { ws.close(); } catch {}
  }
}

export async function cdpBanner(pageWsUrl, { text, tone = "error" } = {}) {
  const payload = JSON.stringify({ text: String(text ?? ""), tone });
  const expr = `(() => {
    const P = ${payload};
    const ID = "__magpie_login_banner__";
    let el = document.getElementById(ID);
    if (!el) {
      el = document.createElement("div");
      el.id = ID;
      el.style.cssText = [
        "position:fixed","left:0","right:0","top:0","z-index:2147483647",
        "padding:10px 14px","font:14px/1.5 system-ui,-apple-system,'Microsoft YaHei',sans-serif",
        "color:#fff","box-shadow:0 2px 10px rgba(0,0,0,.25)","white-space:pre-wrap",
      ].join(";");
      document.documentElement.appendChild(el);
    }
    el.style.background = P.tone === "ok" ? "#0a7d33" : P.tone === "info" ? "#1b5fbf" : "#b3261e";
    el.textContent = P.text;
    return true;
  })()`;
  try { await cdpEvaluate(pageWsUrl, expr); } catch {}
}

export function cookiesForCloudflare(cookies) {
  const seen = new Map();
  for (const c of cookies ?? []) {
    if (!c?.name || typeof c.value !== "string" || !c.value) continue;
    const domain = String(c.domain ?? "").toLowerCase();
    if (!domain.endsWith("cloudflare.com")) continue;
    seen.set(c.name, c.value);
  }
  return [...seen.entries()].map(([name, value]) => ({ name, value }));
}

export function cookieHeaderOf(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

export function chooseAccount(accounts, preferredAccountId = "") {
  const list = Array.isArray(accounts) ? accounts.filter((a) => a && typeof a.id === "string" && /^[0-9a-f]{32}$/i.test(a.id)) : [];
  if (preferredAccountId) {
    const hit = list.find((a) => a.id.toLowerCase() === String(preferredAccountId).toLowerCase());
    if (hit) return hit;
  }
  return list[0] ?? null;
}

export const CF_PERMISSION_GROUPS = [
  { id: "bacc64e0f6c34fc0883a1223f938a104", name: "Workers AI Write" },
  { id: "c1fde68c7bcc44588cbb6ddbc16d6480", name: "Account Settings Read" },
  { id: "b89a480218d04ceb98b4fe57ca29dc1f", name: "Account Analytics Read" },
];

export function tokenPayload(accountId, name = "magpie-cloudflare-workers-ai") {
  if (!/^[0-9a-f]{32}$/i.test(String(accountId ?? ""))) throw new Error("Account ID must be 32 hex characters");
  return {
    name,
    condition: {},
    policies: [{
      effect: "allow",
      resources: { [`com.cloudflare.api.account.${accountId}`]: "*" },
      permission_groups: CF_PERMISSION_GROUPS.map((g) => ({ id: g.id })),
    }],
  };
}

export async function mintDashboardToken({
  atok,
  cookies,
  accountId,
  userAgent = "",
  name = "magpie-cloudflare-workers-ai",
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
  signal,
} = {}) {
  if (!atok || typeof atok !== "string") throw new Error("Cloudflare 登录会话缺少 atok，请重新登录");
  const cookieHeader = cookieHeaderOf(cookiesForCloudflare(cookies));
  if (!cookieHeader) throw new Error("没有读取到 Cloudflare 登录 Cookie");
  const cookieValue = cookieHeader;
  const payload = tokenPayload(accountId, name);
  const res = await fetchImpl("https://dash.cloudflare.com/api/v4/user/tokens", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-atok": String(atok),
      "x-cross-site-security": "dash",
      cookie: cookieValue,
      ...(userAgent ? { "user-agent": String(userAgent) } : {}),
    },
    body: JSON.stringify(payload),
    redirect: "manual",
    signal: timeoutSignal(timeoutMs, signal),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (res.status !== 200 || !json?.success || !json?.result?.value) {
    const detail = json?.errors?.[0]?.message || json?.messages?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`创建 Cloudflare API Token 失败：${detail}`);
  }
  return {
    token: String(json.result.value),
    tokenId: String(json.result.id ?? ""),
    tokenName: String(json.result.name ?? name),
  };
}

function timeoutSignal(ms, signal) {
  const list = [];
  if (Number.isFinite(ms) && ms > 0) list.push(AbortSignal.timeout(ms));
  if (signal) list.push(signal);
  if (list.length === 0) return undefined;
  if (list.length === 1) return list[0];
  return AbortSignal.any(list);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("登录已取消"), { name: "AbortError" }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("登录已取消"), { name: "AbortError" }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const PAGE_STATE = `(async () => {
  const atok = (window.bootstrap && window.bootstrap.atok) || "";
  if (!atok) return { atok: false, origin: location.origin };
  const headers = { "x-atok": atok, "x-cross-site-security": "dash" };
  const [accountsRes, userRes] = await Promise.all([
    fetch("/api/v4/accounts?per_page=50", { headers, credentials: "same-origin" }),
    fetch("/api/v4/user", { headers, credentials: "same-origin" }).catch(() => null),
  ]);
  const accountsJson = await accountsRes.json().catch(() => null);
  const userJson = userRes ? await userRes.json().catch(() => null) : null;
  return {
    atok,
    origin: location.origin,
    userAgent: navigator.userAgent,
    accountsStatus: accountsRes.status,
    accounts: Array.isArray(accountsJson && accountsJson.result) ? accountsJson.result : [],
    email: (userJson && userJson.result && userJson.result.email) || "",
  };
})()`;

export async function browserCloudflareLogin({
  url = "https://dash.cloudflare.com/login",
  timeoutMs = 10 * 60_000,
  intervalMs = 1_000,
  signal,
  browser,
  preferredAccountId = "",
  onCapture,
  now = () => Date.now(),
  sleepImpl = sleep,
  findBrowserImpl = findBrowser,
  launch = spawn,
  fetchPageState = PAGE_STATE,
} = {}) {
  const found = browser ?? findBrowserImpl();
  if (!found?.path) throw new Error("没有可用的 Chromium 浏览器（Chrome / Edge 等）");
  const profile = mkdtempSync(join(tmpdir(), "magpie-cloudflare-login-"));
  const port = await freePort();
  const child = launch(found.path, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--no-service-autorun",
    "--disable-features=msEdgeSyncPromoInFirstRun,msMarketingConsent",
    url,
  ], { stdio: "ignore", windowsHide: false });

  const cleanup = () => {
    try { child.kill(); } catch {}
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  const deadline = now() + timeoutMs;
  try {
    let pageWs = "";
    let fallbackWs = "";
    const startedAt = now();
    while (now() < deadline) {
      if (signal?.aborted) throw Object.assign(new Error("登录已取消"), { name: "AbortError" });
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
        if (res.ok) {
          const pages = (await res.json()).filter((p) => p.type === "page" && p.webSocketDebuggerUrl);
          const dashPage = pages.find((p) => /^https:\/\/dash\.cloudflare\.com\//i.test(p.url));
          if (dashPage) {
            pageWs = dashPage.webSocketDebuggerUrl;
            break;
          }
          if (!fallbackWs && pages.length) fallbackWs = pages[0].webSocketDebuggerUrl;
          if (fallbackWs && now() - startedAt > 5_000) {
            pageWs = fallbackWs;
            break;
          }
        }
      } catch {}
      await sleepImpl(300, signal);
    }
    if (!pageWs) throw new Error("受控浏览器没有打开调试端口（浏览器可能吞掉了 --remote-debugging-port）");

    await cdpBanner(pageWs, {
      tone: "info",
      text: "请登录 Cloudflare 账号。登录成功后会自动创建 Workers AI API Token 并关闭此窗口；2FA/验证码请在本窗口完成。",
    });

    let lastError = "";
    let lastAttemptAt = -Infinity;
    let lastAccountsKey = "";
    while (now() < deadline) {
      if (signal?.aborted) throw Object.assign(new Error("登录已取消"), { name: "AbortError" });
      let state = null;
      try { state = await cdpEvaluate(pageWs, fetchPageState); } catch {}
      if (state?.atok && Array.isArray(state.accounts) && state.accounts.length) {
        const account = chooseAccount(state.accounts, preferredAccountId);
        if (!account) {
          lastError = "账号列表为空";
        } else {
          const key = `${account.id}|${state.accounts.length}`;
          const changed = key !== lastAccountsKey;
          const due = lastAttemptAt === -Infinity || now() - lastAttemptAt >= 5_000;
          if (changed || due) {
            lastAccountsKey = key;
            lastAttemptAt = now();
            try {
              const cookies = await cdpCookies(pageWs);
              const verdict = await onCapture({
                atok: state.atok,
                cookies,
                account,
                accounts: state.accounts,
                email: state.email ?? "",
                userAgent: state.userAgent ?? "",
              });
              if (verdict?.done) {
                await cdpBanner(pageWs, { tone: "ok", text: "登录成功，Workers AI Token 已创建，窗口即将关闭。" });
                return verdict.result;
              }
              lastError = String(verdict?.error ?? "创建 Token 失败");
              await cdpBanner(pageWs, { tone: "error", text: `自动创建 Token 还没成功：${lastError}\n可以在本窗口重新登录或切换账号后重试。` });
            } catch (e) {
              if (e?.name === "AbortError") throw e;
              lastError = String(e?.message ?? e);
              await cdpBanner(pageWs, { tone: "error", text: `自动创建 Token 失败：${lastError}\n可以在本窗口重新登录或切换账号后重试。` });
            }
          }
        }
      }
      await sleepImpl(intervalMs, signal);
    }
    throw new Error(lastError ? `登录未完成：${lastError}` : "登录超时：没有在浏览器里检测到已登录的 Cloudflare 会话");
  } finally {
    cleanup();
  }
}
