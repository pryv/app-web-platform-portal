import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoreRef } from "../../contract";
import { defineMock, type MockRoute } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { seedConfig, type ConfigMockState } from "./mock";
import { MAIL_TEMPLATE_KEYS, sectionOf } from "./keys";
import { renderModulePage } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "configEffective:read", "oauthClients:write"];
const OPERATOR = ["config:read", "config:write", "configEffective:read", "oauthClients:write"];
const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const BY = { kind: "session", userId: "id-owner", coreId: "core-a" };

/** The services sections and how many keys of the core's release each lists. */
const SECTIONS: Record<string, number> = {
  mail: 19,
  "mail-templates": 17,
  certificates: 4,
  "oauth-tokens": 5,
  "client-metadata": 20,
  cmc: 12,
  delegation: 4,
  "shared-secrets": 3,
  setup: 2,
};
/** The services keys listed in "App registration" (with the registration keys of an earlier release). */
const APPS = ["oauth.developerTerms", "oauth.clientRegistration.limits.appsPerAccount", "oauth.clientRegistration.limits.creationsPerDay", "oauth.clientRegistration.audiences"];

const asState = (s: ConfigMockState) => s as unknown as Record<string, unknown>;
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

function rowOf(key: string): HTMLElement {
  return screen.getByText(key, { selector: "code" }).closest("tr") as HTMLElement;
}

