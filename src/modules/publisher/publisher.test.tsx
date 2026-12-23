import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import mock, { MOCK_MEMBER_ACCESS_ID, type DevMockState } from "../my-apps/mock";
import { renderDevPages } from "../my-apps/testHarness";
import PublisherPage from "./PublisherPage";

const ROUTES = [{ path: "/developer/publisher", element: <PublisherPage /> }];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as DevMockState;
const seeded = (change: (s: DevMockState) => void) => {
  const s = mock.seed?.() as DevMockState;
  change(s);
  return s as unknown as Record<string, unknown>;
};

describe("[PDPB] publisher", () => {
  it("[PDPB1] the publisher row, the policy, the decisions; only the notices the core wrote", async () => {
    renderDevPages({ mock, routes: ROUTES });
    expect(await screen.findByTestId("publisher-status")).toHaveProperty("textContent", "Validated");
    expect(screen.getByText("Alice Health")).toBeTruthy();
    expect(screen.getByText(/^Version 2, accepted on/)).toBeTruthy();
    expect(screen.getByText("Any account of this platform may register applications.")).toBeTruthy();
    expect(screen.getByText("This publisher is validated and the current terms are accepted: nothing to ask.")).toBeTruthy();
    const history = screen.getAllByRole("table")[0];
    expect(within(history).getByText("Your request")).toBeTruthy();
    expect(within(history).getByText("Contract signed")).toBeTruthy();
    const notices = await screen.findAllByTestId("publisher-notice");
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toMatch(/Validation set to Validated: Contract signed/);
    expect(document.body.textContent).not.toContain("Forged by a member");
    expect(screen.getByText("1 event of this type was not written by the platform: not shown.")).toBeTruthy();
  });

  it("[PDPB11] the history reads each change with an arrow, and dates in the portal's one format (UTC)", async () => {
    renderDevPages({ mock, routes: ROUTES });
    const history = (await screen.findAllByRole("table"))[0];
    expect(within(history).getAllByText(/^.+ → .+$/).length).toBeGreaterThan(0);
    expect(history.textContent).not.toContain("->");
    expect(within(history).getAllByText(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/).length).toBeGreaterThan(0);
    expect(screen.getByText(/^Version 2, accepted on \d{4}-\d\d-\d\d \d\d:\d\d UTC$/)).toBeTruthy();
  });

  it("[PDPB2] a first request: the name asked for and the current terms version, accepted first", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.publisher = null)) });
    const form = await screen.findByRole("form", { name: "Ask for a validation" });
    expect(screen.getByTestId("publisher-status").textContent).toBe("Not validated");
    fireEvent.change(within(form).getByLabelText(/^Name to show/), { target: { value: "Bob Labs" } });
    const submit = within(form).getByRole("button", { name: "Ask for a validation" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(form).getByRole("link", { name: "Read them" }).getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(within(form).getByLabelText("I accept the developer terms, version 2"));
    fireEvent.click(submit);
    expect(await screen.findByText("Request sent: a reviewer will decide.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ displayName: "Bob Labs", termsVersion: "2" });
    expect(stateOf(h).publisher).toMatchObject({ status: "pending", displayName: "Bob Labs", agreement: { version: "2" } });
    expect((await screen.findByTestId("publisher-status")).textContent).toBe("Waiting for a reviewer");
  });

  it("[PDPB3] a validated publisher and new terms: only the terms are accepted, the name stays the reviewers'", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.terms = { url: "https://terms.mock.test/v3", version: "3" })) });
    const form = await screen.findByRole("form", { name: "Ask for a validation" });
    expect(within(form).getByRole("heading", { name: "New developer terms" })).toBeTruthy();
    expect(within(form).queryByLabelText(/^Name to show/)).toBeNull();
    fireEvent.click(within(form).getByLabelText("I accept the developer terms, version 3"));
    fireEvent.click(within(form).getByRole("button", { name: "Accept the terms" }));
    expect(await screen.findByText("Terms accepted.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ termsVersion: "3" });
    expect(stateOf(h).publisher?.agreement?.version).toBe("3");
  });

  it("[PDPB4] a suspended publisher: no request; terms changed between the read and the request: told", async () => {
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => s.publisher != null && (s.publisher.status = "suspended")) });
    expect(await screen.findByText(/it cannot send a request until a reviewer lifts the suspension/)).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
    cleanup();
    const h = renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.publisher = null)) });
    const form = await screen.findByRole("form", { name: "Ask for a validation" });
    stateOf(h).terms = { url: "https://terms.mock.test/v4", version: "4" };
    fireEvent.click(within(form).getByLabelText("I accept the developer terms, version 2"));
    fireEvent.click(within(form).getByRole("button", { name: "Ask for a validation" }));
    expect(await within(form).findByText(/The developer terms changed \(now version 4\)/)).toBeTruthy();
    expect(stateOf(h).publisher).toBeNull();
  });

  it("[PDPB6] many look-alike notices on an app stream below do not hide the genuine one; counted with the others left out", async () => {
    const STEPS = ":_cmc:apps:pryv-platform-portal:dev-step-counter";
    renderDevPages({
      mock,
      routes: ROUTES,
      state: seeded((s) => {
        for (let i = 0; i < 200; i++) {
          const at = 1_760_000_100 + i;
          s.events.push({ id: `evt-la${i}`, streamIds: [STEPS], type: "oauth-publisher/decision", content: { status: "suspended", reason: "fake" }, time: at, created: at, createdBy: MOCK_MEMBER_ACCESS_ID, modified: at, modifiedBy: MOCK_MEMBER_ACCESS_ID });
        }
      }),
    });
    const notices = await screen.findAllByTestId("publisher-notice");
    expect(notices.map((n) => n.textContent)).toEqual([expect.stringMatching(/Validation set to Validated: Contract signed/)]);
    expect(screen.getByText("201 events of this type were not written by the platform: not shown.")).toBeTruthy();
    expect(screen.queryByTestId("window-full")).toBeNull();
  });

  it("[PDPB7] past the window read, the page says older notices were not read", async () => {
    renderDevPages({
      mock,
      routes: ROUTES,
      state: seeded((s) => {
        for (let i = 0; i < 1000; i++) {
          const at = 1_760_000_100 + i;
          s.events.push({ id: `evt-lb${i}`, streamIds: [":_cmc:apps:pryv-platform-portal"], type: "oauth-publisher/decision", content: { status: "suspended" }, time: at, created: at, createdBy: MOCK_MEMBER_ACCESS_ID, modified: at, modifiedBy: MOCK_MEMBER_ACCESS_ID });
        }
      }),
    });
    expect(await screen.findByTestId("window-full")).toBeTruthy();
  });

  it("[PDPB8] a terms address that is not https gets no link", async () => {
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.terms = { url: "javascript:alert(1)", version: "3" })) });
    const form = await screen.findByRole("form", { name: "Ask for a validation" });
    expect(within(form).queryByRole("link")).toBeNull();
    expect(within(form).getByText(/gives no https address for them/)).toBeTruthy();
  });

  it("[PDPB9] acting for a group account: the request and the terms name the account and the delegate; not acting: how to add a delegate", async () => {
    const publisher = { username: "acme", acting: { delegateUsername: "developer", relId: "rel-developer-acme" }, canSwitch: true };
    const h = renderDevPages({ mock, routes: ROUTES, publisher, state: seeded((s) => (s.publisher = null)) });
    const form = await screen.findByRole("form", { name: "Ask for a validation" });
    expect(within(form).getByTestId("acting-request").textContent).toBe(
      "You ask for this validation for the account acme, as its delegate developer: the request is recorded on acme's account in your name.",
    );
    expect(within(form).getByTestId("acting-terms").textContent).toBe("You accept these terms for acme; the acceptance is recorded as made by its delegate developer.");
    expect(screen.queryByTestId("delegate-hint")).toBeNull();
    fireEvent.click(within(form).getByLabelText("I accept the developer terms, version 2"));
    fireEvent.click(within(form).getByRole("button", { name: "Ask for a validation" }));
    expect(await screen.findByText("Request sent: a reviewer will decide.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ termsVersion: "2" });
    cleanup();
    // New terms on a validated publisher, acting: the terms sentence.
    renderDevPages({ mock, routes: ROUTES, publisher, state: seeded((s) => (s.terms = { url: "https://terms.mock.test/v3", version: "3" })) });
    const terms = await screen.findByRole("form", { name: "Ask for a validation" });
    expect(within(terms).getByTestId("acting-request").textContent).toMatch(/^You accept the new terms for the account acme, as its delegate developer/);
    cleanup();
    // Not acting: no such sentence, and how to let another account manage this publisher.
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.publisher = null)) });
    const own = await screen.findByRole("form", { name: "Ask for a validation" });
    expect(within(own).queryByTestId("acting-request")).toBeNull();
    expect(within(own).queryByTestId("acting-terms")).toBeNull();
    expect(screen.getByTestId("delegate-hint").textContent).toBe(
      "To let another account manage this publisher's applications, make it a delegate of this account (account settings).",
    );
  });

  it("[PDPB10] acting: the status hint and the history name the account, never 'your'", async () => {
    const publisher = { username: "acme", acting: { delegateUsername: "developer", relId: "rel-developer-acme" }, canSwitch: true };
    renderDevPages({ mock, routes: ROUTES, publisher });
    const history = (await screen.findByRole("heading", { name: "History" })).nextElementSibling as HTMLElement;
    expect(within(history).getByText("Request of acme")).toBeTruthy();
    expect(within(history).queryByText("Your request")).toBeNull();
    expect(screen.queryByText(/[Yy]our applications/)).toBeNull();
    expect(screen.getByText(/The applications of acme show as|the applications of acme show as|acme as a publisher|asked for acme/)).toBeTruthy();
  });

  it("[PDPB5] not delegated: not available, nothing called", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, developer: { registration: "curated", whoMayRegister: "anyAccount" } });
    expect(await screen.findByTestId("developer-unavailable")).toBeTruthy();
    expect(h.calls).toEqual([]);
  });
});
