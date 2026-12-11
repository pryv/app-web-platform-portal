import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { writeFailure } from "./api";
import { ApiError } from "../../contract";
import ConfigPage from "./ConfigPage";
import { fromModel, hostingsText, modelProblem, toModel } from "./hostings";
import configMock, { MOCK_HOSTINGS, type ConfigMockState } from "./mock";
import { renderModulePage } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "roles:read"];
const PAGE = "/page?section=hostings";
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

async function openEditor(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "Change hostings" }));
  return screen.findByRole("form", { name: "Change hostings" });
}

/** The mock's files' hierarchy with eu-2 renamed. */
const toModelValue = (name: string) => {
  const m = toModel(MOCK_HOSTINGS);
  m[0].zones[0].hostings[1].name = name;
  return fromModel(m);
};

const type = (form: HTMLElement, label: string, value: string) => fireEvent.change(within(form).getByLabelText(label), { target: { value } });

describe("[PBHO] hostings hierarchy", () => {
  it("[PBHO1] the form's lists: a value round-trips (translations and ignored fields kept), and the core's rules are checked", () => {
    const value = {
      regions: {
        europe: {
          name: "Europe",
          localizedName: { fr: "Europe" },
          zones: { ch: { name: "Switzerland", hostings: { "ch-1": { name: "Zurich", url: "https://ch-1.example.com/", available: true, localizedDescription: { fr: "Zurich" } } } } },
        },
      },
    };
    const model = toModel(value);
    expect(model[0].zones[0].hostings[0]).toMatchObject({ key: "ch-1", name: "Zurich", url: "https://ch-1.example.com/", description: "" });
    expect(fromModel(model)).toEqual(value);
    expect(hostingsText(value)).toBe("europe: ch (ch-1)");
    expect(hostingsText(null)).toBeNull();
    expect(modelProblem(model)).toBeNull();
    expect(modelProblem([])).toEqual({ error: "invalid.hostingsNoRegion" });
    const bad = (edit: (m: ReturnType<typeof toModel>) => void) => {
      const m = toModel(value);
      edit(m);
      return modelProblem(m);
    };
    expect(bad((m) => (m[0].key = "-eu"))).toEqual({ error: "invalid.hostingsKey", line: "-eu" });
    expect(bad((m) => (m[0].zones[0].hostings[0].key = ""))).toEqual({ error: "invalid.hostingsKey", line: "(hosting)" });
    expect(bad((m) => m.push({ ...m[0], key: "asia", zones: [{ ...m[0].zones[0], hostings: [] }] }))).toEqual({ error: "invalid.hostingsDuplicate-zone", line: "ch" });
    expect(bad((m) => m[0].zones.push({ ...m[0].zones[0], key: "de" }))).toEqual({ error: "invalid.hostingsDuplicate-hosting", line: "ch-1" });
    expect(bad((m) => (m[0].zones[0].hostings[0].url = "ftp://x"))).toEqual({ error: "invalid.hostingsUrl", line: "ch-1" });
    expect(bad((m) => (m[0].name = "x".repeat(201)))).toEqual({ error: "invalid.hostingsLabel", line: "europe" });
    expect(bad((m) => m.push(...Array.from({ length: 32 }, (_, i) => ({ key: `r${i}`, name: "", rest: {}, zones: [] }))))).toEqual({ error: "invalid.hostingsTooMany", line: "regions" });
  });

  it("[PBHO2] the section shows the hierarchy in one line; the editor is a tree with the cores that name each hosting", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE, cores: [{ id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true }, { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true }] });
    const row = (await screen.findByText("hostings", { selector: "code" })).closest("tr") as HTMLElement;
    expect(within(row).getByText("europe: eu-west (eu-1, eu-2)")).toBeTruthy();
    expect(within(row).getByText("A change needs the owner's permission config:security")).toBeTruthy();
    const form = await openEditor();
    expect((within(form).getByLabelText("Key of region 1") as HTMLInputElement).value).toBe("europe");
    expect((within(form).getByLabelText("Name of europe") as HTMLInputElement).value).toBe("Europe");
    expect((within(form).getByLabelText("Address of eu-1") as HTMLInputElement).value).toBe("https://eu-1.mock.test/");
    const rows = within(form).getAllByTestId("hostings-hosting");
    expect(within(rows[0]).getByText("core-a")).toBeTruthy();
    expect(within(rows[1]).getByText("core-b")).toBeTruthy();
    expect(within(form).queryByTestId("hostings-unplaced")).toBeNull();
  });

  it("[PBHO3] a region, a zone and a hosting are added in place; the value is confirmed and written whole", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE });
    const form = await openEditor();
    fireEvent.click(within(form).getByRole("button", { name: "Add a region" }));
    type(form, "Key of region 2", "asia");
    type(form, "Name of asia", "Asia");
    type(form, "Key of zone 1 of asia", "sg");
    type(form, "Key of hosting 1 of sg", "sg-1");
    type(form, "Address of sg-1", "https://sg-1.example.com/");
    fireEvent.click(within(form).getByRole("button", { name: "Add a hosting to eu-west" }));
    type(form, "Key of hosting 3 of eu-west", "eu-3");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change hostings?" });
    expect(within(dialog).getByText("europe: eu-west (eu-1, eu-2)")).toBeTruthy();
    expect(within(dialog).getByText("europe: eu-west (eu-1, eu-2, eu-3); asia: sg (sg-1)")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/hostings changed\./)).toBeTruthy();
    const s = h.state as unknown as ConfigMockState;
    expect(s.rows.hostings.value).toEqual({
      regions: {
        europe: { ...MOCK_HOSTINGS.regions.europe, zones: { "eu-west": { ...MOCK_HOSTINGS.regions.europe.zones["eu-west"], hostings: { ...MOCK_HOSTINGS.regions.europe.zones["eu-west"].hostings, "eu-3": {} } } } },
        asia: { name: "Asia", zones: { sg: { hostings: { "sg-1": { url: "https://sg-1.example.com/" } } } } },
      },
    });
  });

  it("[PBHO4] removing a hosting a core and a grant name: the form says so, and the core's refusal lists the cores and the grants (nothing written)", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE });
    const form = await openEditor();
    fireEvent.click(within(form).getByRole("button", { name: "Remove eu-1" }));
    expect(within(form).getByTestId("hostings-unplaced").textContent).toContain("core-a (eu-1)");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const notice = await within(form).findByTestId("in-use");
    expect(within(notice).getByText("1 core whose hosting it would no longer list:")).toBeTruthy();
    expect(within(notice).getByText("core-a (hosting eu-1)")).toBeTruthy();
    expect(within(notice).getByText("1 active administrator grant whose scope it would no longer know:")).toBeTruthy();
    expect(within(notice).getByText("support at hosting:eu-1 (account id-support)")).toBeTruthy();
    expect(within(notice).getByRole("link", { name: "Open the administrators" }).getAttribute("href")).toBe("/roles");
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect((h.state as unknown as ConfigMockState).rows.hostings).toBeUndefined();
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/hostings")).toHaveLength(1);
  });

  it("[PBHO5] OAuth apps restricted to a dropped region: a warning before the confirmation and after the write", async () => {
    const asia = { name: "Asia", zones: { sg: { hostings: { "sg-1": {} } } } };
    const state = seeded((s) => {
      s.rows.hostings = { value: { regions: { ...MOCK_HOSTINGS.regions, asia } }, updatedAt: 1, updatedBy: by };
      s.clientRegions = [["asia"], ["europe"]];
    });
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE, state });
    const form = await openEditor();
    fireEvent.click(within(form).getByRole("button", { name: "Remove asia" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change hostings?" });
    expect(within(within(dialog).getByTestId("write-warnings")).getByText(/1 OAuth client\(s\) and 0 publisher\(s\) are restricted to a region this hierarchy drops \(asia\)/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/hostings changed\./)).toBeTruthy();
    expect(screen.getByTestId("answer-warning").textContent).toMatch(/^Note: 1 OAuth client\(s\)/);
    expect(Object.keys((h.state as unknown as ConfigMockState).rows.hostings.value as { regions: object }).length).toBe(1);
  });

  it("[PBHO6] back to the files: a removal that would leave a core out is refused, the cores listed in the page", async () => {
    const eu3 = { regions: { europe: { zones: { "eu-west": { hostings: { "eu-1": {}, "eu-2": {}, "eu-3": {} } } } } } };
    const state = seeded((s) => {
      s.rows.hostings = { value: eu3, updatedAt: 1, updatedBy: by };
      s.coreHostings = { "core-c": "eu-3" };
    });
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE, state });
    fireEvent.click(await screen.findByRole("button", { name: "Back to the files: hostings" }));
    const dialog = await screen.findByRole("dialog", { name: "Give hostings back to the configuration files?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the store value" }));
    const notice = await screen.findByTestId("in-use");
    expect(within(notice).getByText("core-c (hosting eu-3)")).toBeTruthy();
    expect(within(notice).queryByText(/administrator grant/)).toBeNull();
    expect((h.state as unknown as ConfigMockState).rows.hostings).toBeDefined();
  });

  it("[PBHO7] take over from the files copies the files' hierarchy; without config:security the key is not offered", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Hostings (regions and zones)" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Hostings (regions and zones)" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy 1 key" }));
    expect(await screen.findByText("Copied to the platform store: hostings.")).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).rows.hostings.value).toEqual(MOCK_HOSTINGS);
  });

  it("[PBHO8] without config:security the hierarchy is read-only", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ["config:read", "config:write"], path: PAGE });
    const row = (await screen.findByText("hostings", { selector: "code" })).closest("tr") as HTMLElement;
    expect(within(row).getByText("Needs config:security")).toBeTruthy();
  });

  it("[PBHO9] a zone key listed twice is refused in the form, nothing is sent", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE });
    const form = await openEditor();
    fireEvent.click(within(form).getByRole("button", { name: "Add a zone to europe" }));
    type(form, "Key of zone 2 of europe", "eu-west");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/The zone key "eu-west" is listed twice/)).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(0);
  });

  it("[PBHO10] a 409 platform-config-in-use is read with its lists and totals; other shapes are dropped", () => {
    const f = writeFailure(
      new ApiError(409, "platform-config-in-use", "m", {
        key: "hostings",
        cores: [{ id: "c1", hosting: "h1" }, { nope: 1 }],
        coresTotal: 25,
        grants: [{ userId: "u", role: "support", scope: "zone:z" }, null],
        grantsTotal: 1,
      }),
    );
    expect(f).toEqual({ kind: "in-use", key: "hostings", cores: [{ id: "c1", hosting: "h1" }], coresTotal: 25, grants: [{ userId: "u", role: "support", scope: "zone:z" }], grantsTotal: 1, message: "m" });
    // Another 409 stays a stale revision.
    expect(writeFailure(new ApiError(409, "platform-config-rev-moved", "m"))).toEqual({ kind: "stale" });
  });

  it("[PBHO12] the first row is judged against every core (a core outside this core's files' hierarchy is refused); a later one is not", async () => {
    const state = seeded((s) => {
      s.coreHostings = { "core-c": "eu-9" };
    });
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE, state });
    const form = await openEditor();
    type(form, "Name of eu-2", "Europe two");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(await within(form).findByTestId("in-use")).getByText("core-c (hosting eu-9)")).toBeTruthy();
    // Once a row exists, a core already outside it does not block another change.
    const s = h.state as unknown as ConfigMockState;
    s.rows.hostings = { value: MOCK_HOSTINGS, updatedAt: 1, updatedBy: by };
    await expect(h.call("admin", "admin/platform-config/hostings", { method: "PUT", body: JSON.stringify({ value: toModelValue("Europe two") }) })).resolves.toBeTruthy();
  });

  it("[PBHO11] the in-use notice says how many more the core did not list", async () => {
    const state = seeded((s) => {
      s.coreHostings = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`core-${i}`, "eu-2"]));
    });
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE, state });
    const form = await openEditor();
    fireEvent.click(within(form).getByRole("button", { name: "Remove eu-2" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const notice = await within(form).findByTestId("in-use");
    await waitFor(() => expect(within(notice).getByText("22 cores whose hosting it would no longer list:")).toBeTruthy());
    expect(within(notice).getByText("and 2 more")).toBeTruthy();
  });
});
