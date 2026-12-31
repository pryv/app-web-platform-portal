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

  it("[ASCL4] the entries walk what the install left to the portal first, each with its state read from the core, each path read once", async () => {
    const api = renderAt("/after-setup");
    await signInOwner();
    const card = await checklist();
    const ids = [...card.querySelectorAll("[data-entry]")].map((el) => (el as HTMLElement).dataset.entry);
    expect(ids.slice(0, 9)).toEqual([
      "config:config?section=signin",
      "config:config?section=all",
      "config:config?section=identity",
      "config:config?section=registration",
      "config:config?section=mail",
      "mail:mail",
      "config:config?tab=per-core",
      "config:config?section=certificates",
      "config:config?section=portal",
    ]);
    const entry = (id: string) => card.querySelector(`[data-entry="${id}"]`) as HTMLElement;
    await waitFor(() => expect(entry("config:config?section=signin").dataset.status).toBe("todo"));
    const signIn = entry("config:config?section=signin");
    expect(within(signIn).getByText("To do")).toBeTruthy();
    // The core's own words, then the values the auth UI suggests.
    const coreWords = within(signIn).getByText(/oauth\.consentUrl is not set: the OAuth authorization flow answers 500 \(no consent page; leave it empty only/);
    const suggested = within(signIn).getByText(/^From your auth UI:/);
    expect(coreWords.compareDocumentPosition(suggested) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Only the page not set is suggested (the mock platform sets access.defaultAuthUrl and service.account).
    expect(suggested.textContent).toBe("From your auth UI: oauth.consentUrl https://account.mock.test/oauth2-authorize.");
    expect(within(signIn).getByRole("link", { name: "Sign-in pages" }).getAttribute("href")).toBe("/config?section=signin");
    await waitFor(() => expect(entry("config:config?section=all").dataset.status).toBe("todo"));
    expect(within(entry("config:config?section=all")).getByText("1 line of this core's files holds a setting the platform store does not hold yet: service.support.")).toBeTruthy();
    expect(entry("config:config?section=certificates").dataset.status).toBe("review");
    // A configured portal is ok on the core (info only without one).
    expect(entry("config:config?section=portal").dataset.status).toBe("done");
    expect(entry("config:config?section=identity").dataset.status).toBe("optional");
    expect(entry("config:config?tab=per-core").dataset.status).toBe("optional");
    // An entry that tells no state (no `status`) has none.
    expect(entry("config:config?section=registration").dataset.status).toBeUndefined();
    expect(api.calls.filter((c) => c === "admin core-a setup/checks")).toHaveLength(1);
    expect(api.calls.filter((c) => c === "admin core-a admin/platform-config")).toHaveLength(1);
    // Once every state is in, the list is no longer busy and a polite status says so.
    await waitFor(() => expect(card.querySelector("ol")?.getAttribute("aria-busy")).toBe("false"));
    expect(screen.getByRole("status").textContent).toBe("The states of the entries are read from the core.");
  });

  it("[ASCL5] an entry whose check or report the core does not answer is listed without a state; an earlier portal check (info) shows To review", async () => {
    class EarlierCore extends MockPortalApi {
      override async adminCall<T>(session: Parameters<MockPortalApi["adminCall"]>[0], core: Parameters<MockPortalApi["adminCall"]>[1], path: string, init?: RequestInit): Promise<T> {
        if (path === "setup/checks") {
          this.calls.push(`admin ${core.id} ${path}`);
          // As 2.0.0-rc.114: no sign-in-pages, and portal info even when one is configured.
          return {
            checks: [
              { id: "certificates", status: "ok", title: "Certificates", detail: "Valid." },
              { id: "portal", status: "info", title: "Administration portal", detail: "Configured at https://portal.mock.test/ (outside the platform, portal.url)." },
            ],
          } as T;
        }
        const body = await super.adminCall<T>(session, core, path, init);
        if (path === "admin/config/effective") return { ...(body as object), files: undefined } as T;
        return body;
      }
    }
    const api = new EarlierCore({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/after-setup"]}>
        <ShellProvider api={api} apiRoot={ROOT} local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    await signInOwner();
    const card = await checklist();
    const entry = (id: string) => card.querySelector(`[data-entry="${id}"]`) as HTMLElement;
    await waitFor(() => expect(entry("config:config?section=certificates").dataset.status).toBe("done"));
    expect(entry("config:config?section=signin").dataset.status).toBeUndefined();
    expect(within(entry("config:config?section=signin")).getByRole("link", { name: "Sign-in pages" })).toBeTruthy();
    expect(entry("config:config?section=all").dataset.status).toBeUndefined();
    expect(entry("config:config?section=portal").dataset.status).toBe("review");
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
