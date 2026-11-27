import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return p === join(SRC, "test") ? [] : sources(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("[STORE] where the shell keeps state", () => {
  it("[STORE1] no application code touches localStorage, IndexedDB or cookies (tokens: memory and sessionStorage only)", () => {
    const hits = sources(SRC).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return /\blocalStorage\s*[.[]|\bindexedDB\b|document\.cookie/.test(text) ? [relative(SRC, file)] : [];
    });
    expect(hits).toEqual([]);
  });
});
