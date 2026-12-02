import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { CORE_A, CORE_B, renderDevPages } from "../my-apps/testHarness";
import { forgetHomeCores } from "./homeCore";
import { forgetOlderCores } from "./load";
import oauthReview from "./manifest";
import mock, { type OauthMockState } from "./mock";

const ROUTES = oauthReview.routes.map((r) => ({ path: `/${r.path}`, element: r.element }));
const ALL = ["oauthClients:read", "oauthClients:review", "publishers:read", "publishers:review"];

/**
 * The review acts of an administrator session are decided on the owner's
 * home core only: here core-b is the current core, the developer `id-dev-alice`
 * lives on core-a, `id-dev-bob` on core-b.
 */
function open(
  path: string,
  opts: { username?: string; change?: (s: OauthMockState) => void; cores?: (typeof CORE_A)[]; refuse?: (method: string, path: string, core: CoreRef | null) => ApiError | null } = {},
) {
  const s = mock.seed?.() as OauthMockState;
  s.homeCores = { "id-dev-alice": "core-a", "id-dev-bob": "core-b" };
  opts.change?.(s);
  const h = renderDevPages({
    mock,
    space: "admin",
    routes: ROUTES,
    path,
    username: opts.username ?? "owner",
    permissions: ALL,
    cores: opts.cores ?? [CORE_B, CORE_A],
    state: s as unknown as Record<string, unknown>,
    refuse: opts.refuse == null ? undefined : (kind, method, p, core) => (kind === "admin" ? (opts.refuse?.(method, p, core) ?? null) : null),
  });
  return { ...h, s };
}

/** A third core (listed, available), where the owner's account is not. */
const CORE_C = { ...CORE_A, id: "core-c", url: "https://core-c.mock.test/" };
/** The admin gate's refusal (the roles do not reach that core). */
const gate = () => new ApiError(404, "unknown-resource", "Not found");

afterEach(() => {
  forgetHomeCores();
  forgetOlderCores();
});

const writes = (calls: string[]) => calls.filter((c) => / (POST|PUT) /.test(c));

async function approve() {
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Approve" }));
}

