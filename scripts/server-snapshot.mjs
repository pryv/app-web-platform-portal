// Snapshot of the server's administration contract, read from an open-pryv.io
// checkout: the `/system` route table (method, path, permission, accepted
// credentials), the permission and capability names, the step-up and
// platform-only permissions, the role bundles, and the methods that ask for
// a recent second factor themselves (`methodStepUp`). Written to
// src/shell/server-snapshot.json; the tests check the portal against it
// (src/shell/serverContract.test.ts).
//
// Usage:
//   node scripts/server-snapshot.mjs <open-pryv.io checkout> [--ref <commit>] [--check]
// `--ref` reads the files at that commit (default HEAD, never the working
// tree); `--check` writes nothing and fails when the snapshot differs.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseServerSources, SERVER_FILES } from "./server-contract.mjs";

const args = process.argv.slice(2);
const checkout = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--ref");
const refIndex = args.indexOf("--ref");
const ref = refIndex >= 0 ? args[refIndex + 1] : "HEAD";
const check = args.includes("--check");
if (checkout == null || ref == null) {
  console.error("usage: node scripts/server-snapshot.mjs <open-pryv.io checkout> [--ref <commit>] [--check]");
  process.exit(2);
}
const dir = resolve(checkout);
const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const commit = git("rev-parse", `${ref}^{commit}`).trim();
const routeFiles = git("ls-tree", "--name-only", commit, `${SERVER_FILES.routesDir}/`)
  .split("\n")
  .filter((p) => p.endsWith(".ts"));
const read = (path) => git("show", `${commit}:${path}`);
const methodFiles = git("ls-tree", "--name-only", commit, `${SERVER_FILES.methodsDir}/`)
  .split("\n")
  .filter((p) => p.endsWith(".ts"));
const sources = {
  methods: Object.fromEntries(methodFiles.map((p) => [p, read(p)])),
  table: read(SERVER_FILES.table),
  areas: Object.fromEntries(routeFiles.map((p) => [p, read(p)])),
  permissions: read(SERVER_FILES.permissions),
  capabilities: read(SERVER_FILES.capabilities),
  roles: read(SERVER_FILES.roles),
  lockdown: read(SERVER_FILES.lockdown),
};
const snapshot = { source: { repository: "pryv/open-pryv.io", commit }, ...parseServerSources(sources) };
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "shell", "server-snapshot.json");
const text = JSON.stringify(snapshot, null, 2) + "\n";
if (check) {
  const current = readFileSync(out, "utf8");
  // The source commit may differ: compare the contract only.
  const strip = (s) => JSON.stringify({ ...JSON.parse(s), source: null });
  if (strip(current) !== strip(text)) {
    console.error(`src/shell/server-snapshot.json differs from ${commit}: run without --check and review the diff.`);
    process.exit(1);
  }
  console.log(`server snapshot matches ${commit}`);
} else {
  writeFileSync(out, text);
  console.log(`server snapshot of ${commit}: ${snapshot.routes.length} routes, ${snapshot.permissions.length} permissions, ${snapshot.capabilities.length} capabilities`);
}
