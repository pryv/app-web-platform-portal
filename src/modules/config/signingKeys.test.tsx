import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import type { MockCall, MockRoute, ModuleMock } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { mockJwks, mockThumbprint, type ConfigMockState, type MockSigningKey } from "./mock";
import SigningKeys from "./SigningKeys";
import {
  LIFTABLE,
  WITHHELD,
  actBody,
  actRefusal,
  countdownText,
  generateState,
  kidOf,
  parseActAnswer,
  parseSigningKeys,
  promoteState,
  publication,
  readJwks,
  retireState,
  safeText,
  secondsLeftOf,
  type JwksRead,
  type SigningKeysView,
} from "./signingKeysApi";
import { enabledButton, renderModulePage, type HarnessOptions } from "./testHarness";

const CORE_A: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
const CORE_B: CoreRef = { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true };
const CORE_C: CoreRef = { id: "core-c", url: "https://core-c.mock.test/", hosting: "eu-2", available: true };
const OWNER = ["config:read", "config:write", "config:security", "oauthClients:write"];
const READER = ["config:read", "config:write", "oauthClients:write"];
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
/** What a faulty core would leak: never on the page, never in what the page keeps. */
const PEM_CANARY = "-----BEGIN PRIVATE KEY-----PBSK-canary-5e1d";
/** RFC 7638 thumbprints have 43 base64url characters. */
const TP_SIGN = "tpSign_0123456789-abcdefghij_klmnopqrstuvwx";
const TP_NEW = "tpNew_-0123456789-abcdefghij_klmnopqrstuvwx";
const TP_OLD = "tpOld_-0123456789-abcdefghij_klmnopqrstuvwx";

const DAY = 86_400_000;

afterEach(() => {
  vi.restoreAllMocks();
});

/** Three stored keys: one signs, one published a minute ago, one retiring (stopped signing 10 minutes ago). */
function threeKeys(now: number): MockSigningKey[] {
  return [
    { kid: "k-sign", thumbprint: TP_SIGN, createdAt: now - 2 * DAY, signingSince: now - DAY },
    { kid: "k-new", thumbprint: TP_NEW, createdAt: now - 60_000 },
    { kid: "k-old", thumbprint: TP_OLD, createdAt: now - 3 * DAY, signedUntil: now - 600_000 },
  ];
}

function seeded(edit?: (s: ConfigMockState) => void): ConfigMockState {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s;
}

function withKeys(s: ConfigMockState, list: MockSigningKey[]) {
  s.signingKeys = list;
  s.rows["oauth.signingKeys"] = { value: { sealed: "v1", fp: "0a1b2c3d", sealedFor: "platform" }, updatedAt: Date.now(), updatedBy: by };
}

type Sent = Array<{ path: string; body: Record<string, unknown> | null }>;

/**
 * The config mock recording the bodies of the acts; `wrapGet` stands in for the GET of the keys (a faulty core),
 * `onAct` for an act's answer (`next` is the mock's own).
 */
function recording(sent: Sent, wrapGet?: (body: unknown) => unknown, onAct?: (call: MockCall, next: () => unknown) => unknown): ModuleMock {
  return {
    ...configMock,
    admin: (configMock.admin ?? []).map(
      (r): MockRoute =>
        r.path.startsWith("admin/oauth/signing-keys")
          ? {
              ...r,
              check: (call: MockCall) => {
                if (call.method === "POST") sent.push({ path: call.path, body: call.body as Record<string, unknown> | null });
                r.check?.(call);
              },
              handle: (call: MockCall) => {
                if (call.method === "GET") return wrapGet != null ? wrapGet(r.handle(call)) : r.handle(call);
                return onAct != null ? onAct(call, () => r.handle(call)) : r.handle(call);
              },
            }
          : r,
    ),
  };
}

const asState = (s: ConfigMockState) => s as unknown as Record<string, unknown>;

function open(
  state: ConfigMockState,
  opts: Partial<HarnessOptions> & { blocked?: string | null; mock?: ModuleMock; jwksOf?: (c: CoreRef) => Promise<JwksRead>; pollMs?: number; tickMs?: number } = {},
) {
  const clock = () => Date.now() + state.clockOffset;
  const { blocked = null, jwksOf, pollMs, tickMs = 20, ...rest } = opts;
  const page = (
    <SigningKeys blocked={blocked} clock={clock} tickMs={tickMs} pollMs={pollMs} jwksOf={jwksOf ?? ((c) => Promise.resolve(mockJwks(asState(state), c.id)))} />
  );
  return renderModulePage(page, { mock: configMock, permissions: OWNER, cores: [CORE_A], state: asState(state), ...rest });
}

async function section(): Promise<HTMLElement> {
  const s = await screen.findByTestId("signing-keys");
  await waitFor(() => expect(within(s).queryByTestId("oidc-state")).not.toBeNull());
  return s;
}

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const stateText = (kid: string) => screen.getByTestId(`key-state-${kid}`).textContent ?? "";
const buttonsIn = (el: HTMLElement) => within(el).queryAllByRole("button").map((b) => b.textContent);

/**
 * A forced act's button: shown at once where the normal act cannot be had (the last key, a declared change of the
 * key root, a refusal), else opened first with its "Cannot wait?" under the wait.
 */
