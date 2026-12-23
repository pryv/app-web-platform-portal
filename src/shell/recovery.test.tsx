import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../modules";
import App from "./App";
import { MockPortalApi, type MockScenario } from "./api/mock";
import { DEFAULT_LOCAL_SETTINGS, DEFAULT_RECOVERY_URL, parseLocalSettings, type LocalSettings } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

function renderShell(path: string, scenario: Partial<MockScenario> = {}, local: LocalSettings = DEFAULT_LOCAL_SETTINGS) {
  const api = new MockPortalApi(scenario);
  render(
    <MemoryRouter initialEntries={[path]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={local} modules={MODULES}>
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

/** The recovery guide's link: the public page, outside the portal, in a new tab. */
function expectGuide(scope: HTMLElement, url = DEFAULT_RECOVERY_URL) {
  const link = within(scope).getByRole("link", { name: "Administrator recovery" });
  expect(link.getAttribute("href")).toBe(url);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
}

describe("[SHRC] states only a core's shell settles: the command and the recovery guide", () => {
  it("[SHRC1] a refused setup code: the command that prints a new one, and the guide", async () => {
    renderShell("/setup", { setup: "pending", mfa: [] });
    fireEvent.change(await screen.findByLabelText(/Setup code/), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    const help = await screen.findByTestId("recovery-help");
    expect(within(help).getByText("On the core's shell, this prints a new one:")).toBeTruthy();
    expect(within(help).getByText("node bin/admin.js setup-code --new")).toBeTruthy();
    expectGuide(help);
  });

  it("[SHRC2] a refused administrator code: ask an owner, else the shell command, and the guide", async () => {
    renderShell("/claim", { mfa: [] });
    await signIn("developer");
    fireEvent.change(await screen.findByLabelText(/Administrator code/), { target: { value: "WRONG" } });
    fireEvent.click(screen.getByRole("button", { name: "Redeem the code" }));
    expect(await screen.findByText("This code is unknown, expired or already used.")).toBeTruthy();
    const help = screen.getByTestId("recovery-help");
    expect(within(help).getByText("node bin/admin.js claim-code --role <role> --scope <scope>")).toBeTruthy();
    expectGuide(help);
  });

  it("[SHRC3] an account without a role: the owner code command, and the guide", async () => {
    renderShell("/", { mfa: [] });
    await signIn("developer");
    expect(await screen.findByText(/holds no administrator role/)).toBeTruthy();
    const help = screen.getByTestId("recovery-help");
    expect(within(help).getByText("node bin/admin.js claim-code --role owner --scope platform")).toBeTruthy();
    expectGuide(help);
  });

  it("[SHRC4] a refused admin sign-in shows the guide (no command fixes a password); the developer sign-in does not", async () => {
    renderShell("/my-roles", { mfa: [] });
    await signIn("A!");
    expect(await screen.findByRole("alert")).toBeTruthy();
    const help = screen.getByTestId("recovery-help");
    expect(within(help).queryByRole("code")).toBeNull();
    expect(help.querySelector("pre")).toBeNull();
    expectGuide(help);
  });

  it("[SHRC5] the developer space's sign-in failure: no recovery guide", async () => {
    renderShell("/developer", { mfa: [] });
    await signIn("A!");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("recovery-help")).toBeNull();
  });

  it("[SHRC6] the guide's address comes from the settings: the deployment's own runbook, or no link (the command stays)", async () => {
    const own = parseLocalSettings({ help: { recoveryUrl: "https://ops.example.com/runbook/admin" } });
    expect(own.recoveryUrl).toBe("https://ops.example.com/runbook/admin");
    expect(parseLocalSettings({ help: { recoveryUrl: "http://ops.example.com/" } }).recoveryUrl).toBe(DEFAULT_RECOVERY_URL);
    expect(parseLocalSettings({ help: { recoveryUrl: "javascript:alert(1)" } }).recoveryUrl).toBe(DEFAULT_RECOVERY_URL);
    expect(parseLocalSettings({}).recoveryUrl).toBe(DEFAULT_RECOVERY_URL);
    renderShell("/", { mfa: [] }, own);
    await signIn("developer");
    expect(await screen.findByText(/holds no administrator role/)).toBeTruthy();
    expectGuide(screen.getByTestId("recovery-help"), "https://ops.example.com/runbook/admin");
  });

  it("[SHRC7] no guide set (null): the command is shown without a link", async () => {
    const none = parseLocalSettings({ help: { recoveryUrl: null } });
    expect(none.recoveryUrl).toBeNull();
    renderShell("/", { mfa: [] }, none);
    await signIn("developer");
    expect(await screen.findByText(/holds no administrator role/)).toBeTruthy();
    const help = screen.getByTestId("recovery-help");
    expect(within(help).getByText("node bin/admin.js claim-code --role owner --scope platform")).toBeTruthy();
    expect(within(help).queryByRole("link")).toBeNull();
  });
});

describe("[SHNV] navigation while signed out", () => {
  it("[SHNV1] the developer space shows no navigation signed out, and its navigation once signed in", async () => {
    renderShell("/developer", { mfa: [] });
    expect(await screen.findByLabelText("Username or email")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Developers" })).toBeNull();
    expect(screen.queryByTestId("nav-menu-button")).toBeNull();
    await signIn("developer");
    expect(await screen.findByRole("navigation", { name: "Developers" })).toBeTruthy();
  });
});
