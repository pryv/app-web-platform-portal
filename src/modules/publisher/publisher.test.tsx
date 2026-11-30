import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import mock, { type DevMockState } from "../my-apps/mock";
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

  it("[PDPB5] not delegated: not available, nothing called", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, developer: { registration: "curated", whoMayRegister: "anyAccount" } });
    expect(await screen.findByTestId("developer-unavailable")).toBeTruthy();
    expect(h.calls).toEqual([]);
  });
});
