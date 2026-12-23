import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError, ModuleContext, type CoreRef, type DeveloperPolicy, type ModuleApi, type PortalContext, type PortalModuleContext } from "../../contract";
import { matchPattern, type MockCall, type MockRoute } from "../../contract/mock";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MOCK_MFA_CODE, MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { forgetHomeCores } from "./homeCore";
import { forgetOlderCores } from "./load";
import { actStates, clientName, errorText, fieldChange, holdsChanges, linkableUrl, matchesLocal, PAGE_SIZE, reasonProblem, unapprovedChanges, visible } from "./logic";
import oauthReview from "./manifest";
import mock, { METADATA_CLIENT_KEY, mockDigest, type OauthMockState } from "./mock";
import { RowUrl } from "./parts";

// Which cores are older, and the home cores found, are remembered for the life of the page: each test starts without.
afterEach(() => {
  forgetOlderCores();
  forgetHomeCores();
});
import type { ClientAnswer, ClientListItem, ClientRowView } from "./types";

const CORE: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
const CORE_B: CoreRef = { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true };
const ALL_PERMISSIONS = ["oauthClients:read", "oauthClients:review", "publishers:read", "publishers:review"];

interface Harness {
  state: OauthMockState;
  /** Every admin call, as `<METHOD> <path>`. */
  calls: string[];
  /** Bodies of the write calls, in order. */
  bodies: unknown[];
}

/**
 * The module's pages alone, inside a module context, against this module's
 * own mock routes (so a test can change the mock's rows between two calls).
 */
function renderModule(
  path: string,
  opts: {
    permissions?: string[];
    capabilities?: string[];
    lockdown?: PortalContext["lockdown"];
    readOnly?: boolean;
    developer?: DeveloperPolicy | null;
    refuse?: (method: string, path: string) => ApiError | null;
    state?: (s: OauthMockState) => void;
    /** A "Switch core" button that changes the context's core without remounting the page. */
    switchable?: boolean;
  } = {},
): Harness {
  const permissions = opts.permissions ?? ALL_PERMISSIONS;
  const state = mock.seed?.() as OauthMockState;
  opts.state?.(state);
  const h: Harness = { state, calls: [], bodies: [] };
  const admin = async <T,>(p: string, init?: RequestInit): Promise<T> => {
    const method = (init?.method ?? "GET").toUpperCase();
    h.calls.push(`${method} ${p}`);
    const refusal = opts.refuse?.(method, p);
    if (refusal != null) throw refusal;
    const [bare, query = ""] = p.split("?");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (body != null) h.bodies.push(body);
    for (const route of (mock.admin ?? []) as MockRoute[]) {
      if (route.method !== method) continue;
      const params = matchPattern(route.path, bare);
      if (params == null) continue;
      if (route.permission != null && !permissions.includes(route.permission)) throw new ApiError(404, "unknown-resource", "Not found");
      const call: MockCall = {
        method: route.method,
        path: bare,
        params,
        query: new URLSearchParams(query),
        body,
        core: CORE,
        cores: [CORE],
        username: "owner",
        permissions,
        stepUpFresh: true,
        state: state as unknown as Record<string, unknown>,
      };
      return (await route.handle(call)) as T;
    }
    throw new ApiError(404, "unknown-resource", `no route ${method} ${bare}`);
  };
  const api: ModuleApi = {
    admin,
    adminOn: (_core, p, init) => admin(p, init),
    account: () => Promise.reject(new Error("not used")),
    setup: () => Promise.reject(new Error("not used")),
    setupFirstAdmin: () => Promise.reject(new Error("not used")),
  };
  const context: PortalContext = {
    coreId: CORE.id,
    hosting: CORE.hosting,
    setup: "ready",
    capabilities: opts.capabilities ?? ["oauthClients", "publishers"],
    lockdown: opts.lockdown ?? {},
    lockdownKeys: [],
    permissions,
    denied: [],
    localPolicy: null,
  };
  const value: PortalModuleContext = {
    space: "admin",
    username: "owner",
    core: CORE,
    cores: [CORE],
    context,
    readOnly: opts.readOnly ?? false,
    setup: null,
    developer: opts.developer === undefined ? null : opts.developer,
    api,
  };
  function Pages() {
    const [core, setCore] = useState(CORE);
    return (
      <ModuleContext.Provider value={{ ...value, core }}>
        {opts.switchable === true && (
          <button type="button" onClick={() => setCore(CORE_B)}>
            Switch core
          </button>
        )}
        <Routes>
          {oauthReview.routes.map((r) => (
            <Route key={r.path} path={`/${r.path}`} element={r.element} />
          ))}
        </Routes>
      </ModuleContext.Provider>
    );
  }
  render(
    <MemoryRouter initialEntries={[path]}>
      <Pages />
    </MemoryRouter>,
  );
  return h;
}

