import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { defineMock, type MockCall, type MockMethod, type MockRoute, type ModuleMock } from "../../contract/mock";
import { fingerprintText, secretView, writeFailure } from "./api";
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
const AUTH = "services.email.smtp.auth";
const HOST = "services.email.smtp.host";
/** A value that must never come back: in the page, the mock store, a message. */
const CANARY = "PBSE-canary-7f3a9";

type Bodies = Array<{ method: string; path: string; body: Record<string, unknown> | null; query: string }>;

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

/** The configuration mock recording each write's body, with extra routes. */
function recording(bodies: Bodies, extra: MockRoute[] = [], over?: { method: MockMethod; path: string; handle: (call: MockCall, next: () => unknown) => unknown }): ModuleMock {
  const admin = (configMock.admin ?? []).map((r) => {
    if (r.method !== "PUT" && r.method !== "DELETE") return r;
    return {
      ...r,
      handle: (call: MockCall) => {
        bodies.push({ method: call.method, path: call.path, body: call.body as Record<string, unknown> | null, query: call.query.toString() });
        const next = () => r.handle(call);
        return over != null && over.method === r.method && over.path === r.path ? over.handle(call, next) : next();
      },
    };
  });
  return defineMock({ admin: [...extra, ...admin], seed: configMock.seed });
}

function open(opts: Partial<HarnessOptions> = {}) {
  return renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: CORES, context: CONTEXT, ...opts });
}

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;
const sealed = (fp: string, sealedFor = "platform", dest?: string) => ({ sealed: "v1", fp, sealedFor, ...(dest != null ? { dest } : {}) });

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

