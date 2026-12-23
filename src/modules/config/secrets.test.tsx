import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { defineMock, type MockCall, type MockMethod, type MockRoute, type ModuleMock } from "../../contract/mock";
import { fingerprintText, parseWriteAnswer, secretView, writeFailure } from "./api";
import ConfigPage from "./ConfigPage";
import configMock, { mockFingerprint, type ConfigMockState } from "./mock";
import { emptyDraft, secretValue, type SecretDraft } from "./secrets";
import { renderModulePage, type HarnessOptions } from "./testHarness";

const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const OWNER = ["config:read", "config:write", "config:security", "coreConfig:write", "coreConfig:security", "cores:read", "cores:write", "mail:write"];
const CONTEXT = { capabilities: ["config", "coreConfig"] };
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
const SMS = "services.mfa.methods.sms.endpoints";
const SMS_NAME = "SMS provider endpoints";
const AUTH = "services.email.smtp.auth";
const AUTH_NAME = "SMTP credential";
const HOST = "services.email.smtp.host";
const PORT = "services.email.smtp.port";
const SECURE = "services.email.smtp.secure";
/** A value that must never come back: in the page, the mock store, a message. */
const CANARY = "PBSE-canary-7f3a9";
/** The destination an SMTP credential is bound to (host, port, TLS), as the mock seals it. */
const dest = (host: string, port = 587, secure = false) => JSON.stringify([host, port, secure]);

/** Every call the page made (method, path, body, query), in order. */
type Bodies = Array<{ method: string; path: string; body: Record<string, unknown> | null; query: string }>;

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

/** The configuration mock recording every call (whatever its method), with extra routes; `over` stands in for one route. */
function recording(bodies: Bodies, extra: MockRoute[] = [], over?: { method: MockMethod; path: string; handle: (call: MockCall, next: () => unknown) => unknown }): ModuleMock {
  const admin = [...extra, ...(configMock.admin ?? [])].map((r) => ({
    ...r,
    // Recorded before any check: what reached the core, refused or not.
    check: (call: MockCall) => {
      bodies.push({ method: call.method, path: call.path, body: call.body as Record<string, unknown> | null, query: call.query.toString() });
      r.check?.(call);
    },
    handle: (call: MockCall) => {
      const next = () => r.handle(call);
      return over != null && over.method === r.method && over.path === r.path ? over.handle(call, next) : next();
    },
  }));
  return defineMock({ admin, seed: configMock.seed });
}

/** The writes among the calls (PUT, DELETE). */
const writes = (bodies: Bodies) => bodies.filter((b) => b.method === "PUT" || b.method === "DELETE");

function open(opts: Partial<HarnessOptions> = {}) {
  return renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: CORES, context: CONTEXT, ...opts });
}

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;
const sealed = (fp: string, sealedFor = "platform", destination?: string) => ({ sealed: "v1", fp, sealedFor, ...(destination != null ? { dest: destination } : {}) });

async function platformRow(key: string): Promise<HTMLElement> {
  const code = await screen.findByText(key, { selector: "code" });
  return code.closest("tr") as HTMLElement;
}

