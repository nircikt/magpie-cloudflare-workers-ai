// 发布前自检 —— 真调用插件钩子 + 契约断言 + 全源码扫描
// 用法：node scripts/check.mjs（退出码 0 = 全过）
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url)) + "/..";
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const problems = [];
const ok = [];
const check = (cond, label) => (cond ? ok : problems).push(label);

check(pkg.type === "module", "package.json type=module");
check(!!pkg.main && !!pkg.exports?.["."] && /opencode\.mjs$/.test(pkg.main) && /opencode2\.mjs$/.test(pkg.exports["."]),
  "main=opencode.mjs（1.x）与 exports[\".\"]=opencode2.mjs（2.x）双入口齐备");
check(!!pkg.magpie?.name, "magpie.name 存在");
check(!!pkg.magpie?.providers && Object.keys(pkg.magpie.providers).length > 0, "magpie.providers 非空");
check(!!pkg.magpie?.summary?.en && !!pkg.magpie?.summary?.zh, "magpie.summary en/zh 齐全");
check(!!pkg.engines?.node, "engines.node 已声明");
check(/^[a-z0-9@/._-]+$/.test(pkg.name), "package name 是 ASCII slug");
check(Array.isArray(pkg.files) && pkg.files.includes("test/"), "files 含 test/");
check(Array.isArray(pkg.files) && pkg.files.some((f) => f === "scripts/check.mjs" || f.startsWith("scripts/")), "files 含 scripts 自检");
check(!(pkg.files ?? []).some((f) => f.includes("verify-release")), "发布工具不入包");
check(pkg.magpie?.icon === "" || pkg.magpie?.icon?.startsWith("https://"), "图标是 https");
check(pkg.magpie?.maxConcurrency >= 1, "maxConcurrency 已声明");

const ACCOUNT_ID = "a".repeat(32);
const KNOWN_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const fakeCatalog = () => ({
  "cloudflare-workers-ai": {
    models: {
      [KNOWN_MODEL]: { name: "Llama", limit: { context: 24000, output: 24000 }, tool_call: true, modalities: { input: ["text"], output: ["text"] } },
    },
  },
});
const stubFetch = async () => new Response(JSON.stringify(fakeCatalog()), { status: 200, headers: { "content-type": "application/json" } });

