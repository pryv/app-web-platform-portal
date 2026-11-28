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

describe("[DIALOG] confirmations", () => {
  it("[DIALOG1] no native dialog in application code: the kit's ConfirmDialog / useConfirm instead", () => {
    // `confirm({ ... })` is useConfirm's; the native one takes a string.
    const native = /\bwindow\.(?:confirm|alert|prompt)\b|(?<![\w.])(?:alert|prompt)\s*\(|(?<![\w.])confirm\s*\(\s*["'`]/;
    const code = (file: string) =>
      readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
    const hits = sources(SRC).flatMap((file) => (native.test(code(file)) ? [relative(SRC, file)] : []));
    expect(hits).toEqual([]);
  });
});
