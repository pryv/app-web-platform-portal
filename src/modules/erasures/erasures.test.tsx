import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi, type MockScenario } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";

function renderShell(scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={["/erasures"]}>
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

describe("[ERAS] erasures module", () => {
  it("[ERAS1] the ledger per core: the current core's records, an identical core says so, more pages", async () => {
    const api = renderShell();
    await signIn();
    const a = await region("core-a");
    await waitFor(() => expect(within(a).getAllByRole("row")).toHaveLength(51));
    expect(await within(await region("core-b")).findByText("Same records as core core-a.")).toBeTruthy();
    fireEvent.click(within(a).getByRole("button", { name: "More records" }));
    await waitFor(() => expect(within(a).getAllByRole("row")).toHaveLength(61));
    expect(within(a).queryByRole("button", { name: "More records" })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("admin core-a admin/erasures?limit=50&after="))).toBe(true);
  });

  it("[ERAS2] lookup by name: erased, with its record; an unknown name is not erased", async () => {
    const api = renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Was this account erased?" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Value"), { target: { value: "Gone-07" } });
    fireEvent.click(within(form).getByRole("button", { name: "Look up" }));
    expect(await within(form).findByText("Erased: one record.")).toBeTruthy();
    expect(within(form).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(within(form).getByLabelText("Look up by"), { target: { value: "userId" } });
    fireEvent.change(within(form).getByLabelText("Value"), { target: { value: "id-nobody" } });
    fireEvent.click(within(form).getByRole("button", { name: "Look up" }));
    expect(await within(form).findByText("No erasure recorded for this account.")).toBeTruthy();
    // The value looked up is in the body, never in the path.
    expect(api.calls.filter((c) => c.includes("lookup"))).toEqual(["admin core-a admin/erasures/lookup", "admin core-a admin/erasures/lookup"]);
  });

  it("[ERAS3] erased since a date: every core is asked again", async () => {
    const api = renderShell();
    await signIn();
    await region("core-a");
    fireEvent.change(screen.getByLabelText("Erased since"), { target: { value: "2023-11-16" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const since = new Date("2023-11-16").getTime();
    await waitFor(() => expect(api.calls).toEqual(expect.arrayContaining([`admin core-a admin/erasures?limit=50&since=${since}`, `admin core-b admin/erasures?limit=50&since=${since}`])));
  });

  it("[ERAS5] the ledger page says where an account is erased, with a link there; dates in the portal's one format", async () => {
    renderShell();
    await signIn();
    expect(await screen.findByRole("heading", { name: "Erasure ledger", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Accounts, open the account." }).getAttribute("href")).toBe("/users");
    const a = await region("core-a");
    await waitFor(() => expect(within(a).getAllByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/).length).toBeGreaterThan(0));
  });

  it("[ERAS4] a core the roles do not reach says so", async () => {
    renderShell({ permissions: { owner: { "core-a": ["cores:read", "erasures:read"], "core-b": [] } } });
    await signIn();
    expect(await within(await region("core-b")).findByText(/^No answer: it runs \S+, the newest listed: either this needs a later release, or your roles do not reach this core\.$/)).toBeTruthy();
  });
});
