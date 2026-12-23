import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import type { MockCall, MockRoute, ModuleMock } from "../../contract/mock";
import { writeFailure } from "./api";
import ConfigPage from "./ConfigPage";
import configMock, { type ConfigMockState } from "./mock";
import { jsonSecretProblem, secretValue } from "./secrets";
import { renderModulePage } from "./testHarness";

const CORE_A: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
const OWNER = ["config:read", "config:write", "config:security", "oauthClients:write", "cores:read"];
const KEY = "oauth.extensionOptions";
const KEY_NAME = "Options of the OAuth extension";
const PUT = `admin PUT admin/platform-config/${KEY}`;
/** Typed in the tests: never kept by the page nor by the mock store. */
const CANARY = "PBXO-canary-3c9e";

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

/** The config mock with the platform PUT wrapped (a refusal of the core). */
function wrappedPut(wrap: (call: MockCall, next: () => unknown) => unknown): ModuleMock {
  return {
    ...configMock,
    admin: (configMock.admin ?? []).map((r): MockRoute => (r.method === "PUT" && r.path === "admin/platform-config/:key" ? { ...r, handle: (call: MockCall) => wrap(call, () => r.handle(call)) } : r)),
  };
}

function open(mock: ModuleMock = configMock, state?: Record<string, unknown>) {
  return renderModulePage(<ConfigPage />, { mock, permissions: OWNER, cores: [CORE_A], path: "/page?section=oauth-secrets", ...(state != null ? { state } : {}) });
}

