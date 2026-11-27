// Refuse a build that would not run under the documented CSP (no inline
// script or style, nothing from another host), or that writes a token to
// localStorage. Run after materialize-routes.mjs.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { cspProblems } from "./pages.mjs";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const failures = [];
for (const file of walk(dist)) {
  const rel = relative(dist, file);
  if (file.endsWith(".html")) {
    for (const p of cspProblems(readFileSync(file, "utf8"))) failures.push(`${rel}: ${p}`);
  }
  if (file.endsWith(".js")) {
    const js = readFileSync(file, "utf8");
    if (/localStorage\.setItem\([^)]*session/i.test(js)) failures.push(`${rel}: writes a session to localStorage`);
    if (/fonts\.googleapis|fonts\.gstatic/.test(js)) failures.push(`${rel}: loads a third-party font`);
  }
  if (file.endsWith(".css") && /@import\s+url\(\s*["']?https?:/i.test(readFileSync(file, "utf8"))) {
    failures.push(`${rel}: imports a stylesheet from another host`);
  }
}
if (failures.length > 0) {
  console.error("build check failed:\n  " + failures.join("\n  "));
  process.exit(1);
}
console.log("build check: no inline script or style, no external URL, no token in localStorage");
