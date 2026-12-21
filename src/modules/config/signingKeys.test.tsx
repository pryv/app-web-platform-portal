import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import type { MockCall, MockRoute, ModuleMock } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { mockJwks, type ConfigMockState, type MockSigningKey } from "./mock";
import SigningKeys from "./SigningKeys";
import {
  actBody,
  actRefusal,
  countdownText,
  generateState,
  parseActAnswer,
  parseSigningKeys,
  promoteState,
  readJwks,
  retireState,
  secondsLeftOf,
  type SigningKeysView,
} from "./signingKeysApi";
import { renderModulePage, type HarnessOptions } from "./testHarness";

const CORE_A: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
const CORE_B: CoreRef = { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true };
const CORE_C: CoreRef = { id: "core-c", url: "https://core-c.mock.test/", hosting: "eu-2", available: true };
const OWNER = ["config:read", "config:write", "config:security", "oauthClients:write"];
const READER = ["config:read", "config:write", "oauthClients:write"];
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
/** What a faulty core would leak: never on the page, never in what the page keeps. */
const PEM_CANARY = "-----BEGIN PRIVATE KEY-----PBSK-canary-5e1d";

const DAY = 86_400_000;

/** Three stored keys: one signs, one published a minute ago, one retiring (stopped signing 10 minutes ago). */
function threeKeys(now: number): MockSigningKey[] {
  return [
    { kid: "k-sign", thumbprint: "tp-sign-0123456789abcdef0123456789abcdef0123", createdAt: now - 2 * DAY, signingSince: now - DAY },
    { kid: "k-new", thumbprint: "tp-new-0123456789abcdef0123456789abcdef01234", createdAt: now - 60_000 },
    { kid: "k-old", thumbprint: "tp-old-0123456789abcdef0123456789abcdef01234", createdAt: now - 3 * DAY, signedUntil: now - 600_000 },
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

/** The config mock recording the bodies of the acts; `wrap` stands in for the GET of the keys (a faulty core). */
function recording(sent: Sent, wrapGet?: (body: unknown) => unknown): ModuleMock {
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
              handle: (call: MockCall) => (wrapGet != null && call.method === "GET" ? wrapGet(r.handle(call)) : r.handle(call)),
            }
          : r,
    ),
  };
}

function open(state: ConfigMockState, opts: Partial<HarnessOptions> & { blocked?: string | null } = {}) {
  const clock = () => Date.now() + state.clockOffset;
  const { blocked = null, ...rest } = opts;
  const page = <SigningKeys blocked={blocked} clock={clock} tickMs={20} jwksOf={(c) => Promise.resolve(mockJwks(state as unknown as Record<string, unknown>, c.id))} />;
  return renderModulePage(page, { mock: configMock, permissions: OWNER, cores: [CORE_A], state: state as unknown as Record<string, unknown>, ...rest });
}

async function section(): Promise<HTMLElement> {
  const s = await screen.findByTestId("signing-keys");
  await waitFor(() => expect(within(s).queryByTestId("oidc-state")).not.toBeNull());
  return s;
}

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const stateText = (kid: string) => screen.getByTestId(`key-state-${kid}`).textContent ?? "";

