import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { ModuleContext } from "./context";
import type { CoreRef } from "./types";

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

/** The release a core list names for a core, or null when it names none or names no version (a commit id, a branch). */
export function releaseOf(core: Pick<CoreRef, "release"> | null | undefined): string | null {
  return typeof core?.release === "string" && /^v?\d+\.\d+\.\d+/.test(core.release) ? core.release : null;
}

/** The newest release among the cores (null: none says its release). */
export function newestRelease(cores: readonly Pick<CoreRef, "release">[]): string | null {
  let newest: string | null = null;
  for (const c of cores) {
    const r = releaseOf(c);
    if (r != null && (newest == null || compareRelease(r, newest) > 0)) newest = r;
  }
  return newest;
}

/** The cores running an earlier release than the newest listed, with the newest (empty when they all run one). */
export function coresBehind<T extends Pick<CoreRef, "release">>(cores: readonly T[]): { newest: string | null; behind: T[] } {
  const newest = newestRelease(cores);
  if (newest == null) return { newest, behind: [] };
  return { newest, behind: cores.filter((c) => { const r = releaseOf(c); return r != null && compareRelease(r, newest) < 0; }) };
}

/** What a page needs of a core, to tell why that core did not answer it. */
export interface NotHereNeeds {
  /** The cores of the platform (`usePortal().cores`): a core behind the newest of them is "an earlier release". */
  cores?: readonly Pick<CoreRef, "release">[];
  /** The first release that has what the page asked for, when the page knows it. */
  since?: string;
}

/**
 * Why a core did not answer a page's call (404, `ApiError.notHere`): the
 * core runs an earlier release (`release`, with the release it runs and the
 * one it is compared with); it runs a release known to have it (at or past
 * `needs.since`), so the administrator's roles do not reach it there
 * (`roles`); it runs the newest listed release, which may not have it yet
 * (the portal can be ahead of every core): both causes, the release named
 * (`newest`). `unknown` when the core list does not say the core's release,
 * nor the newest one.
 */
export type NotHereReason =
  | { kind: "release"; release: string; than: string }
  | { kind: "roles" }
  | { kind: "newest"; release: string }
  | { kind: "unknown" };

export function whyNotHere(core: Pick<CoreRef, "release"> | null | undefined, needs: NotHereNeeds = {}): NotHereReason {
  const release = releaseOf(core);
  if (release == null) return { kind: "unknown" };
  if (needs.since != null) return compareRelease(release, needs.since) < 0 ? { kind: "release", release, than: needs.since } : { kind: "roles" };
  const newest = newestRelease(needs.cores ?? []);
  if (newest == null) return { kind: "unknown" };
  return compareRelease(release, newest) < 0 ? { kind: "release", release, than: newest } : { kind: "newest", release };
}

/**
 * `whyNotHere` as a clause to put in a sentence ("{{core}}: not checked
 * ({{why}})"), from the shell's catalog: "it runs 2.0.0-rc.98, an earlier
 * release than 2.0.0-rc.112, ...", "your roles do not reach it" (only with
 * `needs.since`), or both causes otherwise. In a module route, a core named by
 * its id is found in `usePortal().cores`, and those cores are the comparison.
 */
export function useWhyNotHere(): (core: CoreRef | string | null | undefined, needs?: NotHereNeeds) => string {
  const { t } = useTranslation();
  const portal = useContext(ModuleContext);
  const cores = portal?.cores ?? [];
  return (core, needs = {}) => {
    const ref = typeof core === "string" ? (cores.find((c) => c.id === core) ?? null) : core;
    const why = whyNotHere(ref, { cores, ...needs });
    if (why.kind === "release") return t(needs.since != null ? "notHere.releaseSince" : "notHere.release", { release: why.release, than: why.than });
    if (why.kind === "newest") return t("notHere.newest", { release: why.release });
    return t(`notHere.${why.kind}`);
  };
}
