import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi, defaultScenario, type MockScenario } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { defineMock } from "../../contract/mock";
import { renderModulePage } from "../config/testHarness";
import ConfigEffectivePage from "./ConfigEffectivePage";
import effectiveMock from "./mock";

function renderShell(scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={["/config-effective"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username = "owner") {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

const region = (name: string) => screen.findByRole("region", { name });

describe("[CEFF] effective configuration module", () => {
  it("[CEFF1] digests first, compared between cores; no key is read until asked", async () => {
    const api = renderShell();
    await signIn();
    expect(await screen.findByText("Every core that answered has the same platform configuration.")).toBeTruthy();
    expect(await within(await region("core-b")).findByText("same as core core-a")).toBeTruthy();
    expect(api.calls.filter((c) => c.includes("config/effective"))).toEqual([
      "admin core-a admin/config/effective?digest=true",
      "admin core-b admin/config/effective?digest=true",
    ]);
  });

  it("[CEFF2] a core whose platform keys differ is marked", async () => {
    const cores = [...defaultScenario().cores, { id: "core-c", url: "https://core-c.mock.test/", hosting: "eu-3", available: true }];
    const all = defaultScenario().permissions.owner["core-a"];
    renderShell({ cores, permissions: { owner: { "core-a": all, "core-b": all, "core-c": all } } });
    await signIn();
    expect(await within(await region("core-c")).findByText("differs from core core-a")).toBeTruthy();
    expect(screen.queryByText("Every core that answered has the same platform configuration.")).toBeNull();
  });

  it("[CEFF3] a core's keys on request: values, redacted secrets, filter", async () => {
    const api = renderShell();
    await signIn();
    const b = await region("core-b");
    fireEvent.click(await within(b).findByRole("button", { name: "Show the keys" }));
    fireEvent.click(await within(b).findByRole("button", { name: "Expand all" }));
    expect(await within(b).findByText("redacted (secret, string, set)")).toBeTruthy();
    expect(within(b).getByText("Mock platform")).toBeTruthy();
    expect(api.calls).toContain("admin core-b admin/config/effective");
    fireEvent.click(within(b).getByLabelText("Only keys"));
    fireEvent.change(within(b).getByLabelText(/^Filter/), { target: { value: "http" } });
    // The header, the group `http` and its key `port`.
    await waitFor(() => expect(within(b).getAllByRole("row")).toHaveLength(3));
    // `http` is the core's "network bind" group: no key name says so; what the keys do (the default) does.
    fireEvent.change(within(b).getByLabelText(/^Filter/), { target: { value: "network bind" } });
    await waitFor(() => expect(within(b).queryAllByRole("row")).toHaveLength(0));
    fireEvent.click(within(b).getByLabelText("Only keys"));
    await waitFor(() => expect(within(b).getAllByRole("row")).toHaveLength(3));
    expect(within(b).getByText("port")).toBeTruthy();
    expect(within(b).getByRole("button", { name: "Download as JSON" })).toBeTruthy();
  });

  it("[CEFF5] the keys as a tree: groups open and close; an 'i' button opens what a group or key does", async () => {
    renderShell();
    await signIn();
    const b = await region("core-b");
    fireEvent.click(await within(b).findByRole("button", { name: "Show the keys" }));
    const service = await within(b).findByRole("button", { name: "service" });
    expect(service.getAttribute("aria-expanded")).toBe("false");
    expect(within(b).queryByText("Mock platform")).toBeNull();
    fireEvent.click(service);
    expect(service.getAttribute("aria-expanded")).toBe("true");
    expect(within(b).getByText("name")).toBeTruthy();
    expect(within(b).getByText("Mock platform")).toBeTruthy();
    fireEvent.click(service);
    expect(within(b).queryByText("Mock platform")).toBeNull();
    // The group `http` is described by the configuration comments, its key `port` is not.
    const about = within(b).getByRole("button", { name: "What http does" });
    fireEvent.click(about);
    expect(about.getAttribute("aria-expanded")).toBe("true");
    expect(within(b).getByText(/network bind/)).toBeTruthy();
    fireEvent.click(within(b).getByRole("button", { name: "http" }));
    expect(within(b).getByText("port")).toBeTruthy();
    expect(within(b).queryByRole("button", { name: "What http.port does" })).toBeNull();
  });

  it("[CEFF6] a core's configuration files: each line grouped by what can be done with it, no value shown", async () => {
    const api = renderShell();
    await signIn();
    const b = await region("core-b");
    fireEvent.click(await within(b).findByRole("button", { name: "Configuration files" }));
    expect(await within(b).findByText("2 can be removed, 1 can move to the platform store, 2 stay in the files.")).toBeTruthy();
    const removable = within(b).getByRole("region", { name: "Can be removed" });
    expect(within(removable).getByText("service.name")).toBeTruthy();
    expect(within(removable).getByText("http.port")).toBeTruthy();
    expect(within(removable).getByText("equal to the default: the core reads the same value without this line")).toBeTruthy();
    const movable = within(b).getByRole("region", { name: "Can move to the platform store" });
    expect(within(movable).getByText("override file, environment")).toBeTruthy();
    const floor = within(b).getByRole("region", { name: "Stay in the files" });
    expect(within(floor).getByText("auth.adminAccessKey")).toBeTruthy();
    expect(api.calls).toContain("admin core-b admin/config/effective");
    fireEvent.click(within(b).getByRole("button", { name: "Hide the configuration files" }));
    expect(within(b).queryByRole("region", { name: "Can be removed" })).toBeNull();
  });

  it("[CEFF7] a core that does not report its files says so", async () => {
    const mock = defineMock({
      admin: [
        {
          method: "GET",
          path: "admin/config/effective",
          permission: "configEffective:read",
          handle: (call) => {
            const { files: _files, ...older } = effectiveMock.admin![0].handle(call) as Record<string, unknown>;
            return older;
          },
        },
      ],
    });
    renderModulePage(<ConfigEffectivePage />, { mock });
    fireEvent.click(await screen.findByRole("button", { name: "Configuration files" }));
    expect(await screen.findByText(/does not report its configuration files/)).toBeTruthy();
  });

  it("[CEFF8] named after what it shows; the time read in the portal's format; the keys shown and hidden again; a 24 px 'i'", async () => {
    renderModulePage(<ConfigEffectivePage />, { mock: effectiveMock });
    expect(await screen.findByRole("heading", { name: "What each core runs" })).toBeTruthy();
    expect((await screen.findByTestId("snapshot-at")).textContent).toBe("2026-11-28 10:00 UTC");
    const toggle = screen.getByRole("button", { name: "Show the keys" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Hide the keys" }).getAttribute("aria-expanded")).toBe("true");
    const about = await screen.findByRole("button", { name: "What http does" });
    expect(about.className).toContain("h-6 w-6");
    fireEvent.click(screen.getByRole("button", { name: "Hide the keys" }));
    expect(screen.queryByRole("button", { name: "What http does" })).toBeNull();
  });

  it("[CEFF4] a core the roles do not reach says so", async () => {
    renderShell({ permissions: { owner: { "core-a": ["cores:read", "configEffective:read"], "core-b": [] } } });
    await signIn();
    expect(await within(await region("core-b")).findByText(/^No answer: it runs \S+, the newest listed: either this needs a later release, or your roles do not reach this core\.$/)).toBeTruthy();
  });
});