function forceButton(name: string): HTMLButtonElement {
  const shown = screen.queryByRole("button", { name });
  if (shown != null) return shown as HTMLButtonElement;
  const m = /^(Promote|Retire|Generate) now: force the (?:promotion|retirement|generation) of (.+)$/.exec(name);
  if (m != null) fireEvent.click(screen.getByRole("button", { name: `Cannot wait to ${m[1].toLowerCase()} ${m[2]}?` }));
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

/** The confirming button of a forced act: named after the act. */
const FORCE_CONFIRM = /^(Force the (generation|promotion|retirement)|Remove the last key)$/;

/** A forced act's confirmation: its button waits for the typed text. */
function typeAndForce(dialog: HTMLElement, text: string) {
  const go = within(dialog).getByRole("button", { name: FORCE_CONFIRM }) as HTMLButtonElement;
  expect(go.disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText(`Type ${text} to confirm`), { target: { value: text } });
  expect(go.disabled).toBe(false);
  fireEvent.click(go);
}

/** Console calls and browser storage, as text: where a leaked key would show. */
function spyConsole() {
  return (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
}
const consoleText = (spies: ReturnType<typeof spyConsole>) => spies.map((s) => JSON.stringify(s.mock.calls.map((c) => c.map(String)))).join(" ");
const storageText = () =>
  [localStorage, sessionStorage].map((st) => Array.from({ length: st.length }, (_v, i) => `${st.key(i)}=${st.getItem(st.key(i) ?? "")}`).join(";")).join("|");

describe("[PBSK] OpenID Connect signing keys", () => {
  it("[PBSK1] the stored keys by kid and thumbprint, their states (signs, published, retiring until hh:mm), the row's fingerprint", async () => {
    const now = Date.now();
    const s = seeded((x) => withKeys(x, threeKeys(now)));
    open(s);
    const sec = await section();
    expect(within(sec).getByTestId("oidc-state").textContent).toMatch(/^OpenID Connect is on for this core\. Fingerprint 0a1b 2c3d/);
    expect(within(sec).getByText("k-sign")).toBeTruthy();
    // A kid stays on one line.
    expect(within(sec).getByText("k-sign").className).toContain("whitespace-nowrap");
    expect(within(sec).getByText(TP_SIGN)).toBeTruthy();
    expect(stateText("k-sign")).toMatch(/^signs/);
    expect(stateText("k-new")).toMatch(/^published/);
    expect(stateText("k-old")).toMatch(/^retiring until .*\d{1,2}:\d{2}/);
    // The key that signs cannot be retired while others exist; it has no promote.
    expect(screen.queryByRole("button", { name: "Promote k-sign" })).toBeNull();
    expect(within(sec).getByText("Signs: promote another key first")).toBeTruthy();
    // No private key anywhere.
    expect(document.body.innerHTML).not.toMatch(/PRIVATE KEY|privateKeyPem/);
  });

  it("[PBSK2] each act is offered once its wait is over: a countdown before, then promote confirmed and sent with the revision read", async () => {
    const now = Date.now();
    const s = seeded((x) => withKeys(x, threeKeys(now)));
    const sent: Sent = [];
    const h = open(s, { mock: recording(sent) });
    await section();
    // 330 s to publish, created 60 s ago; 3690 s to retire, stopped signing 10 minutes ago.
    await waitFor(() => expect(screen.getByTestId("wait-promote-k-new").textContent).toMatch(/^in 4 min (30|29) s \(at (\d{4}-\d{2}-\d{2} )?\d{2}:\d{2} UTC\)$/));
    expect(button("Promote k-new").disabled).toBe(true);
    // The reason is tied to the button.
    expect(button("Promote k-new").getAttribute("aria-describedby")).toBe(screen.getByTestId("wait-promote-k-new").id);
    expect(button("Retire k-old").disabled).toBe(true);
    expect(screen.getByTestId("wait-retire-k-old").textContent).toMatch(/^in 51 min (30|29) s \(at (\d{4}-\d{2}-\d{2} )?\d{2}:\d{2} UTC\)$/);
    // A key that never signed retires at once.
    expect(button("Retire k-new").disabled).toBe(false);
    // The countdown moves; once over, the act is offered.
    s.clockOffset = 200_000;
    await waitFor(() => expect(screen.getByTestId("wait-promote-k-new").textContent).toMatch(/^in 1 min (10|9) s \(at /));
    const reads = () => h.calls.filter((c) => c === "admin GET admin/oauth/signing-keys").length;
    const readsBefore = reads();
    s.clockOffset = 300_000;
    // The wait over, the keys are read again (the acts held meanwhile): the act is offered with the new view.
    await waitFor(() => expect(reads()).toBeGreaterThan(readsBefore));
    const promote = await enabledButton("Promote k-new");
    expect(screen.queryByTestId("wait-promote-k-new")).toBeNull();
    fireEvent.click(promote);
    const dialog = await screen.findByRole("dialog", { name: "Promote k-new?" });
    expect(within(dialog).getByText("Asks you to confirm your sign-in.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Promote" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-new signs from now on."));
    expect(sent).toEqual([{ path: "admin/oauth/signing-keys/promote", body: { kid: "k-new", ifRev: 3 } }]);
    expect(h.calls.filter((c) => c === "admin POST admin/oauth/signing-keys/promote")).toHaveLength(1);
    await waitFor(() => expect(stateText("k-new")).toMatch(/^signs/));
    expect(stateText("k-sign")).toMatch(/^retiring until/);
    expect(s.signingKeys.map((k) => k.kid)).toEqual(["k-new", "k-sign", "k-old"]);
  });

  it("[PBSK3] force sits behind a confirmation that says what breaks and asks for the kid typed; cancelled, nothing is sent; confirmed, the guards lifted are said", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    open(s, { mock: recording(sent) });
    await section();
    // The forced act is labelled by what it does.
    expect(forceButton("Promote now: force the promotion of k-new").textContent).toBe("Promote now...");
    fireEvent.click(forceButton("Promote now: force the promotion of k-new"));
    let dialog = await screen.findByRole("dialog", { name: "Force the promotion of k-new?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("Clients that cached the former JWK Set do not know k-new yet: their sign-ins in progress fail once");
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("lifts every wait and guard of this act");
    expect((within(dialog).getByRole("button", { name: "Force the promotion" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
    expect(forceButton("Retire now: force the retirement of k-old").textContent).toBe("Retire now...");
    fireEvent.click(forceButton("Retire now: force the retirement of k-old"));
    dialog = await screen.findByRole("dialog", { name: "Force the retirement of k-old?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("ID tokens k-old signed that have not expired no longer verify");
    // A wrong text keeps the act back.
    fireEvent.change(within(dialog).getByLabelText("Type k-old to confirm"), { target: { value: "k-ol" } });
    expect((within(dialog).getByRole("button", { name: "Force the retirement" }) as HTMLButtonElement).disabled).toBe(true);
    typeAndForce(dialog, "k-old");
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-old is retired."));
    expect(screen.getByTestId("act-done").textContent).toContain("Forced: the wait of the ID tokens (recorded).");
    expect(sent).toEqual([{ path: "admin/oauth/signing-keys/retire", body: { kid: "k-old", ifRev: 3, force: true } }]);
    expect(s.signingKeys.map((k) => k.kid)).toEqual(["k-sign", "k-new"]);
  });

  it("[PBSK26] during an ordinary wait the forced act waits behind 'Cannot wait?'; a retirement is always confirmed as a danger that cannot be undone", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    open(s);
    await section();
    await waitFor(() => expect(button("Promote k-new").disabled).toBe(true));
    // Only the safe act and its countdown: the forced one is not offered until asked for.
    expect(screen.queryByRole("button", { name: "Promote now: force the promotion of k-new" })).toBeNull();
    fireEvent.click(button("Cannot wait to promote k-new?"));
    const forced = button("Promote now: force the promotion of k-new");
    expect(forced.className).toContain("underline");
    expect(document.activeElement).toBe(forced);
    // A key that never signed retires at once: its confirmation is a danger, and says it cannot be undone.
    fireEvent.click(button("Retire k-new"));
    const dialog = await screen.findByRole("dialog", { name: "Retire k-new?" });
    expect(within(dialog).getByTestId("act-undo").textContent).toBe("A retired key cannot be restored.");
    expect(within(dialog).getByRole("button", { name: "Retire" }).className).toContain("bg-danger-fill");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  it("[PBSK4] a wait the core answers (`secondsLeft`) starts the countdown from the core's clock, with force offered", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    // The page's clock runs 400 s ahead of the core's: it thinks the wait is over, the core does not.
    const clock = () => Date.now() + 400_000;
    renderModulePage(<SigningKeys blocked={null} clock={clock} tickMs={20} jwksOf={() => Promise.resolve({ none: true })} />, {
      mock: configMock,
      permissions: OWNER,
      cores: [CORE_A],
      state: asState(s),
    });
    await section();
    await waitFor(() => expect(button("Promote k-new").disabled).toBe(false));
    fireEvent.click(button("Promote k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Promote k-new?" })).getByRole("button", { name: "Promote" }));
    const refused = await screen.findByTestId("act-refused");
    expect(refused.textContent).toMatch(/k-new is not published everywhere yet: promote it in 4 min (30|29) s\./);
    expect(refused.textContent).toContain("The core said: Signing key \"k-new\" is not yet published everywhere");
    expect(button("Promote k-new").disabled).toBe(true);
    expect(screen.getByTestId("wait-promote-k-new").textContent).toMatch(/^in 4 min (30|29|28) s \(at /);
    expect(forceButton("Promote now: force the promotion of k-new")).toBeTruthy();
    expect(s.signingKeys[0].kid).toBe("k-sign");
  });

  it("[PBSK5] the first key turns OpenID Connect on (said before and after); the last key is retired only forced, which says the cores fall back to their files", async () => {
    const s = seeded();
    open(s);
    const sec = await section();
    expect(within(sec).getByTestId("oidc-state").textContent).toBe("OpenID Connect is off for this core (no signing key).");
    expect(within(sec).getByText("No stored signing key.")).toBeTruthy();
    fireEvent.click(button("Generate a key"));
    const dialog = await screen.findByRole("dialog", { name: "Generate a signing key?" });
    expect(within(dialog).getByTestId("first-key").textContent).toContain("The first key turns on OpenID Connect on every core");
    fireEvent.click(within(dialog).getByRole("button", { name: "Generate a key" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toMatch(/Key \d{4}-\d{2}-\d{2}-[0-9a-f]{4} generated and published\./));
    expect(screen.getByTestId("act-warning").textContent).toContain("the first stored signing key turns OpenID Connect on on every core");
    const kid = s.signingKeys[0].kid;
    await waitFor(() => expect(stateText(kid)).toMatch(/^signs/));
    expect(within(sec).getByTestId("oidc-state").textContent).toMatch(/^OpenID Connect is on for this core\./);
    // The mock's thumbprint has the core's shape (43 base64url characters).
    expect(within(sec).getByText(mockThumbprint(kid))).toBeTruthy();
    expect(mockThumbprint(kid)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The only key: no plain retire, a forced one.
    expect(screen.queryByRole("button", { name: `Retire ${kid}` })).toBeNull();
    expect(within(sec).getByText("The last key: retired only forced")).toBeTruthy();
    fireEvent.click(forceButton(`Retire now: force the retirement of ${kid}`));
    const force = await screen.findByRole("dialog", { name: "Remove the last signing key and turn OpenID Connect off?" });
    expect(within(force).getByTestId("act-undo").textContent).toBe("A retired key cannot be restored.");
    expect(within(force).getByTestId("force-dialog").textContent).toContain("No stored key left: each core uses the keys of its own files again");
    typeAndForce(force, kid);
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain(`${kid} is retired.`));
    expect(screen.getByTestId("act-done").textContent).toContain("Forced: the last key (recorded).");
    expect(screen.getByTestId("act-warning").textContent).toContain("no stored signing key left");
    expect(s.rows["oauth.signingKeys"]).toBeUndefined();
  });

  it("[PBSK6] each core: what it uses and publishes, pinned cores, cores behind, a core of an earlier release; generate waits for it, force says why", async () => {
    const now = Date.now();
    const s = seeded((x) => {
      withKeys(x, threeKeys(now).slice(0, 2));
      x.pinnedByCore["core-b"] = ["oauth.signingKeys"];
      x.signingFileKeys["core-b"] = [{ kid: "file-b1", thumbprint: "tp-file-b1" }];
      x.signingCores["core-c"] = { release: "2.0.0-rc.110", readsRow: false };
      x.signingBehind = ["core-b"];
    });
    open(s, { cores: [CORE_A, CORE_B, CORE_C] });
    const sec = await section();
    await waitFor(() => expect(screen.getByTestId("core-uses-core-b")).toBeTruthy());
    const summary = within(sec).getByTestId("cores-summary").textContent ?? "";
    expect(summary).toContain("These cores keep the keys of their own files (pinned): the stored keys do not reach them: core-b.");
    expect(summary).toContain("These cores did not load the current revision yet (they follow at their next poll): core-b.");
    expect(summary).toContain("These cores run a release that does not read the stored keys: core-c.");
    expect(screen.getByTestId("core-uses-core-a").textContent).toBe("k-sign (signs), k-newfrom the stored row");
    expect(screen.getByTestId("core-uses-core-b").textContent).toContain("file-b1 (signs)");
    expect(screen.getByTestId("core-uses-core-b").textContent).toContain("from its own files");
    expect(screen.getByTestId("core-uses-core-b").textContent).toContain("Pinned: keeps the keys of its files");
    await waitFor(() => expect(screen.getByTestId("core-jwks-core-b")).toBeTruthy());
    expect(screen.getByTestId("core-jwks-core-a").textContent).toBe("k-sign, k-new");
    expect(screen.getByTestId("core-jwks-core-b").textContent).toBe("file-b1does not publish k-sign, k-new");
    const rowC = screen.getAllByRole("cell").find((c) => c.textContent?.startsWith("core-c"))?.closest("tr") as HTMLElement;
    expect(within(rowC).getByText("No answer: it runs an earlier release, which does not have this. Upgrade it.")).toBeTruthy();
    expect(within(rowC).getByText("does not read the stored keys")).toBeTruthy();
    // A generate would leave core-c without the new key: offered forced only, and the confirmation names it.
    expect(button("Generate a key").disabled).toBe(true);
    // Generate and promote both wait for core-c, said as an earlier release (it follows once upgraded).
    expect(within(sec).getAllByText("not before core-c are upgraded (an earlier release)")).toHaveLength(2);
    expect(forceButton("Generate now: force the generation of a key").textContent).toBe("Generate now...");
    fireEvent.click(forceButton("Generate now: force the generation of a key"));
    const dialog = await screen.findByRole("dialog", { name: "Force the generation of a key?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("These cores run a release that does not read the stored keys: they publish a JWK Set without them");
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("core-c");
    expect(within(dialog).getByLabelText("Type generate to confirm")).toBeTruthy();
  });

  it("[PBSK7] read only for an administrator without the owner's permission: the keys and the cores, no act", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    open(s, { permissions: READER, blocked: "Changing it also needs config:security" });
    const sec = await section();
    expect(within(sec).getByTestId("signing-keys-read-only").textContent).toBe("Changing it also needs config:security");
    expect(buttonsIn(sec)).toEqual(["Read again"]);
  });

  it("[PBSK8] never a private key: a member the page does not know is dropped by the parser, never drawn, never kept, never logged nor stored", async () => {
    const spies = spyConsole();
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    const leak = (body: unknown) => {
      const b = body as { stored: Array<Record<string, unknown>> };
      return { ...b, privateKeys: [PEM_CANARY], stored: b.stored.map((k) => ({ ...k, privateKeyPem: PEM_CANARY })), effective: [{ kid: "k-sign", privateKeyPem: PEM_CANARY }] };
    };
    renderModulePage(<SigningKeys blocked={null} clock={() => Date.now()} tickMs={20} jwksOf={() => Promise.resolve({ kids: ["k-sign"] })} />, {
      mock: recording(sent, leak),
      permissions: OWNER,
      cores: [CORE_A, CORE_B],
      state: asState(s),
    });
    await section();
    await waitFor(() => expect(screen.getByTestId("core-uses-core-b")).toBeTruthy());
    expect(document.body.innerHTML).not.toContain("PBSK-canary");
    expect(document.body.innerHTML).not.toContain("PRIVATE KEY");
    const parsed = parseSigningKeys(leak({ stored: [{ kid: "k1", thumbprint: TP_SIGN, signing: true, createdAt: 1 }] }));
    expect(JSON.stringify(parsed)).not.toContain("PBSK-canary");
    expect(parsed.stored).toEqual([{ kid: "k1", thumbprint: TP_SIGN, signing: true, createdAt: 1 }]);
    expect(JSON.stringify(parseActAnswer({ action: "generate", kid: "k1", privateKeyPem: PEM_CANARY }))).not.toContain("PBSK-canary");
    // An act's body names a kid at most: never a key.
    fireEvent.click(button("Retire k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ kid: "k-new", ifRev: 3 });
    await waitFor(() => expect(screen.getByTestId("act-done")).toBeTruthy());
    expect(document.body.innerHTML).not.toContain("PBSK-canary");
    // Not logged, not in the browser's storage.
    expect(consoleText(spies)).not.toContain("PBSK-canary");
    expect(storageText()).not.toContain("PBSK-canary");
    // The mock store keeps public parts only.
    expect(JSON.stringify(s)).not.toContain("PRIVATE KEY");
  });

  it("[PBSK9] in the page: the section of the keys, the row pointing to it, the generic write refused with a link to the section", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const permissions = [...OWNER, "cores:read"];
    renderModulePage(<ConfigPage />, { mock: configMock, permissions, cores: [CORE_A], state: asState(s), path: "/page?section=oauth-secrets" });
    await screen.findByTestId("signing-keys");
    const row = (await screen.findByTestId("rotated-key")).closest("tr") as HTMLElement;
    expect(within(row).getByText("oauth.signingKeys")).toBeTruthy();
    expect(within(row).getByRole("link", { name: "Open the signing keys" }).getAttribute("href")).toBe("/page?section=oauth-secrets#signing-keys");
    // No value editor for the key: neither Edit nor Set / Replace / Remove.
    expect(within(row).queryByRole("button", { name: /^(Edit|Set|Replace|Remove)/ })).toBeNull();
    // The owner acts here ([PBSK19]: the others read). The section reads its keys on its own, after the list.
    expect(await within(screen.getByTestId("signing-keys")).findByRole("button", { name: "Generate a key" })).toBeTruthy();
  });

  it("[PBSK11] a generic write of the key refused by the core (409 oauth-signing-keys-use-acts) is shown with a link to the section", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    // A write of another OAuth secret answered with the refusal (a core that would route it so): shown in the page.
    const mock: ModuleMock = {
      ...configMock,
      admin: (configMock.admin ?? []).map(
        (r): MockRoute =>
          r.method === "PUT" && r.path === "admin/platform-config/:key"
            ? {
                ...r,
                handle: () => {
                  throw new ApiError(409, "oauth-signing-keys-use-acts", "not written whole", { key: "oauth.signingKeys", acts: ["/system/admin/oauth/signing-keys/generate"] });
                },
              }
            : r,
      ),
    };
    renderModulePage(<ConfigPage />, { mock, permissions: OWNER, cores: [CORE_A], state: asState(s), path: "/page?section=oauth-secrets" });
    fireEvent.click(await enabledButton("Set oauth.extensionOptions"));
    const dialog = await screen.findByRole("dialog", { name: "Set Options of the OAuth extension" });
    fireEvent.change(within(dialog).getByLabelText("Options of the OAuth extension (JSON)"), { target: { value: '{"vendor":"x"}' } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    const notice = await screen.findByTestId("use-acts");
    expect(notice.textContent).toContain("Refused: oauth.signingKeys is not written whole (no route takes a private key).");
    expect(within(notice).getByRole("link", { name: "Open the signing keys" }).getAttribute("href")).toBe("/page?section=oauth-secrets#signing-keys");
    expect(screen.queryByRole("dialog", { name: "Set Options of the OAuth extension" })).toBeNull();
  });

  it("[PBSK12] a core's public JWK Set: the kids only, no credential sent, no redirect followed, 10 s at most; 404 is none", async () => {
    const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
    const answer = (status: number, body: unknown) =>
      (async (url: string | URL | Request, init?: RequestInit) => {
        asked.push({ url: String(url), init });
        return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      }) as typeof fetch;
    const failing = (err: Error) => (async () => Promise.reject(err)) as typeof fetch;
    const core = { id: "c1", url: "https://c1.example.com/", hosting: null, available: true };
    expect(await readJwks(core, answer(200, { keys: [{ kid: "k1", n: "AQAB", d: PEM_CANARY }, { kid: "k2" }, { kid: PEM_CANARY }] }))).toEqual({ kids: ["k1", "k2"] });
    expect(asked[0].url).toBe("https://c1.example.com/oauth2/jwks");
    expect(asked[0].init).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error" });
    expect(asked[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect(await readJwks(core, answer(404, {}))).toEqual({ none: true });
    expect(await readJwks(core, answer(500, {}))).toEqual({ failed: "HTTP 500" });
    expect(await readJwks(core, answer(200, "x".repeat(300_000)))).toEqual({ failed: "too large" });
    expect(await readJwks(core, failing(Object.assign(new Error("signal timed out"), { name: "TimeoutError" })))).toEqual({ noAnswer: true });
    expect(await readJwks(core, failing(new TypeError("Failed to fetch")))).toEqual({ failed: "Failed to fetch" });
    // A core of any name is asked (no test knowledge in the shipped code).
    expect(await readJwks(CORE_A, answer(200, { keys: [] }))).toEqual({ kids: [] });
    expect(asked).toHaveLength(5);
  });

  it("[PBSK10] the model: waits, states, countdowns, act bodies, refusals, the JWK Sets read, the core's texts", () => {
    expect(secondsLeftOf(1000, 330, 1000)).toBe(330);
    expect(secondsLeftOf(1000, 330, 1000 + 330_000)).toBe(0);
    expect(countdownText(270)).toBe("4 min 30 s");
    expect(countdownText(3725)).toBe("1 h 2 min 5 s");
    expect(countdownText(0)).toBe("0 s");
    const now = 10 * DAY;
    const view = (over: Partial<SigningKeysView> = {}): SigningKeysView => ({
      ...parseSigningKeys({
        stored: [
          { kid: "a", signing: true, createdAt: now - DAY },
          { kid: "b", signing: false, createdAt: now - 60_000 },
          { kid: "c", signing: false, createdAt: now - DAY, signedUntil: now - 1000 },
        ],
        waits: { publishSeconds: 330, retireSeconds: 3690 },
        cores: [{ coreId: "core-a", readsRow: true }],
        rev: 4,
      }),
      ...over,
    });
    const v = view();
    const [a, b, c] = v.stored ?? [];
    expect(generateState(v)).toEqual({ state: "ready" });
    expect(promoteState(v, a, now)).toEqual({ state: "never", why: "signs" });
    expect(promoteState(v, b, now)).toEqual({ state: "wait", secondsLeft: 270 });
    expect(promoteState(v, b, now + 270_000)).toEqual({ state: "ready" });
    expect(retireState(v, a, now)).toEqual({ state: "never", why: "signs" });
    expect(retireState(v, b, now)).toEqual({ state: "ready" });
    expect(retireState(v, c, now)).toEqual({ state: "wait", secondsLeft: 3689 });
    const behind = view({ cores: [{ coreId: "core-b", release: null, readsRow: true, rev: 3, behind: true }] });
    expect(promoteState(behind, b, now + DAY)).toEqual({ state: "behind", cores: ["core-b"] });
    const earlier = view({ cores: [{ coreId: "core-c", release: "2.0.0-rc.110", readsRow: false, rev: null, behind: false }] });
    expect(generateState(earlier)).toEqual({ state: "earlier", cores: ["core-c"] });
    expect(promoteState(earlier, b, now + DAY)).toEqual({ state: "earlier", cores: ["core-c"] });
    expect(retireState(view({ stored: [a] }), a, now)).toEqual({ state: "forceOnly", why: "last" });
    expect(generateState(view({ stored: [a, b, c, { ...b, kid: "d" }] }))).toEqual({ state: "never", why: "full" });
    expect(generateState(view({ stored: null }))).toEqual({ state: "never", why: "unreadable" });
    expect(JSON.parse(actBody("generate", null, 4, false))).toEqual({ ifRev: 4 });
    expect(JSON.parse(actBody("retire", "c", 4, true))).toEqual({ kid: "c", ifRev: 4, force: true });
    const refusal = (id: string, data: unknown, status = 409, message = "the core's words") => actRefusal(new ApiError(status, id, message, data));
    expect(refusal("oauth-signing-key-not-published", { kid: "b", secondsLeft: 12, cores: ["core-b"] })).toMatchObject({ kind: "not-published", kid: "b", secondsLeft: 12, cores: ["core-b"] });
    expect(refusal("oauth-signing-key-in-use", { kid: "a", secondsLeft: null, last: true })).toMatchObject({ kind: "in-use", last: true, secondsLeft: null });
    expect(refusal("oauth-signing-keys-cores-behind", { cores: ["core-c"] })).toMatchObject({ kind: "cores-behind", cores: ["core-c"] });
    expect(refusal("oauth-signing-keys-files-not-adopted", { count: 2 })).toMatchObject({ kind: "files-not-adopted", count: 2 });
    expect(refusal("oauth-signing-keys-full", { max: 4 })).toMatchObject({ kind: "full", max: 4 });
    expect(refusal("platform-config-secret-unreadable", { reason: "secret-key" })).toMatchObject({ kind: "unreadable", reason: "secret-key" });
    expect(refusal("platform-config-rev-moved", { rev: 9 })).toMatchObject({ kind: "stale" });
    expect(refusal("platform-config-key-root-change-declared", { key: "oauth.signingKeys" })).toEqual({ kind: "key-root-change", message: "the core's words" });
    // A declared change of the key root is lifted by force; a core that does not say it declares none.
    expect(LIFTABLE).toContain("key-root-change");
    expect(v.keyRootChangeDeclared).toBe(false);
    expect(parseSigningKeys({ keyRootChangeDeclared: true }).keyRootChangeDeclared).toBe(true);
    expect(parseSigningKeys({ keyRootChangeDeclared: "yes" }).keyRootChangeDeclared).toBe(false);
    expect(refusal("forbidden", { permission: "oauthClients:write" }, 403)).toMatchObject({ kind: "permission", permission: "oauthClients:write" });
    expect(refusal("forbidden", { stepUp: true }, 403)).toMatchObject({ kind: "step-up" });
    expect(refusal("step-up-cancelled", null, 0)).toMatchObject({ kind: "step-up" });
    expect(refusal("unreachable", null, 0)).toMatchObject({ kind: "no-answer" });
    expect(actRefusal(new TypeError("Failed to fetch"))).toEqual({ kind: "no-answer", message: "Failed to fetch" });
    expect(refusal("invalid-operation", { kid: "a" }, 400)).toMatchObject({ kind: "state" });
    expect(refusal("unknown-resource", null, 404)).toMatchObject({ kind: "unknown-kid" });
    // The JWK Sets read: a read set without the kid holds a promote back; one not read is named only.
    expect(publication("k", ["a", "b", "c", "d"], { a: { kids: ["k"] }, b: { kids: [] }, c: { failed: "x" }, d: { none: true } })).toEqual({ missing: ["b"], unread: ["c", "d"], pending: false });
    expect(publication("k", ["a", "e"], { a: { kids: ["k"] } })).toEqual({ missing: [], unread: [], pending: true });
    // The core's texts the page keeps: key material withheld, long texts cut, kids by the core's rule.
    expect(safeText(`x ${PEM_CANARY}`)).toBe(WITHHELD);
    expect(safeText("y".repeat(1000))?.length).toBe(303);
    expect(kidOf("2026-12-21-ab12")).toBe("2026-12-21-ab12");
    expect(kidOf("a b")).toBeNull();
    expect(kidOf("x".repeat(129))).toBeNull();
    expect(kidOf("-----BEGIN")).toBeNull();
    expect(refusal("other", null, 409, `${PEM_CANARY} and more`).message).toBe(WITHHELD);
    expect(parseSigningKeys({ stored: [{ kid: "k", thumbprint: "not-43-chars" }] }).stored).toEqual([{ kid: "k", thumbprint: null, signing: false, createdAt: null }]);
  });

  it("[PBSK13] the keys are read again when a countdown ends: a core that followed meanwhile no longer holds the promote back (no remount, no click)", async () => {
    const now = Date.now();
    const s = seeded((x) => {
      withKeys(x, threeKeys(now).slice(0, 1));
      // Right after a write, the other cores are behind until their poll.
      x.signingBehind = ["core-b"];
    });
    open(s, { cores: [CORE_A, CORE_B], pollMs: 600_000 });
    const sec = await section();
    fireEvent.click(button("Generate a key"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Generate a signing key?" })).getByRole("button", { name: "Generate a key" }));
    await waitFor(() => expect(screen.getByTestId("act-done")).toBeTruthy());
    const kid = s.signingKeys[1].kid;
    await waitFor(() => expect(screen.getByTestId(`wait-promote-${kid}`)).toBeTruthy());
    expect(within(sec).getByTestId("cores-summary").textContent).toContain("core-b");
    // core-b loads the revision, the wait ends; nothing is touched on the page.
    s.signingBehind = [];
    s.clockOffset = 340_000;
    await waitFor(() => expect(button(`Promote ${kid}`).disabled).toBe(false));
    expect(screen.getByTestId("signing-keys")).toBe(sec);
    expect(within(sec).queryByTestId("cores-summary")).toBeNull();
    // The outcome of the generate stays across the reads.
    expect(screen.getByTestId("act-done").textContent).toMatch(/generated and published/);
  });

  it("[PBSK14] in the page: an act's outcome stays while the page reads its list again under it, and takes the focus", async () => {
    const s = seeded();
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: [...OWNER, "cores:read"], cores: [CORE_A], state: asState(s), path: "/page?section=oauth-secrets" });
    const sec = await section();
    const lists = () => h.calls.filter((c) => c === "admin GET admin/platform-config").length;
    const before = lists();
    fireEvent.click(within(sec).getByRole("button", { name: "Generate a key" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Generate a signing key?" })).getByRole("button", { name: "Generate a key" }));
    await waitFor(() => expect(lists()).toBeGreaterThan(before));
    // The page's list is read again: the row now has its fingerprint.
    await waitFor(() => expect(screen.getByTestId("rotated-key").closest("tr")?.textContent).toMatch(/fingerprint/i));
    expect(screen.getByTestId("signing-keys")).toBe(sec);
    expect(screen.getByTestId("act-done").textContent).toMatch(/generated and published/);
    expect(screen.getByTestId("act-warning").textContent).toContain("the first stored signing key turns OpenID Connect on on every core");
    expect(document.activeElement).toBe(screen.getByTestId("act-outcome"));
  });

  it("[PBSK15] a forced generate names what force lifts: the keys of the cores' own files it replaces, the cores of an earlier release", async () => {
    const s = seeded((x) => {
      x.signingFileKeys["core-a"] = [
        { kid: "file-a1", thumbprint: TP_SIGN },
        { kid: "file-a2", thumbprint: TP_NEW },
      ];
      x.signingFileKeys["core-b"] = [{ kid: "file-b1", thumbprint: TP_OLD }];
      x.signingCores["core-c"] = { release: "2.0.0-rc.110", readsRow: false };
    });
    const sent: Sent = [];
    open(s, { cores: [CORE_A, CORE_B, CORE_C], mock: recording(sent) });
    await section();
    await waitFor(() => expect(screen.getByTestId("core-uses-core-b")).toBeTruthy());
    fireEvent.click(forceButton("Generate now: force the generation of a key"));
    const dialog = await screen.findByRole("dialog", { name: "Force the generation of a key?" });
    const text = within(dialog).getByTestId("force-dialog").textContent ?? "";
    expect(text).toContain("which the stored row replaces on every core");
    expect(text).toContain("signing-keys adopt): core-a (2), core-b (1).");
    expect(text).toContain("do not verify against them: core-c.");
    expect(text).toContain("lifts every wait and guard of this act, also any this page could not see");
    typeAndForce(dialog, "generate");
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("Forced: cores of an earlier release, the keys of this core's files (recorded)."));
    expect(sent).toEqual([{ path: "admin/oauth/signing-keys/generate", body: { ifRev: 3, force: true } }]);
  });

  it("[PBSK16] a forced promote or retire from a wait names the wait left and the cores behind read in the view", async () => {
    const s = seeded((x) => {
      withKeys(x, threeKeys(Date.now()));
      x.signingBehind = ["core-b"];
    });
    open(s, { cores: [CORE_A, CORE_B] });
    await section();
    fireEvent.click(forceButton("Promote now: force the promotion of k-new"));
    let dialog = await screen.findByRole("dialog", { name: "Force the promotion of k-new?" });
    let text = within(dialog).getByTestId("force-dialog").textContent ?? "";
    expect(text).toMatch(/The publication wait is not over \(4 min (30|29|28) s left\)/);
    expect(text).toContain("did not load the current revision and publish a JWK Set without the new key until their next poll: core-b.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(forceButton("Retire now: force the retirement of k-old"));
    dialog = await screen.findByRole("dialog", { name: "Force the retirement of k-old?" });
    text = within(dialog).getByTestId("force-dialog").textContent ?? "";
    expect(text).toMatch(/The wait of the ID tokens is not over \(51 min (30|29|28) s left\)/);
    expect(text).toContain("did not load the promote yet and may still sign with k-old: core-b.");
  });

  it("[PBSK17] promote waits until every core whose JWK Set was read publishes the key; a set not read holds nothing back but is named; force lists both", async () => {
    const now = Date.now();
    const s = seeded((x) =>
      withKeys(x, [
        { kid: "k-sign", thumbprint: TP_SIGN, createdAt: now - 2 * DAY, signingSince: now - DAY },
        { kid: "k-new", thumbprint: TP_NEW, createdAt: now - DAY },
      ]),
    );
    let readB: JwksRead = { kids: ["k-sign"] };
    open(s, { cores: [CORE_A, CORE_B], pollMs: 50, jwksOf: (c) => Promise.resolve(c.id === "core-b" ? readB : mockJwks(asState(s), c.id)) });
    await section();
    await waitFor(() => expect(screen.getByTestId("why-promote-k-new").textContent).toBe("not before core-b publish it"));
    expect(button("Promote k-new").disabled).toBe(true);
    fireEvent.click(forceButton("Promote now: force the promotion of k-new"));
    const dialog = await screen.findByRole("dialog", { name: "Force the promotion of k-new?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("The JWK Set of these cores was read and does not publish k-new: ID tokens it signs do not verify there: core-b.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // core-b publishes it: read at the next poll, no click.
    readB = { kids: ["k-sign", "k-new"] };
    await waitFor(() => expect(button("Promote k-new").disabled).toBe(false));
    // core-b's set cannot be read: the promote is not held back, its confirmation names core-b.
    readB = { failed: "Failed to fetch" };
    fireEvent.click(button("Read again"));
    await waitFor(() => expect(screen.getByText("not read: Failed to fetch")).toBeTruthy());
    expect(button("Promote k-new").disabled).toBe(false);
    fireEvent.click(button("Promote k-new"));
    const confirmBox = await screen.findByRole("dialog", { name: "Promote k-new?" });
    expect(within(confirmBox).getByTestId("jwks-unread").textContent).toBe("The JWK Set of these cores could not be read, so whether they publish the key is not known: core-b.");
  });

  it("[PBSK18] a named member or a refusal holding key material is withheld: never drawn, never logged", async () => {
    const spies = spyConsole();
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    const leak = (body: unknown) => {
      const b = body as { stored: Array<Record<string, unknown>>; cores: Array<Record<string, unknown>> };
      return { ...b, stored: [...b.stored, { kid: PEM_CANARY, thumbprint: PEM_CANARY, createdAt: 1 }], effectiveProblem: PEM_CANARY, notApplied: PEM_CANARY, cores: [...b.cores, { coreId: PEM_CANARY, readsRow: true }] };
    };
    const refuse = () => {
      throw new ApiError(409, "oauth-signing-key-in-use", `${PEM_CANARY} the key is in use`, { kid: PEM_CANARY, secondsLeft: 0, cores: [PEM_CANARY] });
    };
    open(s, { mock: recording(sent, leak, refuse) });
    const sec = await section();
    expect(within(sec).getByTestId("core-uses-core-a").textContent).toContain(`Its keys do not load: ${WITHHELD}`);
    // The kid that is not one is dropped with its key.
    expect(screen.queryAllByTestId(/^key-state-/)).toHaveLength(3);
    fireEvent.click(button("Retire k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    const refused = await screen.findByTestId("act-refused");
    expect(refused.textContent).toContain(WITHHELD);
    expect(document.body.innerHTML).not.toContain("PBSK-canary");
    expect(consoleText(spies)).not.toContain("PBSK-canary");
    expect(storageText()).not.toContain("PBSK-canary");
  });

  it("[PBSK19] in the page, the acts are the owner's: without config:security or oauthClients:write, the keys are read only", async () => {
    for (const [permissions, needs] of [
      [["config:read", "config:write", "oauthClients:write", "cores:read"], "config:security"],
      [["config:read", "config:write", "config:security", "cores:read"], "oauthClients:write"],
    ] as const) {
      const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
      renderModulePage(<ConfigPage />, { mock: configMock, permissions: [...permissions], cores: [CORE_A], state: asState(s), path: "/page?section=oauth-secrets" });
      const sec = await section();
      expect(within(sec).getByTestId("signing-keys-read-only").textContent).toContain(needs);
      expect(buttonsIn(sec)).toEqual(["Read again"]);
      cleanup();
    }
  });

  it("[PBSK20] an act refused because the platform configuration moved: said, read again on a click (the refusal goes), then the act goes through", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    open(s, { mock: recording(sent) });
    await section();
    // Another administrator writes meanwhile.
    s.rev += 1;
    fireEvent.click(button("Retire k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    const refused = await screen.findByTestId("act-refused");
    expect(refused.textContent).toContain("The platform configuration changed since the keys were read: read them again.");
    expect(document.activeElement).toBe(screen.getByTestId("act-outcome"));
    fireEvent.click(within(refused).getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.queryByTestId("act-refused")).toBeNull());
    // The refusal goes at the click, before the keys are read again: an act sent from the last view would hold its
    // revision and be refused again. The act waits for the new view.
    await waitFor(() => expect(screen.getByTestId("signing-keys").getAttribute("aria-busy")).toBe("false"));
    fireEvent.click(button("Retire k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-new is retired."));
    expect(sent.map((x) => x.body)).toEqual([
      { kid: "k-new", ifRev: 3 },
      { kid: "k-new", ifRev: 4 },
    ]);
  });

  it("[PBSKB] while the keys are read again after a refusal for a revision that moved, the acts are held (said why); a click sends nothing; the new view gives them back", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    // The GET of the keys answers when the test lets it (null: at once).
    let hold: Promise<void> | null = null;
    open(s, { mock: recording(sent, (body) => (hold == null ? body : hold.then(() => body))) });
    await section();
    s.rev += 1;
    fireEvent.click(await enabledButton("Retire k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    const refused = await screen.findByTestId("act-refused");
    let release = () => {};
    hold = new Promise<void>((r) => {
      release = r;
    });
    fireEvent.click(within(refused).getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.getByTestId("signing-keys").getAttribute("aria-busy")).toBe("true"));
    const reading = screen.getByTestId("signing-keys-reading");
    expect(reading.textContent).toBe("Reading the keys: the acts wait for them.");
    // Every act is held, its name kept, the reason tied to it; the forced act opened from "Cannot wait?" too.
    const held = [button("Generate a key"), button("Retire k-new"), button("Promote k-new"), forceButton("Promote now: force the promotion of k-new")];
    for (const b of held) {
      expect(b.disabled).toBe(true);
      expect((b.getAttribute("aria-describedby") ?? "").split(" ")).toContain(reading.id);
    }
    // A click meanwhile opens no confirmation and sends nothing.
    fireEvent.click(button("Retire k-new"));
    fireEvent.click(button("Generate a key"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toHaveLength(1);
    release();
    fireEvent.click(await enabledButton("Retire k-new"));
    expect(screen.getByTestId("signing-keys").getAttribute("aria-busy")).toBe("false");
    expect(screen.queryByTestId("signing-keys-reading")).toBeNull();
    expect(button("Generate a key").disabled).toBe(false);
    expect(button("Generate a key").getAttribute("aria-describedby")).toBeNull();
    expect(forceButton("Promote now: force the promotion of k-new").disabled).toBe(false);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-new is retired."));
    expect(sent.map((x) => x.body)).toEqual([
      { kid: "k-new", ifRev: 3 },
      { kid: "k-new", ifRev: 4 },
    ]);
  });

  it("[PBSK21] stored keys that do not open on this core: said, no act offered", async () => {
    const s = seeded((x) => {
      withKeys(x, threeKeys(Date.now()));
      x.signingUnopened = ["core-a"];
    });
    open(s);
    const sec = await section();
    expect(within(sec).getByText("The stored keys do not open on this core (sealed under another key root): act through a core that opens them.")).toBeTruthy();
    expect(within(sec).getByText("The stored keys do not open on this core")).toBeTruthy();
    expect(within(sec).queryByTestId("key-state-k-sign")).toBeNull();
    expect(buttonsIn(sec)).toEqual(["Read again"]);
  });

  it("[PBSK22] a change of the key root declared after the read refuses an act: said, offered forced; the confirmation names it, the kid or word typed; the forced answer says it", async () => {
    const s = seeded((x) => {
      withKeys(x, threeKeys(Date.now()));
      x.keyRootChangeDeclared = true;
    });
    const sent: Sent = [];
    // The keys were read before the change was declared: the view does not say it, the core's refusal does.
    const before = (body: unknown) => ({ ...(body as Record<string, unknown>), keyRootChangeDeclared: false });
    open(s, { mock: recording(sent, before) });
    const sec = await section();
    expect(within(sec).queryByTestId("signing-keys-key-root-change")).toBeNull();
    // A ready act, not forced: no force offered before the refusal.
    expect(screen.queryByRole("button", { name: /^Generate now/ })).toBeNull();
    fireEvent.click(button("Generate a key"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Generate a signing key?" })).getByRole("button", { name: "Generate a key" }));
    const refused = await screen.findByTestId("act-refused");
    expect(refused.textContent).toContain("A change of the key root is declared: the keys are rotated only forced until it is finished (node bin/keys.js change-root status on a core's shell).");
    expect(refused.textContent).toContain("The core said: A change of the key root is declared");
    expect(s.signingKeys).toHaveLength(3);
    // The refusal is liftable: offered forced, and the confirmation names the change.
    fireEvent.click(forceButton("Generate now: force the generation of a key"));
    const dialog = await screen.findByRole("dialog", { name: "Force the generation of a key?" });
    const text = within(dialog).getByTestId("force-dialog").textContent ?? "";
    expect(text).toContain("A change of the key root is declared: the row is written under this core's key root, and the cores still under the other root cannot open it until they are switched");
    expect(text).toContain("lifts every wait and guard of this act");
    typeAndForce(dialog, "generate");
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toMatch(/generated and published\./));
    expect(screen.getByTestId("act-done").textContent).toContain("Forced: the declared change of the key root (recorded).");
    expect(screen.getAllByTestId("act-warning")[0].textContent).toContain("written during a declared change of the key root (forced): the cores still running under the other root cannot open it until they are switched.");
    expect(sent.map((x) => x.body)).toEqual([{ ifRev: 3 }, { ifRev: 3, force: true }]);
    expect(s.signingKeys).toHaveLength(4);
  });

  it("[PBSK24] an act with no answer is read again (the act may have been applied)", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    const onAct = (_call: MockCall, next: () => unknown) => {
      // Applied by the core, the answer lost on the way.
      next();
      throw new ApiError(0, "unreachable", "The core did not answer.");
    };
    open(s, { mock: recording(sent, undefined, onAct) });
    await section();
    fireEvent.click(button("Generate a key"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Generate a signing key?" })).getByRole("button", { name: "Generate a key" }));
    await waitFor(() => expect(screen.getByTestId("act-refused").textContent).toContain("No answer from the core: the act may have been applied. The keys are read again."));
    const kid = s.signingKeys[3].kid;
    await waitFor(() => expect(screen.getByTestId(`key-state-${kid}`)).toBeTruthy());
    expect(sent.map((x) => x.body)).toEqual([{ ifRev: 3 }]);
  });

  it("[PBSK25] a change of the key root declared in the view: said above the keys, every act offered forced; a force for a wait names the change too and answers both guards", async () => {
    const s = seeded((x) => {
      withKeys(x, threeKeys(Date.now()));
      x.keyRootChangeDeclared = true;
    });
    const sent: Sent = [];
    open(s, { mock: recording(sent) });
    const sec = await section();
    expect(within(sec).getByTestId("signing-keys-key-root-change").textContent).toBe(
      "A change of the key root is declared: the core refuses every act on the keys unless it is forced, until the change is finished (node bin/keys.js change-root status on a core's shell). A forced act writes the row under this core's key root.",
    );
    // A ready act is refused by the core unless forced: its normal button is held back with the reason, the forced
    // one is shown at once (no "Cannot wait?" to open).
    expect(button("Retire k-new").disabled).toBe(true);
    expect(screen.getByTestId("why-retire-k-new").textContent).toBe("refused until the change of the key root is finished");
    expect(screen.queryByRole("button", { name: /^Cannot wait/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Retire now: force the retirement of k-new" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Generate now: force the generation of a key" })).toBeTruthy();
    // A force for the publication wait: the confirmation names the wait and the change, the kid typed.
    fireEvent.click(forceButton("Promote now: force the promotion of k-new"));
    const dialog = await screen.findByRole("dialog", { name: "Force the promotion of k-new?" });
    const text = within(dialog).getByTestId("force-dialog").textContent ?? "";
    expect(text).toMatch(/The publication wait is not over \(4 min (30|29|28) s left\)/);
    expect(text).toContain("A change of the key root is declared: the row is written under this core's key root");
    fireEvent.change(within(dialog).getByLabelText("Type k-new to confirm"), { target: { value: "generate" } });
    expect((within(dialog).getByRole("button", { name: "Force the promotion" }) as HTMLButtonElement).disabled).toBe(true);
    typeAndForce(dialog, "k-new");
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-new signs from now on."));
    expect(screen.getByTestId("act-done").textContent).toContain("Forced: the declared change of the key root, the publication wait (recorded).");
    expect(screen.getByTestId("act-warning").textContent).toContain("written during a declared change of the key root (forced)");
    expect(sent).toEqual([{ path: "admin/oauth/signing-keys/promote", body: { kid: "k-new", ifRev: 3, force: true } }]);
    expect(s.signingKeys[0].kid).toBe("k-new");
  });

  it("[PBSKC] a countdown drawn from a new view counts from the time it arrives, not from the last tick: the row, the force dialog and the core agree", async () => {
    const now = Date.now();
    const s = seeded((x) =>
      withKeys(x, [
        { kid: "k-sign", thumbprint: TP_SIGN, createdAt: now - 2 * DAY, signingSince: now - DAY },
        { kid: "k-new", thumbprint: TP_NEW, createdAt: now - DAY },
      ]),
    );
    // The countdowns do not tick during the test (a timer held back, as in a tab in the background).
    open(s, { tickMs: 600_000, pollMs: 600_000 });
    await section();
    await waitFor(() => expect(button("Promote k-new").disabled).toBe(false));
    // Two minutes go by with no wait running, then a key is generated: its publication wait is the core's 5:30.
    s.clockOffset = 120_000;
    fireEvent.click(button("Generate a key"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Generate a signing key?" })).getByRole("button", { name: "Generate a key" }));
    await waitFor(() => expect(screen.getByTestId("act-done")).toBeTruthy());
    const kid = s.signingKeys[2].kid;
    await waitFor(() => expect(screen.getByTestId(`wait-promote-${kid}`)).toBeTruthy());
    expect(screen.getByTestId(`wait-promote-${kid}`).textContent).toMatch(/^in 5 min (30|29) s \(at /);
    // The force dialog says the same wait.
    fireEvent.click(forceButton(`Promote now: force the promotion of ${kid}`));
    const dialog = await screen.findByRole("dialog", { name: `Force the promotion of ${kid}?` });
    expect(within(dialog).getByTestId("force-dialog").textContent).toMatch(/The publication wait is not over \(5 min (30|29|28) s left\)/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Two more minutes, then k-new is promoted: the former key waits the core's 1:01:30 (3690 s) for its ID tokens.
    s.clockOffset = 240_000;
    fireEvent.click(button("Promote k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Promote k-new?" })).getByRole("button", { name: "Promote" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-new signs from now on."));
    await waitFor(() => expect(stateText("k-sign")).toMatch(/^retiring until/));
    expect(screen.getByTestId("wait-retire-k-sign").textContent).toMatch(/^in 1 h 1 min (30|29) s \(at /);
    // The generated key has 3:30 left of its 5:30.
    expect(screen.getByTestId(`wait-promote-${kid}`).textContent).toMatch(/^in 3 min (30|29) s \(at /);
  });

  it("[PBSK23] a link to the section (#signing-keys) brings it into view", async () => {
    const scrolled: Element[] = [];
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
      open(s, { path: "/page?section=oauth-secrets#signing-keys" });
      const sec = await section();
      await waitFor(() => expect(scrolled).toContain(sec));
    } finally {
      proto.scrollIntoView = before;
    }
  });
});
