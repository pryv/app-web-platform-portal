/**
 * The deployment's `settings.json`, served next to the bundle. With the
 * default `proxy:` set-up it comes from the published build and holds
 * defaults only: per-platform choices (spaces, disabled modules, order) come
 * from the core (`GET /system/portal/settings`). A custom build or a
 * `static:` folder may set:
 *
 *   {
 *     "platform": { "apiRoot": "https://core-a.example.com/" },
 *     "session": { "idleMinutes": 15 },
 *     "theme": { "default": "system" },
 *     "debug": { "showGatedModules": false }
 *   }
 *
 * Every key is optional; a miss, a malformed body or a hang leaves the defaults.
 */

export type ThemeChoice = "light" | "dark" | "system";

export interface LocalSettings {
  apiRoot: string | null;
  idleMinutes: number;
  theme: ThemeChoice;
  showGatedModules: boolean;
}

export const DEFAULT_IDLE_MINUTES = 15;
export const BOOT_FETCH_TIMEOUT_MS = 4000;

export const DEFAULT_LOCAL_SETTINGS: LocalSettings = {
  apiRoot: null,
  idleMinutes: DEFAULT_IDLE_MINUTES,
  theme: "system",
  showGatedModules: false,
};

function objectOf(raw: unknown): Record<string, unknown> | null {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/** Narrow an untrusted body onto `LocalSettings`. */
export function parseLocalSettings(raw: unknown): LocalSettings {
  const out: LocalSettings = { ...DEFAULT_LOCAL_SETTINGS };
  const json = objectOf(raw);
  if (json == null) return out;
  const apiRoot = objectOf(json.platform)?.apiRoot;
  if (typeof apiRoot === "string") {
    try {
      const url = new URL(apiRoot);
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.protocol === "https:" || (url.protocol === "http:" && loopback)) {
        out.apiRoot = url.href.endsWith("/") ? url.href : url.href + "/";
      }
    } catch {
      // ignored: not a URL
    }
  }
  const idle = objectOf(json.session)?.idleMinutes;
  if (typeof idle === "number" && Number.isFinite(idle) && idle >= 1 && idle <= 60) out.idleMinutes = idle;
  const theme = objectOf(json.theme)?.default;
  if (theme === "light" || theme === "dark" || theme === "system") out.theme = theme;
  if (objectOf(json.debug)?.showGatedModules === true) out.showGatedModules = true;
  return out;
}

/** Fetch `<base>settings.json`. Never throws, never waits past BOOT_FETCH_TIMEOUT_MS. */
export async function loadLocalSettings(basePath: string, fetchImpl: typeof fetch = fetch): Promise<LocalSettings> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BOOT_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${basePath}settings.json`, { cache: "no-cache", signal: controller.signal });
    return parseLocalSettings(response.ok ? await response.json() : null);
  } catch {
    return { ...DEFAULT_LOCAL_SETTINGS };
  } finally {
    clearTimeout(timer);
  }
}

/** Write the theme onto `<html data-theme>` (removed for `system`, which follows the OS). */
export function applyTheme(choice: ThemeChoice, root: HTMLElement = document.documentElement): void {
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
}
