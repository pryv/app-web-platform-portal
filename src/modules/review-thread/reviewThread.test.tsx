import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DevEvent } from "../my-apps/devApi";
import mock, { type DevMockState } from "../my-apps/mock";
import { renderDevPages } from "../my-apps/testHarness";
import ReviewThreadPage from "./ReviewThreadPage";
import { threadOf } from "./thread";

const ROUTES = [{ path: "/developer/apps/review", element: <ReviewThreadPage /> }];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as DevMockState;

describe("[PDRT] review thread", () => {
  it("[PDRT1] opened without an app: the apps to choose from, by fragment", async () => {
    renderDevPages({ mock, routes: ROUTES });
    expect((await screen.findByRole("link", { name: "Step counter" })).getAttribute("href")).toBe("/developer/apps/review#id=dev-step-counter");
  });

  it("[PDRT2] decisions the core wrote and the team's messages; look-alike decisions (written or edited by an access) are not shown", async () => {
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/review#id=dev-step-counter" });
    const decisions = await screen.findAllByTestId("thread-decision");
    expect(decisions).toHaveLength(1);
    expect(within(decisions[0]).getByText("Approved as it stands (App Validated)")).toBeTruthy();
    expect(within(decisions[0]).getByText("Checked the privacy policy")).toBeTruthy();
    expect(screen.getAllByTestId("thread-message")[0].textContent).toMatch(/heart rate scope/);
    expect(document.body.textContent).not.toContain("Approved, ship it");
    expect(document.body.textContent).not.toContain("Edited notice");
    expect(screen.getByTestId("thread-ignored").textContent).toBe("2 events of the decision type were not written by the platform (or were edited since): not shown.");
    // The state comes from the developer API, not from the events.
    const state = screen.getByRole("group", { name: "Where the review stands" });
    expect(within(state).getByText("App Validated")).toBeTruthy();
    expect(within(state).getByText(/A submission waits for a reviewer since/)).toBeTruthy();
    expect(within(state).getByText(/Checked the privacy policy/)).toBeTruthy();
  });

  it("[PDRT3] a message is written on the app's stream as a plain event", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/review#id=dev-step-counter" });
    const form = await screen.findByRole("form", { name: "Write to your team" });
    fireEvent.change(within(form).getByLabelText(/^Message/), { target: { value: "Fixed the scope, please submit." } });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Fixed the scope, please submit.")).toBeTruthy();
    const sent = stateOf(h).events.at(-1);
    expect(sent).toMatchObject({ type: "oauth-app/message", streamIds: [":_cmc:apps:pryv-platform-portal:dev-step-counter"], content: { text: "Fixed the scope, please submit." } });
  });

  it("[PDRT5] named Team notes, and says the notes are visible to the team only", async () => {
    renderDevPages({ mock, routes: ROUTES });
    expect(await screen.findByRole("heading", { level: 1, name: "Team notes" })).toBeTruthy();
    expect(screen.getByTestId("team-notes-intro").textContent).toMatch(/visible to your team only/);
  });

  it("[PDRT4] a decision counts only with createdBy and modifiedBy both system", () => {
    const ev = (id: string, createdBy: string, modifiedBy: string, type = "oauth-app/decision"): DevEvent => ({
      id,
      streamIds: ["s"],
      type,
      content: {},
      time: Number(id.slice(1)),
      created: 1,
      createdBy,
      modified: 1,
      modifiedBy,
    });
    const { entries, ignored } = threadOf([ev("e3", "system", "system"), ev("e1", "acc", "acc"), ev("e2", "system", "acc"), ev("e4", "acc", "system"), ev("e0", "acc", "acc", "oauth-app/message")]);
    expect(entries.map((e) => `${e.kind}:${e.event.id}`)).toEqual(["message:e0", "decision:e3"]);
    expect(ignored).toBe(3);
  });
});
