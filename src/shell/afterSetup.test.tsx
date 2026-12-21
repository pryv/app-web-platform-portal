import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../modules";
import App from "./App";
import { MockPortalApi, type MockScenario } from "./api/mock";
import { readChecklist } from "./checklistStore";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

const ROOT = "https://reg.mock.test/";

function renderAt(path: string, scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={[path]}>
      <ShellProvider api={api} apiRoot={ROOT} local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signInOwner() {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

async function checklist(): Promise<HTMLElement> {
  return (await screen.findByRole("heading", { name: "After setup: what to review next" })).closest("section") as HTMLElement;
}

describe("[ASCL] after-setup checklist", () => {
  it("[ASCL1] an entry whose module is switched off or hidden by lockdown is greyed with the reason, not a link", async () => {
    renderAt("/after-setup", {
      settings: { contract: 1, spaces: ["admin", "developer"], modules: { disabled: ["mail"], order: [] } },
      lockdown: { oauthClients: "hidden" },
    });
    await signInOwner();
    const card = await checklist();
    const mail = card.querySelector('[data-entry="mail:mail"]') as HTMLElement;
    expect(mail.dataset.state).toBe("unavailable");
    expect(within(mail).queryByRole("link")).toBeNull();
    expect(within(mail).getByText("Not available: This page is switched off on this platform.")).toBeTruthy();
    const apps = card.querySelector('[data-entry="oauth-review:oauth-review"]') as HTMLElement;
    expect(within(apps).getByText("Not available: The operator turned this feature off on this core.")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Identity of the platform" })).toBeTruthy();
  });

  it("[ASCL2] opening or skipping an entry ticks it, kept in this browser per platform; the list can start again", async () => {
    renderAt("/after-setup");
    await signInOwner();
    const card = await checklist();
    fireEvent.click(within(card).getByRole("button", { name: "Skip Mail" }));
    expect(within(card).getByText("(skipped)")).toBeTruthy();
    expect(readChecklist(ROOT)).toEqual({ "mail:mail": "skipped" });
    fireEvent.click(within(card).getByRole("link", { name: "Identity of the platform" }));
    await waitFor(() => expect(readChecklist(ROOT)).toEqual({ "mail:mail": "skipped", "config:config?section=identity": "opened" }));
    expect(await screen.findByRole("heading", { name: "Platform configuration" })).toBeTruthy();
  });

  it("[ASCL3] without browser storage the checklist still works", async () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("storage refused");
      },
    });
    try {
      renderAt("/after-setup");
      await signInOwner();
      const card = await checklist();
      fireEvent.click(within(card).getByRole("button", { name: "Skip Mail" }));
      expect(within(card).getByText("(skipped)")).toBeTruthy();
      fireEvent.click(within(card).getByRole("button", { name: "Start the list again" }));
      expect(within(card).getByRole("button", { name: "Skip Mail" })).toBeTruthy();
    } finally {
      if (original != null) Object.defineProperty(window, "localStorage", original);
    }
  });
});
