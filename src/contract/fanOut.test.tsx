import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, CoreSection, FanOut, ModuleContext, type CoreRef, type PortalModuleContext } from ".";
import { useFanOut } from "./useFanOut";

const core = (id: string, extra: Partial<CoreRef> = {}): CoreRef => ({ id, url: `https://${id}.mock.test/`, hosting: "eu-1", available: true, ...extra });

function Page() {
  const { results } = useFanOut((c) => Promise.resolve(c.id));
  return (
    <ul>
      {results.map((r) => (
        <li key={r.core.id} data-testid={r.core.id}>
          {r.status}
        </li>
      ))}
    </ul>
  );
}

describe("[CFAN] fan-out over the cores", () => {
  it("[CFAN1] a core closed to new accounts is called; only a core that has not joined is not", async () => {
    const cores = [core("open"), core("closed", { available: false, joined: true }), core("legacy", { available: false }), core("pre", { available: false, joined: false })];
    const value = { space: "admin", username: "owner", core: cores[0], cores, context: null, readOnly: false, setup: null, developer: null, api: {} } as unknown as PortalModuleContext;
    render(
      <ModuleContext.Provider value={value}>
        <Page />
        {cores.map((c) => (
          <CoreSection key={c.id} core={c}>
            {null}
          </CoreSection>
        ))}
      </ModuleContext.Provider>,
    );
    await waitFor(() => expect(screen.getByTestId("closed").textContent).toBe("ok"));
    expect(screen.getByTestId("open").textContent).toBe("ok");
    expect(screen.getByTestId("legacy").textContent).toBe("ok");
    expect(screen.getByTestId("pre").textContent).toBe("unavailable");
    // The section headings say which is which.
    expect(screen.getByRole("region", { name: "closed" }).textContent).toContain("closed to new accounts");
    expect(screen.getByRole("region", { name: "pre" }).textContent).toContain("not joined yet");
    expect(screen.getByRole("region", { name: "open" }).textContent).not.toMatch(/closed|joined/);
  });

  it("[CFAN2] a core that could not be reached is said so, not refused, and offers Try again", async () => {
    const cores = [core("down"), core("odd")];
    const value = { space: "admin", username: "owner", core: cores[0], cores, context: null, readOnly: false, setup: null, developer: null, api: {} } as unknown as PortalModuleContext;
    let calls = 0;
    function Failing() {
      const { results, reload } = useFanOut((c) => {
        calls++;
        return Promise.reject(c.id === "down" ? new ApiError(0, "unreachable", "network error") : new ApiError(500, null, "boom"));
      });
      return <FanOut results={results} onRetry={reload}>{() => null}</FanOut>;
    }
    render(
      <ModuleContext.Provider value={value}>
        <Failing />
      </ModuleContext.Provider>,
    );
    const down = screen.getByRole("region", { name: "down" });
    await waitFor(() => expect(down.textContent).toContain("Could not reach down: network error"));
    expect(screen.getByRole("region", { name: "odd" }).textContent).toContain("This core could not be read: boom");
    const before = calls;
    fireEvent.click(within(down).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(calls).toBeGreaterThan(before));
  });
});
