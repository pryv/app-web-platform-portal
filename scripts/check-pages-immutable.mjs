// Refuse a Pages publish that changes or removes a file written by an earlier
// one: every `<x.y.z>/` file and the root 404.html must keep the same git
// blob (identical bytes) between the branch's HEAD and the staged index.
// Usage, in the Pages checkout after `git add -A`:
//   node <portal>/scripts/check-pages-immutable.mjs [<pages checkout>]
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { immutableViolations, isImmutablePath, parseGitListing } from "./publish.mjs";

const dir = resolve(process.argv[2] ?? ".");
const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

let hasHead = true;
try {
  git("rev-parse", "--verify", "--quiet", "HEAD");
} catch {
  hasHead = false; // first publish: nothing to protect yet
}
const before = hasHead ? parseGitListing(git("ls-tree", "-r", "--full-tree", "HEAD")) : new Map();
const after = parseGitListing(git("ls-files", "-s"));
const violations = immutableViolations(before, after);
if (violations.length > 0) {
  console.error("refused: a publish never changes what an earlier one wrote:\n  " + violations.join("\n  "));
  process.exit(1);
}
console.log(`immutable: ${[...before.keys()].filter(isImmutablePath).length} earlier version and 404 files unchanged`);