try {
  const entryUrl = new URL(pkg.main, `file://${root}/`).href;
  const mod = await import(entryUrl);
  const factories = Object.entries(mod).filter(([, v]) => typeof v === "function");
  check(factories.length === 1, `入口只导出一个插件工厂（发现 ${factories.length}）`);
  const pid = Object.keys(pkg.magpie.providers)[0];
  const hooks = await factories[0][1]({ client: {} }, { fetch: stubFetch, accountId: ACCOUNT_ID, verifyToken: false });
  check(hooks.auth?.provider === pid, "auth.provider 与 magpie.providers id 一致");
  check(hooks.provider?.id === pid, "provider.id 一致");
  check(hooks.auth?.refresh === undefined, "静态 token 不声明 refresh");
  check(hooks.auth?.maxConcurrency >= 1, "auth.maxConcurrency 已声明");

  const cfg = {};
  await hooks.config(cfg);
  const models = cfg.provider?.[pid]?.models ?? {};
  check(Object.keys(models).length > 0, "config 未登录有静态模型");
  for (const [id, m] of Object.entries(models)) {
    check(m.id === id, `${id}: 静态模型 id 对齐 key`);
    check(!!m.name, `${id}: 有 name`);
    check(typeof m.free === "boolean", `${id}: free 是布尔`);
    check(m.api?.id === id, `${id}: api.id 是上游 id`);
    check(!("apiId" in m), `${id}: 无过时字段 apiId`);
    check(m.tool_call === true || m.toolcall === true || m.tool_call === false, `${id}: 顶层工具字段存在`);
    check(typeof m.capabilities?.input?.text === "boolean", `${id}: capabilities.input.text 布尔`);
    check(typeof m.capabilities?.input?.image === "boolean", `${id}: capabilities.input.image 布尔`);
    check(typeof m.capabilities?.output?.text === "boolean", `${id}: capabilities.output.text 布尔`);
    check(Array.isArray(m.modalities?.input), `${id}: modalities.input 是数组`);
  }

  const dynamic = await hooks.provider.models(cfg.provider[pid], { auth: { key: "tok", metadata: { accountId: ACCOUNT_ID } } });
  check(Object.keys(dynamic).length > 0, "provider.models 非空");
  check("toolcall" in (Object.values(dynamic)[0] ?? {}), "动态模型顶层 toolcall 存在");
  for (const key of ["text", "image", "audio", "video", "pdf"]) {
    check(typeof Object.values(dynamic)[0]?.capabilities?.input?.[key] === "boolean", `动态 capabilities.input.${key} 布尔`);
  }

  const loader = await hooks.auth.loader(async () => ({ key: "tok", metadata: { accountId: ACCOUNT_ID } }));
  check(typeof loader.baseURL === "string" && typeof loader.fetch === "function", "loader 给 baseURL+fetch");

  // 运行时行为探针
  const unlogged = await hooks.auth.loader(async () => null);
  const unres = await unlogged.fetch("https://x/v1/chat/completions", { method: "POST", body: "{}" });
  const unbody = await unres.json().catch(() => ({}));
  check(unres.status === 401 && unres.headers.get("x-magpie-sign-in") === "expired" && unbody?.error?.code === "sign_in_required",
    "未登录 401 + X-Magpie-Sign-In: expired + sign_in_required");

  const localHooks = await factories[0][1]({ client: {} }, {
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.model === "@cf/nope") return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ errors: [{ code: 3036, message: "used up" }] }), {
        status: 429, headers: { "content-type": "application/json", "content-encoding": "gzip", "content-length": "99" },
      });
    },
    accountId: ACCOUNT_ID, verifyToken: false,
  });
  const localLoader = await localHooks.auth.loader(async () => ({ key: "tok", metadata: { accountId: ACCOUNT_ID } }));
  const modelMiss = await localLoader.fetch(`${localLoader.baseURL}/chat/completions`, { method: "POST", body: JSON.stringify({ model: "@cf/nope" }) });
  check(modelMiss.status === 404 && modelMiss.headers.get("x-magpie-sign-in") === "kept", "未知模型 404 模型级 kept");
  const rateLimited = await localLoader.fetch(`${localLoader.baseURL}/chat/completions`, { method: "POST", body: JSON.stringify({ model: KNOWN_MODEL }) });
  check(rateLimited.status === 429 && Number(rateLimited.headers.get("retry-after")) > 0 &&
    rateLimited.headers.get("content-encoding") === null && rateLimited.headers.get("content-length") === null,
    "429 带 Retry-After 且重包删压缩头");

  const cancelled = new AbortController();
  cancelled.abort();
  let called = 0;
  const cancelHooks = await factories[0][1]({ client: {} }, { fetch: async () => { called++; return new Response("{}"); }, accountId: ACCOUNT_ID, verifyToken: false });
  const cancelLoader = await cancelHooks.auth.loader(async () => ({ key: "tok", metadata: { accountId: ACCOUNT_ID } }));
  const cancelResp = await cancelLoader.fetch(new Request(`${cancelLoader.baseURL}/chat/completions`, { method: "POST", body: "{}" }), { signal: cancelled.signal });
  check(cancelResp.status === 499 && called === 0, "已取消 Request 短路 499 零上游");

  const usage = await hooks.auth.usage(async () => ({ key: "tok", metadata: { accountId: ACCOUNT_ID } }));
  check(Array.isArray(usage?.windows) && usage.windows.length > 0, "usage 返回额度窗口");
  check(usage.windows[0]?.used === undefined || (typeof usage.windows[0].used === "number" && Number.isFinite(usage.windows[0].used)), "usage.used 有限数或省略");
} catch (error) {
  problems.push(`动态 import / 钩子自检失败：${error?.message ?? error}`);
}

const sourceFiles = [];
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "coverage"]);
function walk(dir, ext, list) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, ext, list);
    } else if (ext.some((e) => name.endsWith(e))) list.push(p);
  }
}
walk(root, [".mjs"], sourceFiles);
const forbidden = [
  [/D:\\DSH/, "本机路径 D:\\DSH"],
  [/C:\\Users\\/, "本机路径 C:\\Users"],
  [/sk-[A-Za-z0-9]{20,}/, "疑似真 API key"],
  [/eyJ[A-Za-z0-9_-]{20,}/, "疑似 JWT"],
];
for (const file of sourceFiles) {
  const text = readFileSync(file, "utf8");
  for (const [re, label] of forbidden) check(!re.test(text), `${file.replace(root, ".")} 无 ${label}`);
}
const textFiles = [];
walk(root, [".mjs", ".js", ".md", ".json"], textFiles);
for (const file of textFiles) {
  const rel = file.replace(root, ".").replace(/\\/g, "/");
  const text = readFileSync(file, "utf8");
  check(!text.includes("\uFFFD"), `${rel} 无 U+FFFD`);
  check(!text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/), `${rel} 无控制字符`);
}

console.log("PASS:");
ok.forEach((x) => console.log("  ✓", x));
if (problems.length) {
  console.log("\nFAIL:");
  problems.forEach((x) => console.log("  ✗", x));
  process.exit(1);
}
console.log(`\n全部 ${ok.length} 项通过。`);
