import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import type { MockCall, MockRoute, ModuleMock } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { type ConfigMockState } from "./mock";
import { cannotRunProblems, parseSsoView, providerBody, providerRefusal, settingProblem } from "./sso";
import { renderModulePage, type HarnessOptions } from "./testHarness";

const CORE_A: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
const CORE_B: CoreRef = { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true };
const OWNER = ["config:read", "config:write", "config:security", "coreConfig:write", "coreConfig:security", "cores:read", "cores:write"];
const OPERATOR = ["config:read", "config:write", "coreConfig:write", "cores:read", "cores:write"];
const CONTEXT = { capabilities: ["config", "coreConfig"] };
const PAGE = "/page?tab=per-core";
/** A client secret typed in the tests: it must never be kept by the page nor by the mock store. */
const SECRET = "canary-client-secret-7f3a";
const SECRET_2 = "canary-client-secret-91bd";

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

function open(opts: Partial<HarnessOptions> = {}) {
  return renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: [CORE_A], context: CONTEXT, path: PAGE, ...opts });
}

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

async function section(): Promise<HTMLElement> {
  const s = await screen.findByRole("region", { name: "Third-party sign-in of core-a" });
  await waitFor(() => expect(within(s).queryByText("Loading...")).toBeNull());
  return s;
}

/** The section as drawn now (drawn again once the core's list is read again after a write). */
const cur = () => screen.getByRole("region", { name: "Third-party sign-in of core-a" });
const providerRow = (id: string) => document.querySelector(`[data-provider="${id}"]`) as HTMLElement;

