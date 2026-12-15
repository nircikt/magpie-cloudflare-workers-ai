const fs = require("node:fs");
const path = require("node:path");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const out = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const rel = path.relative(".", p).split(path.sep).join("/");
    if (fs.statSync(p).isDirectory()) {
      walk(p);
      continue;
    }
    if (pkg.files.some((f) => rel === f || rel.startsWith(f.replace(/\/$/, "") + "/"))) out.push(rel);
  }
}
walk(".");
out.sort();
console.log("packed files", out.length);
console.log(out.join("\n"));
for (const f of ["index.mjs", "opencode.mjs", "opencode2.mjs", "src/index.mjs", "src/static-catalog.mjs", "package.json", "README.md", "LICENSE", "test/plugin.test.mjs", "scripts/check.mjs"]) {
  if (!out.includes(f)) console.log("MISSING", f);
}
