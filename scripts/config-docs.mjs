// What each configuration key does, read from the comments of an open-pryv.io
// checkout's `config/default-config.yml`: the comment lines right above a key
// (and a comment after its value) describe it. Written to
// src/modules/config-effective/config-docs.json; the effective configuration
// page shows it next to each key (or the nearest parent key described).
//
// Usage:
//   node scripts/config-docs.mjs <open-pryv.io checkout> [--ref <commit>] [--check]
// `--ref` reads the file at that commit (default HEAD, never the working
// tree); `--check` writes nothing and fails when the descriptions differ.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseConfigDocs } from "./config-docs-parse.mjs";

const CONFIG_FILE = "config/default-config.yml";

const args = process.argv.slice(2);
const checkout = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--ref");
const refIndex = args.indexOf("--ref");
const ref = refIndex >= 0 ? args[refIndex + 1] : "HEAD";
const check = args.includes("--check");
if (checkout == null || ref == null) {
  console.error("usage: node scripts/config-docs.mjs <open-pryv.io checkout> [--ref <commit>] [--check]");
  process.exit(2);
}
const dir = resolve(checkout);
const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const commit = git("rev-parse", `${ref}^{commit}`).trim();
const keys = parseConfigDocs(git("show", `${commit}:${CONFIG_FILE}`));
const doc = { source: { repository: "pryv/open-pryv.io", commit, file: CONFIG_FILE }, keys };
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "modules", "config-effective", "config-docs.json");
const text = JSON.stringify(doc, null, 2) + "\n";
if (check) {
  const strip = (s) => JSON.stringify(JSON.parse(s).keys);
  if (strip(readFileSync(out, "utf8")) !== strip(text)) {
    console.error(`config-docs.json differs from ${commit}: run without --check and review the diff.`);
    process.exit(1);
  }
  console.log(`config docs match ${commit}`);
} else {
  writeFileSync(out, text);
  console.log(`config docs of ${commit}: ${Object.keys(keys).length} keys described`);
}