describe("[OARC] review acts decided on the owner's home core", () => {
  it("[OARC1] an act refused 421 by the current core is sent to the owner's home core once, and later acts go there first", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker");
    expect(await screen.findByRole("heading", { name: "Sleep tracker" })).toBeTruthy();
    await approve();
    expect(await screen.findByText("Approved. Decided on core-a, the core of the account that owns it.")).toBeTruthy();
    expect(writes(h.calls)).toEqual(["admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve", "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve"]);
    expect(h.s.clients["dev-sleep-tracker"].validation?.app).toBeDefined();

    // The next act of the page goes to the home core found, never again to the core that answered 421.
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw review" }));
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(/^Reason/), { target: { value: "Callback host sold" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText(/The app review was withdrawn/)).toBeTruthy();
    expect(writes(h.calls).slice(2)).toEqual(["admin core-a POST admin/oauth/clients/dev-sleep-tracker/unvalidate"]);
  });

  it("[OARC2] suspend is done by the current core (it only stops a client)", async () => {
    const h = open("/oauth-review/client#id=dev-step-counter");
    fireEvent.click(await screen.findByRole("button", { name: "Suspend" }));
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(/^Reason/), { target: { value: "Leaked key" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Suspend" }));
    expect(await screen.findByText("Suspended.")).toBeTruthy();
    expect(writes(h.calls)).toEqual(["admin core-b POST admin/oauth/clients/dev-step-counter/suspend"]);
  });

  it("[OARC3] the administrator's own account: refused with its reason, nothing changed", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { username: "dev-alice" });
    await approve();
    expect(await screen.findByText("Refused: this is your own account's. Another reviewer decides; nothing was changed.")).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
    expect(screen.queryByText("Approved.")).toBeNull();
  });

  it("[OARC4] a delegate of the owner, or a delegate the home core cannot tell apart: refused with the reason", async () => {
    open("/oauth-review/client#id=dev-sleep-tracker", { change: (s) => (s.delegates = { "id-dev-alice": ["id-owner"] }) });
    await approve();
    expect(await screen.findByText(/your account acts for this account as its delegate/)).toBeTruthy();
  });

  it("[OARC4b] delegation-unverified", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { change: (s) => (s.unverified = ["id-dev-alice"]) });
    await approve();
    expect(await screen.findByText(/could not be told apart from your account/)).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC4c] a team member of the owner's account: refused with the reason, nothing changed", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { change: (s) => (s.members = { "id-dev-alice": ["id-owner"] }) });
    await approve();
    expect(await screen.findByText("Refused: your account is a team member of this account. Another reviewer decides; nothing was changed.")).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC4d] membership-unverified", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { change: (s) => (s.membershipUnverified = ["id-dev-alice"]) });
    await approve();
    expect(await screen.findByText(/a team member of this account could not be told apart from your account/)).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC4e] an active delegate of a team member on the owner's core: refused with the reason, nothing changed", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      change: (s) => {
        s.members = { "id-dev-alice": ["id-carol"] };
        s.delegates = { "id-carol": ["id-owner"] };
        s.homeCores["id-carol"] = "core-a";
      },
    });
    await approve();
    expect(await screen.findByText("Refused: your account acts as a delegate for a team member of this account. Another reviewer decides; nothing was changed.")).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC4f] member-delegation-unverified", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { change: (s) => (s.memberDelegationUnverified = ["id-dev-alice"]) });
    await approve();
    expect(await screen.findByText(/a delegate of a team member of this account could not be told apart from your account/)).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC4g] a delegate of a team member whose account is on another core is not seen: the act is done", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      change: (s) => {
        s.members = { "id-dev-alice": ["id-carol"] };
        s.delegates = { "id-carol": ["id-owner"] };
        s.homeCores["id-carol"] = "core-b";
      },
    });
    await approve();
    expect(await screen.findByText("Approved. Decided on core-a, the core of the account that owns it.")).toBeTruthy();
    expect(h.s.clients["dev-sleep-tracker"].validation?.app).toBeDefined();
  });

  it("[OARC5] the home core cannot check now (503): a retryable error, never a pass; the search stops there", async () => {
    // core-c fails the first time (not reached), then answers 421 like any core that does not hold the account.
    let failOnce = true;
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      cores: [CORE_B, CORE_C, CORE_A, { ...CORE_A, id: "core-d", url: "https://core-d.mock.test/" }],
      change: (s) => (s.checkUnavailable = ["id-dev-alice"]),
      refuse: (method, _p, core) => {
        if (core?.id === "core-c" && method === "POST" && failOnce) {
          failOnce = false;
          return new ApiError(502, null, "Bad gateway");
        }
        return null;
      },
    });
    await approve();
    expect(await screen.findByText(/could not check, right now, whether you may decide about it: nothing was changed. Try again/)).toBeTruthy();
    // The search stops at the home core's 503: core-d is never asked.
    expect(writes(h.calls)).toEqual([
      "admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-c POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
    ]);
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
    // Once the home core can check again, the same act goes through, sent to the home core (remembered from its 503) only.
    h.s.checkUnavailable = [];
    await approve();
    expect(await screen.findByText(/^Approved\./)).toBeTruthy();
    expect(writes(h.calls).slice(3)).toEqual(["admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve"]);
  });

  it("[OARC9] a refusal by the home core keeps it remembered: acting again asks it first, and only it", async () => {
    // core-c fails the first time (not reached), then answers 421 like any core that does not hold the account.
    let failOnce = true;
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      cores: [CORE_B, CORE_C, CORE_A],
      change: (s) => (s.delegates = { "id-dev-alice": ["id-owner"] }),
      refuse: (method, _p, core) => {
        if (core?.id === "core-c" && method === "POST" && failOnce) {
          failOnce = false;
          return new ApiError(502, null, "Bad gateway");
        }
        return null;
      },
    });
    await approve();
    expect(await screen.findByText(/your account acts for this account as its delegate/)).toBeTruthy();
    expect(writes(h.calls)).toEqual([
      "admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-c POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
    ]);
    // The delegation ends; the reviewer approves again: one call, to the home core.
    h.s.delegates = {};
    await approve();
    expect(await screen.findByText(/^Approved\./)).toBeTruthy();
    expect(writes(h.calls).slice(3)).toEqual(["admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve"]);
  });

  it("[OARC14] a core that answered 421 is not asked again, whatever the home core answered", async () => {
    let refuseOnce = true;
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      refuse: (method, _p, core) => {
        if (core?.id === "core-a" && method === "POST" && refuseOnce) {
          refuseOnce = false;
          return new ApiError(400, "invalid-operation", "The client is under review: approve it first.");
        }
        return null;
      },
    });
    await approve();
    expect(await screen.findByText("The client is under review: approve it first.")).toBeTruthy();
    await approve();
    expect(await screen.findByText(/^Approved\./)).toBeTruthy();
    expect(writes(h.calls)).toEqual([
      "admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
    ]);
  });

  it("[OARC10] the home core answering 'stale' stays remembered; a core that answered 421 is skipped for the page's lifetime", async () => {
    let staleOnce = true;
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      refuse: (method, _p, core) => {
        if (core?.id === "core-a" && method === "POST" && staleOnce) {
          staleOnce = false;
          return new ApiError(409, "stale-resource", "Stale oauth client reference");
        }
        return null;
      },
    });
    await approve();
    expect(await screen.findByText(/The client changed since you opened it: nothing was approved/)).toBeTruthy();
    await approve();
    expect(await screen.findByText(/^Approved\./)).toBeTruthy();
    expect(writes(h.calls)).toEqual([
      "admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
    ]);
  });

  it("[OARC11] a core where the roles do not reach (404) does not end the search: the home core after it decides", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", {
      cores: [CORE_B, CORE_C, CORE_A],
      refuse: (_m, _p, core) => (core?.id === "core-c" ? gate() : null),
    });
    await approve();
    expect(await screen.findByText("Approved. Decided on core-a, the core of the account that owns it.")).toBeTruthy();
    expect(writes(h.calls)).toEqual([
      "admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-c POST admin/oauth/clients/dev-sleep-tracker/approve",
      "admin core-a POST admin/oauth/clients/dev-sleep-tracker/approve",
    ]);
  });

  it("[OARC12] no core answered: the cores outside the roles are named, nothing was changed (not 'gone')", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { cores: [CORE_B, CORE_C], refuse: (_m, _p, core) => (core?.id === "core-c" ? gate() : null) });
    await approve();
    expect(await screen.findByText(/Your roles do not reach these cores, which refused it \(nothing was done there\): core-c\. The account may be on one of them: nothing was changed\./)).toBeTruthy();
    expect(screen.queryByText(/The client is gone/)).toBeNull();
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC13] a core that failed during an act: the outcome is said to be unknown, never 'nothing was changed'", async () => {
    open("/oauth-review/client#id=dev-sleep-tracker", { cores: [CORE_B, CORE_C], refuse: (_m, _p, core) => (core?.id === "core-c" ? new ApiError(502, null, "Bad gateway") : null) });
    await approve();
    expect(await screen.findByText(/These cores could not be reached: core-c\. The outcome is not known/)).toBeTruthy();
    expect(screen.queryByText(/nothing was changed/)).toBeNull();
  });

  it("[OARC6] no core reached holds the owner's account: said, nothing done", async () => {
    const h = open("/oauth-review/client#id=dev-sleep-tracker", { cores: [CORE_B] });
    await approve();
    expect(await screen.findByText(/None of the cores you reach holds the account this is about/)).toBeTruthy();
    expect(writes(h.calls)).toEqual(["admin core-b POST admin/oauth/clients/dev-sleep-tracker/approve"]);
    expect(h.s.clients["dev-sleep-tracker"].validation).toBeUndefined();
  });

  it("[OARC7] a publisher decision goes to the publisher account's home core, found by its account id", async () => {
    const h = open("/oauth-review/publishers#id=id-dev-alice");
    expect(await screen.findByText("Alice Health")).toBeTruthy();
    const decide = async (status: string, reason: string) => {
      fireEvent.change(screen.getByLabelText(/^Status/), { target: { value: status } });
      fireEvent.click(screen.getByRole("button", { name: "Record the decision" }));
      fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(/^Reason/), { target: { value: reason } });
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record" }));
      await screen.findByText(/Decision recorded\./);
    };
    await decide("suspended", "Terms breached");
    expect(screen.getByText("Decision recorded. Decided on core-a, the core of the account that owns it.")).toBeTruthy();
    expect(writes(h.calls)).toEqual(["admin core-b PUT admin/oauth/publishers/id-dev-alice", "admin core-a PUT admin/oauth/publishers/id-dev-alice"]);
    expect(h.s.publishers["id-dev-alice"].status).toBe("suspended");
    await decide("validated", "Fixed");
    expect(writes(h.calls).slice(2)).toEqual(["admin core-a PUT admin/oauth/publishers/id-dev-alice"]);
  });

  it("[OARC8] a decision about the administrator's own publisher row: refused with the reason", async () => {
    const h = open("/oauth-review/publishers#id=id-dev-bob", { username: "dev-bob" });
    expect(await screen.findByText("Asked by email")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Status/), { target: { value: "validated" } });
    fireEvent.click(screen.getByRole("button", { name: "Record the decision" }));
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(/^Reason/), { target: { value: "Self" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record" }));
    expect(await screen.findByText(/this is your own account's/)).toBeTruthy();
    expect(h.s.publishers["id-dev-bob"].status).toBe("pending");
  });
});
