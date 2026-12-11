import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CoreSection, ModuleContext, type CoreRef, type PortalModuleContext } from ".";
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
});
