import { isPlatformUrl, withSlash } from "./platform";

/**
 * Acting for a publisher account as its delegate (developer space).
 *
 * The signed-in account may be a delegate of other accounts (a group account,
 * for example). The core lists them (`GET <apiEndpoint>delegations/controlled`)
 * and issues a token on one of them (`POST <apiEndpoint>delegations/controlled/
 * <username>/token`) to the signed-in account's personal token. That token is
 * owner-equivalent on the other account and shared with every other client of
 * the same delegate, so the shell:
 *
 * - keeps it in memory only (never sessionStorage, localStorage, a URL, a log
 *   line or an error message), and obtains it again after a reload;
 * - sends it to a host of the platform only (the answer's endpoint is checked,
 *   its user-info part dropped);
 * - checks it with `access-info` before using it (a delegate token of the
 *   account picked, issued to the signed-in account);
 * - lets developer-space modules use it for the developer paths only;
 * - never ends it (`auth/logout` would end the delegate's other clients too).
 *
 * Only the choice (which account, for which signed-in account) is kept in this
 * tab's sessionStorage, so a reload stays on the same publisher.
 */

/** An account the signed-in account controls as an active delegate. */
export interface ControlledAccount {
  relId: string;
  username: string;
  hostSlug: string | null;
}

/** The token the core issued on a controlled account, after the endpoint check. */
export interface ActingCredentials {
  /** The controlled account's API endpoint: trailing slash, no user-info, on a host of the platform. */
  apiEndpoint: string;
  token: string;
}

/** The session the developer space acts with. In memory only. */
export interface ActingSession extends ActingCredentials {
  /** The controlled account. */
  username: string;
  /** The delegation relationship (what the core records as `delegate:<relId>`). */
  relId: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** The active rows of `delegations.listControlled` (`{ controlled: [{ relId, controlled: { username, hostSlug }, status }] }`). */
export function parseControlled(raw: unknown): ControlledAccount[] {
  const rows = isObject(raw) && Array.isArray(raw.controlled) ? raw.controlled : [];
  const out: ControlledAccount[] = [];
  for (const row of rows) {
    if (!isObject(row) || row.status !== "active" || !isObject(row.controlled)) continue;
    const relId = text(row.relId);
    const username = text(row.controlled.username);
    if (relId == null || username == null) continue;
    out.push({ relId, username, hostSlug: text(row.controlled.hostSlug) });
  }
  return out;
}

/**
 * The endpoint of a token answer, or null when it is not a host of the
 * platform. Its user-info part (where an endpoint may carry a token) is
 * dropped, as are a query and a fragment; a trailing slash is added.
 */
export function sanitizeEndpoint(raw: unknown, apiRoot: string): string | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const clean = withSlash(url.origin + url.pathname);
  return isPlatformUrl(clean, apiRoot) ? clean : null;
}

/**
 * Whether `access-info` answered with this token describes a delegate token
 * of the account picked (`controlled`), issued to the signed-in account:
 * `type: personal` and `delegation: { isDelegatedAccess: true,
 * controlledUsername, delegate: { username } }`, and the access's marker
 * `clientData.delegation: { kind: "delegate-pat", relId }` of the relationship
 * listed (the core answers both; anything missing fails). Usernames compare
 * without case.
 */
export function verifyActing(info: unknown, expected: { controlled: string; signedIn: string; relId: string }): boolean {
  if (!isObject(info) || info.type !== "personal") return false;
  const d = isObject(info.delegation) ? info.delegation : null;
  if (d == null || d.isDelegatedAccess !== true) return false;
  const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
  if (!same(d.controlledUsername, expected.controlled)) return false;
  if (!isObject(d.delegate) || !same(d.delegate.username, expected.signedIn)) return false;
  const marker = isObject(info.clientData) && isObject(info.clientData.delegation) ? info.clientData.delegation : null;
  return marker != null && marker.kind === "delegate-pat" && typeof marker.relId === "string" && marker.relId === expected.relId;
}

/**
 * An `access-info` answer as a module sees it: without the token the core
 * answers in it (nor an endpoint that may carry it). Other answers as they are.
 */
export function withoutCredentials<T>(path: string, answer: T): T {
  if (path.split(/[?#]/)[0] !== "access-info" || answer == null || typeof answer !== "object" || Array.isArray(answer)) return answer;
  const { token: _token, apiEndpoint: _endpoint, ...rest } = answer as Record<string, unknown>;
  return rest as T;
}

/** Code points of whitespace and control characters (C0, space, DEL, C1, the Unicode spaces and line separators, BOM). */
const UNSAFE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x20],
  [0x7f, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200b],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];

function hasUnsafeChar(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (UNSAFE_RANGES.some(([from, to]) => c >= from && c <= to)) return true;
  }
  return false;
}

