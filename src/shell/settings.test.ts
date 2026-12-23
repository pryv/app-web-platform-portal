import { describe, expect, it } from "vitest";
import { isSupportedContract, parseCoreSettings } from "./coreSettings";
import { DEFAULT_LOCAL_SETTINGS, DEFAULT_RECOVERY_URL, loadLocalSettings, parseLocalSettings } from "./localSettings";

describe("[CSET] core portal settings", () => {
  it("[CSET1] narrowed: unknown spaces dropped, missing spaces = both, missing lists = empty", () => {
    expect(parseCoreSettings({ contract: 1, spaces: ["admin", "other"], modules: { disabled: ["x", 3] } })).toEqual({
      contract: 1,
      spaces: ["admin"],
      modules: { disabled: ["x"], order: [] },
      developer: null,
    });
    expect(parseCoreSettings({ contract: 1 }).spaces).toEqual(["admin", "developer"]);
  });

  it("[CSET3] the developer policy: curated or delegated, anything else is absent", () => {
    expect(parseCoreSettings({ contract: 1, developer: { registration: "delegated", whoMayRegister: "anyAccount" } }).developer).toEqual({
      registration: "delegated",
      whoMayRegister: "anyAccount",
    });
    expect(parseCoreSettings({ contract: 1, developer: { registration: "curated" } }).developer).toEqual({
      registration: "curated",
      whoMayRegister: null,
    });
    expect(parseCoreSettings({ contract: 1, developer: { registration: "open" } }).developer).toBeNull();
    expect(parseCoreSettings({ contract: 1, developer: "delegated" }).developer).toBeNull();
  });

  it("[CSET2] an unknown or missing contract is refused", () => {
    expect(isSupportedContract(parseCoreSettings({ contract: 1 }).contract)).toBe(true);
    expect(isSupportedContract(parseCoreSettings({ contract: 2 }).contract)).toBe(false);
    expect(isSupportedContract(parseCoreSettings(null).contract)).toBe(false);
  });
});

describe("[LSET] local settings.json", () => {
  it("[LSET1] valid keys kept, others ignored", () => {
    expect(
      parseLocalSettings({
        platform: { apiRoot: "https://reg.example.com" },
        session: { idleMinutes: 5 },
        theme: { default: "dark" },
        debug: { showGatedModules: true },
      }),
    ).toEqual({ apiRoot: "https://reg.example.com/", idleMinutes: 5, theme: "dark", recoveryUrl: DEFAULT_RECOVERY_URL, showGatedModules: true });
    expect(parseLocalSettings({ platform: { apiRoot: "http://reg.example.com/" }, session: { idleMinutes: 600 } })).toEqual(
      DEFAULT_LOCAL_SETTINGS,
    );
    expect(parseLocalSettings({ platform: { apiRoot: "http://localhost:3000/" } }).apiRoot).toBe("http://localhost:3000/");
  });

  it("[LSET2] fetched next to the bundle; a miss leaves the defaults", async () => {
    const seen: string[] = [];
    const ok = (async (url: RequestInfo | URL) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ theme: { default: "light" } }));
    }) as typeof fetch;
    expect((await loadLocalSettings("/admin/", ok)).theme).toBe("light");
    expect(seen).toEqual(["/admin/settings.json"]);
    const miss = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    expect(await loadLocalSettings("/", miss)).toEqual(DEFAULT_LOCAL_SETTINGS);
    const broken = (async () => {
      throw new Error("down");
    }) as typeof fetch;
    expect(await loadLocalSettings("/", broken)).toEqual(DEFAULT_LOCAL_SETTINGS);
  });
});