async function cell(core: string, key: string): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-cell="${core}:${key}"] [data-testid="secret-state"]`)).not.toBeNull());
  return document.querySelector(`[data-cell="${core}:${key}"]`) as HTMLElement;
}

/** Nothing typed as a secret is anywhere in the page but an input the administrator is typing in. */
function canaryShownOutsideInputs(): boolean {
  const clone = document.body.cloneNode(true) as HTMLElement;
  for (const input of Array.from(clone.querySelectorAll("input, textarea"))) input.remove();
  return clone.innerHTML.includes(CANARY);
}

const textOf = (v: unknown): string => {
  if (v instanceof Error) return `${v.message} ${v.stack ?? ""}`;
  try {
    return typeof v === "string" ? v : (JSON.stringify(v) ?? String(v));
  } catch {
    return String(v);
  }
};

/**
 * The channels a typed secret must never reach, watched from the start of a test: the console, both storages, the
 * address and the history state; and the requests, of which exactly `sends` carry it (each save sends it once).
 */
function watchChannels() {
  const logged: unknown[][] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      logged.push(args);
    }),
  );
  return (bodies: Bodies, sends: number) => {
    for (const s of spies) s.mockRestore();
    expect(logged.filter((args) => args.some((a) => textOf(a).includes(CANARY)))).toEqual([]);
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i) ?? "";
        expect(`${k}=${store.getItem(k) ?? ""}`).not.toContain(CANARY);
      }
    }
    expect(window.location.href).not.toContain(CANARY);
    expect(JSON.stringify(window.history.state ?? null)).not.toContain(CANARY);
    expect(bodies.filter((b) => JSON.stringify(b).includes(CANARY)).map((b) => `${b.method} ${b.path}`)).toHaveLength(sends);
  };
}

/** The password managers' opt-outs and a name that is not a sign-in's, on a field of a secret's form. */
function notALogin(el: Element) {
  expect([el.getAttribute("data-1p-ignore"), el.getAttribute("data-lpignore"), el.getAttribute("data-bwignore"), el.getAttribute("data-form-type")]).toEqual(["true", "true", "true", "other"]);
  expect(el.getAttribute("name") ?? "").not.toMatch(/^(user(name)?|login|email|pass(word)?)$/i);
  expect(el.getAttribute("autocomplete")).not.toMatch(/username|current-password|email/);
}

describe("[PBSE] secrets in the platform store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("[PBSE1] platform tab: a stored secret shows set, its fingerprint, who and when; no value; replace and remove offered", async () => {
    open({ state: seeded((s) => (s.rows[SMS] = { value: sealed("0f1e2d3c"), updatedAt: 1_700_000_000_000, updatedBy: by })) });
    const row = await platformRow(SMS);
    const state = within(row).getByTestId("secret-state");
    expect(state.textContent).toMatch(/^Set, fingerprint 0f1e 2d3c/);
    expect(within(state).getByTestId("fingerprint").getAttribute("title")).toMatch(/without revealing it/);
    expect(within(state).getByText("This core uses the stored value")).toBeTruthy();
    expect(within(state).getByText(/^by id-owner through core-a/)).toBeTruthy();
    expect(within(row).getByText("Secret: written only, never shown (a fingerprint identifies it)")).toBeTruthy();
    expect(within(row).getByRole("button", { name: `Replace ${SMS}` })).toBeTruthy();
    expect(within(row).getByRole("button", { name: `Remove the stored value of ${SMS}` })).toBeTruthy();
    // Not set: set offered, no removal.
    cleanup();
    open();
    const empty = await platformRow(SMS);
    expect(within(empty).getByTestId("secret-state").textContent).toMatch(/^Not set in the platform store/);
    expect(within(empty).getByRole("button", { name: `Set ${SMS}` })).toBeTruthy();
    expect(within(empty).queryByRole("button", { name: `Remove the stored value of ${SMS}` })).toBeNull();
  });

  it("[PBSE20] the secret dialog: named in words with the key under it, Cancel before the act, the act waits for something typed; the date of a stored secret in the portal's format", async () => {
    open({ state: seeded((s) => (s.rows[SMS] = { value: sealed("0f1e2d3c"), updatedAt: 1_700_000_000_000, updatedBy: by })) });
    expect(within(within(await platformRow(SMS)).getByTestId("secret-state")).getByText(/^by id-owner through core-a, 2023-11-14 22:13 UTC$/)).toBeTruthy();
    cleanup();
    open();
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${SMS_NAME}` });
    expect(within(dialog).getByTestId("secret-key").textContent).toBe(SMS);
    const buttons = within(dialog).getAllByRole("button").map((b) => b.textContent);
    expect(buttons.indexOf("Cancel")).toBeLessThan(buttons.indexOf("Set it"));
    const act = within(dialog).getByRole("button", { name: "Set it" }) as HTMLButtonElement;
    expect(act.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Address of the single endpoint (https)"), { target: { value: "https://sms.example.com/send" } });
    expect(act.disabled).toBe(false);
  });

  it("[PBSE2] setting a platform secret: password fields never prefilled, sent once (no dry run), nothing kept after; the new fingerprint, the history by fingerprint, no revert", async () => {
    const watched = watchChannels();
    const bodies: Bodies = [];
    const h = open({ mock: recording(bodies) });
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${SMS_NAME}` });
    fireEvent.change(within(dialog).getByLabelText("Address of the single endpoint (https)"), { target: { value: "https://sms.example.com/send" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a header to the single endpoint" }));
    fireEvent.change(within(dialog).getByLabelText("Name of header 1 of the single endpoint"), { target: { value: "Authorization" } });
    const value = within(dialog).getByLabelText("Value of header 1 of the single endpoint") as HTMLInputElement;
    expect(value.type).toBe("password");
    expect(value.getAttribute("autocomplete")).toBe("new-password");
    expect(value.value).toBe("");
    fireEvent.change(value, { target: { value: `Bearer ${CANARY}` } });
    // "Show what I type" shows the new value only.
    fireEvent.click(within(dialog).getByLabelText("Show what I type"));
    expect(value.type).toBe("text");
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    const done = await screen.findByTestId("secret-done");
    const expected = { single: { url: "https://sms.example.com/send", method: "POST", headers: { Authorization: `Bearer ${CANARY}` } } };
    expect(done.textContent).toContain(`Fingerprint ${fingerprintText(mockFingerprint("platform", SMS, expected))}`);
    expect(screen.queryByRole("dialog", { name: `Set ${SMS_NAME}` })).toBeNull();
    // One write, the value in its body, no dry run.
    expect(writes(bodies).filter((b) => b.path === `admin/platform-config/${SMS}`)).toEqual([{ method: "PUT", path: `admin/platform-config/${SMS}`, body: { value: expected, ifRev: 3 }, query: "" }]);
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    // The store holds a fingerprint only, and the row says so.
    expect(JSON.stringify(stateOf(h).rows[SMS])).not.toContain(CANARY);
    await waitFor(async () => expect(within(await platformRow(SMS)).getByTestId("secret-state").textContent).toMatch(/^Set, fingerprint/));
    // Replace: the form starts empty.
    fireEvent.click(await screen.findByRole("button", { name: `Replace ${SMS}` }));
    const again = await screen.findByRole("dialog", { name: `Replace ${SMS_NAME}` });
    expect((within(again).getByLabelText("Address of the single endpoint (https)") as HTMLInputElement).value).toBe("");
    fireEvent.click(within(again).getByRole("button", { name: "Cancel" }));
    // The history: the fingerprint, never revertible.
    fireEvent.click(screen.getByRole("button", { name: "History of changes" }));
    const change = await waitFor(() => {
      const el = document.querySelector(`[data-change="4:${SMS}"]`);
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(change.textContent).toMatch(/hidden: sensitive, fingerprint [0-9a-f]{4} [0-9a-f]{4}/);
    expect(change.textContent).toMatch(/Cannot be reverted/);
    expect(within(change).queryByRole("button", { name: /^Revert/ })).toBeNull();
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    watched(bodies, 1);
  });

  it("[PBSE3] each refusal is said in the dialog, never with the value; the form keeps what was typed until closed; a cancelled second factor sends nothing", async () => {
    const cases: Array<{ name: string; edit?: (s: ConfigMockState) => void; stepUpFresh?: boolean; text: RegExp; sends: number }> = [
      { name: "key root", edit: (s) => (s.keyRootSet = false), text: /^Refused by core-a: its files do not set auth\.keyRoot/, sends: 1 },
      { name: "secrets off", edit: (s) => s.secretsOffByCore.push("core-a"), text: /takes no secret from the platform store/, sends: 1 },
      { name: "second factor", stepUpFresh: false, text: /needs a recent second factor/, sends: 0 },
    ];
    for (const c of cases) {
      const watched = watchChannels();
      const bodies: Bodies = [];
      open({ mock: recording(bodies), state: seeded(c.edit), stepUpFresh: () => c.stepUpFresh ?? true });
      fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
      const dialog = await screen.findByRole("dialog", { name: `Set ${SMS_NAME}` });
      fireEvent.change(within(dialog).getByLabelText("Address of the single endpoint (https)"), { target: { value: `https://sms.example.com/${CANARY}` } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
      const error = await within(dialog).findByTestId("secret-error");
      expect([c.name, c.text.test(error.textContent ?? "")]).toEqual([c.name, true]);
      expect(canaryShownOutsideInputs()).toBe(false);
      expect((within(dialog).getByLabelText("Address of the single endpoint (https)") as HTMLInputElement).value).toContain(CANARY);
      watched(bodies, c.sends);
      cleanup();
    }
    // The form's own checks: an http endpoint, one with a user and password in its address.
    open();
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${SMS_NAME}` });
    const url = within(dialog).getByLabelText("Address of the single endpoint (https)");
    for (const bad of ["http://sms.example.com/", "https://user:secret@sms.example.com/"]) {
      fireEvent.change(url, { target: { value: bad } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
      await waitFor(() =>
        expect(within(dialog).getByTestId("secret-error").textContent).toBe(
          "The address of the single endpoint must be an https URL, without a user or password in it (credentials go in a header).",
        ),
      );
    }
  });

  it("[PBSE4] per-core tab: an SMTP credential set on a core is sealed there; its cell shows the fingerprint; the core's refusals and states are said", async () => {
    const watched = watchChannels();
    const bodies: Bodies = [];
    const h = open({
      path: "/page?tab=per-core",
      mock: recording(bodies),
      state: seeded((s) => {
        s.secretsKeyByCore["core-b"] = false;
        s.localByCore["core-a"] = { [HOST]: "smtp.mock.test" };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: `Set ${AUTH} on core-a` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${AUTH_NAME} on core-a` });
    expect(within(dialog).getByText(/only core-a can open it/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    const pass = within(dialog).getByLabelText("SMTP password") as HTMLInputElement;
    expect(pass.type).toBe("password");
    fireEvent.change(pass, { target: { value: CANARY } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    expect((await screen.findByTestId("secret-done")).textContent).toContain(`Fingerprint ${fingerprintText(mockFingerprint("core-a", AUTH, { user: "mailer", pass: CANARY }))}`);
    expect(writes(bodies).filter((b) => b.path === `admin/core-config/core-a/${AUTH}`).map((b) => b.body)).toEqual([{ value: { user: "mailer", pass: CANARY }, ifRev: 3 }]);
    expect(h.calls).toContain(`admin PUT admin/core-config/core-a/${AUTH}`);
    expect(JSON.stringify(stateOf(h).coreRows)).not.toContain(CANARY);
    const a = await cell("core-a", AUTH);
    await waitFor(() => expect(within(a).getByText("This core uses its own stored value")).toBeTruthy());
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    // core-b has no core.secretsKey: its write is refused with what to do.
    fireEvent.click(await screen.findByRole("button", { name: `Set ${AUTH} on core-b` }));
    const b = await screen.findByRole("dialog", { name: `Set ${AUTH_NAME} on core-b` });
    fireEvent.change(within(b).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    fireEvent.change(within(b).getByLabelText("SMTP password"), { target: { value: CANARY } });
    fireEvent.click(within(b).getByRole("button", { name: "Set it" }));
    expect((await within(b).findByTestId("secret-error")).textContent).toMatch(/^Refused by core-b: its files do not set core\.secretsKey/);
    expect(canaryShownOutsideInputs()).toBe(false);
    watched(bodies, 2);
  });

  it("[PBSE5] per-core states: a row a core cannot open, a pinned core, a core that takes no secret, a row sealed for another destination; a schema refusal names places only", async () => {
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.secretsKeyByCore["core-b"] = false;
        s.coreRows["core-b"] = { [AUTH]: { value: sealed("aaaabbbb", "core-b", dest("smtp.mock.test")), updatedAt: 1, updatedBy: by } };
        s.pinnedByCore["core-a"] = ["services.email.key"];
        s.localByCore["core-a"] = { "services.email.key": "file-key", [HOST]: "smtp.now.test" };
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", dest("smtp.before.test")), updatedAt: 1, updatedBy: by } };
        s.secretsOffByCore.push("core-a");
      }),
    });
    const b = await cell("core-b", AUTH);
    expect(within(b).getByText(/^This core cannot open it: core\.secretsKey is not set/)).toBeTruthy();
    expect(within(b).getByTestId("secret-state").textContent).toMatch(/^Set, fingerprint aaaa bbbb/);
    const pinned = await cell("core-a", "services.email.key");
    expect(within(pinned).getByTestId("secret-state").textContent).toMatch(/Pinned: this core uses the value of its files, [0-9a-f]{4} [0-9a-f]{4}/);
    expect(within(pinned).getByTestId("blocked").textContent).toMatch(/Pinned to the files of core-a/);
    expect(within(await cell("core-a", AUTH)).getByText(/^Not applied: this core takes no secret/)).toBeTruthy();
    expect(document.querySelector('[data-core="core-a"] [data-testid="secrets-off"]')).not.toBeNull();
    cleanup();
    // Sealed for another destination: another host, or the same host with TLS changed.
    for (const sealedFor of [dest("smtp.before.test"), dest("smtp.now.test", 587, true)]) {
      open({
        path: "/page?tab=per-core",
        state: seeded((s) => {
          s.localByCore["core-a"] = { [HOST]: "smtp.now.test" };
          s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", sealedFor), updatedAt: 1, updatedBy: by } };
        }),
      });
      expect(within(await cell("core-a", AUTH)).getByText(/^Not applied: it was entered for another destination/)).toBeTruthy();
      cleanup();
    }
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.localByCore["core-a"] = { [HOST]: "smtp.now.test" };
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", dest("smtp.before.test")), updatedAt: 1, updatedBy: by } };
      }),
    });
    // The schema's refusal: the place, never the value.
    fireEvent.click(await screen.findByRole("button", { name: `Replace ${AUTH} on core-a` }));
    const dialog = await screen.findByRole("dialog", { name: `Replace ${AUTH_NAME} on core-a` });
    fireEvent.change(within(dialog).getByLabelText("SMTP user"), { target: { value: `${CANARY}${"x".repeat(320)}` } });
    fireEvent.change(within(dialog).getByLabelText("SMTP password"), { target: { value: CANARY } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace it" }));
    expect((await within(dialog).findByTestId("secret-error")).textContent).toBe("The core refused this value at: user (a secret: the core does not quote it back).");
    expect(canaryShownOutsideInputs()).toBe(false);
  });

  it("[PBSE6] platform tab: the cores that keep their own (pinned) and where the stored one does not apply; a core's own row by its fingerprint; never taken over", async () => {
    open({
      state: seeded((s) => {
        s.rows[SMS] = { value: sealed("0f1e2d3c"), updatedAt: 1, updatedBy: by };
        s.pinnedByCore["core-b"] = [SMS];
        s.coreRows["core-a"] = { [SMS]: { value: sealed("99998888", "core-a"), updatedAt: 1, updatedBy: by } };
        s.localByCore["core-a"] = { "services.mfa.methods.sms.codeLength": 8 };
      }),
    });
    const row = await platformRow(SMS);
    await waitFor(() => expect(within(row).getByTestId("secret-pinned-core-b").textContent).toBe("core-b keeps the value of its own files (pinned): a stored value does not reach it."));
    expect(within(row).getByTestId("per-core-override").textContent).toMatch(/Overridden on core-a \(fingerprint 9999 8888\)/);
    cleanup();
    // In the files of this core, no row: said so, and not offered to a take-over.
    open({ state: seeded((s) => (s.localByCore["core-a"] = { [SMS]: { single: { url: "https://sms.files.test/" } }, "services.mfa.methods.sms.codeLength": 8 })) });
    const files = await platformRow(SMS);
    expect(within(files).getByText(/^Its files hold one: set it here, or copy it from this core's shell/)).toBeTruthy();
    const section = files.closest("[data-section]") as HTMLElement;
    expect(section.getAttribute("data-section")).toBe("second-factor");
    fireEvent.click(within(section).getByRole("button", { name: /^Take over from the files/ }));
    const take = await screen.findByRole("dialog", { name: /^Take over from the files/ });
    expect(take.querySelector(`[data-take-over="${SMS}"]`)).toBeNull();
    expect(within(take).getByTestId("take-over-secrets").textContent).toContain(SMS);
  });

  it("[PBSE7] per-core tab: a change of the SMTP host while a credential is stored removes it in the same write, after a confirmation that says so", async () => {
    const bodies: Bodies = [];
    const h = open({
      path: "/page?tab=per-core",
      mock: recording(bodies),
      state: seeded((s) => {
        s.localByCore["core-a"] = { [HOST]: "smtp.old.test" };
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", dest("smtp.old.test")), updatedAt: 1, updatedBy: by } };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: `Change ${HOST} on core-a` }));
    const form = await screen.findByRole("form", { name: `Change ${HOST} on core-a` });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "smtp.new.test" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const confirm = (await screen.findByTestId("clears-secrets")).closest('[role="dialog"]') as HTMLElement;
    expect(within(confirm).getByTestId("clears-secrets").textContent).toMatch(new RegExp(`stored ${AUTH.replace(/\./g, "\\.")} of core-a is sent: this change removes`));
    fireEvent.click(within(confirm).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(new RegExp(`The stored ${AUTH.replace(/\./g, "\\.")} of core-a was removed with it`))).toBeTruthy();
    expect(stateOf(h).coreRows["core-a"][AUTH]).toBeUndefined();
    expect(stateOf(h).coreRows["core-a"][HOST].value).toBe("smtp.new.test");
    // As the core: the write and the removal are a revision each.
    expect(stateOf(h).rev).toBe(5);
    const hostBodies = writes(bodies).filter((b) => b.path === `admin/core-config/core-a/${HOST}`).map((b) => b.body);
    expect(hostBodies).toEqual([
      { value: "smtp.new.test", ifRev: 3, validateOnly: true },
      { value: "smtp.new.test", ifRev: 3, validateOnly: true, clearSecrets: true },
      { value: "smtp.new.test", ifRev: 3, clearSecrets: true },
    ]);
  });

  it("[PBSE8] mail delivery: host, port, TLS and credential written in order through the core, each with the revision the last answered (removals included), the second factor asked first, the credential sent once and dropped; then a test mail", async () => {
    const watched = watchChannels();
    const bodies: Bodies = [];
    const sent: unknown[] = [];
    const sendTest: MockRoute = {
      method: "POST",
      path: "admin/mail/send-test",
      permission: "mail:write",
      handle: (call) => {
        sent.push({ core: call.core?.id, body: call.body });
        return { sent: true };
      },
    };
    let fresh = false;
    const h = open({
      path: "/page?tab=per-core",
      mock: recording(bodies, [sendTest]),
      stepUpFresh: () => fresh,
      onStepUp: () => {
        fresh = true;
      },
      state: seeded((s) => {
        s.localByCore["core-b"] = { [HOST]: "smtp.old.test" };
        s.coreRows["core-b"] = { [AUTH]: { value: sealed("ccccdddd", "core-b", dest("smtp.old.test")), updatedAt: 1, updatedBy: by } };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Mail delivery of core-b" }));
    const dialog = await screen.findByRole("dialog", { name: "Mail delivery of core-b" });
    expect(within(dialog).getByTestId("mail-now").textContent).toMatch(/host smtp\.old\.test, port 587/);
    fireEvent.change(within(dialog).getByLabelText("SMTP host"), { target: { value: "smtp.new.test" } });
    fireEvent.change(within(dialog).getByLabelText("SMTP port"), { target: { value: "465" } });
    fireEvent.click(within(dialog).getByLabelText("TLS from the start of the connection (port 465)"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    // A new destination needs its own credential.
    expect((await within(dialog).findByTestId("mail-error")).textContent).toMatch(/entered for smtp\.old\.test: type the credential for smtp\.new\.test/);
    fireEvent.change(within(dialog).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    fireEvent.change(within(dialog).getByLabelText("SMTP password"), { target: { value: CANARY } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const confirm = (await screen.findByTestId("mail-steps")).closest('[role="dialog"]') as HTMLElement;
    expect(within(confirm).getByTestId("mail-steps").textContent).toBe(
      "the SMTP host: smtp.new.testthe SMTP port: 465TLS from the start: onthe credential (user and password, never shown)",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "Save" }));
    const outcomes = await within(dialog).findByTestId("mail-outcomes");
    expect(outcomes.textContent).toMatch(/^Written: the SMTP host: smtp\.new\.test\. The stored services\.email\.smtp\.auth of core-b was removed with it/);
    expect(outcomes.textContent).toContain(`fingerprint ${fingerprintText(mockFingerprint("core-b", AUTH, { user: "mailer", pass: CANARY }))}`);
    const chain = writes(bodies)
      .filter((b) => b.path.startsWith("admin/core-config/core-b/"))
      .map((b) => [b.path.slice("admin/core-config/core-b/".length), b.body?.clearSecrets === true, b.body?.ifRev]);
    // Revision 3; the host is 4 and the removal of the credential 5: the port goes with 5, not stale.
    expect(chain).toEqual([
      [HOST, true, 3],
      [PORT, true, 5],
      [SECURE, true, 6],
      [AUTH, false, 7],
    ]);
    // The second factor first: no write was refused for it, none sent twice.
    expect(h.calls.indexOf("stepUp")).toBeGreaterThan(-1);
    expect(h.calls.indexOf("stepUp")).toBeLessThan(h.calls.findIndex((c) => c.startsWith("admin PUT admin/core-config/core-b/")));
    expect(h.calls.filter((c) => c.startsWith("admin PUT admin/core-config/core-b/")).every((c) => c.endsWith("@core-b"))).toBe(true);
    expect((within(dialog).getByLabelText("SMTP password") as HTMLInputElement).value).toBe("");
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    // The test mail, through that core.
    fireEvent.change(within(dialog).getByLabelText("Send to"), { target: { value: "owner@example.com" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send a test mail" }));
    expect(await within(dialog).findByText("A test mail was sent to owner@example.com through core-b: check that it arrived.")).toBeTruthy();
    expect(sent).toEqual([{ core: "core-b", body: { type: "welcome-email", lang: "en", recipient: "owner@example.com" } }]);
    watched(bodies, 1);
  });

  it("[PBSE9] refusals mapped from the core's answers; a 409 of another id still reads as a revision that moved", () => {
    expect(writeFailure(new ApiError(409, "platform-config-key-root-unset", "m", { key: SMS }))).toEqual({ kind: "key-root-unset", message: "m" });
    expect(writeFailure(new ApiError(409, "core-secrets-key-missing", "m", { key: AUTH }))).toEqual({ kind: "secrets-key-missing", message: "m" });
    expect(writeFailure(new ApiError(403, "platform-config-secrets-off", "m", { key: AUTH }))).toEqual({ kind: "secrets-off", message: "m" });
    expect(writeFailure(new ApiError(409, "platform-config-secret-bound", "m", { key: HOST, secrets: [AUTH, 3] }))).toEqual({ kind: "secret-bound", key: HOST, secrets: [AUTH], left: [], message: "m" });
    expect(writeFailure(new ApiError(400, "invalid-parameters-format", "m", { key: AUTH, secret: true, paths: ["#/user", "#/pass", "#"] }))).toEqual({
      kind: "secret-invalid",
      paths: ["user", "pass"],
      message: "m",
    });
    expect(writeFailure(new ApiError(409, "platform-config-rev-moved", "m", { rev: 4 }))).toEqual({ kind: "stale" });
    expect(writeFailure(new ApiError(403, "forbidden", "m", { stepUp: true }))).toEqual({ kind: "step-up" });
    expect(writeFailure(new ApiError(0, "step-up-cancelled", "m"))).toEqual({ kind: "step-up" });
    // A write's answer: the removals of a change of destination, and the ones that failed.
    expect(parseWriteAnswer({ rev: 7, clearedSecrets: [AUTH], notClearedSecrets: ["services.email.key", 2] })).toEqual({ rev: 7, fingerprint: null, clearedSecrets: [AUTH], notClearedSecrets: ["services.email.key"], leftSecrets: [], wouldNotApplySecrets: [] });
    // A secret entry: never a value read from it.
    const view = secretView({ secret: true, set: true, fingerprint: "0f1e2d3c", effective: { set: true, fingerprint: "0f1e2d3c", source: "core-db" }, local: { set: true }, boundTo: [HOST, 1] as unknown as string[] });
    expect(view).toEqual({
      set: true,
      fingerprint: "0f1e2d3c",
      opensHere: null,
      reason: null,
      detail: null,
      effective: { set: true, fingerprint: "0f1e2d3c", source: "core-db" },
      local: { set: true, fingerprint: null },
      boundTo: [HOST],
      pinnedLocal: false,
    });
    expect(secretView({ effective: "x" })).toBeNull();
  });

  it("[PBSE10] the forms' values: the SMTP pair, one password, the SMS endpoints (https without credentials, a challenge with its check, header names, no line break, the success value of its type)", () => {
    expect(secretValue({ form: "smtpAuth", user: " mailer ", pass: "p" })).toEqual({ value: { user: "mailer", pass: "p" } });
    expect(secretValue({ form: "smtpAuth", user: "mailer", pass: "" })).toEqual({ error: "secret.invalid.smtpAuth" });
    expect(secretValue({ form: "password", value: "" })).toEqual({ error: "secret.invalid.empty" });
    const sms = (edit: (d: Extract<SecretDraft, { form: "smsEndpoints" }>) => void) => {
      const d = emptyDraft("smsEndpoints") as Extract<SecretDraft, { form: "smsEndpoints" }>;
      edit(d);
      return secretValue(d);
    };
    expect(sms((d) => (d.endpoints.single.url = "http://x.test/"))).toEqual({ error: "secret.invalid.endpointUrl", params: { endpoint: "single" } });
    expect(sms((d) => (d.endpoints.single.url = "https://key:s3cret@x.test/"))).toEqual({ error: "secret.invalid.endpointUrl", params: { endpoint: "single" } });
    expect(
      sms((d) => {
        d.endpoints.single.use = false;
        d.endpoints.challenge = { ...d.endpoints.challenge, use: true, url: "https://x.test/c" };
      }),
    ).toEqual({ error: "secret.invalid.challengeVerify" });
    expect(
      sms((d) => {
        d.endpoints.single.url = "https://x.test/s";
        d.endpoints.single.headers = [{ name: "X-Key", value: "a\r\nX-Other: b" }];
      }),
    ).toEqual({ error: "secret.invalid.headerValue", params: { endpoint: "single", name: "X-Key" } });
    const challengeVerify = (verify: Partial<Extract<SecretDraft, { form: "smsEndpoints" }>["endpoints"]["verify"]>) =>
      sms((d) => {
        d.endpoints.single.use = false;
        d.endpoints.challenge = { ...d.endpoints.challenge, use: true, url: "https://x.test/c", body: '{"to":"{{phone}}"}', headers: [{ name: "X-Key", value: "k" }, { name: "", value: "" }] };
        d.endpoints.verify = { ...d.endpoints.verify, use: true, url: "https://x.test/v", method: "GET", ...verify };
      });
    expect(challengeVerify({ successPath: "status", successEquals: "approved" })).toEqual({
      value: {
        challenge: { url: "https://x.test/c", method: "POST", body: '{"to":"{{phone}}"}', headers: { "X-Key": "k" } },
        verify: { url: "https://x.test/v", method: "GET", success: { jsonPath: "status", equals: "approved" } },
      },
    });
    // The core compares strictly: the expected value goes with its type.
    const equalsOf = (r: ReturnType<typeof secretValue>) => ((r as { value: { verify: { success: { equals: unknown } } } }).value.verify.success.equals);
    expect(equalsOf(challengeVerify({ successPath: "valid", successType: "true" }))).toBe(true);
    expect(equalsOf(challengeVerify({ successPath: "valid", successType: "false", successEquals: "ignored" }))).toBe(false);
    expect(equalsOf(challengeVerify({ successPath: "code", successType: "number", successEquals: " 0 " }))).toBe(0);
    expect(equalsOf(challengeVerify({ successPath: "score", successType: "number", successEquals: "-1.5" }))).toBe(-1.5);
    expect(equalsOf(challengeVerify({ successPath: "status", successType: "text", successEquals: "true" }))).toBe("true");
    expect(challengeVerify({ successPath: "code", successType: "number", successEquals: "zero" })).toEqual({ error: "secret.invalid.successNumber" });
    expect(challengeVerify({ successPath: "", successType: "true" })).toEqual({ error: "secret.invalid.successPath" });
    expect(challengeVerify({ successPath: "status", successEquals: "x".repeat(1001) })).toEqual({ error: "secret.invalid.successText" });
  });

  it("[PBSE11] a secret write asks for the second factor before it: the value is sent once, never repeated after a step-up", async () => {
    const watched = watchChannels();
    const bodies: Bodies = [];
    let fresh = false;
    const h = open({
      path: "/page?tab=per-core",
      mock: recording(bodies),
      stepUpFresh: () => fresh,
      onStepUp: () => {
        fresh = true;
      },
      state: seeded((s) => (s.localByCore["core-a"] = { [HOST]: "smtp.mock.test" })),
    });
    fireEvent.click(await screen.findByRole("button", { name: `Set ${AUTH} on core-a` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${AUTH_NAME} on core-a` });
    fireEvent.change(within(dialog).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    fireEvent.change(within(dialog).getByLabelText("SMTP password"), { target: { value: CANARY } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    await screen.findByTestId("secret-done");
    const put = `admin PUT admin/core-config/core-a/${AUTH}`;
    expect(h.calls.filter((c) => c === put)).toHaveLength(1);
    expect(h.calls.indexOf("stepUp")).toBeLessThan(h.calls.indexOf(put));
    watched(bodies, 1);
    cleanup();
    // On the platform tab too.
    fresh = false;
    const platform: Bodies = [];
    const p = open({ mock: recording(platform), stepUpFresh: () => fresh, onStepUp: () => (fresh = true) });
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const sms = await screen.findByRole("dialog", { name: `Set ${SMS_NAME}` });
    fireEvent.change(within(sms).getByLabelText("Address of the single endpoint (https)"), { target: { value: `https://sms.example.com/${CANARY}` } });
    fireEvent.click(within(sms).getByRole("button", { name: "Set it" }));
    await screen.findByTestId("secret-done");
    expect(p.calls.filter((c) => c === `admin PUT admin/platform-config/${SMS}`)).toHaveLength(1);
    expect(p.calls.indexOf("stepUp")).toBeLessThan(p.calls.indexOf(`admin PUT admin/platform-config/${SMS}`));
    expect(platform.filter((b) => JSON.stringify(b).includes(CANARY))).toHaveLength(1);
  });

  it("[PBSE12] mail delivery, a step refused after the host was written: what was written and what was not, the typed credential kept in the form only", async () => {
    const watched = watchChannels();
    const bodies: Bodies = [];
    const h = open({
      path: "/page?tab=per-core",
      mock: recording(bodies, [], {
        method: "PUT",
        path: "admin/core-config/:coreId/:key",
        handle: (call, next) => {
          if (call.params.key === PORT) throw new ApiError(409, "platform-config-rev-moved", "moved", { rev: 9 });
          return next();
        },
      }),
      state: seeded((s) => {
        s.localByCore["core-b"] = { [HOST]: "smtp.old.test" };
        s.coreRows["core-b"] = { [AUTH]: { value: sealed("ccccdddd", "core-b", dest("smtp.old.test")), updatedAt: 1, updatedBy: by } };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Mail delivery of core-b" }));
    const dialog = await screen.findByRole("dialog", { name: "Mail delivery of core-b" });
    fireEvent.change(within(dialog).getByLabelText("SMTP host"), { target: { value: "smtp.new.test" } });
    fireEvent.change(within(dialog).getByLabelText("SMTP port"), { target: { value: "2525" } });
    fireEvent.change(within(dialog).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    fireEvent.change(within(dialog).getByLabelText("SMTP password"), { target: { value: CANARY } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    fireEvent.click(within((await screen.findByTestId("mail-steps")).closest('[role="dialog"]') as HTMLElement).getByRole("button", { name: "Save" }));
    const outcomes = await within(dialog).findByTestId("mail-outcomes");
    const lines = Array.from(outcomes.querySelectorAll("li")).map((li) => li.textContent);
    expect(lines[0]).toMatch(/^Written: the SMTP host: smtp\.new\.test\./);
    expect(lines[1]).toMatch(/^The platform configuration changed since these values were read/);
    expect(lines[2]).toBe("Not written (a step before was refused): the credential (user and password, never shown).");
    expect(lines[3]).toBe("The credential typed was not written: it stays in the form. Save again once the refusal is solved.");
    // The credential is kept where it was typed, and nowhere else.
    expect((within(dialog).getByLabelText("SMTP password") as HTMLInputElement).value).toBe(CANARY);
    expect((within(dialog).getByLabelText("SMTP user") as HTMLInputElement).value).toBe("mailer");
    expect(canaryShownOutsideInputs()).toBe(false);
    expect(stateOf(h).coreRows["core-b"][AUTH]).toBeUndefined();
    // Never sent: the step before it was refused.
    watched(bodies, 0);
    // Closing is offered once the writes are done; the page reads the core again.
    expect((within(dialog).getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("[PBSE13] a stored credential whose removal failed with a change of its destination: said, with what to do", async () => {
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.clearFails = [AUTH];
        s.localByCore["core-a"] = { [HOST]: "smtp.old.test" };
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", dest("smtp.old.test")), updatedAt: 1, updatedBy: by } };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: `Change ${SECURE} on core-a` }));
    const form = await screen.findByRole("form", { name: `Change ${SECURE} on core-a` });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    // TLS is a destination of the credential: its change goes through the same confirmation.
    const confirm = (await screen.findByTestId("clears-secrets")).closest('[role="dialog"]') as HTMLElement;
    fireEvent.click(within(confirm).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(new RegExp(`The stored ${AUTH.replace(/\./g, "\\.")} of core-a could not be removed with it: it stays stored, entered for the former destination, so core-a does not apply it`))).toBeTruthy();
  });

  it("[PBSE14] the fields of a secret are no sign-in for password managers; the address and the body of an SMS endpoint are hidden as the header values are", async () => {
    open({ path: "/page?tab=per-core", state: seeded((s) => (s.localByCore["core-a"] = { [HOST]: "smtp.mock.test" })) });
    fireEvent.click(await screen.findByRole("button", { name: `Set ${AUTH} on core-a` }));
    const smtp = await screen.findByRole("dialog", { name: `Set ${AUTH_NAME} on core-a` });
    notALogin(within(smtp).getByLabelText("SMTP user"));
    notALogin(within(smtp).getByLabelText("SMTP password"));
    notALogin(within(smtp).getByRole("form"));
    // The show switch names the fields it unmasks.
    const controls = within(smtp).getByLabelText("Show what I type").getAttribute("aria-controls") ?? "";
    expect(document.getElementById(controls)?.contains(within(smtp).getByLabelText("SMTP password"))).toBe(true);
    fireEvent.click(within(smtp).getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mail delivery of core-a" }));
    const mail = await screen.findByRole("dialog", { name: "Mail delivery of core-a" });
    for (const label of ["SMTP host", "SMTP port", "SMTP user", "SMTP password"]) notALogin(within(mail).getByLabelText(label));
    cleanup();
    open();
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${SMS_NAME}` });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a header to the single endpoint" }));
    const url = within(dialog).getByLabelText("Address of the single endpoint (https)") as HTMLInputElement;
    const body = within(dialog).getByLabelText(/^Body template of the single endpoint/) as HTMLTextAreaElement;
    for (const el of [url, body, within(dialog).getByLabelText("Name of header 1 of the single endpoint"), within(dialog).getByLabelText("Value of header 1 of the single endpoint")]) notALogin(el);
    expect(url.type).toBe("password");
    expect(body.getAttribute("data-masked")).toBe("true");
    expect(body.className).toContain("[-webkit-text-security:disc]");
    fireEvent.click(within(dialog).getByLabelText("Show what I type"));
    expect(url.type).toBe("text");
    expect(body.getAttribute("data-masked")).toBeNull();
    // The success rule of a check: its type chosen, a boolean needs no value.
    fireEvent.click(within(dialog).getByLabelText("Endpoint single"));
    fireEvent.click(within(dialog).getByLabelText("Endpoint challenge"));
    fireEvent.click(within(dialog).getByLabelText("Endpoint verify"));
    fireEvent.change(within(dialog).getByLabelText("Address of the challenge endpoint (https)"), { target: { value: "https://sms.example.com/c" } });
    fireEvent.change(within(dialog).getByLabelText("Address of the verify endpoint (https)"), { target: { value: "https://sms.example.com/v" } });
    fireEvent.change(within(dialog).getByLabelText(/^Success: JSON path in the answer/), { target: { value: "valid" } });
    fireEvent.change(within(dialog).getByLabelText(/^Success: type of the expected value/), { target: { value: "true" } });
    expect(within(dialog).queryByLabelText("Success: expected value")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    expect((await screen.findByTestId("secret-done")).textContent).toContain(
      fingerprintText(
        mockFingerprint("platform", SMS, {
          challenge: { url: "https://sms.example.com/c", method: "POST" },
          verify: { url: "https://sms.example.com/v", method: "POST", success: { jsonPath: "valid", equals: true } },
        }),
      ),
    );
  });

  it("[PBSE15] per-core tab: the files' value compared with the platform row a core applies (its own row not applied), by fingerprints under the same key", async () => {
    const files = { single: { url: "https://sms.files.test/" } };
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.rows[SMS] = { value: sealed(mockFingerprint("platform", SMS, files)), updatedAt: 1, updatedBy: by };
        // Each core's own row is sealed under the other core's key: not applied, the platform row is.
        s.coreRows["core-a"] = { [SMS]: { value: sealed("aaaa1111", "core-b"), updatedAt: 1, updatedBy: by } };
        s.coreRows["core-b"] = { [SMS]: { value: sealed("bbbb2222", "core-a"), updatedAt: 1, updatedBy: by } };
        s.localByCore["core-a"] = { [SMS]: files };
        s.localByCore["core-b"] = { [SMS]: { single: { url: "https://sms.other.test/" } } };
      }),
    });
    const a = await cell("core-a", SMS);
    expect(within(a).getByText("This core uses the stored value")).toBeTruthy();
    expect(within(a).queryByText(/^Its files hold another one/)).toBeNull();
    const b = await cell("core-b", SMS);
    expect(within(b).getByText(/^Its files hold another one/)).toBeTruthy();
  });
});