/** Add a provider through its dialog (the client secret typed in its password field). */
async function addProvider(s: HTMLElement, p: { id: string; issuer: string; clientId: string; secret: string; label?: string }) {
  fireEvent.click(within(s).getByRole("button", { name: "Add a sign-in provider on core-a" }));
  const dialog = await screen.findByRole("dialog", { name: "Add a sign-in provider on core-a" });
  fireEvent.change(within(dialog).getByLabelText(/^Id/), { target: { value: p.id } });
  if (p.label != null) fireEvent.change(within(dialog).getByLabelText(/^Label/), { target: { value: p.label } });
  fireEvent.change(within(dialog).getByLabelText(/^Issuer/), { target: { value: p.issuer } });
  fireEvent.change(within(dialog).getByLabelText("Client id"), { target: { value: p.clientId } });
  fireEvent.change(within(dialog).getByLabelText("Client secret"), { target: { value: p.secret } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add it" }));
  return dialog;
}

/** The config mock with one route's answer wrapped (another administrator's write, an answer held back). */
function wrapped(method: MockRoute["method"], path: string, wrap: (call: MockCall, handle: () => unknown) => unknown): ModuleMock {
  return {
    ...configMock,
    admin: (configMock.admin ?? []).map((r) => (r.method === method && r.path === path ? { ...r, handle: (call: MockCall) => wrap(call, () => r.handle(call)) } : r)),
  };
}

const PROVIDER_PUT = "admin PUT admin/sso/core-a/providers/acme";

/** No secret typed anywhere left: the page (its fields included), the mock store. */
function noSecretLeft(h: { state: Record<string, unknown> }, ...secrets: string[]) {
  const inputs = [...document.querySelectorAll("input")].map((i) => i.value);
  for (const s of secrets) {
    expect(document.body.innerHTML).not.toContain(s);
    expect(inputs).not.toContain(s);
    expect(JSON.stringify(h.state)).not.toContain(s);
  }
}

describe("[PBSN] third-party sign-in of a core", () => {
  it("[PBSN1] the per-core tab shows the sign-in of the core in its own section, not in the table: settings, their source, no provider", async () => {
    open();
    const s = await section();
    expect(document.querySelector('tr[data-key="sso.enabled"]')).toBeNull();
    expect(document.querySelector('tr[data-key="sso.providers"]')).toBeNull();
    const enabled = s.querySelector('[data-setting="sso.enabled"]') as HTMLElement;
    expect(within(enabled).getByText(/Off/)).toBeTruthy();
    expect(within(enabled).getByText("(Its files)")).toBeTruthy();
    expect(within(s.querySelector('[data-setting="sso.callbackBaseURL"]') as HTMLElement).getByText(/derived from the API address/)).toBeTruthy();
    expect(within(s).getByText("No provider: sign-in with a provider is not offered.")).toBeTruthy();
    expect(within(s).getByRole("button", { name: "Add a sign-in provider on core-a" })).toBeTruthy();
  });

  it("[PBSN2] a provider is added: the client secret in a password field, a second factor first, sent once; the fingerprint and the callback URL shown, the secret kept nowhere", async () => {
    const h = open();
    const s = await section();
    const dialog = await addProvider(s, { id: "acme", label: "Acme login", issuer: "https://login.acme.example", clientId: "portal-client", secret: SECRET });
    expect((within(dialog).getByLabelText("Client secret") as HTMLInputElement).type).toBe("password");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a sign-in provider on core-a" })).toBeNull());
    // The second factor before the write, which is sent once (never repeated after a step-up).
    expect(h.calls.indexOf("stepUp")).toBeGreaterThanOrEqual(0);
    expect(h.calls.indexOf("stepUp")).toBeLessThan(h.calls.indexOf(PROVIDER_PUT));
    expect(h.calls.filter((c) => c === PROVIDER_PUT)).toHaveLength(1);
    expect(h.onceCalls).toEqual([PROVIDER_PUT]);
    const done = await screen.findByTestId("sso-done");
    expect(done.textContent).toMatch(/The provider acme is stored on core-a\. Client secret fingerprint [0-9a-f]{4} [0-9a-f]{4}/);
    await waitFor(() => expect(providerRow("acme")).not.toBeNull());
    const row = providerRow("acme");
    expect(within(row).getByText("Acme login")).toBeTruthy();
    expect(within(row).getByText("https://login.acme.example")).toBeTruthy();
    expect(within(row).getByTestId("callback-url").textContent).toBe("https://core-a.mock.test/auth/sso/acme/callback");
    expect(within(row).getByTestId("fingerprint")).toBeTruthy();
    // Applied at the next start of the workers.
    await waitFor(() => expect(within(cur()).getByTestId("sso-restart")).toBeTruthy());
    noSecretLeft(h, SECRET);
    // The store keeps a fingerprint, never the value.
    const sealed = stateOf(h).coreRows["core-a"]["sso.providers"].value as { providers: Record<string, { secretFp: string }> };
    expect(Object.keys(sealed.providers)).toEqual(["acme"]);
  });

  it("[PBSN3] an edit that keeps the issuer may keep the stored client secret; another issuer needs its own, checked before anything is sent", async () => {
    const h = open();
    const s = await section();
    await addProvider(s, { id: "acme", issuer: "https://login.acme.example", clientId: "portal-client", secret: SECRET });
    await waitFor(() => expect(providerRow("acme")).not.toBeNull());
    const fpBefore = within(providerRow("acme")).getByTestId("fingerprint").textContent;
    // The label only: the client secret stays empty and is kept.
    fireEvent.click(within(cur()).getByRole("button", { name: "Change the provider acme on core-a" }));
    let dialog = await screen.findByRole("dialog", { name: "Change the provider acme on core-a" });
    expect((within(dialog).getByLabelText("Client secret") as HTMLInputElement).value).toBe("");
    expect((within(dialog).getByLabelText(/^Issuer/) as HTMLInputElement).value).toBe("https://login.acme.example");
    expect(within(dialog).getByText(/Leave it empty to keep the stored client secret/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/^Label/), { target: { value: "Acme" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save the change" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change the provider acme on core-a" })).toBeNull());
    await waitFor(() => expect(within(providerRow("acme")).getByText("Acme")).toBeTruthy());
    expect(within(providerRow("acme")).getByTestId("fingerprint").textContent).toBe(fpBefore);
    // Another issuer without a secret: refused in the dialog, nothing sent.
    const puts = h.calls.filter((c) => c.startsWith("admin PUT admin/sso/")).length;
    fireEvent.click(within(cur()).getByRole("button", { name: "Change the provider acme on core-a" }));
    dialog = await screen.findByRole("dialog", { name: "Change the provider acme on core-a" });
    fireEvent.change(within(dialog).getByLabelText(/^Issuer/), { target: { value: "https://other.example" } });
    expect(within(dialog).getByText(/The issuer changed: type the client secret for this issuer/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save the change" }));
    expect((await within(dialog).findByTestId("provider-error")).textContent).toMatch(/type the client secret for this issuer/);
    expect(h.calls.filter((c) => c.startsWith("admin PUT admin/sso/")).length).toBe(puts);
    // With a new secret it goes, and the fingerprint changes.
    fireEvent.change(within(dialog).getByLabelText("Client secret"), { target: { value: SECRET_2 } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save the change" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change the provider acme on core-a" })).toBeNull());
    await waitFor(() => expect(within(providerRow("acme")).getByTestId("fingerprint").textContent).not.toBe(fpBefore));
    noSecretLeft(h, SECRET, SECRET_2);
    // The core's own refusal (a write without the secret for a new issuer), as the page says it.
    const refused = await h.call("admin", "admin/sso/core-a/providers/acme", { method: "PUT", body: JSON.stringify({ issuer: "https://third.example", clientId: "x" }) }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ status: 409, id: "sso-provider-secret-bound" });
    expect(providerRefusal(refused)).toEqual({ key: "sso.error.secretBound" });
  });

  it("[PBSN4] a cancelled dialog drops what was typed: reopened, its fields are empty, and nothing was sent", async () => {
    const h = open();
    const s = await section();
    fireEvent.click(within(s).getByRole("button", { name: "Add a sign-in provider on core-a" }));
    let dialog = await screen.findByRole("dialog", { name: "Add a sign-in provider on core-a" });
    fireEvent.change(within(dialog).getByLabelText("Client secret"), { target: { value: SECRET } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Show what I type" }));
    expect((within(dialog).getByLabelText("Client secret") as HTMLInputElement).type).toBe("text");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a sign-in provider on core-a" })).toBeNull());
    noSecretLeft(h, SECRET);
    fireEvent.click(within(s).getByRole("button", { name: "Add a sign-in provider on core-a" }));
    dialog = await screen.findByRole("dialog", { name: "Add a sign-in provider on core-a" });
    expect((within(dialog).getByLabelText("Client secret") as HTMLInputElement).value).toBe("");
    expect((within(dialog).getByLabelText("Client secret") as HTMLInputElement).type).toBe("password");
    expect(h.calls.some((c) => c.startsWith("admin PUT admin/sso/"))).toBe(false);
  });

  it("[PBSN5] a provider is removed after a confirmation; the last one removes the row", async () => {
    const h = open();
    const s = await section();
    await addProvider(s, { id: "acme", issuer: "https://login.acme.example", clientId: "c", secret: SECRET });
    await waitFor(() => expect(providerRow("acme")).not.toBeNull());
    fireEvent.click(within(cur()).getByRole("button", { name: "Remove the provider acme on core-a" }));
    const confirm = await screen.findByRole("dialog", { name: "Remove the provider acme on core-a?" });
    expect(within(confirm).getByText(/It is the last stored provider: the row is removed/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(within(cur()).getByText("No provider: sign-in with a provider is not offered.")).toBeTruthy());
    expect(h.calls).toContain("admin DELETE admin/sso/core-a/providers/acme");
    expect(stateOf(h).coreRows["core-a"]["sso.providers"]).toBeUndefined();
  });

  it("[PBSN6] the settings are written in order (the pages, then turned on), each its own row, and apply at the next start of the workers", async () => {
    const h = open();
    const s = await section();
    fireEvent.click(within(s).getByRole("button", { name: "Change the sign-in settings of core-a" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign-in settings of core-a" });
    fireEvent.change(within(dialog).getByLabelText(/Sign-in landing page/), { target: { value: "https://auth.example/#x" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByTestId("sso-settings-error")).textContent).toMatch(/holds no "#/);
    fireEvent.change(within(dialog).getByLabelText(/Sign-in landing page/), { target: { value: "https://auth.example/sso" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Third-party sign-in on" }));
    const sent = h.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const outcomes = await within(dialog).findByTestId("sso-settings-outcomes");
    expect(within(outcomes).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Written: the landing page: https://auth.example/sso.", "Written: third-party sign-in: on."]);
    const writes = h.calls.slice(sent).filter((c) => c.startsWith("admin PUT admin/core-config/core-a/sso."));
    expect(writes).toEqual(["admin PUT admin/core-config/core-a/sso.landingPageURL", "admin PUT admin/core-config/core-a/sso.enabled"]);
    expect(stateOf(h).coreRows["core-a"]["sso.enabled"].value).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(await within(await section()).findByTestId("sso-restart")).toBeTruthy();
    // A row of a setting is removed from its line.
    fireEvent.click(within(await section()).getByRole("button", { name: "Remove the stored value of sso.enabled on core-a" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of sso.enabled on core-a?" })).getByRole("button", { name: "Remove this core's stored value" }));
    await waitFor(() => expect(stateOf(h).coreRows["core-a"]["sso.enabled"]).toBeUndefined());
  });

  it("[PBSN7] the core's warnings of a write are shown: the stored providers replace those of its files, which are listed apart", async () => {
    open({
      state: seeded((s) => {
        s.localByCore["core-a"] = { "sso.providers": { corp: { issuer: "https://idp.corp.example", clientId: "files-client", clientSecret: "files-secret-canary" } } };
      }),
    });
    const s = await section();
    const files = s.querySelector('[data-provider-files="corp"]') as HTMLElement;
    expect(within(files).getByText("From the files of the core")).toBeTruthy();
    expect(within(files).getByText("https://idp.corp.example")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("files-secret-canary");
    await addProvider(s, { id: "acme", issuer: "https://login.acme.example", clientId: "c", secret: SECRET });
    const warning = await screen.findByTestId("sso-warning");
    expect(warning.textContent).toMatch(/corp \(from the files\) will no longer be offered; add them here to keep them/);
  });

  it("[PBSN8] hidden with the reason where sign-in cannot run: a platform of several cores, or the core's own check (no state key in its files)", async () => {
    open({ cores: [CORE_A, CORE_B] });
    const multi = await screen.findByRole("region", { name: "Third-party sign-in" });
    expect(within(multi).getByText(/runs on a platform of one core only in this release: this platform has 2 cores/)).toBeTruthy();
    expect(within(multi).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("region", { name: "Third-party sign-in of core-a" })).toBeNull();
  });

  it("[PBSN9] the core's check of turning it on names a reason of its files: the section says why and offers nothing", async () => {
    open({
      state: seeded((s) => {
        s.localByCore["core-a"] = { "sso.stateKey": null };
      }),
    });
    const s = await screen.findByRole("region", { name: "Third-party sign-in of core-a" });
    const reasons = await within(s).findByTestId("sso-cannot-run");
    expect(reasons.textContent).toMatch(/sso\.stateKey is missing or unset on this core/);
    expect(within(s).queryByRole("button")).toBeNull();
  });

  it("[PBSN10] without coreConfig:security the providers are read, not changed; a row that does not open on the core is never changed partly", async () => {
    open({ permissions: OPERATOR });
    const s = await section();
    // The settings and the providers: each says what it needs.
    expect(within(s).getAllByText("Needs coreConfig:security on core-a")).toHaveLength(2);
    expect(within(s).queryByRole("button", { name: /Change the sign-in settings/ })).toBeNull();
    expect(within(s).queryByRole("button", { name: /Add a sign-in provider/ })).toBeNull();
  });

  it("[PBSN11] a stored row the core cannot open: said, no edit offered", async () => {
    open({
      state: seeded((s) => {
        s.coreRows["core-a"] = {
          "sso.providers": {
            value: { sealed: "v1", fp: "0a0b0c0d", sealedFor: "core-z", providers: {} },
            updatedAt: 1,
            updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" },
          },
        };
      }),
    });
    const s = await section();
    expect(within(s).getByText(/The stored providers of core-a do not open there: core.secretsKey is not set/)).toBeTruthy();
    expect(within(s).queryByRole("button", { name: /Add a sign-in provider/ })).toBeNull();
  });

  it("[PBSN12] the helpers: the view parsed without a client secret, the dialog's checks, the reasons that keep sign-in off", () => {
    const view = parseSsoView({
      stored: [{ id: "a", issuer: "https://i", clientId: "c", label: null, clientSecret: { set: true, fingerprint: "01234567" } }, { bad: true }],
      effective: [{ id: "a", issuer: "https://i", clientId: "c", source: "core-db" }],
      enabled: true,
      callbackUrls: { a: "https://x/auth/sso/a/callback" },
      restartPending: true,
      rev: 7,
      warnings: ["w", 3],
    });
    expect(view.stored).toEqual([{ id: "a", issuer: "https://i", clientId: "c", label: null, clientSecret: { set: true, fingerprint: "01234567" } }]);
    expect(view).toMatchObject({ enabled: true, restartPending: true, rev: 7, warnings: ["w"] });
    expect(parseSsoView({ stored: null, storedNotOpened: { reason: "secret-key", detail: "d" } }).storedNotOpened).toEqual({ reason: "secret-key", detail: "d" });
    const draft = { id: "acme", label: "", issuer: "https://login.acme.example", clientId: "c", clientSecret: "" };
    expect(providerBody(draft, null)).toEqual({ error: "sso.invalid.secret" });
    expect(providerBody({ ...draft, id: "Acme-" }, null)).toEqual({ error: "sso.invalid.id" });
    expect(providerBody({ ...draft, issuer: "https://u:p@login.acme.example" }, null)).toEqual({ error: "sso.invalid.issuer" });
    const existing = { id: "acme", issuer: "https://login.acme.example", clientId: "c", label: null };
    expect(providerBody(draft, existing)).toEqual({ body: { issuer: "https://login.acme.example", clientId: "c" } });
    expect(providerBody({ ...draft, issuer: "https://other.example" }, existing)).toEqual({ error: "sso.invalid.secretIssuer" });
    expect(providerBody({ ...draft, clientSecret: "s", label: "L" }, null)).toEqual({ body: { issuer: "https://login.acme.example", clientId: "c", label: "L", clientSecret: "s" } });
    expect(settingProblem("sso.landingPageURL", "https://a/#b")).toBe("sso.invalid.fragment");
    expect(settingProblem("sso.callbackBaseURL", "http://a")).toBe("sso.invalid.url");
    expect(settingProblem("sso.callbackBaseURL", "")).toBeNull();
    expect(cannotRunProblems(["x ('dns.active: true') y", "sso.landingPageURL is missing", "sso.stateKey is missing"])).toEqual(["x ('dns.active: true') y", "sso.stateKey is missing"]);
    expect(providerRefusal(new ApiError(409, "platform-config-secret-unreadable", "m", { reason: "secret-damaged" }))).toEqual({ key: "sso.error.unreadable" });
    expect(providerRefusal(new ApiError(409, "platform-config-rev-moved", "m"))).toBeNull();
  });

  it("[PBSN13] a second factor expired before the write: the provider is sent once, not again after a step-up; the refusal says so, without the secret; tried again, it goes", async () => {
    let fresh = true;
    let stepUps = 0;
    // The first confirmation is already stale when the write reaches the core; the next one is recent.
    const h = open({ stepUpFresh: () => fresh, onStepUp: () => ((stepUps += 1), (fresh = stepUps > 1)) });
    const s = await section();
    fresh = false;
    const dialog = await addProvider(s, { id: "acme", issuer: "https://login.acme.example", clientId: "c", secret: SECRET });
    const error = await within(dialog).findByTestId("provider-error");
    expect(error.textContent).toBe("The sign-in confirmation expired before the write: nothing was stored on core-a; confirm your sign-in, then try again.");
    expect(h.calls.filter((c) => c === "stepUp")).toHaveLength(1);
    expect(h.calls.filter((c) => c === PROVIDER_PUT)).toHaveLength(1);
    expect(h.onceCalls).toEqual([PROVIDER_PUT]);
    // The dialog keeps what was typed to try again; no text of the page repeats it (the refusal, the notices).
    expect((within(dialog).getByLabelText("Client secret") as HTMLInputElement).value).toBe(SECRET);
    expect(error.textContent).not.toContain(SECRET);
    expect(document.body.textContent).not.toContain(SECRET);
    expect(screen.queryByTestId("sso-done")).toBeNull();
    expect(stateOf(h).coreRows["core-a"]?.["sso.providers"]).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a sign-in provider on core-a" })).toBeNull());
    expect(h.calls.filter((c) => c === PROVIDER_PUT)).toHaveLength(2);
    expect(h.onceCalls).toEqual([PROVIDER_PUT, PROVIDER_PUT]);
    await screen.findByTestId("sso-done");
    noSecretLeft(h, SECRET);
  });

  it("[PBSN14] turning sign-in off goes first: off, then the landing page cleared", async () => {
    const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
    const h = open({
      state: seeded((s) => {
        s.coreRows["core-a"] = {
          ...(s.coreRows["core-a"] ?? {}),
          "sso.enabled": { value: true, updatedAt: 1, updatedBy: by },
          "sso.landingPageURL": { value: "https://auth.example/sso", updatedAt: 1, updatedBy: by },
        } as ConfigMockState["coreRows"][string];
      }),
    });
    const s = await section();
    fireEvent.click(within(s).getByRole("button", { name: "Change the sign-in settings of core-a" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign-in settings of core-a" });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Third-party sign-in on" }));
    fireEvent.change(within(dialog).getByLabelText(/Sign-in landing page/), { target: { value: "" } });
    const sent = h.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const outcomes = await within(dialog).findByTestId("sso-settings-outcomes");
    expect(within(outcomes).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Written: third-party sign-in: off.", "Written: the landing page: (none)."]);
    const writes = h.calls.slice(sent).filter((c) => c.startsWith("admin PUT admin/core-config/core-a/sso."));
    expect(writes).toEqual(["admin PUT admin/core-config/core-a/sso.enabled", "admin PUT admin/core-config/core-a/sso.landingPageURL"]);
    expect(stateOf(h).coreRows["core-a"]["sso.enabled"].value).toBe(false);
  });

  it("[PBSN15] a refusal in the middle stops the remaining writes: written, refused, not written, the last row untouched", async () => {
    // Another administrator writes once the callback base is written: the next write carries a revision that moved.
    const mock = wrapped("PUT", "admin/core-config/:coreId/:key", (call, handle) => {
      const out = handle();
      if (call.params.key === "sso.callbackBaseURL" && (call.body as { validateOnly?: unknown } | null)?.validateOnly !== true) (call.state as unknown as ConfigMockState).rev += 1;
      return out;
    });
    const h = open({ mock });
    const s = await section();
    fireEvent.click(within(s).getByRole("button", { name: "Change the sign-in settings of core-a" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign-in settings of core-a" });
    fireEvent.change(within(dialog).getByLabelText(/Callback base URL/), { target: { value: "https://cb.example" } });
    fireEvent.change(within(dialog).getByLabelText(/Sign-in landing page/), { target: { value: "https://auth.example/sso" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Third-party sign-in on" }));
    const sent = h.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const outcomes = await within(dialog).findByTestId("sso-settings-outcomes");
    const lines = within(outcomes).getAllByRole("listitem").map((li) => li.textContent);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("Written: the callback base: https://cb.example.");
    expect(lines[1]).toMatch(/^Refused: the landing page: https:\/\/auth\.example\/sso\. /);
    expect(lines[2]).toBe("Not written (a step before was refused): third-party sign-in: on.");
    // The third write is not even sent.
    expect(h.calls.slice(sent).filter((c) => c.startsWith("admin PUT admin/core-config/core-a/sso."))).toEqual([
      "admin PUT admin/core-config/core-a/sso.callbackBaseURL",
      "admin PUT admin/core-config/core-a/sso.landingPageURL",
    ]);
    const rows = stateOf(h).coreRows["core-a"];
    expect(rows["sso.callbackBaseURL"].value).toBe("https://cb.example");
    expect(rows["sso.landingPageURL"]).toBeUndefined();
    expect(rows["sso.enabled"]).toBeUndefined();
  });

  it("[PBSN16] after a save that wrote something, Save waits for a change; the next save sends only that change, with the revision the core answered", async () => {
    const h = open();
    const s = await section();
    fireEvent.click(within(s).getByRole("button", { name: "Change the sign-in settings of core-a" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign-in settings of core-a" });
    const save = () => within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    fireEvent.change(within(dialog).getByLabelText(/Sign-in landing page/), { target: { value: "https://auth.example/a" } });
    fireEvent.click(save());
    await within(dialog).findByTestId("sso-settings-outcomes");
    expect(save().disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Sign-in landing page/), { target: { value: "https://auth.example/b" } });
    expect(save().disabled).toBe(false);
    const sent = h.calls.length;
    fireEvent.click(save());
    await waitFor(() =>
      expect(within(within(dialog).getByTestId("sso-settings-outcomes")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Written: the landing page: https://auth.example/b."]),
    );
    expect(h.calls.slice(sent).filter((c) => c.startsWith("admin PUT admin/core-config/"))).toEqual(["admin PUT admin/core-config/core-a/sso.landingPageURL"]);
    expect(stateOf(h).coreRows["core-a"]["sso.landingPageURL"].value).toBe("https://auth.example/b");
    expect(save().disabled).toBe(true);
  });

  it("[PBSN17] the provider dialog is not closed while its write is on its way", async () => {
    let answer: () => void = () => undefined;
    const held = new Promise<void>((r) => (answer = r));
    const mock = wrapped("PUT", "admin/sso/:coreId/providers/:id", (_call, handle) => held.then(handle));
    open({ mock });
    const s = await section();
    const dialog = await addProvider(s, { id: "acme", issuer: "https://login.acme.example", clientId: "c", secret: SECRET });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    await waitFor(() => expect(cancel.disabled).toBe(true));
    fireEvent.click(cancel);
    expect(screen.getByRole("dialog", { name: "Add a sign-in provider on core-a" })).toBeTruthy();
    answer();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a sign-in provider on core-a" })).toBeNull());
    expect((await screen.findByTestId("sso-done")).textContent).toMatch(/The provider acme is stored on core-a/);
  });
});
