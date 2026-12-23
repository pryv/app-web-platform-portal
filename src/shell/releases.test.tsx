import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../modules";
import App from "./App";
import { MockPortalApi, type MockScenario } from "./api/mock";
import { parseCores } from "./api/wire";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

function renderShell(path: string, scenario: Partial<MockScenario>) {
  const api = new MockPortalApi(scenario);
  render(
    <MemoryRouter initialEntries={[path]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username: string) {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

const CORES: MockScenario["cores"] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true, release: "2.0.0-rc.112" },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true, release: "2.0.0-rc.98" },
];

describe("[SHRN] the cores' releases in the shell", () => {
  it("[SHRN1] the core list's release reaches the core reference (null when it names none, absent when it does not tell)", () => {
    expect(
      parseCores({
        cores: [
          { id: "a", url: "https://a.test", release: "2.0.0-rc.112" },
          { id: "b", url: "https://b.test", release: null },
          { id: "c", url: "https://c.test" },
        ],
      }),
    ).toEqual([
      { id: "a", url: "https://a.test/", hosting: null, available: true, joined: true, release: "2.0.0-rc.112" },
      { id: "b", url: "https://b.test/", hosting: null, available: true, joined: false, release: null },
      { id: "c", url: "https://c.test/", hosting: null, available: true, joined: true },
    ]);
  });

  it("[SHRN2] cores of different releases: a notice above the admin pages names the cores behind, until dismissed", async () => {
    renderShell("/my-roles", { mfa: [], cores: CORES });
    await signIn("owner");
    const notice = await screen.findByTestId("releases-differ");
    expect(notice.textContent).toContain(
      "The cores do not all run the same release: core-b (2.0.0-rc.98) runs an earlier release than 2.0.0-rc.112. Some pages show less through it.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByTestId("releases-differ")).toBeNull());
  });

  it("[SHRN3] the core select shows each core's release, and marks an earlier one", async () => {
    renderShell("/my-roles", { mfa: [], cores: CORES });
    await signIn("owner");
    const select = await screen.findByLabelText("Core");
    const options = [...select.querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["core-a (eu-1, 2.0.0-rc.112)", "core-b (eu-2, 2.0.0-rc.98, earlier release)"]);
  });

  it("[SHRN4] the same release everywhere: no notice", async () => {
    renderShell("/my-roles", { mfa: [] });
    await signIn("owner");
    expect(await screen.findByLabelText("Core")).toBeTruthy();
    expect(screen.queryByTestId("releases-differ")).toBeNull();
  });
});
