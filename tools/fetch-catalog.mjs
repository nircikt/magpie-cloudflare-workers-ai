import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const slugs = process.argv.slice(2);
const out = {};
const errors = [];

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function parse(md, slug) {
  if (!/Text Generation/.test(md)) return null;
  const idMatch = md.match(/Model ID\s*\n\s*`(@cf\/[^`]+)`/);
  if (!idMatch) return null;
  const id = idMatch[1];
  const table = {};
  for (const line of md.split("\n")) {
    const m = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|\s*$/);
    if (!m) continue;
    const key = m[1].replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/↗/g, "").trim();
    table[key] = m[2].replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/↗/g, "").trim();
  }
  const context = Number(String(table["Context Window"] ?? "").replace(/[^\d]/g, "")) || 0;
  const tool = /^yes$/i.test(table["Function calling"] ?? "");
  const reasoningRaw = table["Reasoning"] ?? "";
  const reasoning = /^yes$/i.test(reasoningRaw) || /`?(none|low|medium|high|max)`?/i.test(reasoningRaw);
  const efforts = [...reasoningRaw.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((v) => ["none", "low", "medium", "high", "max"].includes(v));
  const description = md.match(/^description:\s*(.+)$/m)?.[1] ?? "";
  const vision = /^yes$/i.test(table["Vision"] ?? "") || /^- Vision$/m.test(md) || /vision|multimodal|images/i.test(description);
  const price = table["Unit Pricing"] ?? "";
  const priceNums = [...price.matchAll(/\$([0-9.]+) per M (input|output|cached input) tokens/g)];
  const cost = {};
  for (const m of priceNums) {
    const n = Number(m[1]);
    if (m[2] === "input") cost.input = n;
    else if (m[2] === "output") cost.output = n;
    else if (m[2] === "cached input") cost.cache_read = n;
  }
  const paid = /Paid access required/i.test(md);
  const name = slug.split("/").pop();
  return {
    id,
    slug,
    name,
    context,
    tool_call: tool,
    reasoning,
    reasoning_efforts: [...new Set(efforts.filter((v) => v !== "default"))],
    vision,
    cost,
    paid,
  };
}

const queue = [...slugs];
const workers = Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const slug = queue.shift();
    try {
      const md = await fetchText(`https://developers.cloudflare.com/workers-ai/models/${slug}/index.md`);
      const parsed = parse(md, slug);
      if (parsed) out[parsed.id] = parsed;
    } catch (e) {
      errors.push({ slug, error: e.message });
    }
  }
});
await Promise.all(workers);
const outputPath = join(here, "official-model-pages.json");
mkdirSync(here, { recursive: true });
writeFileSync(outputPath, JSON.stringify({ models: out, errors }, null, 2));
console.log("models", Object.keys(out).length, "errors", errors.length, "->", outputPath);
for (const [id, m] of Object.entries(out)) {
  console.log(id, m.context, "tool", m.tool_call, "reason", m.reasoning, "vision", m.vision, "paid", m.paid, JSON.stringify(m.cost));
}
if (errors.length) console.log(errors);