async function openEditor(key: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Change ${key}` }));
  return screen.findByRole("form", { name: `Change ${key}` });
}

async function typeAndSave(key: string, value: string): Promise<HTMLElement> {
  const form = await openEditor(key);
  fireEvent.change(within(form).getByRole("textbox"), { target: { value } });
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
  return form;
}

async function confirmation(): Promise<HTMLElement> {
  return (await screen.findByRole("button", { name: "Change it" })).closest('[role="dialog"]') as HTMLElement;
}

function codesIn(section: string): string[] {
  const root = document.querySelector(`[data-section="${section}"]`);
  return root == null ? [`no section ${section}`] : Array.from(root.querySelectorAll("tbody code")).map((c) => c.textContent ?? "");
}

describe("[PBSV] services keys: sections and values", () => {
  it("[PBSV1] every services key of the core is in its section, none in Other keys", async () => {
    const all = Object.keys(seedConfig().keys);
    const services = all.filter((k) => Object.keys(SECTIONS).includes(sectionOf(k)));
    expect(services).toHaveLength(86);
    expect([...services, ...APPS.filter((k) => all.includes(k))]).toHaveLength(90);
    expect(MAIL_TEMPLATE_KEYS).toHaveLength(16);
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER });
    await screen.findByText("Platform name");
    for (const [section, count] of Object.entries(SECTIONS)) expect([section, codesIn(section).length]).toEqual([section, count]);
    expect(codesIn("apps")).toEqual(expect.arrayContaining(APPS));
    expect(codesIn("mail-templates")).toEqual(expect.arrayContaining(["services.email.resetPasswordTemplate", "services.email.templateLinkHosts"]));
    expect(codesIn("mail")).toEqual(expect.arrayContaining(["services.email.enabled", "services.email.sendOauthReviewDecision", "services.email.from.address"]));
    expect(codesIn("other")).toEqual(expect.not.arrayContaining([...services, ...APPS]));
  });

  it("[PBSV2] values are shown with their unit; null and empty values in words", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER });
    await screen.findByText("Platform name");
    expect(within(rowOf("oauth.accessTokenTTL")).getByText("1 hour (3600 s)")).toBeTruthy();
    expect(within(rowOf("oauth.refreshTokenTTL")).getByText("30 days (2592000 s)")).toBeTruthy();
    expect(within(rowOf("oauth.clientMetadataDocuments.fetchTimeoutMs")).getByText("5 seconds (5000 ms)")).toBeTruthy();
    expect(within(rowOf("sharedSecrets.maxSizeBytes")).getByText("4096 bytes")).toBeTruthy();
    expect(within(rowOf("setup.codeTtlHours")).getByText("24 hours")).toBeTruthy();
    expect(within(rowOf("letsEncrypt.renewBeforeDays")).getByText("30 days")).toBeTruthy();
    expect(within(rowOf("cmc.allowedPeerHosts")).getByText("(no restriction: any platform)")).toBeTruthy();
    expect(within(rowOf("oauth.clientMetadataDocuments.client.accessTokenTTL")).getByText("(the platform's)")).toBeTruthy();
    for (const key of ["letsEncrypt.email", "services.email.from.address", "services.email.from.name", "oauth.developerTerms", "cmc.trustedPeers"]) {
      expect([key, within(rowOf(key)).queryByText("(none)") != null]).toEqual([key, true]);
    }
  });

  it("[PBSV3] owner-only keys are read-only without config:security; the OAuth keys need oauthClients:write; step-up and restart said per key", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ["config:read", "config:write", "configEffective:read"] });
    await screen.findByText("Platform name");
    for (const key of [
      "services.email.resetPasswordTemplate",
      "services.email.templateLinkHosts",
      "services.email.from.address",
      "letsEncrypt.enabled",
      "letsEncrypt.staging",
      "cmc.trustedPeers",
      "cmc.allowedPeerHosts",
      "delegation.accountCreation.followRegistrationPolicy",
      "sharedSecrets.enabled",
      "setup.codeTtlHours",
      "setup.registrationWhilePending",
    ]) {
      expect([key, within(rowOf(key)).queryByText("Needs config:security") != null]).toEqual([key, true]);
      expect(within(rowOf(key)).getByText("A change needs the owner's permission config:security")).toBeTruthy();
    }
    for (const key of ["oauth.idTokenTTL", "oauth.developerTerms", "oauth.clientMetadataDocuments.mode"]) {
      expect([key, within(rowOf(key)).queryByText("Needs oauthClients:write") != null]).toEqual([key, true]);
    }
    for (const key of [
      "services.email.enabled",
      "services.email.maxPerHour",
      "letsEncrypt.email",
      "letsEncrypt.renewBeforeDays",
      "cmc.memberAccess.ratePerMinute",
      "cmc.memberAccess.maxTtl",
      "delegation.maxPendingInvitesSent",
      "sharedSecrets.maxSizeBytes",
    ]) {
      expect(within(rowOf(key)).getByRole("button", { name: `Change ${key}` })).toBeTruthy();
    }
    expect(within(rowOf("letsEncrypt.email")).getByText("A change needs a recent second factor")).toBeTruthy();
    expect(within(rowOf("sharedSecrets.maxSizeBytes")).queryByText("A change needs a recent second factor")).toBeNull();
    expect(within(rowOf("services.email.from.address")).getByText("Applies after a worker restart")).toBeTruthy();
    expect(within(rowOf("cmc.memberAccess.allowNameOnly")).getByText("Applies after a worker restart")).toBeTruthy();
    expect(within(rowOf("letsEncrypt.enabled")).getByText("Applies at once")).toBeTruthy();
  });
});

describe("[PBSM] mail", () => {
  it("[PBSM1] a template name is checked in the form before any call, then written with a second factor", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=mail-templates" });
    const key = "services.email.resetPasswordTemplate";
    const form = await openEditor(key);
    expect((within(form).getByRole("textbox") as HTMLInputElement).value).toBe("reset-password");
    for (const bad of ["../reset", "reset.password", "-reset"]) {
      fireEvent.change(within(form).getByRole("textbox"), { target: { value: bad } });
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByText(/^Enter a template name: letters, digits, _ and -/)).toBeTruthy();
    }
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toEqual([]);
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "reset-password-v2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByText("A change needs a recent second factor")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows[key].value).toBe("reset-password-v2"));
  });

  it("[PBSM2] the link hosts: a wildcard on a public suffix is refused by the core's check, shown in the form", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=mail-templates" });
    const key = "services.email.templateLinkHosts";
    const form = await openEditor(key);
    expect(within(form).getByText(/\*\.example\.com for any one name under it/)).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "links.example.org\n*.co.uk" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/"\*\.co\.uk" is a wildcard on a domain where others get names/)).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "links.example.org\n*.cdn.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows[key].value).toEqual(["links.example.org", "*.cdn.example.org"]));
  });

  it("[PBSM3] turning the password reset mail off warns; on again is refused while this core has no reset page", async () => {
    const s = seedConfig();
    s.localByCore = { "core-a": { "auth.passwordResetPageURL": "" } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, state: asState(s), path: "/page?section=mail" });
    const key = "services.email.sendResetPassword";
    let form = await openEditor(key);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warning").textContent).toBe("Account holders can no longer reset a forgotten password by mail.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    // The page's own end of the write first (see [PBSO3]): an editor opened before it would be closed by the write.
    expect(await screen.findByText(/^services\.email\.sendResetPassword changed\./)).toBeTruthy();
    expect(stateOf(h).rows[key].value).toBe(false);
    form = await openEditor(key);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/the password-reset mail needs auth\.passwordResetPageURL, which this core does not have/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(stateOf(h).rows[key].value).toBe(false);
  });

  it("[PBSM4] the sender address: an email checked in the form, none only by removal, applies after a restart", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=mail" });
    const key = "services.email.from.address";
    const form = await typeAndSave(key, "not an address");
    expect(await within(form).findByText("Enter an email address (name@domain).")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/None is not a value of the store: cancel, then remove the stored value/)).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toEqual([]);
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "noreply@platform.example" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("services.email.from.address changed. It applies on each core after a worker restart: the banner at the top of this page offers it.")).toBeTruthy();
    // The core does not say which value changed: the banner names the cores, not the keys.
    expect(within(await screen.findByTestId("restart-banner")).queryByText(/services\.email\.from\.address/)).toBeNull();
  });

  it("[PBSM5] the breaker cannot be turned off through the store", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=mail" });
    const form = await typeAndSave("services.email.maxPerHour", "0");
    expect(await within(form).findByText("Enter a value from 1 to 100000.")).toBeTruthy();
    await expect(h.call("admin", "admin/platform-config/services.email.maxPerHour", { method: "PUT", body: JSON.stringify({ value: 0 }) })).rejects.toMatchObject({
      status: 400,
      data: { errors: [{ message: "must be >= 1" }] },
    });
  });
});

describe("[PBSC] certificates", () => {
  it("[PBSC1] the files are a floor: a store value off is not applied on a core whose files turn certificates on, said per core", async () => {
    const s = seedConfig();
    s.localByCore = { "core-b": { "letsEncrypt.enabled": true } };
    s.rows["letsEncrypt.enabled"] = { value: false, updatedAt: 1, updatedBy: BY };
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: CORES, state: asState(s), path: "/page?section=certificates" });
    const row = await waitFor(() => rowOf("letsEncrypt.enabled"));
    expect(
      await within(row).findByText(
        "Not applied on core-b: letsEncrypt.enabled is true in the files of this core: a row may turn certificates on, not off, where the files turn them on (this core keeps renewing them)",
      ),
    ).toBeTruthy();
    expect(within(row).queryByText(/Not applied on this core/)).toBeNull();
  });

  it("[PBSC2] turning certificates on is not applied on a core without the at-rest key; turning them off warns", async () => {
    const s = seedConfig();
    s.localByCore = { "core-a": { "letsEncrypt.atRestKey": "REPLACE ME" } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: CORES, state: asState(s), path: "/page?section=certificates" });
    const key = "letsEncrypt.enabled";
    let form = await openEditor(key);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows[key].value).toBe(true));
    const row = await waitFor(() => rowOf(key));
    expect(await within(row).findByText(/^Not applied on this core: letsEncrypt\.atRestKey \(base64 of 32 bytes\) is not set in the files of this core/)).toBeTruthy();
    expect(within(row).queryByText(/Not applied on core-b/)).toBeNull();
    // This core reads its files (off): the form starts unchecked, saved as is it writes off.
    form = await openEditor(key);
    expect((within(form).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(await confirmation()).getByTestId("write-warning").textContent).toMatch(/^Certificates stop being renewed on the cores whose files do not turn them on/);
  });

  it("[PBSC3] the staging CA: the confirmation warns of untrusted certificates; renewal from 7 days; take over the contact from the files", async () => {
    const s = seedConfig();
    s.localByCore = { "core-a": { "letsEncrypt.email": "ops@platform.example" } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=certificates" });
    const form = await openEditor("letsEncrypt.staging");
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warning").textContent).toMatch(/^The staging CA issues certificates browsers do not trust/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    const days = await typeAndSave("letsEncrypt.renewBeforeDays", "3");
    expect(await within(days).findByText("Enter a value from 7 days to 60 days.")).toBeTruthy();
    fireEvent.click(within(days).getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Certificates (Let's Encrypt)" }));
    const take = await screen.findByRole("dialog", { name: "Take over from the files: Certificates (Let's Encrypt)" });
    fireEvent.click(within(take).getByRole("button", { name: /^Copy \d+ keys?$/ }));
    expect(await screen.findByText(/Copied to the platform store: letsEncrypt\.email\./)).toBeTruthy();
    expect(stateOf(h).rows["letsEncrypt.email"].value).toBe("ops@platform.example");
    expect(stateOf(h).rows["letsEncrypt.staging"]).toBeUndefined();
  });
});

describe("[PBSO] OAuth", () => {
  it("[PBSO1] a lifetime in seconds is an amount and a unit: refused out of its bounds or not a whole number of seconds, sent in seconds", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=oauth-tokens" });
    const form = await openEditor("oauth.accessTokenTTL");
    const amount = within(form).getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
    const unit = within(form).getByRole("combobox", { name: "Unit" }) as HTMLSelectElement;
    expect([amount.value, unit.value]).toEqual(["1", "h"]);
    fireEvent.change(amount, { target: { value: "2" } });
    fireEvent.change(unit, { target: { value: "d" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a value from 1 minute to 1 day.")).toBeTruthy();
    fireEvent.change(amount, { target: { value: "90.5" } });
    fireEvent.change(unit, { target: { value: "s" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter an amount, such as 10 or 1.5, that makes a whole number of seconds.")).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toEqual([]);
    fireEvent.change(amount, { target: { value: "2" } });
    fireEvent.change(unit, { target: { value: "h" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByText("2 hours (7200 s)")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows["oauth.accessTokenTTL"].value).toBe(7200));
  });

  it("[PBSO2] the developer terms: an https address and a version written together; none only by removal", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=apps" });
    const key = "oauth.developerTerms";
    const form = await openEditor(key);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/None is not a value of the store/)).toBeTruthy();
    const url = within(form).getByRole("textbox", { name: "Address of the terms (https)" });
    const version = within(form).getByRole("textbox", { name: "Version" });
    fireEvent.change(url, { target: { value: "http://dev.example.org/terms" } });
    fireEvent.change(version, { target: { value: "2026-12" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter the address of the terms, starting with https://.")).toBeTruthy();
    fireEvent.change(url, { target: { value: "https://dev.example.org/terms" } });
    fireEvent.change(version, { target: { value: "2026 12" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/^Enter the version of the terms, without spaces/)).toBeTruthy();
    fireEvent.change(version, { target: { value: "2026-12" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows[key].value).toEqual({ url: "https://dev.example.org/terms", version: "2026-12" }));
    expect(await within(await waitFor(() => rowOf(key))).findByText("version 2026-12: https://dev.example.org/terms")).toBeTruthy();
  });

  it("[PBSO3] metadata clients: accepting them is refused without the client template in this core's files; with it, any host warns", async () => {
    const s = seedConfig();
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=client-metadata" });
    const key = "oauth.clientMetadataDocuments.mode";
    const form = await openEditor(key);
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "any" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/oauth\.clientMetadataDocuments\.client\.scope is required/)).toBeTruthy();
    stateOf(h).localByCore = { "core-a": { "oauth.clientMetadataDocuments.client.scope": "openid read" } };
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warning").textContent).toMatch(/^Any host may serve a client's metadata document/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    // The page's own end of the write (its notice), not the mock's state: the mock holds the row before the page has
    // closed its editor and read the list again, and an editor opened in between would be closed by that write.
    expect(await screen.findByText(/^oauth\.clientMetadataDocuments\.mode changed\./)).toBeTruthy();
    expect(stateOf(h).rows[key].value).toBe("any");
    const ttl = await openEditor("oauth.clientMetadataDocuments.client.accessTokenTTL");
    expect(within(ttl).getByText(/None \(the platform's\) is not a value of the store/)).toBeTruthy();
    fireEvent.click(within(ttl).getByRole("button", { name: "Save" }));
    expect(await within(ttl).findByText(/None is not a value of the store: cancel/)).toBeTruthy();
  });
});

describe("[PBSX] messaging, delegation, shared secrets, setup", () => {
  it("[PBSX1] pinned peers: one host and API address per line, a line that is not one named; written as objects", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=cmc" });
    const key = "cmc.trustedPeers";
    const form = await typeAndSave(key, "core.peer.example\nother.example https://other.example/");
    expect(await within(form).findByText('Not a peer: "core.peer.example". Write its host, a space, then its API address starting with https://.')).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "core.peer.example https://core.peer.example/\nother.example https://other.example/" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    await waitFor(() =>
      expect(stateOf(h).rows[key].value).toEqual([
        { host: "core.peer.example", api: "https://core.peer.example/" },
        { host: "other.example", api: "https://other.example/" },
      ]),
    );
    expect(await within(await waitFor(() => rowOf(key))).findByText("core.peer.example (https://core.peer.example/), other.example (https://other.example/)")).toBeTruthy();
  });

  it("[PBSX2] the member access lifetimes: the longest below the shortest is refused by the core's check; they apply after a restart", async () => {
    const s = seedConfig();
    s.rows["cmc.memberAccess.minTtl"] = { value: 3600, updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, state: asState(s), path: "/page?section=cmc" });
    const form = await openEditor("cmc.memberAccess.maxTtl");
    fireEvent.change(within(form).getByRole("textbox", { name: "Amount" }), { target: { value: "2" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Unit" }), { target: { value: "min" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/cmc\.memberAccess\.minTtl \(3600\) exceeds cmc\.memberAccess\.maxTtl \(120\)/)).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox", { name: "Amount" }), { target: { value: "3" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Unit" }), { target: { value: "d" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("cmc.memberAccess.maxTtl changed. It applies on each core after a worker restart: the banner at the top of this page offers it.")).toBeTruthy();
    expect(stateOf(h).rows["cmc.memberAccess.maxTtl"].value).toBe(259200);
  });

  it("[PBSX3] shared secrets cannot be turned off while single sign-on is on in this core's files; otherwise it warns", async () => {
    const s = seedConfig();
    s.localByCore = { "core-a": { "sso.enabled": true } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=shared-secrets" });
    const key = "sharedSecrets.enabled";
    const form = await openEditor(key);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/sharedSecrets\.enabled false while sso\.enabled is true on this core/)).toBeTruthy();
    stateOf(h).localByCore = {};
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warning").textContent).toMatch(/single sign-on fails/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows[key].value).toBe(false));
  });

  it("[PBSX4] delegation and setup: owner-only switches warn; a stale second factor is asked again", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, stepUpFresh: () => false, path: "/page?section=setup" });
    const form = await openEditor("setup.registrationWhilePending");
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "open" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warning").textContent).toBe("Anyone may create an account before the platform has its first administrator.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("This change needs a recent second factor: confirm your sign-in, then try again.")).toBeTruthy();
  });
});

describe("[PBSF] services set in the files", () => {
  const effectiveRoute: MockRoute = {
    method: "GET",
    path: "admin/config/effective",
    permission: "configEffective:read",
    handle: () => ({
      configMeta: { coreId: "core-a" },
      keys: {
        "services.email.method": { value: "in-process", source: "built-in", scope: "core" },
        "services.email.smtp.host": { value: "smtp.example.org", source: "base-file", scope: "core" },
        "services.email.key": { redacted: true, set: true, source: "base-file", scope: "core" },
        "services.email.enabled": { value: true, source: "built-in", scope: "platform" },
        "letsEncrypt.certRenewer": { value: true, source: "base-file", scope: "core" },
        "letsEncrypt.enabled": { value: true, source: "base-file", scope: "platform" },
        "oauth.issuer": { value: "https://core-a.mock.test", source: "base-file", scope: "platform" },
        "oauth.dpop.clockSkewSeconds": { value: 120, source: "built-in", scope: "platform" },
        "oauth.accessTokenTTL": { value: 3600, source: "built-in", scope: "platform" },
        "cmc.allowedPrivateHosts": { value: [], source: "built-in", scope: "platform" },
        "cmc.memberAccess.sweepIntervalMs": { value: 60000, source: "built-in", scope: "core" },
        "cmc.memberAccess.maxTtl": { value: 604800, source: "built-in", scope: "platform" },
        "delegation.active": { value: true, source: "built-in", scope: "platform" },
      },
    }),
  };

  it("[PBSF1] the mail transport, the certificates' local parts, the OAuth keys read early and the messaging's private network are shown read-only", async () => {
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: OWNER, path: "/page?section=services-files" });
    expect(await screen.findByText("services.email.method")).toBeTruthy();
    for (const key of ["services.email.smtp.host", "services.email.key", "letsEncrypt.certRenewer", "oauth.issuer", "oauth.dpop.clockSkewSeconds", "cmc.allowedPrivateHosts", "cmc.memberAccess.sweepIntervalMs", "delegation.active"]) {
      expect(screen.getByText(key)).toBeTruthy();
    }
    for (const key of ["services.email.enabled", "letsEncrypt.enabled", "oauth.accessTokenTTL", "cmc.memberAccess.maxTtl"]) expect(screen.queryByText(key)).toBeNull();
    expect(within(screen.getByText("services.email.key").closest("tr") as HTMLElement).getByText("(hidden)")).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
    expect(screen.getByTestId("services-files-note").textContent).toMatch(/never through the platform store/);
  });
});
