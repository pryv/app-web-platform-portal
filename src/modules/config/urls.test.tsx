import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { defineMock } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { seedConfig, type ConfigMockState } from "./mock";
import { renderModulePage } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "configEffective:read", "oauthClients:write"];
const OPERATOR = ["config:read", "config:write", "configEffective:read", "oauthClients:write"];
const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const ORIGIN = "https://portal.example.com";
const BY = { kind: "session", userId: "id-owner", coreId: "core-a" };

function rowOf(key: string): HTMLElement {
  return screen.getByText(key, { selector: "code" }).closest("tr") as HTMLElement;
}

async function openEditor(key: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Change ${key}` }));
  return screen.findByRole("form", { name: `Change ${key}` });
}

async function change(key: string, value: string) {
  const form = await openEditor(key);
  fireEvent.change(within(form).getByRole("textbox"), { target: { value } });
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
}

/** The portal is opened from ORIGIN, which `portal.url` (a stored value both cores apply) makes accepted. */
function portalState(): ConfigMockState {
  const s = seedConfig();
  s.portalOrigin = ORIGIN;
  s.keys["portal.site"].local = "";
  s.rows["portal.url"] = { value: `${ORIGIN}/`, updatedAt: 1, updatedBy: BY };
  return s;
}

const asState = (s: ConfigMockState) => s as unknown as Record<string, unknown>;
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

describe("[PBUR] sign-in pages and portal keys", () => {
  it("[PBUR1] the sign-in section holds the page, allow-list and consent keys; an empty value reads as none", async () => {
    const s = seedConfig();
    s.rows["oauth.consentUrl"] = { value: "", updatedAt: 1, updatedBy: BY };
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=signin" });
    expect(await screen.findByRole("button", { name: "Sign-in pages and apps" })).toBeTruthy();
    for (const key of ["service.account", "auth.passwordResetPageURL", "auth.emailVerificationPageURL", "access.defaultAuthUrl", "access.trustedAuthUrls", "access.returnOrigins", "access.logoHosts", "oauth.consentUrl", "oauth.logoHosts"]) {
      expect(screen.getByText(key, { selector: "code" })).toBeTruthy();
    }
    expect(screen.queryByText("service.name", { selector: "code" })).toBeNull();
    expect(within(rowOf("oauth.consentUrl")).getByText("(none)")).toBeTruthy();
    expect(within(rowOf("access.logoHosts")).getByText("assets.mock.test")).toBeTruthy();
    expect(within(rowOf("service.account")).getByText("A change needs the owner's permission config:security")).toBeTruthy();
  });

  it("[PBUR2] without config:security the owner-only keys are read-only; the others stay editable", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OPERATOR });
    await screen.findByText("Platform name");
    for (const key of ["service.account", "auth.passwordResetPageURL", "access.trustedAuthUrls", "oauth.consentUrl", "portal.site", "portal.url", "portal.cors.allowedOrigins"]) {
      expect(within(rowOf(key)).getByText("Needs config:security")).toBeTruthy();
      expect(within(rowOf(key)).queryByRole("button", { name: /^Change/ })).toBeNull();
    }
    expect(within(rowOf("portal.customCapabilities")).getByRole("button", { name: "Change portal.customCapabilities" })).toBeTruthy();
    expect(within(rowOf("service.name")).getByRole("button", { name: "Change service.name" })).toBeTruthy();
  });

  it("[PBUR3] a list of hosts is one host per line, sent as a list; a list of origins says how to write one", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER });
    const form = await openEditor("access.logoHosts");
    expect(within(form).getByText(/One host per line/)).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "assets.mock.test\ncdn.example.com:8443\n" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/access\.logoHosts changed\./)).toBeTruthy();
    expect(stateOf(h).rows["access.logoHosts"].value).toEqual(["assets.mock.test", "cdn.example.com:8443"]);
    fireEvent.click(await screen.findByRole("button", { name: "Change portal.cors.allowedOrigins" }));
    expect(await screen.findByText(/One origin per line, as a browser sends it/)).toBeTruthy();
  });

  it("[PBUR4] an empty portal address is sent as the empty string and confirmed as none", async () => {
    // A portal the cores serve themselves: its origin is theirs, always accepted.
    const s = portalState();
    s.portalOrigin = null;
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, state: asState(s) });
    await change("portal.url", "");
    const dialog = (await screen.findByRole("button", { name: "Change it" })).closest('[role="dialog"]') as HTMLElement;
    expect(within(dialog).getByText("(none)")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/portal\.url changed\./)).toBeTruthy();
    expect(stateOf(h).rows["portal.url"].value).toBe("");
  });

  it("[PBUR5] a portal change is checked on every core first: the cores that would lock this portal out refuse it, with the offer to add the origin", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: CORES, state: asState(portalState()) });
    await change("portal.url", "https://new.example.com/");
    const notice = await screen.findByTestId("lockout");
    expect(within(notice).getByText(/these cores would no longer accept calls from https:\/\/portal\.example\.com/)).toBeTruthy();
    expect(within(notice).getByText("core-a")).toBeTruthy();
    expect(within(notice).getByText("core-b")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(h.calls).toContain("admin PUT admin/platform-config/portal.url @core-b");
    expect(stateOf(h).rows["portal.url"].value).toBe(`${ORIGIN}/`);
    // The offer opens the other addresses with the origin added; that write goes through (it locks nothing out).
    fireEvent.click(within(notice).getByRole("button", { name: `Add ${ORIGIN} to the other addresses first` }));
    const cors = await screen.findByRole("form", { name: "Change portal.cors.allowedOrigins" });
    expect((within(cors).getByRole("textbox") as HTMLTextAreaElement).value).toBe(ORIGIN);
    fireEvent.click(within(cors).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/portal\.cors\.allowedOrigins changed\./)).toBeTruthy();
    expect(stateOf(h).rows["portal.cors.allowedOrigins"].value).toEqual([ORIGIN]);
    // Now the address can move.
    await change("portal.url", "https://new.example.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/portal\.url changed\./)).toBeTruthy();
  });

  it("[PBUR6] only the core that would lock this portal out is named; a core that does not answer is a note of the confirmation", async () => {
    const s = portalState();
    s.rows["portal.cors.allowedOrigins"] = { value: [ORIGIN], updatedAt: 1, updatedBy: BY };
    // core-b does not apply the store's other addresses: it would accept the portal through portal.url only.
    s.notAppliedByCore = { "core-b": { "portal.cors.allowedOrigins": "pinned to this core's files" } };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: CORES, state: asState(s) });
    await change("portal.url", "https://new.example.com/");
    const notice = await screen.findByTestId("lockout");
    expect(within(notice).queryByText("core-a")).toBeNull();
    expect(within(notice).getByText("core-b")).toBeTruthy();
    expect(stateOf(h).rows["portal.url"].value).toBe(`${ORIGIN}/`);
  });

  it("[PBUR10] a core that has not joined the platform is not asked: the confirmation says it was not checked", async () => {
    const s = portalState();
    s.rows["portal.cors.allowedOrigins"] = { value: [ORIGIN], updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: [CORES[0], { ...CORES[1], available: false, joined: false }], state: asState(s) });
    await change("portal.url", "https://new.example.com/");
    const notes = await screen.findByTestId("other-cores");
    expect(within(notes).getByText("core-b: not checked, it has not joined the platform yet")).toBeTruthy();
    expect(h.calls.filter((c) => c.endsWith("@core-b"))).toEqual([]);
  });

  it("[PBUR10b] a core closed to new accounts still runs: it is checked like any other (a lock-out there is refused)", async () => {
    const s = portalState();
    s.rows["portal.cors.allowedOrigins"] = { value: [ORIGIN], updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: [CORES[0], { ...CORES[1], available: false, joined: true }], state: asState(s) });
    await change("portal.url", "https://new.example.com/");
    await screen.findByRole("button", { name: "Change it" });
    expect(screen.queryByText(/core-b: not checked/)).toBeNull();
    expect(h.calls).toContain("admin PUT admin/platform-config/portal.url @core-b");
  });

  it("[PBUR7] a removal is refused by the core when it would lock this portal out; the confirmation shows what each core reads after it", async () => {
    const s = portalState();
    s.localByCore = { "core-b": { "portal.url": "https://files-b.example.com/" } };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: CORES, state: asState(s) });
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of portal.url" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove the stored value of portal.url?" });
    const byCore = within(dialog).getByTestId("removal-by-core");
    expect(within(byCore).getByText("core-a: the same value (its files hold it, or none and the release's default applies)")).toBeTruthy();
    expect(within(byCore).getByText("core-b reads https://files-b.example.com/, another value than now")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the stored value" }));
    const notice = await screen.findByTestId("lockout");
    expect(within(notice).getByText("core-a")).toBeTruthy();
    expect(within(notice).getByRole("button", { name: `Add ${ORIGIN} to the other addresses first` })).toBeTruthy();
    expect(stateOf(h).rows["portal.url"]).toBeDefined();
  });

  it("[PBUR8] a value the core's configuration refuses (site and address both set) is shown in the form", async () => {
    const s = seedConfig();
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, state: asState(s) });
    await change("portal.url", "https://portal.example.com/");
    const form = await screen.findByRole("form", { name: "Change portal.url" });
    expect(await within(form).findByText(/portal\.site and portal\.url are both set/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
  });

  it("[PBUR9] a stored value another core does not apply says so per core", async () => {
    const s = seedConfig();
    s.rows["portal.site"] = { value: "portal", updatedAt: 1, updatedBy: BY };
    s.notAppliedByCore = { "core-b": { "portal.site": "this core does not serve the site portal (hostedSites)" } };
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: CORES, state: asState(s) });
    await screen.findByText("Platform name");
    expect(await within(rowOf("portal.site")).findByText("Not applied on core-b: this core does not serve the site portal (hostedSites)")).toBeTruthy();
    expect(within(rowOf("portal.site")).queryByText(/Not applied on this core/)).toBeNull();
  });
});

describe("[PBTO] take over from the files", () => {
  it("[PBTO1] copies this core's values of a section, after showing the cores that read another value; skipped keys say why", async () => {
    const s = seedConfig();
    s.localByCore = { "core-b": { "service.account": "https://account-b.mock.test/" } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: CORES, state: asState(s), path: "/page?section=signin" });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Sign-in pages and apps" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Sign-in pages and apps" });
    expect(await within(dialog).findByText("core-b reads https://account-b.mock.test/")).toBeTruthy();
    // Unselect one key: it is not sent.
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "auth.emailVerificationPageURL" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy \d+ keys$/ }));
    expect(await screen.findByText(/Copied to the platform store: .*service\.account/)).toBeTruthy();
    expect(screen.getByText("access.trustedAuthUrls not copied: default value: nothing to take over")).toBeTruthy();
    const rows = stateOf(h).rows;
    expect(rows["service.account"].value).toBe("https://account.mock.test/");
    expect(rows["auth.passwordResetPageURL"]).toBeDefined();
    expect(rows["auth.emailVerificationPageURL"]).toBeUndefined();
    expect(h.calls).toContain("admin POST admin/platform-config/seed");
    await waitFor(() => expect(within(rowOf("service.account")).getByText("Platform store")).toBeTruthy());
  });

  it("[PBTO2] without config:security only the keys the administrator may write are offered (one refused key would refuse all)", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=portal" });
    await screen.findByText("portal.spaces", { selector: "code" });
    fireEvent.click(screen.getByRole("button", { name: "Take over from the files: Portal" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Portal" });
    expect(within(dialog).queryByRole("checkbox", { name: "portal.cors.allowedOrigins" })).toBeNull();
    expect(within(dialog).queryByRole("checkbox", { name: "portal.site" })).toBeNull();
    // Locked by the operator: not offered either.
    expect(within(dialog).queryByRole("checkbox", { name: "portal.modules.disabled" })).toBeNull();
    expect(within(dialog).getByRole("checkbox", { name: "portal.spaces" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy \d+ keys?$/ }));
    expect(await screen.findByText("Copied to the platform store: portal.spaces.")).toBeTruthy();
    expect(screen.getByText("portal.modules.order not copied: default value: nothing to take over")).toBeTruthy();
    expect(stateOf(h).rows["portal.spaces"].value).toEqual(["admin", "developer"]);
    // No take-over where nothing is writable.
    expect(screen.queryByRole("button", { name: "Take over from the files: Sign-in pages and apps" })).toBeNull();
  });

  it("[PBTO3] the core's refusals are shown in the dialog: a second factor, an older core", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, stepUpFresh: () => false, path: "/page?section=identity" });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Identity of the platform" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Identity of the platform" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy/ }));
    expect(await within(dialog).findByText("This change needs a confirmed sign-in: confirm your sign-in, then try again.")).toBeTruthy();
  });

  it("[PBTO4] a core without the take-over route says so", async () => {
    const older = defineMock({ ...configMock, admin: configMock.admin!.filter((r) => r.path !== "admin/platform-config/seed") });
    renderModulePage(<ConfigPage />, { mock: older, permissions: OWNER, path: "/page?section=identity" });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Identity of the platform" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Identity of the platform" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy/ }));
    expect(await within(dialog).findByText(/does not take over values from its files/)).toBeTruthy();
  });

  it("[PBTO5] the seed route refuses an owner-only key for an operator, and a key with a stored value is skipped", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OPERATOR });
    await screen.findByText("Platform name");
    await expect(h.call("admin", "admin/platform-config/seed", { method: "POST", body: JSON.stringify({ keys: ["service.home", "portal.url"] }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "config:security" },
    });
    expect(stateOf(h).rows["service.home"]).toBeUndefined();
    const answer = (await h.call("admin", "admin/platform-config/seed", { method: "POST", body: JSON.stringify({ keys: ["service.name", "service.home"] }) })) as {
      written: string[];
      skipped: Array<{ key: string; reason: string }>;
    };
    expect(answer.written).toEqual(["service.home"]);
    expect(answer.skipped).toEqual([{ key: "service.name", reason: "already in the store" }]);
    await expect(h.call("admin", "admin/platform-config/seed", { method: "POST", body: JSON.stringify({ keys: [] }) })).rejects.toBeInstanceOf(ApiError);
  });
});