describe("[PBSE] secrets in the platform store", () => {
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
    expect(within(row).getByRole("button", { name: `Remove the stored ${SMS}` })).toBeTruthy();
    // Not set: set offered, no removal.
    cleanup();
    open();
    const empty = await platformRow(SMS);
    expect(within(empty).getByTestId("secret-state").textContent).toMatch(/^Not set in the platform store/);
    expect(within(empty).getByRole("button", { name: `Set ${SMS}` })).toBeTruthy();
    expect(within(empty).queryByRole("button", { name: `Remove the stored ${SMS}` })).toBeNull();
  });

  it("[PBSE2] setting a platform secret: password fields never prefilled, sent once (no dry run), nothing kept after; the new fingerprint, the history by fingerprint, no revert", async () => {
    const bodies: Bodies = [];
    const h = open({ mock: recording(bodies) });
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${SMS}` });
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
    expect(screen.queryByRole("dialog", { name: `Set ${SMS}` })).toBeNull();
    // One write, the value in its body, no dry run.
    expect(bodies.filter((b) => b.path === `admin/platform-config/${SMS}`)).toEqual([{ method: "PUT", path: `admin/platform-config/${SMS}`, body: { value: expected, ifRev: 3 }, query: "" }]);
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    // The store holds a fingerprint only, and the row says so.
    expect(JSON.stringify(stateOf(h).rows[SMS])).not.toContain(CANARY);
    await waitFor(async () => expect(within(await platformRow(SMS)).getByTestId("secret-state").textContent).toMatch(/^Set, fingerprint/));
    // Replace: the form starts empty.
    fireEvent.click(await screen.findByRole("button", { name: `Replace ${SMS}` }));
    const again = await screen.findByRole("dialog", { name: `Replace ${SMS}` });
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
  });

  it("[PBSE3] each refusal is said in the dialog, never with the value; the form keeps what was typed until closed", async () => {
    const cases: Array<{ name: string; edit?: (s: ConfigMockState) => void; stepUpFresh?: boolean; text: RegExp }> = [
      { name: "key root", edit: (s) => (s.keyRootSet = false), text: /^Refused by core-a: its files do not set auth\.keyRoot/ },
      { name: "secrets off", edit: (s) => s.secretsOffByCore.push("core-a"), text: /takes no secret from the platform store/ },
      { name: "second factor", stepUpFresh: false, text: /needs a recent second factor/ },
    ];
    for (const c of cases) {
      open({ state: seeded(c.edit), stepUpFresh: () => c.stepUpFresh ?? true });
      fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
      const dialog = await screen.findByRole("dialog", { name: `Set ${SMS}` });
      fireEvent.change(within(dialog).getByLabelText("Address of the single endpoint (https)"), { target: { value: `https://sms.example.com/${CANARY}` } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
      const error = await within(dialog).findByTestId("secret-error");
      expect([c.name, c.text.test(error.textContent ?? "")]).toEqual([c.name, true]);
      expect(canaryShownOutsideInputs()).toBe(false);
      expect((within(dialog).getByLabelText("Address of the single endpoint (https)") as HTMLInputElement).value).toContain(CANARY);
      cleanup();
    }
    // The form's own checks: an http endpoint, a challenge without its check.
    open();
    fireEvent.click(await screen.findByRole("button", { name: `Set ${SMS}` }));
    const dialog = await screen.findByRole("dialog", { name: `Set ${SMS}` });
    fireEvent.change(within(dialog).getByLabelText("Address of the single endpoint (https)"), { target: { value: "http://sms.example.com/" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    expect((await within(dialog).findByTestId("secret-error")).textContent).toBe("The address of the single endpoint must be an https URL.");
  });

  it("[PBSE4] per-core tab: an SMTP credential set on a core is sealed there; its cell shows the fingerprint; the core's refusals and states are said", async () => {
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
    const dialog = await screen.findByRole("dialog", { name: `Set ${AUTH} on core-a` });
    expect(within(dialog).getByText(/only core-a can open it/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    const pass = within(dialog).getByLabelText("SMTP password") as HTMLInputElement;
    expect(pass.type).toBe("password");
    fireEvent.change(pass, { target: { value: CANARY } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    expect((await screen.findByTestId("secret-done")).textContent).toContain(`Fingerprint ${fingerprintText(mockFingerprint("core-a", AUTH, { user: "mailer", pass: CANARY }))}`);
    expect(bodies.filter((b) => b.path === `admin/core-config/core-a/${AUTH}`).map((b) => b.body)).toEqual([{ value: { user: "mailer", pass: CANARY }, ifRev: 3 }]);
    expect(h.calls).toContain(`admin PUT admin/core-config/core-a/${AUTH}`);
    expect(JSON.stringify(stateOf(h).coreRows)).not.toContain(CANARY);
    const a = await cell("core-a", AUTH);
    await waitFor(() => expect(within(a).getByText("This core uses its own stored value")).toBeTruthy());
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    // core-b has no core.secretsKey: its write is refused with what to do.
    fireEvent.click(await screen.findByRole("button", { name: `Set ${AUTH} on core-b` }));
    const b = await screen.findByRole("dialog", { name: `Set ${AUTH} on core-b` });
    fireEvent.change(within(b).getByLabelText("SMTP user"), { target: { value: "mailer" } });
    fireEvent.change(within(b).getByLabelText("SMTP password"), { target: { value: CANARY } });
    fireEvent.click(within(b).getByRole("button", { name: "Set it" }));
    expect((await within(b).findByTestId("secret-error")).textContent).toMatch(/^Refused by core-b: its files do not set core\.secretsKey/);
    expect(canaryShownOutsideInputs()).toBe(false);
  });

  it("[PBSE5] per-core states: a row a core cannot open, a pinned core, a core that takes no secret, a row sealed for another destination; a schema refusal names places only", async () => {
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.secretsKeyByCore["core-b"] = false;
        s.coreRows["core-b"] = { [AUTH]: { value: sealed("aaaabbbb", "core-b", JSON.stringify(["smtp.mock.test", 587])), updatedAt: 1, updatedBy: by } };
        s.pinnedByCore["core-a"] = ["services.email.key"];
        s.localByCore["core-a"] = { "services.email.key": "file-key", [HOST]: "smtp.now.test" };
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", JSON.stringify(["smtp.before.test", 587])), updatedAt: 1, updatedBy: by } };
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
    // Sealed for another destination.
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.localByCore["core-a"] = { [HOST]: "smtp.now.test" };
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", JSON.stringify(["smtp.before.test", 587])), updatedAt: 1, updatedBy: by } };
      }),
    });
    expect(within(await cell("core-a", AUTH)).getByText(/^Not applied: it was entered for another destination/)).toBeTruthy();
    // The schema's refusal: the place, never the value.
    fireEvent.click(await screen.findByRole("button", { name: `Replace ${AUTH} on core-a` }));
    const dialog = await screen.findByRole("dialog", { name: `Replace ${AUTH} on core-a` });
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
        s.coreRows["core-a"] = { [AUTH]: { value: sealed("ccccdddd", "core-a", JSON.stringify(["smtp.old.test", 587])), updatedAt: 1, updatedBy: by } };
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
    const hostBodies = bodies.filter((b) => b.path === `admin/core-config/core-a/${HOST}`).map((b) => b.body);
    expect(hostBodies).toEqual([
      { value: "smtp.new.test", ifRev: 3, validateOnly: true },
      { value: "smtp.new.test", ifRev: 3, validateOnly: true, clearSecrets: true },
      { value: "smtp.new.test", ifRev: 3, clearSecrets: true },
    ]);
  });

  it("[PBSE8] mail delivery: host, port and credential written in order through the core, the credential sent once and dropped; then a test mail", async () => {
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
    const h = open({
      path: "/page?tab=per-core",
      mock: recording(bodies, [sendTest]),
      state: seeded((s) => {
        s.localByCore["core-b"] = { [HOST]: "smtp.old.test" };
        s.coreRows["core-b"] = { [AUTH]: { value: sealed("ccccdddd", "core-b", JSON.stringify(["smtp.old.test", 587])), updatedAt: 1, updatedBy: by } };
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
    const order = bodies.filter((b) => b.path.startsWith("admin/core-config/core-b/")).map((b) => [b.path.slice("admin/core-config/core-b/".length), b.body?.clearSecrets === true]);
    expect(order).toEqual([
      [HOST, true],
      ["services.email.smtp.port", true],
      ["services.email.smtp.secure", false],
      [AUTH, false],
    ]);
    expect(h.calls.filter((c) => c.startsWith("admin PUT admin/core-config/core-b/")).every((c) => c.endsWith("@core-b"))).toBe(true);
    expect((within(dialog).getByLabelText("SMTP password") as HTMLInputElement).value).toBe("");
    expect(document.body.innerHTML.includes(CANARY)).toBe(false);
    // The test mail, through that core.
    fireEvent.change(within(dialog).getByLabelText("Send to"), { target: { value: "owner@example.com" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send a test mail" }));
    expect(await within(dialog).findByText("A test mail was sent to owner@example.com through core-b: check that it arrived.")).toBeTruthy();
    expect(sent).toEqual([{ core: "core-b", body: { type: "welcome-email", lang: "en", recipient: "owner@example.com" } }]);
  });

  it("[PBSE9] refusals mapped from the core's answers; a 409 of another id still reads as a revision that moved", () => {
    expect(writeFailure(new ApiError(409, "platform-config-key-root-unset", "m", { key: SMS }))).toEqual({ kind: "key-root-unset", message: "m" });
    expect(writeFailure(new ApiError(409, "core-secrets-key-missing", "m", { key: AUTH }))).toEqual({ kind: "secrets-key-missing", message: "m" });
    expect(writeFailure(new ApiError(403, "platform-config-secrets-off", "m", { key: AUTH }))).toEqual({ kind: "secrets-off", message: "m" });
    expect(writeFailure(new ApiError(409, "platform-config-secret-bound", "m", { key: HOST, secrets: [AUTH, 3] }))).toEqual({ kind: "secret-bound", key: HOST, secrets: [AUTH], message: "m" });
    expect(writeFailure(new ApiError(400, "invalid-parameters-format", "m", { key: AUTH, secret: true, paths: ["#/user", "#/pass", "#"] }))).toEqual({
      kind: "secret-invalid",
      paths: ["user", "pass"],
      message: "m",
    });
    expect(writeFailure(new ApiError(409, "platform-config-rev-moved", "m", { rev: 4 }))).toEqual({ kind: "stale" });
    expect(writeFailure(new ApiError(403, "forbidden", "m", { stepUp: true }))).toEqual({ kind: "step-up" });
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

  it("[PBSE10] the forms' values: the SMTP pair, one password, the SMS endpoints (https, a challenge with its check, header names, no line break)", () => {
    expect(secretValue({ form: "smtpAuth", user: " mailer ", pass: "p" })).toEqual({ value: { user: "mailer", pass: "p" } });
    expect(secretValue({ form: "smtpAuth", user: "mailer", pass: "" })).toEqual({ error: "secret.invalid.smtpAuth" });
    expect(secretValue({ form: "password", value: "" })).toEqual({ error: "secret.invalid.empty" });
    const sms = (edit: (d: Extract<SecretDraft, { form: "smsEndpoints" }>) => void) => {
      const d = emptyDraft("smsEndpoints") as Extract<SecretDraft, { form: "smsEndpoints" }>;
      edit(d);
      return secretValue(d);
    };
    expect(sms((d) => (d.endpoints.single.url = "http://x.test/"))).toEqual({ error: "secret.invalid.endpointUrl", params: { endpoint: "single" } });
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
    expect(
      sms((d) => {
        d.endpoints.single.use = false;
        d.endpoints.challenge = { ...d.endpoints.challenge, use: true, url: "https://x.test/c", body: '{"to":"{{phone}}"}', headers: [{ name: "X-Key", value: "k" }, { name: "", value: "" }] };
        d.endpoints.verify = { ...d.endpoints.verify, use: true, url: "https://x.test/v", method: "GET", successPath: "status", successEquals: "approved" };
      }),
    ).toEqual({
      value: {
        challenge: { url: "https://x.test/c", method: "POST", body: '{"to":"{{phone}}"}', headers: { "X-Key": "k" } },
        verify: { url: "https://x.test/v", method: "GET", success: { jsonPath: "status", equals: "approved" } },
      },
    });
  });
});
