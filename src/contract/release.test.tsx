import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../i18n";
import { ModuleContext } from "./context";
import { FanOut } from "./fanOut";
import { coresBehind, newestRelease, whyNotHere } from "./release";
import type { CoreRef, PortalModuleContext } from "./types";
import type { FanOutResult } from "./useFanOut";

const core = (id: string, release?: string | null): CoreRef => ({ id, url: `https://${id}.test/`, hosting: null, available: true, ...(release !== undefined ? { release } : {}) });
const A = core("core-a", "2.0.0-rc.112");
const B = core("core-b", "2.0.0-rc.98");
const C = core("core-c");

describe("[CREL] why a core did not answer", () => {
  it("[CREL1] newest release and the cores behind it; a core without a release is neither", () => {
    expect(newestRelease([B, A, C])).toBe("2.0.0-rc.112");
    expect(newestRelease([C])).toBeNull();
    expect(coresBehind([A, B, C])).toEqual({ newest: "2.0.0-rc.112", behind: [B] });
    expect(coresBehind([A, core("core-d", "2.0.0-rc.112")]).behind).toEqual([]);
  });

  it("[CREL4] a release that is not a version (a commit id, a branch) is unknown: never the newest, never compared", () => {
    const X = core("core-x", "525eb3c90");
    const Y = core("core-y", "feat/branch");
    expect(newestRelease([A, B, X, Y])).toBe("2.0.0-rc.112");
    expect(coresBehind([A, B, X]).behind).toEqual([B]);
    expect(whyNotHere(X, { cores: [A, X] })).toEqual({ kind: "unknown" });
  });

  it("[CREL2] an earlier release (named); the newest listed is not proof of roles; roles only past the release that has it", () => {
    expect(whyNotHere(B, { cores: [A, B] })).toEqual({ kind: "release", release: "2.0.0-rc.98", than: "2.0.0-rc.112" });
    // The newest listed release may not have it yet: both causes, the release named.
    expect(whyNotHere(A, { cores: [A, B] })).toEqual({ kind: "newest", release: "2.0.0-rc.112" });
    // Every core on one release, the portal ahead of them: never "your roles".
    const D = core("core-d", "2.0.0-rc.110");
    const E = core("core-e", "2.0.0-rc.110");
    expect(whyNotHere(D, { cores: [D, E] })).toEqual({ kind: "newest", release: "2.0.0-rc.110" });
    expect(whyNotHere(E, { cores: [D, E] })).toEqual({ kind: "newest", release: "2.0.0-rc.110" });
    expect(whyNotHere(C, { cores: [A, B, C] })).toEqual({ kind: "unknown" });
    expect(whyNotHere(core("core-e", null), { cores: [A] })).toEqual({ kind: "unknown" });
    // No release to compare with: both causes stay open.
    expect(whyNotHere(A, { cores: [] })).toEqual({ kind: "unknown" });
    // The first release that has it, when the page knows it.
    expect(whyNotHere(A, { since: "2.0.0-rc.113" })).toEqual({ kind: "release", release: "2.0.0-rc.112", than: "2.0.0-rc.113" });
    expect(whyNotHere(B, { cores: [A, B], since: "2.0.0-rc.90" })).toEqual({ kind: "roles" });
    expect(whyNotHere(A, { cores: [A, B], since: "2.0.0-rc.112" })).toEqual({ kind: "roles" });
  });

  it("[CREL3] FanOut says why a core did not answer, from the module's cores", () => {
    const results: FanOutResult<string>[] = [
      { core: A, status: "not-here" },
      { core: B, status: "not-here" },
      { core: C, status: "not-here" },
    ];
    const value = { cores: [A, B, C] } as unknown as PortalModuleContext;
    render(
      <ModuleContext.Provider value={value}>
        <FanOut results={results}>{(d) => d}</FanOut>
      </ModuleContext.Provider>,
    );
    expect(screen.getByText("No answer: it runs 2.0.0-rc.112, the newest listed: either this needs a later release, or your roles do not reach this core.")).toBeTruthy();
    expect(screen.queryByText(/^No answer: your roles do not reach this core for this/)).toBeNull();
    expect(screen.getByText("No answer: it runs 2.0.0-rc.98, an earlier release than 2.0.0-rc.112, which does not have this yet: upgrade it.")).toBeTruthy();
    expect(screen.getByText("No answer: an earlier release, or your roles do not reach this core (the core list does not say its release).")).toBeTruthy();
  });
});
