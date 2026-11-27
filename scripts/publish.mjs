// Pure helpers of the Pages publish (see README, "Publishing"), unit-tested
// from src/shell/publish.test.ts. The CLIs are publish-pages.mjs and
// check-pages-immutable.mjs.

/** A published version directory: `<x.y.z>/...`. */
export const VERSION_DIR = /^(\d+)\.(\d+)\.(\d+)\//;

/** Paths of the Pages branch that never change once written: every `<x.y.z>/` file and the root `404.html`. */
export function isImmutablePath(path) {
  return VERSION_DIR.test(path) || path === "404.html";
}

export function isVersion(version) {
  return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version);
}

/**
 * The immutable paths that a publish would change or remove: `before` and
 * `after` map each path to its git blob id (equal ids = identical bytes).
 */
export function immutableViolations(before, after) {
  const out = [];
  for (const [path, blob] of before) {
    if (!isImmutablePath(path)) continue;
    if (!after.has(path)) out.push(`removed ${path}`);
    else if (after.get(path) !== blob) out.push(`changed ${path}`);
  }
  return out.sort();
}

/** `path -> blob id` from `git ls-tree -r HEAD` or `git ls-files -s` output. */
export function parseGitListing(text) {
  const out = new Map();
  for (const line of text.split("\n")) {
    const m = /^\d+ (?:blob )?([0-9a-f]{40,64})(?: \d+)?\t(.+)$/.exec(line);
    if (m != null) out.set(m[2], m[1]);
  }
  return out;
}

/** The contract numbers of `SUPPORTED_CONTRACTS` in `src/shell/api/types.ts`. */
export function supportedContracts(typesSource) {
  const m = /SUPPORTED_CONTRACTS[^=]*=\s*\[([^\]]*)\]/.exec(typesSource);
  if (m == null) throw new Error("SUPPORTED_CONTRACTS not found");
  const contracts = m[1].split(",").map((s) => s.trim()).filter((s) => s !== "").map(Number);
  if (contracts.length === 0 || contracts.some((c) => !Number.isInteger(c) || c < 1)) throw new Error("SUPPORTED_CONTRACTS is not a list of contract numbers");
  return contracts;
}
