/**
 * Order of two releases (`2.0.0-rc.98` < `2.0.0-rc.111` < `2.0.0`): numbers
 * compared as numbers, a pre-release before its release.
 */
export function compareRelease(a: string, b: string): number {
  const [mainA, preA] = a.replace(/^v/, "").split("-", 2);
  const [mainB, preB] = b.replace(/^v/, "").split("-", 2);
  const parts = (s: string) => s.split(/[^0-9]+/).filter((x) => x !== "").map(Number);
  const cmp = (x: number[], y: number[]) => {
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] ?? 0) - (y[i] ?? 0);
      if (d !== 0) return d;
    }
    return 0;
  };
  const main = cmp(parts(mainA), parts(mainB));
  if (main !== 0) return main;
  if (preA == null || preB == null) return preA == null ? (preB == null ? 0 : 1) : -1;
  return cmp(parts(preA), parts(preB));
}
