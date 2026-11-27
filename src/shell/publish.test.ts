import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { immutableViolations, isImmutablePath, isVersion, parseGitListing, supportedContracts } from "../../scripts/publish.mjs";
import { SUPPORTED_CONTRACTS } from "./api/types";

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("[PUB] Pages publish", () => {
  it("[PUB1] version directories and the root 404.html are immutable; aliases and the rest are not", () => {
    expect(isImmutablePath("0.1.0/index.html")).toBe(true);
    expect(isImmutablePath("12.3.45/assets/index-x.js")).toBe(true);
    expect(isImmutablePath("404.html")).toBe(true);
    expect(isImmutablePath("c1/index.html")).toBe(false);
    expect(isImmutablePath("0.1.0.html")).toBe(false);
    expect(isImmutablePath("x/0.1.0/index.html")).toBe(false);
    expect(isImmutablePath(".nojekyll")).toBe(false);
    expect(isVersion("0.1.0")).toBe(true);
    expect(isVersion("v0.1.0")).toBe(false);
    expect(isVersion("0.1")).toBe(false);
  });

  it("[PUB2] a publish that changes or removes an earlier file is refused, adding files is not", () => {
    const before = new Map([
      ["0.1.0/index.html", A],
      ["0.1.0/assets/x.js", A],
      ["404.html", A],
      ["c1/index.html", A],
    ]);
    const added = new Map([...before, ["0.2.0/index.html", B], ["c1/index.html", B]]);
    expect(immutableViolations(before, added)).toEqual([]);
    const tampered = new Map([...before, ["0.1.0/assets/x.js", B], ["404.html", B]]);
    tampered.delete("0.1.0/index.html");
    expect(immutableViolations(before, tampered)).toEqual(["changed 0.1.0/assets/x.js", "changed 404.html", "removed 0.1.0/index.html"]);
  });

  it("[PUB3] git listings: ls-tree and ls-files -s, paths with spaces", () => {
    const tree = parseGitListing(`100644 blob ${A}\t0.1.0/index.html\n100644 blob ${B}\tc1/a b.txt\n`);
    expect(tree).toEqual(new Map([["0.1.0/index.html", A], ["c1/a b.txt", B]]));
    const index = parseGitListing(`100644 ${A} 0\t0.1.0/index.html\n`);
    expect(index).toEqual(new Map([["0.1.0/index.html", A]]));
  });

  it("[PUB4] the contract aliases follow SUPPORTED_CONTRACTS", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "api", "types.ts"), "utf8");
    expect(supportedContracts(source)).toEqual([...SUPPORTED_CONTRACTS]);
    expect(supportedContracts("export const SUPPORTED_CONTRACTS: readonly number[] = [1, 2];")).toEqual([1, 2]);
    expect(() => supportedContracts("export const X = [1];")).toThrow();
  });
});