describe("[PBSK] OpenID Connect signing keys", () => {
  it("[PBSK1] the stored keys by kid and thumbprint, their states (signs, published, retiring until hh:mm), the row's fingerprint", async () => {
    const now = Date.now();
    const s = seeded((x) => withKeys(x, threeKeys(now)));
    open(s);
    const sec = await section();
    expect(within(sec).getByTestId("oidc-state").textContent).toMatch(/^OpenID Connect is on on this core\. Fingerprint 0a1b 2c3d/);
    expect(within(sec).getByText("k-sign")).toBeTruthy();
    expect(within(sec).getByText("tp-sign-0123456789abcdef0123456789abcdef0123")).toBeTruthy();
    expect(stateText("k-sign")).toMatch(/^signs/);
    expect(stateText("k-new")).toMatch(/^published/);
    expect(stateText("k-old")).toMatch(/^retiring until \d{1,2}:\d{2}/);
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
    const clock = () => Date.now() + s.clockOffset;
    const h = renderModulePage(<SigningKeys blocked={null} clock={clock} tickMs={20} jwksOf={(c) => Promise.resolve(mockJwks(s as unknown as Record<string, unknown>, c.id))} />, {
      mock: recording(sent),
      permissions: OWNER,
      cores: [CORE_A],
      state: s as unknown as Record<string, unknown>,
    });
    await section();
    // 330 s to publish, created 60 s ago; 3690 s to retire, stopped signing 10 minutes ago.
    expect(button("Promote k-new").disabled).toBe(true);
    expect(screen.getByTestId("wait-promote-k-new").textContent).toMatch(/^in 4:(30|29)$/);
    expect(button("Retire k-old").disabled).toBe(true);
    expect(screen.getByTestId("wait-retire-k-old").textContent).toMatch(/^in 51:(30|29)$/);
    // A key that never signed retires at once.
    expect(button("Retire k-new").disabled).toBe(false);
    // The countdown moves; once over, the act is offered.
    s.clockOffset = 200_000;
    await waitFor(() => expect(screen.getByTestId("wait-promote-k-new").textContent).toMatch(/^in 1:(10|09)$/));
    s.clockOffset = 300_000;
    await waitFor(() => expect(button("Promote k-new").disabled).toBe(false));
    expect(screen.queryByTestId("wait-promote-k-new")).toBeNull();
    fireEvent.click(button("Promote k-new"));
    const dialog = await screen.findByRole("dialog", { name: "Promote k-new?" });
    expect(within(dialog).getByText("Needs a recent second factor.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Promote" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-new signs from now on."));
    expect(sent).toEqual([{ path: "admin/oauth/signing-keys/promote", body: { kid: "k-new", ifRev: 3 } }]);
    expect(h.calls.filter((c) => c === "admin POST admin/oauth/signing-keys/promote")).toHaveLength(1);
    await waitFor(() => expect(stateText("k-new")).toMatch(/^signs/));
    expect(stateText("k-sign")).toMatch(/^retiring until/);
    expect(s.signingKeys.map((k) => k.kid)).toEqual(["k-new", "k-sign", "k-old"]);
  });

  it("[PBSK3] force sits behind a confirmation that says what breaks; cancelled, nothing is sent; confirmed, the guards lifted are said", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    const clock = () => Date.now() + s.clockOffset;
    renderModulePage(<SigningKeys blocked={null} clock={clock} tickMs={20} jwksOf={(c) => Promise.resolve(mockJwks(s as unknown as Record<string, unknown>, c.id))} />, {
      mock: recording(sent),
      permissions: OWNER,
      cores: [CORE_A],
      state: s as unknown as Record<string, unknown>,
    });
    await section();
    fireEvent.click(button("Force the promotion of k-new"));
    let dialog = await screen.findByRole("dialog", { name: "Force the promotion of k-new?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("Clients that cached the former JWK Set do not know k-new yet: their sign-ins in progress fail once");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
    fireEvent.click(button("Force the retirement of k-old"));
    dialog = await screen.findByRole("dialog", { name: "Force the retirement of k-old?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("ID tokens k-old signed that have not expired no longer verify");
    fireEvent.click(within(dialog).getByRole("button", { name: "Force it" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toContain("k-old is retired."));
    expect(screen.getByTestId("act-done").textContent).toContain("Forced: the wait of the ID tokens (recorded).");
    expect(sent).toEqual([{ path: "admin/oauth/signing-keys/retire", body: { kid: "k-old", ifRev: 3, force: true } }]);
    expect(s.signingKeys.map((k) => k.kid)).toEqual(["k-sign", "k-new"]);
  });

  it("[PBSK4] a wait the core answers (`secondsLeft`) starts the countdown from the core's clock, with force offered", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    // The page's clock runs 400 s ahead of the core's: it thinks the wait is over, the core does not.
    const clock = () => Date.now() + 400_000;
    renderModulePage(<SigningKeys blocked={null} clock={clock} tickMs={20} jwksOf={() => Promise.resolve({ none: true })} />, {
      mock: configMock,
      permissions: OWNER,
      cores: [CORE_A],
      state: s as unknown as Record<string, unknown>,
    });
    await section();
    expect(button("Promote k-new").disabled).toBe(false);
    fireEvent.click(button("Promote k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Promote k-new?" })).getByRole("button", { name: "Promote" }));
    const refused = await screen.findByTestId("act-refused");
    expect(refused.textContent).toMatch(/k-new is not published everywhere yet: promote it in 4:(30|29)\./);
    expect(refused.textContent).toContain("The core said: Signing key \"k-new\" is not yet published everywhere");
    expect(button("Promote k-new").disabled).toBe(true);
    expect(screen.getByTestId("wait-promote-k-new").textContent).toMatch(/^in 4:(30|29|28)$/);
    expect(button("Force the promotion of k-new")).toBeTruthy();
    expect(s.signingKeys[0].kid).toBe("k-sign");
  });

  it("[PBSK5] the first key turns OpenID Connect on (said before and after); the last key is retired only forced, which says the cores fall back to their files", async () => {
    const s = seeded();
    open(s);
    const sec = await section();
    expect(within(sec).getByTestId("oidc-state").textContent).toBe("OpenID Connect is off on this core (no signing key).");
    expect(within(sec).getByText("No stored signing key.")).toBeTruthy();
    fireEvent.click(button("Generate a key"));
    const dialog = await screen.findByRole("dialog", { name: "Generate a signing key?" });
    expect(within(dialog).getByTestId("first-key").textContent).toContain("The first key turns OpenID Connect on on every core");
    fireEvent.click(within(dialog).getByRole("button", { name: "Generate a key" }));
    await waitFor(() => expect(screen.getByTestId("act-done").textContent).toMatch(/Key \d{4}-\d{2}-\d{2}-[0-9a-f]{4} generated and published\./));
    expect(screen.getByTestId("act-warning").textContent).toContain("the first stored signing key turns OpenID Connect on on every core");
    const kid = s.signingKeys[0].kid;
    await waitFor(() => expect(stateText(kid)).toMatch(/^signs/));
    expect(within(sec).getByTestId("oidc-state").textContent).toMatch(/^OpenID Connect is on on this core\./);
    // The only key: no plain retire, a forced one.
    expect(screen.queryByRole("button", { name: `Retire ${kid}` })).toBeNull();
    expect(within(sec).getByText("The last key: retired only forced")).toBeTruthy();
    fireEvent.click(button(`Force the retirement of ${kid}`));
    const force = await screen.findByRole("dialog", { name: `Force the retirement of ${kid}?` });
    expect(within(force).getByTestId("force-dialog").textContent).toContain("No stored key left: each core uses the keys of its own files again");
    fireEvent.click(within(force).getByRole("button", { name: "Force it" }));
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
    expect(within(rowC).getByText("No answer: an earlier release, or your roles do not reach it.")).toBeTruthy();
    expect(within(rowC).getByText("does not read the stored keys")).toBeTruthy();
    // A generate would leave core-c without the new key: offered forced only, and the confirmation names it.
    expect(button("Generate a key").disabled).toBe(true);
    // Generate and promote both wait for core-c (an earlier release).
    expect(within(sec).getAllByText("not before core-c follow")).toHaveLength(2);
    fireEvent.click(button("Force the generation of a key"));
    const dialog = await screen.findByRole("dialog", { name: "Force the generation of a key?" });
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("These cores run a release that does not read the stored keys: they publish a JWK Set without them");
    expect(within(dialog).getByTestId("force-dialog").textContent).toContain("core-c");
  });

  it("[PBSK7] read only for an administrator without the owner's permission: the keys and the cores, no act", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    open(s, { permissions: READER, blocked: "Changing it also needs config:security" });
    const sec = await section();
    expect(within(sec).getByTestId("signing-keys-read-only").textContent).toBe("Changing it also needs config:security");
    expect(within(sec).queryAllByRole("button")).toHaveLength(0);
  });

  it("[PBSK8] never a private key: a member the page does not know is dropped by the parser, never drawn, never kept", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const sent: Sent = [];
    const leak = (body: unknown) => {
      const b = body as { stored: Array<Record<string, unknown>> };
      return { ...b, privateKeys: [PEM_CANARY], stored: b.stored.map((k) => ({ ...k, privateKeyPem: PEM_CANARY })), effective: [{ kid: "k-sign", privateKeyPem: PEM_CANARY }] };
    };
    const clock = () => Date.now() + s.clockOffset;
    renderModulePage(<SigningKeys blocked={null} clock={clock} tickMs={20} jwksOf={() => Promise.resolve({ kids: ["k-sign"] })} />, {
      mock: recording(sent, leak),
      permissions: OWNER,
      cores: [CORE_A, CORE_B],
      state: s as unknown as Record<string, unknown>,
    });
    await section();
    await waitFor(() => expect(screen.getByTestId("core-uses-core-b")).toBeTruthy());
    expect(document.body.innerHTML).not.toContain("PBSK-canary");
    expect(document.body.innerHTML).not.toContain("PRIVATE KEY");
    const parsed = parseSigningKeys(leak({ stored: [{ kid: "k1", thumbprint: "t", signing: true, createdAt: 1 }] }));
    expect(JSON.stringify(parsed)).not.toContain("PBSK-canary");
    expect(parsed.stored).toEqual([{ kid: "k1", thumbprint: "t", signing: true, createdAt: 1 }]);
    expect(JSON.stringify(parseActAnswer({ action: "generate", kid: "k1", privateKeyPem: PEM_CANARY }))).not.toContain("PBSK-canary");
    // An act's body names a kid at most: never a key.
    fireEvent.click(button("Retire k-new"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Retire k-new?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ kid: "k-new", ifRev: 3 });
    await waitFor(() => expect(screen.getByTestId("act-done")).toBeTruthy());
    expect(document.body.innerHTML).not.toContain("PBSK-canary");
    // The mock store keeps public parts only.
    expect(JSON.stringify(s)).not.toContain("PRIVATE KEY");
  });

  it("[PBSK9] in the page: the section of the keys, the row pointing to it, the generic write refused with a link to the section", async () => {
    const s = seeded((x) => withKeys(x, threeKeys(Date.now())));
    const permissions = [...OWNER, "cores:read"];
    renderModulePage(<ConfigPage />, { mock: configMock, permissions, cores: [CORE_A], state: s as unknown as Record<string, unknown>, path: "/page?section=oauth-secrets" });
    await screen.findByTestId("signing-keys");
    const row = (await screen.findByTestId("rotated-key")).closest("tr") as HTMLElement;
    expect(within(row).getByText("oauth.signingKeys")).toBeTruthy();
    expect(within(row).getByRole("link", { name: "Open the signing keys" }).getAttribute("href")).toBe("/page?section=oauth-secrets#signing-keys");
    // No value editor for the key: neither Edit nor Set / Replace / Remove.
    expect(within(row).queryByRole("button", { name: /^(Edit|Set|Replace|Remove)/ })).toBeNull();
    // The page's own permissions decide: an administrator who may not write it reads the keys only.
    expect(within(screen.getByTestId("signing-keys")).getByRole("button", { name: "Generate a key" })).toBeTruthy();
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
    renderModulePage(<ConfigPage />, { mock, permissions: OWNER, cores: [CORE_A], state: s as unknown as Record<string, unknown>, path: "/page?section=oauth-secrets" });
    fireEvent.click(await screen.findByRole("button", { name: "Set oauth.extensionOptions" }));
    const dialog = await screen.findByRole("dialog", { name: "Set oauth.extensionOptions" });
    fireEvent.change(within(dialog).getByLabelText("Options of the OAuth extension (JSON)"), { target: { value: '{"vendor":"x"}' } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    const notice = await screen.findByTestId("use-acts");
    expect(notice.textContent).toContain("Refused: oauth.signingKeys is not written whole (no route takes a private key).");
    expect(within(notice).getByRole("link", { name: "Open the signing keys" }).getAttribute("href")).toBe("/page?section=oauth-secrets#signing-keys");
    expect(screen.queryByRole("dialog", { name: "Set oauth.extensionOptions" })).toBeNull();
  });

  it("[PBSK12] a core's public JWK Set: the kids only, no credential sent; 404 is none; the mock's cores are not asked", async () => {
    const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
    const answer = (status: number, body: unknown) =>
      (async (url: string | URL | Request, init?: RequestInit) => {
        asked.push({ url: String(url), init });
        return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      }) as typeof fetch;
    const core = { id: "c1", url: "https://c1.example.com/", hosting: null, available: true };
    expect(await readJwks(core, answer(200, { keys: [{ kid: "k1", n: "AQAB", d: PEM_CANARY }, { kid: "k2" }] }))).toEqual({ kids: ["k1", "k2"] });
    expect(asked[0]).toEqual({ url: "https://c1.example.com/oauth2/jwks", init: { credentials: "omit", cache: "no-store" } });
    expect(await readJwks(core, answer(404, {}))).toEqual({ none: true });
    expect(await readJwks(core, answer(500, {}))).toEqual({ failed: "HTTP 500" });
    expect(await readJwks(CORE_A, answer(200, { keys: [] }))).toEqual({ notRead: true });
    expect(asked).toHaveLength(3);
  });

  it("[PBSK10] the model: waits, states, countdowns, act bodies, refusals", () => {
    expect(secondsLeftOf(1000, 330, 1000)).toBe(330);
    expect(secondsLeftOf(1000, 330, 1000 + 330_000)).toBe(0);
    expect(countdownText(270)).toBe("4:30");
    expect(countdownText(3725)).toBe("1:02:05");
    expect(countdownText(0)).toBe("0:00");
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
    expect(generateState(earlier)).toEqual({ state: "behind", cores: ["core-c"] });
    expect(retireState(view({ stored: [a] }), a, now)).toEqual({ state: "forceOnly", why: "last" });
    expect(generateState(view({ stored: [a, b, c, { ...b, kid: "d" }] }))).toEqual({ state: "never", why: "full" });
    expect(generateState(view({ stored: null }))).toEqual({ state: "never", why: "unreadable" });
    expect(JSON.parse(actBody("generate", null, 4, false))).toEqual({ ifRev: 4 });
    expect(JSON.parse(actBody("retire", "c", 4, true))).toEqual({ kid: "c", ifRev: 4, force: true });
    const refusal = (id: string, data: unknown, status = 409) => actRefusal(new ApiError(status, id, "the core's words", data));
    expect(refusal("oauth-signing-key-not-published", { kid: "b", secondsLeft: 12, cores: ["core-b"] })).toMatchObject({ kind: "not-published", kid: "b", secondsLeft: 12, cores: ["core-b"] });
    expect(refusal("oauth-signing-key-in-use", { kid: "a", secondsLeft: null, last: true })).toMatchObject({ kind: "in-use", last: true, secondsLeft: null });
    expect(refusal("oauth-signing-keys-cores-behind", { cores: ["core-c"] })).toMatchObject({ kind: "cores-behind", cores: ["core-c"] });
    expect(refusal("oauth-signing-keys-files-not-adopted", { count: 2 })).toMatchObject({ kind: "files-not-adopted", count: 2 });
    expect(refusal("oauth-signing-keys-full", { max: 4 })).toMatchObject({ kind: "full", max: 4 });
    expect(refusal("platform-config-secret-unreadable", { reason: "secret-key" })).toMatchObject({ kind: "unreadable", reason: "secret-key" });
    expect(refusal("platform-config-rev-moved", { rev: 9 })).toMatchObject({ kind: "stale" });
    expect(refusal("forbidden", { permission: "oauthClients:write" }, 403)).toMatchObject({ kind: "permission", permission: "oauthClients:write" });
    expect(refusal("forbidden", { stepUp: true }, 403)).toMatchObject({ kind: "step-up" });
    expect(refusal("invalid-operation", { kid: "a" }, 400)).toMatchObject({ kind: "state" });
    expect(refusal("unknown-resource", null, 404)).toMatchObject({ kind: "unknown-kid" });
  });
});
