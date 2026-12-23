import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import mock, { type DevMockState } from "../my-apps/mock";
import { renderDevPages } from "../my-apps/testHarness";
import AppTeamPage from "./AppTeamPage";
import { membersOf } from "./team";

const ROUTES = [{ path: "/developer/apps/team", element: <AppTeamPage /> }];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as DevMockState;
const STEPS = ":_cmc:apps:pryv-platform-portal:dev-step-counter";

describe("[PDAT] app team", () => {
  it("[PDAT1] the members whose membership reaches this app's stream, and how to add one", async () => {
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter" });
    const table = await screen.findByRole("table");
    expect(within(table).getByText("bob@mock.test")).toBeTruthy();
    expect(within(table).getByText("Writes drafts and messages")).toBeTruthy();
    expect(within(table).getByText("The owner")).toBeTruthy();
    expect(within(table).queryByText("erin@mock.test")).toBeNull();
    expect(screen.getByTestId("team-stream").textContent).toBe(STEPS);
    expect(screen.getByText(`The person signs in to the group-member app with their own account and asks to join the group developer, team ${STEPS}.`)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create the stream" })).toBeNull();
  });

  it("[PDAT2] ending a membership is confirmed, then written as a revoke on the membership's scope stream", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter" });
    fireEvent.click(await screen.findByRole("button", { name: "End the membership of bob@mock.test" }));
    const dialog = await screen.findByRole("dialog", { name: "End the membership of bob@mock.test?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "End membership" }));
    expect(await screen.findByText("Membership of bob@mock.test ended: the platform removes its accesses.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ streamIds: [":_cmc:apps:pryv-platform-portal"], type: "consent/revoke-cmc", content: { accessId: "acc-member-bob" } });
    expect(await screen.findByText("No member reaches this application yet.")).toBeTruthy();
    expect(stateOf(h).accesses.some((a) => a.id === "acc-member-bob")).toBe(false);
  });

  it("[PDAT10] ending a membership opens from an outlined button; the confirmation says how to undo it", async () => {
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter" });
    const end = await screen.findByRole("button", { name: "End the membership of bob@mock.test" });
    expect(end.className).toContain("border-danger");
    expect(end.className).not.toContain("bg-danger-fill");
    fireEvent.click(end);
    const dialog = await screen.findByRole("dialog", { name: "End the membership of bob@mock.test?" });
    expect(within(dialog).getByText("Undo: the member asks to join again, and you approve the request.")).toBeTruthy();
  });

  it("[PDAT9] the core processes the revoke after answering: the member leaves the list at once, and stays out after a new read", async () => {
    const s = mock.seed?.() as DevMockState;
    s.revokeLater = true;
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter", state: s as unknown as Record<string, unknown> });
    fireEvent.click(await screen.findByRole("button", { name: "End the membership of bob@mock.test" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "End membership" }));
    expect(await screen.findByText("Membership of bob@mock.test ended: the platform removes its accesses.")).toBeTruthy();
    // The list was read again (the access is still there on the core), and the member is not shown.
    await waitFor(() => expect(h.calls.filter((c) => c === "account GET accesses").length).toBeGreaterThan(1));
    expect(stateOf(h).accesses.some((a) => a.id === "acc-member-bob")).toBe(true);
    expect(await screen.findByText("No member reaches this application yet.")).toBeTruthy();
    expect(screen.queryByText("bob@mock.test")).toBeNull();
  });

  it("[PDAT3] an app without its stream yet: the owner creates it before members ask to join", async () => {
    const s = mock.seed?.() as DevMockState;
    s.streams = s.streams.filter((x) => x.id !== ":_cmc:apps:pryv-platform-portal:dev-sleep-diary");
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-sleep-diary", state: s as unknown as Record<string, unknown> });
    fireEvent.click(await screen.findByRole("button", { name: "Create the stream" }));
    expect(await screen.findByText("Stream created.")).toBeTruthy();
    expect(stateOf(h).streams.some((x) => x.id === ":_cmc:apps:pryv-platform-portal:dev-sleep-diary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Create the stream" })).toBeNull();
  });

  it("[PDAT6] acting for the group: ending a membership names the account; joining names the group acted for", async () => {
    const publisher = { username: "acme", acting: { delegateUsername: "developer", relId: "rel-developer-acme" }, canSwitch: true };
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter", publisher });
    expect(await screen.findByText(`The person signs in to the group-member app with their own account and asks to join the group acme, team ${STEPS}.`)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "End the membership of bob@mock.test" }));
    const dialog = await screen.findByRole("dialog", { name: "End the membership of bob@mock.test?" });
    expect(within(dialog).getByTestId("acting-confirm").textContent).toBe("This acts on the account acme, as its delegate developer: the platform records it in your name.");
    fireEvent.click(within(dialog).getByRole("button", { name: "End membership" }));
    expect(await screen.findByText("Membership of bob@mock.test ended: the platform removes its accesses.")).toBeTruthy();
    expect(stateOf(h).accesses.some((a) => a.id === "acc-member-bob")).toBe(false);
  });

  it("[PDAT7] a core that keeps ending a membership to the owner (delegate refused) is told so", async () => {
    renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/team#id=dev-step-counter",
      publisher: { username: "acme", acting: { delegateUsername: "developer", relId: "rel-developer-acme" }, canSwitch: true },
      refuse: (kind, method, path) =>
        kind === "account" && method === "POST" && path === "events"
          ? new ApiError(400, "delegation-grant-requires-owner", "Writing \"consent/revoke-cmc\" with a token obtained through account delegation is not allowed")
          : null,
    });
    fireEvent.click(await screen.findByRole("button", { name: "End the membership of bob@mock.test" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "End membership" }));
    expect(await screen.findByText("Only the account's owner can do this: a delegate's token may not.")).toBeTruthy();
  });

  it("[PDAT8] not acting: the confirmation carries no acting sentence", async () => {
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter" });
    fireEvent.click(await screen.findByRole("button", { name: "End the membership of bob@mock.test" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByTestId("acting-confirm")).toBeNull();
  });

  it("[PDAT4] a member is an access with the cmc member role holding the app's stream", () => {
    const accesses = [
      { id: "a1", clientData: { cmc: { role: "member", counterparty: { username: "x" }, scopeStreamId: "sc" } }, permissions: [{ streamId: STEPS, level: "read" }, { streamId: ":_cmc:apps:other", level: "read" }] },
      { id: "a2", clientData: { cmc: { role: "requester" } }, permissions: [{ streamId: STEPS, level: "read" }] },
      { id: "a3", permissions: [{ streamId: STEPS, level: "manage" }] },
      { id: "a4", clientData: { cmc: { role: "member" } }, permissions: [{ streamId: "other", level: "read" }] },
    ];
    const members = membersOf(accesses, STEPS);
    expect(members.map((m) => m.accessId)).toEqual(["a1"]);
    // Another application's area of the account is not a team of the developer space.
    expect(members[0]).toMatchObject({ username: "x", level: "read", scopeStreamId: "sc", teams: [STEPS] });
  });

  it("[PDAT5] who approved a membership and its teams, as the core writes them", async () => {
    const membership = (approvedBy: unknown) => ({
      id: "m",
      clientData: { cmc: { role: "member", counterparty: { username: "x", host: "h" }, scopeStreamId: STEPS, membership: { approvedBy, requestedScopes: [STEPS] } } },
      permissions: [
        { streamId: STEPS, level: "contribute" },
        { streamId: ":_cmc:inbox", level: "create-only" },
        { streamId: `${STEPS}:collectors:x--h`, level: "contribute" },
      ],
    });
    // The owner approved: the core writes null.
    expect(membersOf([membership(null)], STEPS)[0]).toMatchObject({ approvedBy: { kind: "owner" }, teams: [STEPS] });
    // A delegate approved: the delegation marker.
    expect(membersOf([membership({ delegate: { username: "dana", hostSlug: "h" }, relId: "r1" })], STEPS)[0].approvedBy).toEqual({ kind: "delegate", username: "dana" });
    // No membership record: not known.
    const bare = membership(null);
    delete (bare.clientData.cmc as { membership?: unknown }).membership;
    expect(membersOf([bare], STEPS)[0].approvedBy).toBeNull();
    // On the page: one team (the collector stream below it is not another), and the delegate named.
    const s = mock.seed?.() as DevMockState;
    const bob = s.accesses.find((a) => a.id === "acc-member-bob") as { clientData: { cmc: { membership: unknown } } };
    bob.clientData.cmc.membership = { approvedBy: { delegate: { username: "dana" }, relId: "r1" } };
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/team#id=dev-step-counter", state: s as unknown as Record<string, unknown> });
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Delegate dana")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "End the membership of bob@mock.test" }));
    const dialog = await screen.findByRole("dialog", { name: "End the membership of bob@mock.test?" });
    expect(within(dialog).getByText("The member loses this team's stream, and the accesses the group gave them elsewhere are removed.")).toBeTruthy();
  });
});
