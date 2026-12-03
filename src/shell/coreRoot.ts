import { BOOT_FETCH_TIMEOUT_MS } from "./localSettings";
import { isPlatformUrl, withSlash, type PlatformLocation } from "./platform";

/**
 * Where the portal sends its `/system/*` calls: a core's own address.
 *
 * A core answers `/system/*` on its own host only. On the `reg.` host (and
 * `access.`, `mfa.`) it reads every path as `/reg/...`, so the API root of a
 * DNS-topology platform (`https://reg.<domain>/`) cannot serve them. A
 * configured `platform.apiRoot` and the dnsLess API root (the core itself) are
 * used as they are. In the DNS topology, without a configured API root:
 *
 *   1. the portal's own origin, when a core answers `/system/*` there (a
 *      proxy in front of the portal that routes `/system/` to a core), and it
 *      is a host of the platform (`https:`, under the API root's parent domain);
 *   2. else a core of the platform's hostings (`GET <apiRoot>hostings`, public,
 *      each hosting's `availableCore`), on the platform's hosts only, never a
 *      `reg.`, `access.` or `mfa.` host, the first that answers;
 *   3. else none: the `/system/*` calls fail and the portal says the platform
 *      cannot be reached (`platform.apiRoot` in `settings.json` then names a core).
 *
 * A core "answers" when `GET <root>system/setup/status` (public, the first call
 * of the boot) gives a setup status. A hosted site answers that path with its
 * own 404, a development server with its page: neither is taken for a core.
 */
export async function findSystemRoot(
  platform: PlatformLocation,
  ownOrigin: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): Promise<string | null> {
  if (platform.topology !== "dns") return platform.apiRoot;
  const own = withSlash(ownOrigin);
  if (!isRegMappedHost(own) && isPlatformUrl(own, platform.apiRoot) && (await answersSystem(own, fetchImpl))) return own;
  const candidates = await hostingCores(platform.apiRoot, fetchImpl);
  for (const candidate of candidates) {
    if (await answersSystem(candidate, fetchImpl)) return candidate;
  }
  return null;
}

/** Hosts a core reads as `/reg/...`: never a root for `/system/*`. */
const REG_MAPPED_LABELS = ["reg", "access", "mfa"];

export function isRegMappedHost(url: string): boolean {
  try {
    return REG_MAPPED_LABELS.includes(new URL(url).hostname.split(".")[0].toLowerCase());
  } catch {
    return true;
  }
}

/**
 * The cores the hostings name (`regions.<r>.zones.<z>.hostings.<h>.availableCore`),
 * in order, without duplicates: platform hosts only, no user-info, no `reg.`.
 */
export function coresOfHostings(body: unknown, apiRoot: string): string[] {
  const out: string[] = [];
  for (const region of valuesOf(objectOf(body)?.regions)) {
    for (const zone of valuesOf(objectOf(region)?.zones)) {
      for (const hosting of valuesOf(objectOf(zone)?.hostings)) {
        const h = objectOf(hosting);
        if (h == null || h.available === false || typeof h.availableCore !== "string") continue;
        const core = coreUrl(h.availableCore, apiRoot);
        if (core != null && !out.includes(core)) out.push(core);
      }
    }
  }
  return out;
}

function coreUrl(raw: string, apiRoot: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "") return null;
  const clean = withSlash(url.origin + url.pathname);
  if (isRegMappedHost(clean) || !isPlatformUrl(clean, apiRoot)) return null;
  return clean;
}

async function hostingCores(apiRoot: string, fetchImpl: typeof fetch): Promise<string[]> {
  const body = await getJson(apiRoot + "hostings", fetchImpl);
  return body == null ? [] : coresOfHostings(body, apiRoot);
}

async function answersSystem(root: string, fetchImpl: typeof fetch): Promise<boolean> {
  const body = objectOf(await getJson(root + "system/setup/status", fetchImpl));
  return typeof objectOf(body?.setup)?.state === "string";
}

/** An unauthenticated GET: the JSON body of a 2xx answer, else null. Never throws, never waits past the boot timeout. */
async function getJson(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BOOT_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { credentials: "omit", redirect: "manual", cache: "no-store", signal: controller.signal });
    if (!response.ok || response.type === "opaqueredirect") return null;
    return JSON.parse(await response.text()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function objectOf(raw: unknown): Record<string, unknown> | null {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

function valuesOf(raw: unknown): unknown[] {
  const o = objectOf(raw);
  return o == null ? [] : Object.values(o);
}