/** The row's button names the key; the dialog it opens names it in words, the key under its title. */
async function openDialog(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Set ${KEY}` }));
  const dialog = await screen.findByRole("dialog", { name: `Set ${KEY_NAME}` });
  expect(within(dialog).getByTestId("secret-key").textContent).toBe(KEY);
  return dialog;
}

afterEach(() => {
  vi.restoreAllMocks();
});

const field = (dialog: HTMLElement) => within(dialog).getByLabelText("Options of the OAuth extension (JSON)") as HTMLTextAreaElement;

function typeAndSave(dialog: HTMLElement, text: string, save = "Set it") {
  fireEvent.change(field(dialog), { target: { value: text } });
  fireEvent.click(within(dialog).getByRole("button", { name: save }));
}

describe("[PBXO] options of the OAuth extension", () => {
  it("[PBXO1] a JSON editor (masked, never prefilled): checked before any call, the core's refusal shown, sent once after a second factor, the restart said, the value dropped on close", async () => {
    const h = open(
      wrappedPut((call, next) => {
        // The core's refusal of a value its own check refuses: the rule only, never the value.
        const value = (call.body as { value?: Record<string, unknown> }).value;
        if (value != null && "refusedByCore" in value) {
          throw new ApiError(400, "invalid-parameters-format", `The value of "${KEY}" does not match its schema (a secret: the value is not quoted).`, { key: KEY, secret: true, paths: ["#"] });
        }
        return next();
      }),
    );
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    let dialog = await openDialog();
    const text = field(dialog);
    expect(text.value).toBe("");
    expect(text.getAttribute("data-masked")).toBe("true");
    // The masking itself (a text area has no password type).
    expect(text.className).toContain("[-webkit-text-security:disc]");
    expect(within(dialog).getByText(/given to the OAuth extension at the start of each core's workers/)).toBeTruthy();
    expect(within(dialog).getByText("A change needs a recent second factor.")).toBeTruthy();
    expect(within(dialog).getByTestId("secret-applies").textContent).toMatch(/restart/i);
    // Refused in the dialog before any call.
    typeAndSave(dialog, "{ not json");
    expect((await within(dialog).findByTestId("secret-error")).textContent).toBe("This is not valid JSON.");
    typeAndSave(dialog, `["${CANARY}"]`);
    expect(within(dialog).getByTestId("secret-error").textContent).toBe("The options are a JSON object ({ ... }).");
    typeAndSave(dialog, `{"vendor":{"a:b":"${CANARY}"}}`);
    expect(within(dialog).getByTestId("secret-error").textContent).toBe('A member name may not hold ":" (the configuration\'s path separator).');
    expect(h.calls.filter((c) => c === PUT)).toHaveLength(0);
    // The core's refusal: its message.
    typeAndSave(dialog, `{"refusedByCore":"${CANARY}"}`);
    await waitFor(() => expect(within(dialog).getByTestId("secret-error").textContent).toContain(`The value of "${KEY}" does not match its schema`));
    // Said without the value (the text area still holds it, masked).
    expect(within(dialog).getByTestId("secret-error").textContent).not.toContain(CANARY);
    expect([...document.querySelectorAll('[role="status"], [role="alert"]')].map((n) => n.textContent).join(" ")).not.toContain(CANARY);
    // Cancelled: what was typed goes with the dialog.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: `Set ${KEY_NAME}` })).toBeNull());
    dialog = await openDialog();
    expect(field(dialog).value).toBe("");
    // Accepted: a second factor first, one write sent once, a fingerprint back, applied after a restart.
    const before = h.calls.filter((c) => c === PUT).length;
    typeAndSave(dialog, `{"vendor":{"region":"eu","token":"${CANARY}"},"limits":[1,2]}`);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: `Set ${KEY_NAME}` })).toBeNull());
    expect(h.calls.filter((c) => c === PUT)).toHaveLength(before + 1);
    expect(h.onceCalls.filter((c) => c === PUT)).toHaveLength(before + 1);
    expect(h.calls.lastIndexOf("stepUp")).toBeLessThan(h.calls.lastIndexOf(PUT));
    const done = await screen.findByTestId("secret-done");
    expect(done.textContent).toMatch(new RegExp(`^${KEY.replace(".", "\\.")} is set\\. Fingerprint [0-9a-f]{4} [0-9a-f]{4}`));
    expect(done.textContent).toMatch(/restart/i);
    await waitFor(() => expect(document.body.textContent).toContain("Set, fingerprint"));
    // Kept nowhere: not in the page (inputs included), not in the mock store.
    expect(document.body.innerHTML).not.toContain(CANARY);
    expect([...document.querySelectorAll("textarea, input")].map((i) => (i as HTMLInputElement).value)).not.toContain(CANARY);
    expect(JSON.stringify(h.state)).not.toContain(CANARY);
    // Not logged, not in the browser's storage.
    expect(spies.map((s) => JSON.stringify(s.mock.calls.map((c) => c.map(String)))).join(" ")).not.toContain(CANARY);
    for (const st of [localStorage, sessionStorage]) {
      for (let i = 0; i < st.length; i++) expect(`${st.key(i)}=${st.getItem(st.key(i) ?? "")}`).not.toContain(CANARY);
    }
  });

  it("[PBXO2] the checks of the value: an object, no member named __proto__ / constructor / prototype nor holding \":\", 8 levels, 16 KiB", () => {
    expect(jsonSecretProblem({ a: { b: [1, { c: true }] } })).toBeNull();
    expect(jsonSecretProblem([])).toBe("secret.invalid.jsonObject");
    expect(jsonSecretProblem("x")).toBe("secret.invalid.jsonObject");
    expect(jsonSecretProblem(JSON.parse('{"__proto__":{"x":1}}'))).toBe("secret.invalid.jsonForbidden");
    expect(jsonSecretProblem({ a: { constructor: 1 } })).toBe("secret.invalid.jsonForbidden");
    expect(jsonSecretProblem({ "a:b": 1 })).toBe("secret.invalid.jsonColon");
    expect(jsonSecretProblem({ "a.b": 1 })).toBeNull();
    let deep: unknown = { leaf: 1 };
    for (let i = 0; i < 8; i++) deep = { n: deep };
    expect(jsonSecretProblem(deep)).toBe("secret.invalid.jsonDepth");
    expect(jsonSecretProblem({ big: "v".repeat(17000) })).toBe("secret.invalid.jsonSize");
    // A number JSON cannot carry (it would be sent as null).
    expect(jsonSecretProblem(JSON.parse('{"a":[1e999]}'))).toBe("secret.invalid.jsonNumber");
    expect(jsonSecretProblem({ a: 1.5e300 })).toBeNull();
    expect(secretValue({ form: "json", text: "" })).toEqual({ error: "secret.invalid.empty" });
    expect(secretValue({ form: "json", text: '{"a":1}' })).toEqual({ value: { a: 1 } });
  });
});

describe("[PBKR] a platform secret during a declared change of the key root", () => {
  it("[PBKR1] refused with the core's reason; the owner may confirm, then it is sent again with force and the warning said", async () => {
    const h = open(
      configMock,
      seeded((s) => {
        s.keyRootChangeDeclared = true;
      }),
    );
    const dialog = await openDialog();
    typeAndSave(dialog, `{"vendor":"${CANARY}"}`);
    let confirmBox = await screen.findByRole("dialog", { name: `Write ${KEY} during the change of the key root?` });
    expect(within(confirmBox).getByTestId("key-root-change").textContent).toContain("A change of the key root is declared");
    // Not forced: the refusal stays in the dialog, nothing written.
    fireEvent.click(within(confirmBox).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(within(dialog).getByTestId("secret-error").textContent).toMatch(/^Refused: A change of the key root is declared/));
    expect((h.state as unknown as ConfigMockState).rows[KEY]).toBeUndefined();
    // Forced, confirmed: sent again with force, once each.
    fireEvent.click(within(dialog).getByRole("button", { name: "Set it" }));
    confirmBox = await screen.findByRole("dialog", { name: `Write ${KEY} during the change of the key root?` });
    // The same gate as a forced act on the signing keys: the key typed; the confirmation says where to see the cores
    // still under the other root, what to do after, and that it cannot be undone.
    const text = within(confirmBox).getByTestId("key-root-change").textContent ?? "";
    expect(text).toContain("node bin/keys.js change-root status lists them");
    expect(text).toContain("Next step: once the change of the key root is finished, check this secret's fingerprint on every core");
    expect(text).toMatch(/This cannot be undone\.$/);
    const anyway = within(confirmBox).getByRole("button", { name: "Write it anyway" }) as HTMLButtonElement;
    expect(anyway.disabled).toBe(true);
    fireEvent.change(within(confirmBox).getByLabelText(`Type ${KEY} to confirm`), { target: { value: KEY } });
    expect(anyway.disabled).toBe(false);
    fireEvent.click(anyway);
    const done = await screen.findByTestId("secret-done");
    expect(done.textContent).toContain("written during a declared change of the key root (forced)");
    expect(h.onceCalls.filter((c) => c === PUT)).toHaveLength(3);
    expect((h.state as unknown as ConfigMockState).rows[KEY]).toBeDefined();
    expect(JSON.stringify(h.state)).not.toContain(CANARY);
  });

  it("[PBKR5] an administrator who is not the owner is never offered to write it anyway: the refusal stays, nothing forced", async () => {
    const state = seeded((s) => {
      s.keyRootChangeDeclared = true;
      // A secret this administrator may write (the platform secrets are the owner's: lifted here, in the store and in
      // the list the core answers, to reach the guard of the page itself).
      s.keys[KEY] = { ...s.keys[KEY], ownerOnly: false };
    });
    const mock: ModuleMock = {
      ...configMock,
      admin: (configMock.admin ?? []).map(
        (r): MockRoute =>
          r.method === "GET" && r.path === "admin/platform-config"
            ? {
                ...r,
                handle: (call: MockCall) => {
                  const body = r.handle(call) as { entries: Array<Record<string, unknown>> };
                  return { ...body, entries: body.entries.map((e) => (e.key === KEY ? { ...e, ownerOnly: false } : e)) };
                },
              }
            : r,
      ),
    };
    const h = renderModulePage(<ConfigPage />, { mock, permissions: ["config:read", "config:write", "oauthClients:write", "cores:read"], cores: [CORE_A], path: "/page?section=oauth-secrets", state });
    const dialog = await openDialog();
    typeAndSave(dialog, `{"vendor":"${CANARY}"}`);
    await waitFor(() => expect(within(dialog).getByTestId("secret-error").textContent).toMatch(/^Refused: A change of the key root is declared/));
    expect(screen.queryByRole("dialog", { name: `Write ${KEY} during the change of the key root?` })).toBeNull();
    expect(h.onceCalls.filter((c) => c === PUT)).toHaveLength(1);
    expect((h.state as unknown as ConfigMockState).rows[KEY]).toBeUndefined();
  });

  it("[PBKR3] the refusal is parsed by its id, with the key", () => {
    expect(writeFailure(new ApiError(409, "platform-config-key-root-change-declared", "declared", { key: "services.email.key" }))).toEqual({ kind: "key-root-change", key: "services.email.key", message: "declared" });
    expect(writeFailure(new ApiError(409, "oauth-signing-keys-use-acts", "acts", { key: "oauth.signingKeys", acts: ["/a", 2] }))).toEqual({ kind: "use-acts", key: "oauth.signingKeys", acts: ["/a"], message: "acts" });
  });
});