/** Whitespace and control characters: a URL parser drops or trims them, so they never reach a path check. */
export const UNSAFE_PATH_CHARS = { test: hasUnsafeChar };

type Method = "GET" | "POST" | "PUT" | "DELETE";

/**
 * What a developer-space module may call with the acting token: the paths of
 * the developer API, the events and streams of the developer space, the
 * accesses (to list the team), `access-info` and the account's delegates. A
 * segment `*` stands for one id. Anything else is refused before any request.
 */
export const ACTING_PATHS: ReadonlyArray<{ path: string; methods: readonly Method[] }> = [
  { path: "oauth-apps", methods: ["GET", "POST"] },
  { path: "oauth-apps/*", methods: ["GET", "DELETE"] },
  { path: "oauth-apps/*/submit", methods: ["POST"] },
  { path: "oauth-apps/*/withdraw", methods: ["POST"] },
  { path: "oauth-apps/*/rotate-secret", methods: ["POST"] },
  { path: "oauth-apps/*/testers", methods: ["PUT"] },
  { path: "oauth-publisher", methods: ["GET"] },
  { path: "oauth-publisher/request", methods: ["POST"] },
  { path: "events", methods: ["GET", "POST"] },
  { path: "events/*", methods: ["GET", "PUT"] },
  { path: "streams", methods: ["GET", "POST"] },
  { path: "accesses", methods: ["GET"] },
  { path: "access-info", methods: ["GET"] },
  { path: "delegations/delegates", methods: ["GET"] },
];

/** One path segment an id may be: not empty, not `.` or `..`, no encoded dot, slash or backslash. */
function plainSegment(segment: string): boolean {
  return segment !== "" && segment !== "." && segment !== ".." && !/%(2e|2f|5c)/i.test(segment) && !segment.includes("\\");
}

/**
 * Whether a developer-space call may use the acting token. No whitespace or
 * control character anywhere (a URL parser removes tab and newline and trims
 * spaces, which would turn `.\t.` into `..`); the query string is not
 * otherwise looked at.
 */
export function actingPathAllowed(method: string | undefined, path: string): boolean {
  const m = (method ?? "GET").toUpperCase();
  if (UNSAFE_PATH_CHARS.test(path)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("/") || path.includes("\\")) return false;
  const segments = path.split(/[?#]/)[0].split("/");
  if (!segments.every(plainSegment)) return false;
  return ACTING_PATHS.some((entry) => {
    const pattern = entry.path.split("/");
    return (
      pattern.length === segments.length &&
      pattern.every((p, i) => p === "*" || p === segments[i]) &&
      (entry.methods as readonly string[]).includes(m)
    );
  });
}

/**
 * While acting, a request body is a JSON text only: a core reads a urlencoded
 * body's `_method` and `_json` as another method and body (its method
 * override), which would step outside the allow-list. No module sends another.
 */
export function actingBodyAllowed(init?: RequestInit): boolean {
  if (init?.body == null) return true;
  if (typeof init.body !== "string") return false;
  let type = "";
  try {
    type = new Headers(init.headers).get("content-type") ?? "";
  } catch {
    return false;
  }
  return type.split(";")[0].trim().toLowerCase() === "application/json";
}

/** This tab's choice of publisher: `{ signedIn, acting }` usernames, no credential. */
export const PUBLISHER_STORAGE_KEY = "platform-portal.publisher";

export function saveChoice(signedIn: string, acting: string, storage: Storage | null = safeSessionStorage()): void {
  try {
    storage?.setItem(PUBLISHER_STORAGE_KEY, JSON.stringify({ signedIn, acting }));
  } catch {
    // storage blocked: the choice holds for this page only
  }
}

/** The account the tab acted for, when the choice was made by the same signed-in account; else null. */
export function readChoice(signedIn: string, storage: Storage | null = safeSessionStorage()): string | null {
  try {
    const raw = JSON.parse(storage?.getItem(PUBLISHER_STORAGE_KEY) ?? "null") as unknown;
    if (!isObject(raw) || typeof raw.signedIn !== "string" || raw.signedIn.toLowerCase() !== signedIn.toLowerCase()) return null;
    return text(raw.acting);
  } catch {
    return null;
  }
}

export function clearChoice(storage: Storage | null = safeSessionStorage()): void {
  try {
    storage?.removeItem(PUBLISHER_STORAGE_KEY);
  } catch {
    // storage blocked
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
