// Refuse a build that would not run under the CSP a core adds on the portal
// site (scripts/csp.mjs, copied from the core): no inline script or style, no
// data: URL, nothing from another host. Run after materialize-routes.mjs.
// (No token in localStorage is a source rule: src/shell/storage.test.ts.)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { allowances, corePortalCsp } from "./csp.mjs";
import { cspProblems, cssProblems, jsProblems } from "./pages.mjs";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const policy = corePortalCsp();
const allowed = allowances(policy);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const failures = [];
for (const file of walk(dist)) {
  const rel = relative(dist, file);
  const check = file.endsWith(".html") ? cspProblems : file.endsWith(".css") ? cssProblems : file.endsWith(".js") ? jsProblems : null;
  if (check == null) continue;
  for (const p of check(readFileSync(file, "utf8"), allowed)) failures.push(`${rel}: ${p}`);
}
if (failures.length > 0) {
  console.error(`build check failed under the core's CSP "${policy}":\n  ` + failures.join("\n  "));
  process.exit(1);
}
console.log(`build check: runs under the core's CSP "${policy}"`);
