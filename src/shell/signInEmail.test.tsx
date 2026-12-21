import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../modules";
import App from "./App";
import { MockPortalApi, type MockScenario } from "./api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

function renderShell(scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={["/"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(identifier: string) {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: identifier } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("[PSGN] the sign-in form takes a username or an email", () => {
  it("[PSGN7] an email of an account signs in that account", async () => {
    const api = renderShell();
    await signIn("owner@mock.test");
    expect(await screen.findByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(api.calls).toContain("login");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("[PSGN8] an unknown email says so, as a sentence", async () => {
    renderShell();
    await signIn("nobody@mock.test");
    expect((await screen.findByRole("alert")).textContent).toBe("No account with this email.");
  });

  it("[PSGN9] a value that is neither says what to enter, never a raw fetch error", async () => {
    renderShell();
    await signIn("someone@example");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/^Enter your .+ username or the email of your account\.$/);
    expect(alert.textContent).not.toMatch(/fetch|URL/);
  });
});