function dialog() {
  return screen.getByRole("dialog");
}

describe("[OARV] oauth-review module", () => {
  it("[OARV1] the queue lists the clients waiting for a reviewer and the pending publishers", async () => {
    const h = renderModule("/oauth-review");
    expect(await screen.findByRole("link", { name: "Sleep tracker" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Lab results" })).toBeTruthy();
    // Reviewed and operator clients are not waiting.
    expect(screen.queryByRole("link", { name: "Step counter" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Diary" })).toBeNull();
    expect(await screen.findByRole("link", { name: "id-dev-bob" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "id-dev-alice" })).toBeNull();
    expect(h.calls).toContain(`GET admin/oauth/clients?queue=true&limit=${PAGE_SIZE + 1}&skip=0`);
    expect(h.calls).toContain(`GET admin/oauth/publishers?status=pending&limit=${PAGE_SIZE + 1}&skip=0`);
    expect(screen.getByTestId("oauth-review-policy").textContent).toMatch(/curated/);
  });

  it("[OARV2] every client: every filter goes to the core, which pages and counts", async () => {
    const h = renderModule("/oauth-review?view=all&status=suspended");
    expect(await screen.findByRole("link", { name: "Mood diary" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Diary" })).toBeNull();
    expect(h.calls).toContain(`GET admin/oauth/clients?status=suspended&limit=${PAGE_SIZE + 1}&skip=0`);
    expect(screen.getByText("1 client matches.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/^Status/), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/^Level/), { target: { value: "appValidated" } });
    expect(await screen.findByRole("link", { name: "Step counter" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Diary" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Sleep tracker" })).toBeNull();
    expect(h.calls).toContain(`GET admin/oauth/clients?level=appValidated&limit=${PAGE_SIZE + 1}&skip=0`);

    fireEvent.change(screen.getByLabelText(/^Level/), { target: { value: "" } });
    const region = screen.getByLabelText(/^Region/);
    fireEvent.change(region, { target: { value: "-" } });
    fireEvent.keyDown(region, { key: "Enter" });
    expect(await screen.findByRole("link", { name: "Diary" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Step counter" })).toBeNull();
    expect(h.calls).toContain(`GET admin/oauth/clients?region=-&limit=${PAGE_SIZE + 1}&skip=0`);

    const owner = screen.getByLabelText(/^Owner/);
    fireEvent.change(owner, { target: { value: "id-dev-bob" } });
    fireEvent.keyDown(owner, { key: "Enter" });
    await waitFor(() => expect(h.calls).toContain(`GET admin/oauth/clients?region=-&owner=id-dev-bob&limit=${PAGE_SIZE + 1}&skip=0`));
    expect(await screen.findByRole("link", { name: "Mood diary" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Water log" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Diary" })).toBeNull();
    expect(screen.getByText("2 clients match.")).toBeTruthy();
    // Never a read of every row: the core filters.
    expect(h.calls.some((c) => c.includes("limit=1000"))).toBe(false);
  });

  it("[OARV2c] an older core refuses the newer filters: they run here on the rows it lists, and it is not asked again", async () => {
    const h = renderModule("/oauth-review?view=all&level=appValidated", { state: (s) => (s.olderList = true) });
    expect(await screen.findByRole("link", { name: "Step counter" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Diary" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Sleep tracker" })).toBeNull();
    expect(h.calls.slice(0, 2)).toEqual([`GET admin/oauth/clients?level=appValidated&limit=${PAGE_SIZE + 1}&skip=0`, "GET admin/oauth/clients?limit=1000&skip=0"]);
    // No count from an older core.
    expect(screen.queryByText(/clients? match/)).toBeNull();
    const region = screen.getByLabelText(/^Region/);
    fireEvent.change(region, { target: { value: "eu" } });
    fireEvent.keyDown(region, { key: "Enter" });
    expect(await screen.findByRole("link", { name: "Step counter" })).toBeTruthy();
    expect(h.calls.filter((c) => c.includes("region="))).toEqual([]);
  });

  it("[OARV2d] a malformed filter is the core's refusal, not a fallback", async () => {
    const h = renderModule("/oauth-review?view=all&region=bad%20key");
    expect(await screen.findByText(/`region` must be a region key/)).toBeTruthy();
    expect(h.calls.some((c) => c.includes("limit=1000"))).toBe(false);
  });

  it("[OARV2b] pages: a next page when the core answers one more row than shown", async () => {
    const h = renderModule("/oauth-review?view=all", {
      state: (s) => {
        for (let i = 0; i < PAGE_SIZE + 3; i++) {
          const id = `op-${String(i).padStart(2, "0")}`;
          s.clients[id] = { clientId: id, kind: "registry", origin: "operator", name: `Op ${i}`, status: "active" };
        }
      },
    });
    fireEvent.click(await screen.findByRole("link", { name: "Next" }));
    await waitFor(() => expect(h.calls).toContain(`GET admin/oauth/clients?limit=${PAGE_SIZE + 1}&skip=${PAGE_SIZE}`));
    expect(await screen.findByText("Page 2")).toBeTruthy();
  });

  it("[OARV3] a client: level, digest and trail; approve sends the digest shown, then it leaves the queue", async () => {
    const h = renderModule("/oauth-review/client#id=dev-sleep-tracker");
    expect(await screen.findByRole("heading", { name: "Sleep tracker" })).toBeTruthy();
    const digest = mockDigest(h.state.clients["dev-sleep-tracker"]);
    expect(screen.getByText(digest)).toBeTruthy();
    // Its publisher is validated: Publisher Validated until the app is reviewed.
    expect(screen.getByText("Publisher Validated")).toBeTruthy();
    expect(screen.getByText("Alice Health (validated)")).toBeTruthy();
    expect(screen.getByText("This client waits for a reviewer.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(within(dialog()).getByText(digest)).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(h.bodies).toEqual([{ digest }]);
    expect(await screen.findByText("App Validated")).toBeTruthy();
    expect(screen.queryByText("This client waits for a reviewer.")).toBeNull();
    expect(h.state.clients["dev-sleep-tracker"].statusLog?.at(-1)).toMatchObject({ reason: "validate", by: "id-owner" });
  });

  it("[OARV4] the row changed since it was read: 409, nothing approved, read again with the new digest", async () => {
    const h = renderModule("/oauth-review/client#id=dev-sleep-tracker");
    await screen.findByRole("heading", { name: "Sleep tracker" });
    const seen = mockDigest(h.state.clients["dev-sleep-tracker"]);
    // Someone changes a reviewed field while the page is open.
    h.state.clients["dev-sleep-tracker"] = { ...h.state.clients["dev-sleep-tracker"], redirectUris: ["https://evil.example/cb"] };
    const now = mockDigest(h.state.clients["dev-sleep-tracker"]);
    expect(now).not.toBe(seen);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/changed since you opened it: nothing was approved/)).toBeTruthy();
    expect(h.bodies).toEqual([{ digest: seen }]);
    expect(h.state.clients["dev-sleep-tracker"].validation).toBeUndefined();
    expect(await screen.findByText(now)).toBeTruthy();
    expect(screen.getByText("https://evil.example/cb", { exact: false })).toBeTruthy();
  });

  it("[OARV5] suspend and withdraw need a reason (checked as the core checks it); resume takes an optional one", async () => {
    const h = renderModule("/oauth-review/client#id=dev-step-counter");
    await screen.findByRole("heading", { name: "Step counter" });
    // Reviewed: nothing to approve.
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Its review matches the app as it is now.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Suspend" }));
    const confirm = within(dialog()).getByRole("button", { name: "Suspend" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "line one\nline two" } });
    expect(within(dialog()).getByText("One line, without control characters.")).toBeTruthy();
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "Complaint under review" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(await screen.findByText("Suspended.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ reason: "Complaint under review" });
    expect(h.calls).toContain("POST admin/oauth/clients/dev-step-counter/suspend");

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Resume" }));
    expect(await screen.findByText("Resumed.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({});

    fireEvent.click(await screen.findByRole("button", { name: "Withdraw review" }));
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "Redirect host sold" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText("The app review was withdrawn.")).toBeTruthy();
    expect(await screen.findByText("Publisher Validated")).toBeTruthy();
  });

  it("[OARV6] without the review permission no act is offered", async () => {
    renderModule("/oauth-review/client#id=dev-sleep-tracker", { permissions: ["oauthClients:read"] });
    await screen.findByRole("heading", { name: "Sleep tracker" });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText(/not decide about them/)).toBeTruthy();
  });

  it("[OARV6b] read-only lockdown disables the acts", async () => {
    renderModule("/oauth-review/client#id=dev-sleep-tracker", { readOnly: true });
    await screen.findByRole("heading", { name: "Sleep tracker" });
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Suspend" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/locked this on this core/)).toBeTruthy();
  });

  it("[OARV6c] a cancelled step-up and an out-of-reach row are told, and the client is read again", async () => {
    let refusal: ApiError | null = new ApiError(0, "step-up-cancelled", "cancelled");
    const h = renderModule("/oauth-review/client#id=dev-sleep-tracker", { refuse: (m) => (m === "POST" ? refusal : null) });
    await screen.findByRole("heading", { name: "Sleep tracker" });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Cancelled: your sign-in was not confirmed, nothing was changed.")).toBeTruthy();
    refusal = new ApiError(404, "unknown-resource", "Unknown oauth client");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/no longer covered by your roles/)).toBeTruthy();
    expect(h.calls.filter((c) => c === "GET admin/oauth/clients/dev-sleep-tracker").length).toBe(3);
  });

  it("[OARV7] a client held for review: approving approves its changes; resume is refused until then", async () => {
    const h = renderModule("/oauth-review/client#id=lab-results");
    await screen.findByRole("heading", { name: "Lab results" });
    expect(screen.getByText(/Changes not approved yet: redirectUris/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Resume" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(within(dialog()).getByText(/changes it is held for are approved/)).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "New callback checked" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(h.state.clients["lab-results"].status).toBe("active");
    expect(h.bodies.at(-1)).toEqual({ digest: mockDigest(h.state.clients["lab-results"]), reason: "New callback checked" });
  });

  it("[OARV8] a publisher: its apps, its trail, a decision that sends only what changed", async () => {
    const h = renderModule("/oauth-review/publishers#id=id-dev-alice");
    expect(await screen.findByText("Alice Health")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Sleep tracker" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Step counter" })).toBeTruthy();
    expect(screen.getByText("Contract signed")).toBeTruthy();

    const submit = screen.getByRole("button", { name: "Record the decision" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^Status/), { target: { value: "suspended" } });
    fireEvent.change(screen.getByLabelText(/^Name shown/), { target: { value: "" } });
    fireEvent.click(submit);
    expect(within(dialog()).getByText("Status: Validated → Suspended.")).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "Terms breached" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Record" }));
    expect(await screen.findByText("Decision recorded.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ status: "suspended", displayName: null, reason: "Terms breached" });
    expect(h.state.publishers["id-dev-alice"]).toMatchObject({ status: "suspended" });
    expect(h.state.publishers["id-dev-alice"].displayName).toBeUndefined();
  });

  it("[OARV8b] an account with no publisher row: a first decision; the list opens an account by id", async () => {
    const h = renderModule("/oauth-review/publishers");
    expect(await screen.findByRole("link", { name: "id-dev-alice" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Open an account/), { target: { value: "id-dev-carol" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(await screen.findByText(/No publisher row for this account/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "First decision" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Name shown/), { target: { value: "Carol Labs" } });
    fireEvent.change(screen.getByLabelText(/^Regions/), { target: { value: "eu, us" } });
    fireEvent.click(screen.getByRole("button", { name: "Record the decision" }));
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "Verified" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Record" }));
    expect(await screen.findByText("Decision recorded.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ status: "validated", displayName: "Carol Labs", regions: ["eu", "us"], reason: "Verified" });
    expect(h.calls).toContain("PUT admin/oauth/publishers/id-dev-carol");
  });

  it("[OARV9] publishers not offered, not readable, or locked read-only on this core", async () => {
    renderModule("/oauth-review/publishers", { capabilities: ["oauthClients"] });
    expect(await screen.findByText("Publishers are not offered on this core.")).toBeTruthy();
  });

  it("[OARV9b] publishers locked read-only: the decision form is disabled; the queue skips publishers without the permission", async () => {
    renderModule("/oauth-review/publishers#id=id-dev-bob", { lockdown: { publishers: "readonly" } });
    expect(await screen.findByText("Asked by email")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Record the decision" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText(/^Status/) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(/locked this on this core/)).toBeTruthy();
  });

  it("[OARV9c] the queue without publishers:read lists clients only", async () => {
    const h = renderModule("/oauth-review", { permissions: ["oauthClients:read"] });
    expect(await screen.findByRole("link", { name: "Sleep tracker" })).toBeTruthy();
    expect(screen.queryByText("Publishers waiting for a decision")).toBeNull();
    expect(h.calls.some((c) => c.includes("publishers"))).toBe(false);
  });

  it("[OARV10] a metadata-document client is listed by its key with its document URL; it opens and is suspended through the key", async () => {
    const h = renderModule("/oauth-review?view=all&origin=metadata-document");
    fireEvent.click(await screen.findByRole("link", { name: "Example agent" }));
    expect(await screen.findByRole("heading", { name: "Example agent" })).toBeTruthy();
    const doc = screen.getByRole("link", { name: "https://agent.example/client.json" });
    expect(doc.getAttribute("rel")).toBe("noopener noreferrer");
    expect(doc.getAttribute("target")).toBe("_blank");
    fireEvent.click(screen.getByRole("button", { name: "Suspend" }));
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "Document serves a phishing logo" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Suspend" }));
    expect(await screen.findByText("Suspended.")).toBeTruthy();
    expect(h.calls).toContain(`POST admin/oauth/clients/${METADATA_CLIENT_KEY}/suspend`);
    expect(h.state.clients[METADATA_CLIENT_KEY].status).toBe("suspended");
  });

  it("[OARV10b] an older core lists it by its URL: no link; the client page refuses an id the API client cannot address", async () => {
    renderModule("/oauth-review?view=all&origin=metadata-document", { state: (s) => (s.olderList = true) });
    expect(await screen.findByText("Example agent")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Example agent" })).toBeNull();
    cleanup();
    const h = renderModule(`/oauth-review/client#id=${encodeURIComponent("https://agent.example/client.json")}`);
    expect(await screen.findByText(/cannot be opened from the portal on this core release/)).toBeTruthy();
    expect(h.calls).toEqual([]);
  });

  it("[OARV10c] a URL that is not http(s) is shown as text, never as a link; hidden characters are shown", async () => {
    renderModule(`/oauth-review/client#id=${METADATA_CLIENT_KEY}`, {
      state: (s) => {
        s.clients[METADATA_CLIENT_KEY].metadataUrl = "javascript:alert(1)";
        s.clients[METADATA_CLIENT_KEY].redirectUris = ["https://evil.example/‮moc.elpmaxe/cb"];
      },
    });
    expect(await screen.findByText("javascript:alert(1)")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "javascript:alert(1)" })).toBeNull();
    expect(screen.getByText(/https:\/\/evil\.example\/<U\+202E>moc\.elpmaxe\/cb/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("‮");
  });

  it("[OARV12] the policy line links to the configuration's Apps section when the administrator may read it here", async () => {
    renderModule("/oauth-review", { capabilities: ["oauthClients", "publishers", "config"], permissions: [...ALL_PERMISSIONS, "config:read"] });
    expect((await screen.findByRole("link", { name: "Change the registration policy" })).getAttribute("href")).toBe("/config?section=apps");
    cleanup();
    renderModule("/oauth-review");
    await screen.findByTestId("oauth-review-policy");
    expect(screen.queryByRole("link", { name: "Change the registration policy" })).toBeNull();
  });

  it("[OARV13] a publisher's apps come from the core's owner filter; a reviewer suspends one from there (confirmed, with a reason)", async () => {
    const h = renderModule("/oauth-review/publishers#id=id-dev-alice");
    const table = (await screen.findByRole("link", { name: "Sleep tracker" })).closest("table") as HTMLElement;
    expect(h.calls).toContain("GET admin/oauth/clients?owner=id-dev-alice&limit=1000&skip=0");
    expect(within(table).queryByText("Mood diary")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Suspend Sleep tracker" }));
    const confirm = within(dialog()).getByRole("button", { name: "Suspend" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog()).getByLabelText(/^Reason/), { target: { value: "Leaked key" } });
    fireEvent.click(confirm);
    expect(await screen.findByText("Sleep tracker is suspended.")).toBeTruthy();
    expect(h.calls).toContain("POST admin/oauth/clients/dev-sleep-tracker/suspend");
    expect(h.state.clients["dev-sleep-tracker"].status).toBe("suspended");
    // Read again: a suspended client offers no suspend.
    await waitFor(() => expect(within(screen.getByRole("link", { name: "Sleep tracker" }).closest("tr") as HTMLElement).queryByRole("button")).toBeNull());
  });

  it("[OARV13b] without the review permission the publisher's apps are listed without an act; an older core's list is filtered here", async () => {
    const h = renderModule("/oauth-review/publishers#id=id-dev-alice", { permissions: ["oauthClients:read", "publishers:read"], state: (s) => (s.olderList = true) });
    expect(await screen.findByRole("link", { name: "Sleep tracker" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Suspend / })).toBeNull();
    expect(screen.queryByText("Mood diary")).toBeNull();
    expect(h.calls).toContain("GET admin/oauth/clients?limit=1000&skip=0");
  });

  it("[OARV11] the registration policy line follows the core's portal settings", async () => {
    renderModule("/oauth-review", { developer: { registration: "delegated", whoMayRegister: "validatedPublishers" } });
    expect((await screen.findByTestId("oauth-review-policy")).textContent).toMatch(/delegated \(validated publishers may register/);
  });

  it("[OARV14] a reviewed client queued only for its submission says the submission waits, not the client; dates in UTC", async () => {
    renderModule("/oauth-review/client#id=dev-heart-log");
    expect(await screen.findByRole("heading", { name: "Heart log" })).toBeTruthy();
    expect(screen.queryByText("This client waits for a reviewer.")).toBeNull();
    expect(screen.getByText(/^A submission waits for a reviewer: its developer submitted a change on \d{4}-\d\d-\d\d \d\d:\d\d UTC\./)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
    // The registration's fields are named in words, the key under each.
    expect(screen.getByText("Redirect addresses")).toBeTruthy();
    expect(screen.getByText("redirectUris").tagName).toBe("CODE");
  });

  it("[OARV15] destructive review acts open their confirmation from outlined buttons; each confirmation says how to undo it", async () => {
    renderModule("/oauth-review/client#id=dev-step-counter");
    await screen.findByRole("heading", { name: "Step counter" });
    for (const name of ["Withdraw review", "Suspend"]) {
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain("border-danger");
      expect(button.className).not.toContain("bg-danger-fill");
    }
    fireEvent.click(screen.getByRole("button", { name: "Suspend" }));
    expect(within(dialog()).getByText("Undo: Resume, on the client's page.")).toBeTruthy();
    expect(within(dialog()).getByRole("button", { name: "Suspend" }).className).toContain("bg-danger-fill");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw review" }));
    expect(within(dialog()).getByText("Undo: approve the app again.")).toBeTruthy();
  });

  it("[OARV16] the module is named for what it reviews: OAuth apps", async () => {
    renderModule("/oauth-review");
    expect(await screen.findByRole("heading", { level: 1, name: "OAuth apps review" })).toBeTruthy();
  });
});

describe("[OARL] oauth-review rules", () => {
  const answer = (row: Partial<ClientRowView>, review: Partial<ClientAnswer> = {}): ClientAnswer => ({
    client: { clientId: "c", ...row },
    validation: { level: "nonValidated" },
    digest: "d",
    reviewStands: false,
    inQueue: false,
    ...review,
  });

  it("[OARL1] which acts apply, as the core decides them", () => {
    expect(actStates(answer({ origin: "developer" })).approve.available).toBe(true);
    expect(actStates(answer({ origin: "developer" }, { reviewStands: true })).approve.available).toBe(false);
    expect(actStates(answer({ origin: "developer" }, { digest: null })).approve).toEqual({ available: false, why: "acts.why.noDigest" });
    expect(actStates(answer({ origin: "operator" })).approve).toEqual({ available: false, why: "acts.why.operatorLevel" });
    expect(actStates(answer({ origin: "metadata-document" })).approve).toEqual({ available: false, why: "acts.why.metadataLevel" });
    expect(actStates(answer({ origin: "operator", kind: "registry", status: "review" })).approve.available).toBe(true);
    expect(actStates(answer({ origin: "operator", kind: "registry", status: "review" })).resume.available).toBe(false);
    expect(actStates(answer({ origin: "developer", validation: { app: { digest: "x" } } })).unvalidate.available).toBe(true);
    expect(actStates(answer({ origin: "developer" })).unvalidate.available).toBe(false);
    expect(actStates(answer({ status: "suspended" })).suspend.available).toBe(false);
    expect(actStates(answer({ status: "suspended" })).resume.available).toBe(true);
    const held = { kind: "registry", status: "suspended" as const, statusLog: [{ at: 1, by: "x", from: "active", to: "active", reason: "review", fields: ["scope"] }] };
    expect(actStates(answer(held)).resume).toEqual({ available: false, why: "acts.why.heldChanges" });
    expect(holdsChanges({ clientId: "c", ...held })).toBe(true);
  });

  it("[OARL8] what a submission changes: a list entry by entry, any other value as a whole", () => {
    expect(fieldChange(["a", "b"], ["b", "c"])).toEqual({ kind: "list", live: ["a", "b"], submitted: ["b", "c"], removed: ["a"], added: ["c"] });
    expect(fieldChange(null, ["x"])).toEqual({ kind: "list", live: [], submitted: ["x"], removed: [], added: ["x"] });
    expect(fieldChange("none", "private_key_jwt")).toEqual({ kind: "whole" });
    expect(fieldChange([{ kid: "1" }], [])).toEqual({ kind: "whole" });
    expect(fieldChange(null, null)).toEqual({ kind: "whole" });
  });

  it("[OARL2] unapproved changes: the review entries after the last approval", () => {
    const e = (reason: string, fields?: string[]) => ({ at: 1, by: "x", from: "active", to: "active", reason, ...(fields ? { fields } : {}) });
    expect(unapprovedChanges({ clientId: "c" })).toBeNull();
    expect(unapprovedChanges({ clientId: "c", statusLog: [e("review", ["a"]), e("approve")] })).toBeNull();
    expect(unapprovedChanges({ clientId: "c", statusLog: [e("review", ["a"]), e("approve"), e("review", ["b"]), e("review", ["b", "c"])] })).toEqual(["b", "c"]);
  });

  it("[OARL3] reasons: as the core checks them", () => {
    expect(reasonProblem("ok")).toBeNull();
    expect(reasonProblem("  ")).toBe("empty");
    expect(reasonProblem("x".repeat(501))).toBe("too-long");
    expect(reasonProblem("a\tb")).toBe("control");
    expect(reasonProblem("a‮b")).toBe("control");
  });

  it("[OARL4] local filters, names and error texts", () => {
    const item = { clientId: "c", regions: ["eu"], validation: { level: "appValidated" } } as ClientListItem;
    expect(matchesLocal(item, { level: "appValidated", region: "eu" })).toBe(true);
    expect(matchesLocal(item, { level: "", region: "us" })).toBe(false);
    expect(matchesLocal(item, { level: "", region: "-" })).toBe(false);
    expect(matchesLocal({ ...item, regions: undefined }, { level: "", region: "-" })).toBe(true);
    expect(matchesLocal({ ...item, owner: { userId: "u1" } }, { owner: "u1" })).toBe(true);
    expect(matchesLocal(item, { owner: "u1" })).toBe(false);
    expect(clientName({ fr: "Agenda" }, "c")).toBe("Agenda");
    expect(clientName("Bank‮gnp.exe", "c")).toBe("Bank<U+202E>gnp.exe");
    expect(visible("a⁦b‏c\u0007d\u0085")).toBe("a<U+2066>b<U+200F>c<U+0007>d<U+0085>");
    expect(linkableUrl("https://x.example/a")).toBe("https://x.example/a");
    expect(linkableUrl("javascript:alert(1)")).toBeNull();
    expect(linkableUrl("https://user:pw@x.example/")).toBeNull();
    expect(clientName(null, "c")).toBe("c");
    const t = ((key: string) => key) as unknown as Parameters<typeof errorText>[0];
    expect(errorText(t, new ApiError(409, "stale-resource", "x"))).toBe("errors.stale");
    expect(errorText(t, new ApiError(400, "invalid-operation", "The client is under review"))).toBe("The client is under review");
  });

  it("[OARL5] every invisible character is shown: zero-width, joiners, soft hyphen, separators, fillers, tags, BOM", () => {
    const cases: Array<[string, string]> = [
      ["​", "200B"],
      ["‌", "200C"],
      ["‍", "200D"],
      ["⁠", "2060"],
      ["⁤", "2064"],
      ["﻿", "FEFF"],
      ["­", "00AD"],
      [" ", "2028"],
      [" ", "2029"],
      ["᠎", "180E"],
      ["ᅟ", "115F"],
      ["ᅠ", "1160"],
      ["ㅤ", "3164"],
      ["ﾠ", "FFA0"],
      ["\u{E0000}", "E0000"],
      ["\u{E0041}", "E0041"],
      ["\u{E007F}", "E007F"],
    ];
    for (const [ch, code] of cases) expect(visible(`ex${ch}ample.org`), code).toBe(`ex<U+${code}>ample.org`);
    // Ordinary letters of any script and an emoji stay as they are.
    expect(visible("Agenda médical 日本 😀 ㄱ")).toBe("Agenda médical 日本 😀 ㄱ");
  });

  it("[OARL7] a linked URL whose host the text does not show (an international name): the link's host is shown next to it", () => {
    render(<RowUrl url="https://exämple.org/cb" />);
    expect(screen.getByText("(the link goes to host xn--exmple-cua.org)")).toBeTruthy();
    cleanup();
    render(<RowUrl url="https://Example.org:443/cb" />);
    expect(screen.queryByText(/the link goes to host/)).toBeNull();
  });

  it("[OARL6] a failed act: outcome unknown after a server error or a network failure, never 'nothing was changed'", () => {
    const t = ((key: string, o?: Record<string, unknown>) => (o?.cores != null ? `${key}(${String(o.cores)})` : key)) as unknown as Parameters<typeof errorText>[0];
    expect(errorText(t, new ApiError(502, null, "Bad gateway"), { write: true })).toBe("errors.outcomeUnknownCore");
    expect(errorText(t, new ApiError(0, "unreachable", "network"), { write: true })).toBe("errors.outcomeUnknownCore");
    // A read keeps its texts; the 503 of the conflict check did nothing.
    expect(errorText(t, new ApiError(0, "unreachable", "network"))).toBe("errors.unreachable");
    expect(errorText(t, new ApiError(503, "review-conflict-unavailable", "x"), { write: true })).toBe("errors.conflictUnavailable");
    const unasked = (cores: string[], refused: string[]) => new ApiError(0, "home-core-unasked", "x", { cores, refused });
    expect(errorText(t, unasked(["core-c"], []), { write: true })).toBe("errors.unasked.act errors.unasked.unreached(core-c) errors.outcomeUnknown");
    expect(errorText(t, unasked([], ["core-c"]), { write: true })).toBe("errors.unasked.act errors.unasked.refused(core-c) errors.unasked.nothingDone");
    expect(errorText(t, unasked(["core-c"], []))).toBe("errors.unasked.act errors.unasked.unreached(core-c) errors.unasked.later");
  });
});

describe("[OARS] oauth-review in the shell", () => {
  it("[OARS1] the owner: the after-setup checklist opens the module, nav entries, the queue through the mock API", async () => {
    const api = new MockPortalApi();
    render(
      <MemoryRouter initialEntries={["/after-setup"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    const hint = await screen.findByText(/what waits for a decision/, undefined, { timeout: 10000 });
    const entry = within(hint.closest("li") as HTMLElement).getByRole("link", { name: "OAuth apps review" });
    expect(entry.getAttribute("href")).toBe("/oauth-review");
    fireEvent.click(entry);
    expect(await screen.findByRole("link", { name: "Sleep tracker" })).toBeTruthy();
    expect(api.calls.some((c) => c.startsWith("admin core-a admin/oauth/clients?queue=true"))).toBe(true);
  });

  it("[OARS2] a pending review act is dropped when the core changes: the dialog does not come back with the old row", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/oauth-review/client#id=dev-sleep-tracker"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Sleep tracker" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Core"), { target: { value: "core-b" } });
    await waitFor(() => expect(api.calls).toContain("admin core-b admin/oauth/clients/dev-sleep-tracker"));
    expect(await screen.findByRole("heading", { name: "Sleep tracker" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.calls.some((c) => c.includes("/approve"))).toBe(false);
  });
});

describe("[OARU] oauth-review page addresses", () => {
  it("[OARU2] a pending review act belongs to the row it was asked from: a new read of the row drops it", async () => {
    const h = renderModule("/oauth-review/client#id=dev-sleep-tracker", { switchable: true });
    await screen.findByRole("heading", { name: "Sleep tracker" });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(dialog()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch core" }));
    await waitFor(() => expect(h.calls.filter((c) => c === "GET admin/oauth/clients/dev-sleep-tracker")).toHaveLength(2));
    expect(await screen.findByRole("heading", { name: "Sleep tracker" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.bodies).toEqual([]);
  });

  it("[OARU1] client and publisher ids ride in the URL fragment, never in a page's query string", async () => {
    renderModule("/oauth-review");
    expect(await screen.findByRole("link", { name: "Sleep tracker" })).toBeTruthy();
    await screen.findByRole("link", { name: "id-dev-bob" });
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");
    expect(hrefs).toContain("/oauth-review/client#id=dev-sleep-tracker");
    expect(hrefs).toContain("/oauth-review/publishers#id=id-dev-bob");
    for (const href of hrefs) expect(href, href).not.toMatch(/\?(.*&)?id=/);
  });
});
