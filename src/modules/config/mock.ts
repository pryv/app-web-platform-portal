import { ApiError } from "../../contract";
import { defineMock, type MockCall, type MockRoute } from "../../contract/mock";
import type { FloorOrder } from "./api";
import { DEFAULT_HOSTING, hostingKeys, modelProblem, placeOf, toModel } from "./hostings";
import { ABUSE_MIN, MAIL_KINDS, MAIL_TEMPLATE_KEYS, PORTAL_APP_ID, TRUSTED_APPS_KEY, entryTrusts, parseOriginPattern, trustedAppEntries, trustedEntryProblem } from "./keys";

/**
 * Mock routes of the platform configuration (`npm run dev:mock`, tests), with
 * the server's shapes: `GET admin/platform-config` answers `{ rev, entries,
 * coresBehind }`, `PUT` takes `{ value, ifRev? }`, `DELETE` takes `?ifRev=`.
 * Besides the six `service.*` keys a current core holds, the seed carries the
 * app-registration (`oauth.clientRegistration.*`) and portal (`portal.*`) keys
 * of the next core release, with a key pinned to this core's files
 * (`pinnedLocal`), one that cannot apply here (`notApplied`) and one the
 * operator locked (`locked`).
 *
 * From the core release after 2.0.0-rc.98: the list adds `restartPending`
 * / `hostRestartPending`, a `PUT` takes `validateOnly` (every check, nothing
 * written, no step-up), owner-only keys need `config:security`, a value the
 * key's `crossCheck` refuses answers 400 `platform-config-cross-check`;
 * `GET admin/platform-config/history` lists the recorded changes (newest
 * first, `revertible` or `notRevertible`); `POST|GET admin/core/restart-workers`
 * restart a core's workers and tell how far it is (each read finds one more
 * worker replaced; `restartPlan` says how a core's next one goes), with
 * `masterStartedAt` in every state. A key of no known release is removed under
 * `config:security`.
 *
 * From the core release after 2.0.0-rc.99: the sign-in page and portal keys
 * (owner-only, step-up; the empty string reads as none for `portal.site`,
 * `portal.url`, `oauth.consentUrl`, `access.returnOrigins`); a write, dry run
 * or removal of `portal.site`, `portal.url` or `portal.cors.allowedOrigins`
 * after which the called core would refuse the portal's origin
 * (`portalOrigin` in the state) answers 409 `would-lock-out` `{ key, origin }`;
 * `POST admin/platform-config/seed` `{ keys }` copies the called core's own
 * values where no store value exists (`{ written, skipped, entries, rev }`).
 * Each core may have its own files' values (`localByCore`) and store values
 * it does not apply (`notAppliedByCore`).
 *
 * From the core release after 2.0.0-rc.100: the data policy keys (what a
 * deletion keeps, uploads, webhooks, account limits, email verification,
 * auto-deletion, what an erasure leaves), with their schemas' bounds, their
 * owner-only / step-up marks, the keys read when the workers start
 * (`restart`), the managed store's keys (capability `managedStorage`), the
 * cross-checks of auto-deletion (a problem the current values do not have),
 * of the registration gate (refused while the called core's mail is not
 * configured: `mailConfigured`), the abuse limits of email verification
 * (step-up, never 0 through the store), and the erasure records' retention a
 * store value applies on a core only when at least that core's files'
 * (`localCheck`) and may only be lengthened through the store (`lengthenOnly`:
 * a lower value, 0 to days or a removal answers 409
 * `platform-config-lengthen-only` `{ key, current }`, the dry run too).
 * Access tracking and username changes are owner-only. The private webhook
 * receivers stay in the files (not a key of the store).
 *
 * From the core release after 2.0.0-rc.102: the services keys (the mail
 * switches, breaker, templates, link hosts and sender; Let's Encrypt; the
 * OAuth token lifetimes, developer terms, limits and audiences, the client
 * metadata documents; cross-account messaging; delegation; shared secrets;
 * the setup), with their flags and part of their cross-checks (a mail
 * switched on needs its page, a link host wildcard on a public suffix, the
 * member access lifetimes, shared secrets off while `sso.enabled` is in the
 * called core's files, metadata clients accepted without the client
 * template's scope in the files) and the files floor of
 * `letsEncrypt.enabled` (a row false does not apply on a core whose files say
 * true; true does not apply on a core whose files give an unset
 * `letsEncrypt.atRestKey`). A key the store cannot hold is read from the
 * called core's files in `localByCore`.
 *
 * From the core release after 2.0.0-rc.103: the sign-in policy keys
 * (password rules, failed password limits, session lifetimes, trusted apps,
 * administrator sessions, second factor), owner-only with a step-up, with
 * their schemas' bounds (a limiter never laxer than the release's default,
 * the switches at their strict value only). A core's own value
 * (`localByCore`, never the release's default) is a minimum: the list
 * answers `floor`, `localFloor` and, for a store value laxer than it,
 * `clampedBy` with `notApplied`; the dry run answers `wouldApplyHere` (and
 * `clampedBy`). A value of `auth.trustedApps` that would no longer trust the
 * portal from `requestOrigin` answers 409 `would-lock-out` `{ key, origin,
 * appId }` (a removal: checked on the called core's files); a write of
 * `admin.session.requireMfa` or `services.mfa.active` while `secondFactor`
 * is false answers 409 `would-lock-out` `{ key, secondFactor: false }`, but
 * `services.mfa.active` turned on through the session's home core
 * (`homeCore`) where it is off (accepted, with a warning). Trusted-apps
 * writes answer `warnings` (every wildcard entry, a sign-in page no entry
 * trusts). `GET admin/session` answers `secondFactor`.
 *
 * From the core release after 2.0.0-rc.104: the hostings hierarchy
 * (`hostings`, one object, owner-only with a step-up, read at use). A write,
 * its dry run, the removal of its row or a seed that would leave a core's
 * hosting (the mock platform's cores, and `coreHostings`) or an active
 * administrator grant's scope (`grants`) out of the hierarchy answers 409
 * `platform-config-in-use` `{ key, cores, coresTotal, grants, grantsTotal }`
 * (20 of each at most); a hierarchy that drops a region an OAuth client is
 * restricted to (`clientRegions`) answers a warning.
 *
 * From the core release after 2.0.0-rc.107: the keys read at boot from the
 * boot cache (`early` in both lists: the integrity switches, the log levels of
 * a core), whose row is not applied on a core without a boot cache
 * (`bootCacheByCore`); each core's list answers `bootCache`; the removal of
 * the row of a key the boot checks require (`BOOT_REQUIRED_KEYS`) answers 409
 * `core-config-boot-required` `{ key }` unless `?force=true` (a malformed
 * `force` answers 400), on the platform and per-core routes.
 *
 * The same release also has the rows of hosted sites (`hostedSites`) and
 * adapter routes (`adapterRoutes`): owner-only with a step-up, read when the
 * workers start, merged by name with each core's files (`merges`: the list's
 * `effective` is the files' entries with the row's over them). A row naming a
 * site of the called core's files answers 400 `platform-config-cross-check`
 * (not applied on such a core); a site name a core id or `siteNamesHeld`
 * holds answers 409 `hosted-site-name-in-use` `{ key, names }`; a routes row
 * none of whose routes has an upstream in a core's files is not applied
 * there. A value the key's own check refuses (`valueCheck`: a site's host,
 * a route's path, a log level `error` in a row of a core) answers 400 with
 * its reason in the message.
 *
 * Each core keeps the history of its own rows (`coreHistory`, its last 100
 * changes, a secret or sensitive value by its fingerprint only):
 * `GET admin/core-config/:coreId/history` answers `{ coreId, entries }`,
 * newest first, each change `revertible` or `notRevertible` as the core's
 * `coreRevertProblem` says. A revert is the change's `before` written back
 * through `PUT` (or `DELETE` when it is null), with the same checks.
 */

export interface MockKeyDef {
  /** What the core's own files say (null: nothing). */
  local: unknown;
  appliesAt: "live" | "restart" | "host-restart";
  sensitive?: boolean;
  stepUp?: boolean;
  /** A write also needs `config:security`. */
  ownerOnly?: boolean;
  capability: string;
  locked?: boolean;
  pinnedLocal?: boolean;
  notApplied?: string;
  /** Accepted values, checked like a closed schema. */
  check?: (value: unknown) => string | null;
  /**
   * The key's own check of a value its schema (`check`) accepts: refused 400 with its reason in the message
   * (`The value of "<key>" is refused: <reason>.`, `errors: [{ code: "VALUE_REFUSED" }]`), as the core's `valueCheck`.
   */
  valueCheck?: (value: unknown) => string | null;
  /**
   * What the value would break in the core's configuration (`crossCheck`, `effective`: what the called core reads
   * of another key; `local`: the called core's own files' value of the key): refused with these problems.
   */
  crossCheck?: (value: unknown, effective: (key: string) => unknown, local?: unknown) => string[];
  /** An object row the cores merge by name with their files' value (each name of the row over the files' entry). */
  merges?: true;
  /** The local value is the release's default (a take-over skips it). */
  localIsDefault?: boolean;
  /**
   * Why a store value cannot apply on a core with this local value (the
   * core's `localCheck`), or null; `files` reads another key of that core's
   * files (`localByCore`, undefined when not given).
   */
  localCheck?: (local: unknown, value: unknown, files: (key: string) => unknown) => string | null;
  /** Why replacing the row holding `current` by `next` (undefined: removing it) is refused (the core's `lengthenOnly`), or null. */
  lengthenOnly?: (current: unknown, next: unknown) => string | null;
  /** A sign-in policy key: which way is stricter (a core's own value is a minimum). */
  floor?: FloorOrder;
  /** A store value makes administrators need a second factor (the lockout guard of a session without one). */
  adminMfa?: true;
  /** A platform key that also takes a row of one core (the mail sender). */
  perCore?: true;
  /** A key of a core whose write needs `config:security` held at scope platform (`core.hosting`), and a recent second factor. */
  platformScope?: true;
  /** A row of a core refused when its `localCheck` refuses it (409 `platform-config-lengthen-only` `{ key, local }`). */
  lengthenOnlyLocal?: true;
  /** Read at boot from the core's boot cache (`early`): not applied on a core without one. */
  early?: true;
  /**
   * A secret: its row holds a sealed object (`{ sealed, fp, ... }`, never the
   * value), no route answers the value (a fingerprint instead), owner only
   * with a recent second factor. `boundTo`: the keys of the same core that say
   * where it is sent (a change of one of them is refused unless `clearSecrets`).
   */
  secret?: true | { boundTo: string[] };
}

/** A core's boot cache, as `bootCache` of its list answers it. */
export interface MockBootCache {
  enabled: boolean;
  present: boolean;
  rev: number | null;
  writtenAt: number | null;
  problem: string | null;
  usedAtBoot: boolean;
  bootRev: number | null;
  dropped: string[];
}

/**
 * The keys the cores' boot checks require: the removal of their row answers
 * 409 `core-config-boot-required` `{ key }` unless `force=true` (platform and
 * per-core routes alike).
 */
export const BOOT_REQUIRED_KEYS: readonly string[] = [
  "service.name",
  "service.home",
  "service.support",
  "service.terms",
  "service.eventTypes",
  "auth.passwordResetPageURL",
  "auth.emailVerificationPageURL",
  "auth.trustedApps",
];

/** The keys that decide the origins a core accepts portal calls from (`portalOrigin`). */
const PORTAL_ORIGIN_KEYS = ["portal.site", "portal.url", "portal.cors.allowedOrigins"];

/** A value of the change history: the value, a sensitive one (presence only), or null (no row). */
export type MockHistoryValue = { value: unknown } | { set: true; fingerprint?: string } | null;

export interface MockHistoryEntry {
  rev: number;
  at: number;
  updatedBy: { kind: string; userId?: string; coreId: string };
  changes: Array<{ key: string; before: MockHistoryValue; after: MockHistoryValue }>;
}

/** A core's last restart of its workers, as `GET admin/core/restart-workers` answers it. */
export interface MockRestart {
  state: "idle" | "running" | "done" | "failed";
  startedAt?: number;
  finishedAt?: number;
  total?: number;
  replaced?: number;
  error?: string;
}

/**
 * How a core's next restart goes: `fail` (a new worker exits), `no-master`
 * (503), `no-answer` (503 `noAnswer`, the restart starts all the same),
 * `no-answer-lost` (503 `noAnswer`, nothing starts), `service-restart` (the
 * service restarts on its host meanwhile), `unreachable` (the core does not
 * answer, until the plan is removed).
 */
export type MockRestartPlan = "fail" | "no-master" | "no-answer" | "no-answer-lost" | "service-restart" | "unreachable";

export interface MockRow {
  value: unknown;
  updatedAt: number;
  updatedBy: { kind: string; userId?: string; coreId: string };
}

export interface ConfigMockState {
  rev: number;
  keys: Record<string, MockKeyDef>;
  rows: Record<string, MockRow>;
  /** The revision each core's processes run. */
  coreRevs: Record<string, number>;
  /** The last revisions that changed a value read at start: by the workers (`rev`), by the main process (`hostRev`). */
  restartRev: number;
  hostRestartRev: number;
  /** The revision each core's workers started with (`bootRev`), and its main process (`hostBootRev`). */
  bootRevs: Record<string, number>;
  hostBootRevs: Record<string, number>;
  /** Each core's last restart of its workers. */
  restarts: Record<string, MockRestart>;
  /** How a core's next restart goes (else it succeeds). */
  restartPlan: Record<string, MockRestartPlan>;
  /** When each core's main process started (default: long ago). */
  masterStarted: Record<string, number>;
  /** Recorded changes, oldest first (the core keeps the last 100). */
  history: MockHistoryEntry[];
  /** A core's own files' value of a key, when it differs from `keys[key].local`. */
  localByCore: Record<string, Record<string, unknown>>;
  /** A store value a core does not apply (`notApplied`, why), besides the key's own `notApplied`. */
  notAppliedByCore: Record<string, Record<string, string>>;
  /**
   * The `Origin` the portal calls the cores from, when it is not one of the
   * core's own (null: same origin, or no `Origin`): the lockout guard of the
   * portal keys refuses a change after which a core would refuse it.
   */
  portalOrigin: string | null;
  /** Whether the cores' mail is configured (the registration gate's cross-check). */
  mailConfigured: boolean;
  /** The `Origin` of the portal's requests (the trusted-apps guard), or null: no origin, no check. */
  requestOrigin: string | null;
  /** Whether the sign-in behind the administrator session passed a second factor. */
  secondFactor: boolean;
  /** The administrator session's home core. */
  homeCore: string;
  /** Keys a core pins to its own files (`platform.configStore.localOnly`), besides a key's own `pinnedLocal` (read by the other cores' lists). */
  pinnedByCore: Record<string, string[]>;
  /** The hosting each core's files name, besides the mock platform's cores (a core not joined yet, one this portal does not list). */
  coreHostings: Record<string, string>;
  /** The active administrator grants (the hostings guard reads their scopes). */
  grants: Array<{ userId: string; role: string; scope: string }>;
  /** The regions each OAuth client or publisher is restricted to (a hierarchy that drops one warns). */
  clientRegions: string[][];
  /** The keys of the cores only (`family: core`); the platform keys marked `perCore` take a row of a core too. */
  coreKeys: Record<string, MockKeyDef>;
  /** The rows of each core (`core-config/<coreId>/<key>`). */
  coreRows: Record<string, Record<string, MockRow>>;
  /** The last revisions that changed a value read at start by each core's workers (`rev`) or main process (`hostRev`), by a row of that core. */
  coreRestartRevs: Record<string, { rev: number; hostRev: number }>;
  /** The recorded changes of each core's rows, oldest first (each core keeps its last 100). */
  coreHistory: Record<string, MockHistoryEntry[]>;
  /** What `GET admin/session` answers as the permissions on a core, when not those of the call (the test harness gives every core the same). */
  permissionsByCore: Record<string, string[]>;
  /** Cores of an earlier release: the per-core routes answer 404 there. */
  earlierRelease: string[];
  /** Cores whose operator locks the capability `coreConfig` (lockdown): their rows are locked. */
  coreConfigLocked: string[];
  /** A core's boot cache, when it differs from a usable file at the core's revision it started on (`enabled: false`: no cache). */
  bootCacheByCore: Record<string, Partial<MockBootCache>>;
  /** Names the platform holds besides the cores' ids (a hosted site of a row may not take them): the name, in lower case, and its holder. */
  siteNamesHeld: Record<string, "account" | "core" | "dns-name">;
  /** The cores' `auth.keyRoot` is set (false: a platform secret is refused, 409 `platform-config-key-root-unset`). */
  keyRootSet: boolean;
  /** A core whose files lack `core.secretsKey` (false): its secrets are refused (409 `core-secrets-key-missing`) and its rows do not open. */
  secretsKeyByCore: Record<string, boolean>;
  /** Cores that take no secret from the store (`platform.configStore.secrets: false`). */
  secretsOffByCore: string[];
  /** Secret keys whose removal after a change of their destination fails (`clearSecrets`): the row stays, answered in `notClearedSecrets`. */
  clearFails: string[];
  /**
   * The stored OpenID Connect signing keys (`oauth.signingKeys`), by their public part only: the mock never holds a
   * private key. Kept with the row of the key (`rows`), which holds its fingerprint.
   */
  signingKeys: MockSigningKey[];
  /** Each core's release for the signing keys (`readsRow: false`: an earlier release, no route, refused unless forced). */
  signingCores: Record<string, { release?: string; readsRow?: boolean }>;
  /** Cores that did not load the current revision (`behind`). */
  signingBehind: string[];
  /** Cores where the stored keys do not open (another key root). */
  signingUnopened: string[];
  /** The keys of a core's files (kid and thumbprint), used there when no row applies. */
  signingFileKeys: Record<string, Array<{ kid: string; thumbprint: string }>>;
  /** Added to the clock of the signing-key acts (ms): tests move time forward. */
  clockOffset: number;
  /** A change of the key root is declared: a platform secret write is refused unless `force` (409 `platform-config-key-root-change-declared`). */
  keyRootChangeDeclared: boolean;
}

/** A stored signing key, as the mock keeps it (never a private key). */
export interface MockSigningKey {
  kid: string;
  thumbprint: string;
  createdAt: number;
  signingSince?: number;
  signedUntil?: number;
}

/** A sealed secret as the mock store holds it: a fingerprint and the destination it was sealed for, never the value. */
interface MockSealed {
  sealed: "v1";
  fp: string;
  /** The core whose key seals it (`platform`: the key root every core holds). */
  sealedFor: string;
  /** The destination values (`boundTo`) at write, as JSON. */
  dest?: string;
  /** `sso.providers`: the public members of each provider and the fingerprint of its client secret (never the secret). */
  providers?: Record<string, MockProvider>;
}

/** A stored sign-in provider as the mock keeps it. */
interface MockProvider {
  issuer: string;
  clientId: string;
  label?: string;
  secretFp: string;
}

const isSealed = (v: unknown): v is MockSealed => isObj(v) && v.sealed === "v1" && typeof v.fp === "string";
const boundToOf = (def: MockKeyDef): string[] => (typeof def.secret === "object" ? def.secret.boundTo : []);

/** A keyed-hash stand-in (FNV-1a, 8 hex): equal for the same scope, key and value, of no use to recover the value. */
export function mockFingerprint(scope: string, key: string, value: unknown): string {
  let h = 0x811c9dc5;
  for (const c of `${scope}\u0000${key}\u0000${JSON.stringify(value)}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** The view of a sealed row: presence and fingerprint, never the value. */
const sealedView = (v: unknown) => (isSealed(v) ? { set: true, fingerprint: v.fp } : { set: true });

/** The view of a clear value of a core's files: presence and its fingerprint under the family's key. */
const localSecretView = (scope: string, key: string, value: unknown) => (value == null || value === "" ? { set: false } : { set: true, fingerprint: mockFingerprint(scope, key, value) });

/** As the core's `secretWriteRefusal`: no secret written through a core that takes none, nor without the key that seals it. */
function secretWriteCheck(s: ConfigMockState, coreId: string, key: string, family: "platform" | "core"): void {
  if (s.secretsOffByCore.includes(coreId)) {
    throw new ApiError(
      403,
      "platform-config-secrets-off",
      `This core takes no secret from the platform store (platform.configStore.secrets: false): "${key}" is not written through it. Write it through another core, or set it in this core's files.`,
      { key },
    );
  }
  if (family === "platform" && !s.keyRootSet) {
    throw new ApiError(409, "platform-config-key-root-unset", "auth.keyRoot is not set on this core: a platform secret is sealed under the key root only (set auth.keyRoot first).", { key });
  }
  if (family === "core" && s.secretsKeyByCore[coreId] === false) {
    throw new ApiError(409, "core-secrets-key-missing", "core.secretsKey is not set on this core: add a generated line core.secretsKey to its files, restart it, then set the secret again.", { key });
  }
}

/** As the core's `valueRefusal` of a secret: the places refused only, never the value. */
function checkSecretValue(key: string, def: MockKeyDef, value: unknown): void {
  const problem = def.check?.(value) ?? null;
  if (problem == null) return;
  const path = problem.startsWith("/") ? `#${problem.split(" ")[0]}` : "#";
  throw new ApiError(400, "invalid-parameters-format", `The value of "${key}" does not match its schema (a secret: the value is not quoted).`, { key, secret: true, paths: [path] });
}

const URL_RE = /^https?:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/;
const httpUrl = (v: unknown) => (typeof v === "string" && URL_RE.test(v) ? null : "must be an http(s) URL");
const urlOrNone = (v: unknown) => (v === "" ? null : httpUrl(v));
/** As the core's page check: an address holding REPLACE is a placeholder of the files. */
const notPlaceholder = (v: unknown) => (typeof v === "string" && v.includes("REPLACE") ? ["the address is a placeholder (REPLACE): set the real one"] : []);
const listOf = (re: RegExp, what: string, max: number) => (v: unknown) =>
  Array.isArray(v) && v.length <= max && new Set(v).size === v.length && v.every((x) => typeof x === "string" && re.test(x)) ? null : `must be a list of ${what}`;
const HOST_RE = /^(?!.*:443$)[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?(:[0-9]{1,5})?$/;
const ORIGIN_RE = /^https?:\/\/[a-z0-9]([a-z0-9._-]*[a-z0-9])?(:[0-9]{1,5})?$/;
const SIGN_IN = { appliesAt: "live", stepUp: true, ownerOnly: true, capability: "config" } as const;
const isSet = (v: unknown) => v != null && v !== "";
const SITE_AND_URL = "portal.site and portal.url are both set: the portal is either a site the cores serve or an address outside, not both";
const httpsUrl = (v: unknown) => (typeof v === "string" && /^https:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/.test(v) ? null : "must be an https URL");
const oneOf = (values: string[]) => (v: unknown) => (typeof v === "string" && values.includes(v) ? null : `must be one of ${values.join(", ")}`);
const idList = (values?: string[]) => (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && /^[a-z][a-z0-9-]*$/.test(x) && (values == null || values.includes(x)))
    ? null
    : values != null
      ? `must be a list of ${values.join(", ")}`
      : "must be a list of module ids";

// --- data policy keys (the core's schemas, flags and cross-checks) --- //

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 36500;
/** As the core's schema (ajv) words a refused number. */
const intIn = (min: number, max: number) => (v: unknown) =>
  typeof v !== "number" || !Number.isInteger(v) ? "must be integer" : v < min ? `must be >= ${min}` : v > max ? `must be <= ${max}` : null;
const bool = (v: unknown) => (typeof v === "boolean" ? null : "must be boolean");
const DATA = { appliesAt: "live", capability: "config" } as const;
const GUARDED = { ...DATA, stepUp: true, ownerOnly: true } as const;

/** The problems the boot finds in the auto-deletion settings (and access tracking), as the core words them. */
function autoDeletionProblems(get: (key: string) => unknown): string[] {
  const out: string[] = [];
  const a = (k: string) => get(`account.autoDeletion.${k}`);
  const [min, max, preset] = [a("inactivity.minDays"), a("inactivity.maxDays"), a("inactivity.defaultDays")];
  const num = (v: unknown): v is number => typeof v === "number";
  const lead = a("reminders.leadDays");
  if (Array.isArray(lead) && lead.some((v, i) => i > 0 && v >= lead[i - 1])) {
    out.push("account.autoDeletion.reminders.leadDays must be a non-empty list of positive day counts in strictly decreasing order, e.g. [60, 30, 7, 1].");
  }
  if (num(min) && num(max) && min > max) out.push(`account.autoDeletion.inactivity.minDays (${min}) is above inactivity.maxDays (${max}).`);
  if (num(preset) && num(min) && num(max) && (preset < min || preset > max)) {
    out.push(`account.autoDeletion.inactivity.defaultDays (${preset}) is outside inactivity.minDays..maxDays (${min}..${max}).`);
  }
  const [leadDays, notice] = [a("date.minLeadDays"), a("reminders.minNoticeDays")];
  if (num(leadDays) && num(notice) && leadDays < notice) {
    out.push(`account.autoDeletion.date.minLeadDays (${leadDays}) is below reminders.minNoticeDays (${notice}): a date that close could never be honoured.`);
  }
  if (a("enabled") !== false && num(preset) && get("accessTracking.isActive") === false) {
    out.push("account.autoDeletion.inactivity.defaultDays is set while accessTracking.isActive is false: inactivity cannot be measured. Turn access tracking on or remove the preset.");
  }
  return out;
}

/** As the core: a write is refused for the problems its value adds to the called core's configuration. */
const addedProblems =
  (key: string, problems: (get: (k: string) => unknown) => string[]) =>
  (value: unknown, effective: (k: string) => unknown): string[] => {
    const before = new Set(problems(effective));
    return problems((k) => (k === key ? value : effective(k))).filter((p) => !before.has(p));
  };

/** The abuse limits of email verification: step-up, and never 0 (off) through the store (`ABUSE_MIN` of keys.ts). */
const ABUSE = { ...DATA, stepUp: true } as const;

/**
 * As the core's `localCheck` of the erasure records' retention: a store value
 * applies on a core only when it keeps the records at least as long as that
 * core's files (else 1825 days); 0 (forever) applies everywhere, a core at 0
 * applies only 0. Compared with the files, not with the value in force.
 */
function ledgerRetention(local: unknown, value: unknown): string | null {
  const own = typeof local === "number" && Number.isInteger(local) && local >= 0 ? local : 1825;
  if (value === 0 || typeof value !== "number") return null;
  if (own === 0) return "this core keeps the erasure records forever (its own files): a row applies here only when it keeps them forever (0)";
  return value < own ? `this core keeps the erasure records ${own} days (its own files): a row applies here only when it keeps them at least as long` : null;
}

/**
 * As the core's `ledgerRetentionLengthenOnly`: the row in force may only be
 * lengthened; 0 is forever, so 0 to a number of days is a lowering; removing
 * the row is refused too.
 */
const SHORTEN_FROM_SHELL = "shorten it from a core's shell: bin/platform-config.js with --shorten-ledger-retention";
function ledgerLengthenOnly(current: unknown, next: unknown): string | null {
  if (current === undefined || typeof current !== "number" || !Number.isInteger(current) || current < 0) return null;
  const inForce = current === 0 ? "forever (0)" : `${current} days`;
  if (next === undefined) {
    return `the platform store keeps the erasure records ${inForce}: deleting the row would shorten the retention; a store write may only lengthen it (${SHORTEN_FROM_SHELL})`;
  }
  if (next === 0 || (current !== 0 && (next as number) >= current)) return null;
  return `the platform store keeps the erasure records ${inForce}: ${String(next)} days would shorten the retention; a store write may only lengthen it (${SHORTEN_FROM_SHELL})`;
}

/** As the core: a write or removal of a key that only lengthens, refused against the row in force (the dry run answers the same). */
function lengthenOnlyCheck(s: ConfigMockState, key: string, def: MockKeyDef, next: unknown): void {
  const row = s.rows[key];
  const why = def.lengthenOnly != null && row != null ? def.lengthenOnly(row.value, next) : null;
  if (why != null) {
    throw new ApiError(409, "platform-config-lengthen-only", `The value of "${key}" in the platform store may only be lengthened: ${why}.`, { key, current: row!.value });
  }
}

function dataPolicyKeys(): Record<string, MockKeyDef> {
  const keys: Record<string, MockKeyDef> = {
    "versioning.forceKeepHistory": { ...GUARDED, local: false, localIsDefault: true, check: bool },
    "versioning.deletionMode": { ...GUARDED, local: "keep-nothing", localIsDefault: true, check: oneOf(["keep-nothing", "keep-authors", "keep-everything"]) },
    "user-account.delete": {
      ...GUARDED,
      local: ["adminToken"],
      localIsDefault: true,
      check: (v) => (Array.isArray(v) && v.length <= 2 && new Set(v).size === v.length && v.every((x) => x === "adminToken" || x === "personalToken") ? null : "must be a list of adminToken, personalToken"),
    },
    // A value of this core's files (not the release's default): the take-over copies it.
    "uploads.maxSizeMb": { ...DATA, appliesAt: "restart", local: 100, check: intIn(1, 1024) },
    "uploads.maxFiles": { ...DATA, appliesAt: "restart", local: 10, localIsDefault: true, check: intIn(1, 100) },
    "webhooks.minIntervalMs": { ...DATA, local: 5000, localIsDefault: true, check: intIn(1000, DAY_MS) },
    "webhooks.maxRetries": { ...DATA, local: 5, localIsDefault: true, check: intIn(0, 100) },
    "webhooks.maxPerAccess": { ...DATA, local: 10, localIsDefault: true, check: intIn(0, 10000) },
    "webhooks.maxPerUser": { ...DATA, local: 100, localIsDefault: true, check: intIn(0, 100000) },
    "webhooks.maxScopes": { ...DATA, local: 20, localIsDefault: true, check: intIn(0, 1000) },
    "webhooks.requestTimeoutMs": { ...DATA, local: 10000, localIsDefault: true, check: intIn(1000, 120000) },
    "accessTracking.isActive": { ...GUARDED, appliesAt: "restart", local: true, localIsDefault: true, check: bool },
    "updates.ignoreProtectedFields": { ...DATA, local: false, localIsDefault: true, check: bool },
    "auth.usernameChangeLimit": { ...GUARDED, local: 2, localIsDefault: true, check: intIn(0, 100) },
    "managedStorage.onUserDelete": { ...GUARDED, capability: "managedStorage", local: "keep", localIsDefault: true, check: oneOf(["keep", "erase"]) },
    "managedStorage.retentionDays": { ...GUARDED, capability: "managedStorage", local: null, check: intIn(1, MAX_DAYS) },
    "accountErasure.ledger.retentionDays": {
      ...GUARDED,
      local: 1825,
      localIsDefault: true,
      check: intIn(0, MAX_DAYS),
      localCheck: ledgerRetention,
      lengthenOnly: ledgerLengthenOnly,
    },
    "account.maxEmails": { ...DATA, local: 5, localIsDefault: true, check: intIn(1, 20) },
    "account.emailVerification.tokenMaxAgeMs": { ...DATA, local: DAY_MS, localIsDefault: true, check: intIn(60000, 30 * DAY_MS) },
    "account.emailVerification.resendCooldownMs": { ...ABUSE, local: 300000, localIsDefault: true, check: intIn(ABUSE_MIN.cooldownMs, DAY_MS) },
    "account.emailVerification.codeMaxAttempts": { ...DATA, local: 5, localIsDefault: true, check: intIn(1, 20) },
    "account.emailVerification.codeFailuresPerDay": { ...DATA, local: 10, localIsDefault: true, check: intIn(1, 100) },
    "account.emailVerification.requireAtRegistration": {
      ...DATA,
      stepUp: true,
      local: false,
      localIsDefault: true,
      check: bool,
      crossCheck: (v, effective) =>
        v === true && effective("@mail") === false
          ? ["account.emailVerification.requireAtRegistration needs a complete mail configuration on this core: services.email is not configured"]
          : [],
    },
    "account.emailVerification.registrationCodeMaxAgeMs": { ...DATA, local: 600000, localIsDefault: true, check: intIn(60000, DAY_MS) },
    "account.emailVerification.registrationCodeMaxAttempts": { ...DATA, local: 5, localIsDefault: true, check: intIn(1, 20) },
    "account.emailVerification.registrationCodeResendCooldownMs": { ...ABUSE, local: 60000, localIsDefault: true, check: intIn(ABUSE_MIN.cooldownMs, DAY_MS) },
    "account.emailVerification.registrationCodeDailyLimit": { ...DATA, local: 10, localIsDefault: true, check: intIn(1, 1000) },
    "account.emailVerification.registrationCodeFailuresPerDay": { ...DATA, local: 20, localIsDefault: true, check: intIn(1, 1000) },
    "account.emailVerification.registrationProofMaxAgeMs": { ...DATA, local: 1800000, localIsDefault: true, check: intIn(60000, DAY_MS) },
    "account.emailVerification.registrationCodesPerIpPerHour": { ...ABUSE, local: 10, localIsDefault: true, check: intIn(ABUSE_MIN.count, 10000) },
    "account.emailVerification.addressesPerAccountPerDay": { ...ABUSE, local: 10, localIsDefault: true, check: intIn(ABUSE_MIN.count, 1000) },
    "account.storageUsed.intervalHours": { ...DATA, appliesAt: "restart", local: 24, localIsDefault: true, check: intIn(0, 8760) },
  };
  const auto: Array<[string, unknown, (v: unknown) => string | null, "live" | "restart"]> = [
    ["enabled", true, bool, "live"],
    ["dryRun", false, bool, "live"],
    ["inactivity.defaultDays", null, intIn(1, MAX_DAYS), "live"],
    ["inactivity.minDays", 90, intIn(1, MAX_DAYS), "live"],
    ["inactivity.maxDays", 3650, intIn(1, MAX_DAYS), "live"],
    ["inactivity.countAppUse", false, bool, "live"],
    ["userOverride", true, bool, "live"],
    ["allowUserOptOut", true, bool, "live"],
    ["date.minLeadDays", 14, intIn(1, MAX_DAYS), "live"],
    [
      "reminders.leadDays",
      [60, 30, 7, 1],
      (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 20 ? (v.map(intIn(1, MAX_DAYS)).find((p) => p != null) ?? null) : "must be a list of 1 to 20 whole numbers"),
      "live",
    ],
    ["reminders.minNoticeDays", 7, intIn(1, MAX_DAYS), "live"],
    ["sweepIntervalMs", 21600000, intIn(60000, 7 * DAY_MS), "restart"],
    ["maxDeletionsPerPass", 20, intIn(0, 100000), "live"],
    ["transfer.claimWindowDays", 90, intIn(1, MAX_DAYS), "live"],
  ];
  for (const [leaf, local, check, appliesAt] of auto) {
    const key = `account.autoDeletion.${leaf}`;
    keys[key] = { ...GUARDED, appliesAt, local, localIsDefault: local != null, check, crossCheck: addedProblems(key, autoDeletionProblems) };
  }
  keys["accessTracking.isActive"].crossCheck = addedProblems("accessTracking.isActive", autoDeletionProblems);
  return keys;
}

// --- services keys (mail, certificates, OAuth, messaging, delegation, shared secrets, setup) --- //

/** As ajv words a string its pattern refuses. */
const matching = (re: RegExp, max: number) => (v: unknown) =>
  typeof v !== "string" ? "must be string" : v.length > max ? `must NOT have more than ${max} characters` : re.test(v) ? null : `must match pattern "${re.source}"`;
const TEMPLATE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const EMAIL_RE = /^[^\s<>"@]+@[^\s<>"@]+$/;
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
/** A list of distinct strings each `item` accepts, at most `max`. */
const listWith = (item: (x: unknown) => string | null, max: number) => (v: unknown) => {
  if (!Array.isArray(v)) return "must be array";
  if (v.length > max) return `must NOT have more than ${max} items`;
  if (new Set(v.map((x) => JSON.stringify(x))).size !== v.length) return "must NOT have duplicate items";
  return v.map(item).find((p) => p != null) ?? null;
};
const hostName = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 260 && !/[\s/@]/.test(v) && !hasControl(v) ? null : "must be a host name");
const linkHost = (v: unknown) => (typeof v === "string" && v.length <= 255 && !/[\s/@:]/.test(v) && !hasControl(v) ? null : "must be a host name");
const metadataHost = matching(/^(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/, 260);
const shortName = matching(/^[A-Za-z0-9._-]+$/, 100);
const peer = (v: unknown) => {
  const p = (v ?? {}) as Record<string, unknown>;
  if (typeof v !== "object" || v == null || Array.isArray(v)) return "must be object";
  if (Object.keys(p).some((k) => k !== "host" && k !== "api")) return "must NOT have additional properties";
  return hostName(p.host) ?? (typeof p.api === "string" && /^https?:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/.test(p.api) ? null : "api must be an http(s) URL");
};

/**
 * As the core's `linkHostEntryProblem` (part): a wildcard on a domain others
 * get names under is refused.
 */
function linkHostsProblems(get: (k: string) => unknown): string[] {
  const value = get("services.email.templateLinkHosts");
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const name = String(entry).toLowerCase();
    if (!name.startsWith("*.")) return [];
    const host = name.slice(2);
    return !host.includes(".") || /^(co|com|org|net|ac|gov|edu)\.[a-z]{2}$/.test(host) || host === "github.io"
      ? [`services.email.templateLinkHosts: ${JSON.stringify(entry)} is a wildcard on a domain where others get names (list your own domain, or each host)`]
      : [];
  });
}

/** As the core's mail switch check (part): a mail switched on needs the page it links to on this core. */
function mailSwitchProblems(get: (k: string) => unknown): string[] {
  const on = (kind: string) => get("services.email.enabled") !== false && get(`services.email.send${kind}`) !== false;
  const missing = (k: string) => {
    const v = get(k);
    return typeof v !== "string" || v === "" || v.includes("REPLACE");
  };
  const out: string[] = [];
  if (on("ResetPassword") && missing("auth.passwordResetPageURL")) out.push("the password-reset mail needs auth.passwordResetPageURL, which this core does not have");
  if (on("VerifyEmail") && missing("auth.emailVerificationPageURL")) out.push("the email-verification mail needs auth.emailVerificationPageURL, which this core does not have");
  return out;
}

/** As the core: the shortest member access lifetime may not exceed the longest. */
function memberAccessTtlProblems(get: (k: string) => unknown): string[] {
  const [min, max] = [get("cmc.memberAccess.minTtl"), get("cmc.memberAccess.maxTtl")];
  return typeof min === "number" && typeof max === "number" && min > max
    ? [`cmc.memberAccess.minTtl (${min}) exceeds cmc.memberAccess.maxTtl (${max}): the longest lifetime of a member access would be raised to it`]
    : [];
}

/** As the core's client metadata check (part): accepting such clients needs the client template's scope in this core's files. */
function metadataProblems(get: (k: string) => unknown): string[] {
  const mode = get("oauth.clientMetadataDocuments.mode");
  const scope = get("oauth.clientMetadataDocuments.client.scope");
  return mode != null && mode !== "off" && (typeof scope !== "string" || scope === "")
    ? ["oauth.clientMetadataDocuments.client.scope is required: the maximum scope set, in the grammar of the installed OAuth extension"]
    : [];
}

/**
 * As the core's `localCheck` of `letsEncrypt.enabled`: the files are a floor
 * (false does not apply where the files say true), and true needs this core's
 * at-rest key (a core whose files give none in `localByCore` has one).
 */
function letsEncryptEnabled(local: unknown, value: unknown, files: (key: string) => unknown): string | null {
  if (value === false) {
    return local === true
      ? "letsEncrypt.enabled is true in the files of this core: a row may turn certificates on, not off, where the files turn them on (this core keeps renewing them)"
      : null;
  }
  const key = files("letsEncrypt.atRestKey");
  return value === true && key !== undefined && (typeof key !== "string" || key === "" || key === "REPLACE ME")
    ? "letsEncrypt.atRestKey (base64 of 32 bytes) is not set in the files of this core: certificates cannot be stored here"
    : null;
}

function servicesKeys(): Record<string, MockKeyDef> {
  const MAIL = { appliesAt: "live", capability: "config", localIsDefault: true } as const;
  const OAUTH = { appliesAt: "live", capability: "oauthClients", stepUp: true, localIsDefault: true } as const;
  const OAUTH_OWNER = { ...OAUTH, ownerOnly: true } as const;
  const keys: Record<string, MockKeyDef> = {
    "services.email.maxPerHour": { ...MAIL, stepUp: true, local: 500, check: intIn(1, 100000) },
    "services.email.templateLinkHosts": { ...MAIL, ...GUARDED, local: [], localIsDefault: true, check: listWith(linkHost, 100), crossCheck: addedProblems("services.email.templateLinkHosts", linkHostsProblems) },
    "services.email.from.name": {
      ...MAIL,
      ...GUARDED,
      appliesAt: "restart",
      perCore: true,
      local: "",
      check: (v) => (typeof v === "string" && v.length <= 200 && !/[<>"]/.test(v) && !hasControl(v) ? null : 'must match pattern "^[^<>"]*$"'),
    },
    "services.email.from.address": { ...MAIL, ...GUARDED, appliesAt: "restart", perCore: true, local: "", check: matching(EMAIL_RE, 254) },
    "letsEncrypt.enabled": { ...DATA, ...GUARDED, local: false, localIsDefault: true, check: bool, localCheck: letsEncryptEnabled },
    "letsEncrypt.email": { ...DATA, stepUp: true, local: null, check: matching(EMAIL_RE, 254) },
    "letsEncrypt.renewBeforeDays": { ...DATA, stepUp: true, local: 30, localIsDefault: true, check: intIn(7, 60) },
    "letsEncrypt.staging": { ...DATA, ...GUARDED, local: false, localIsDefault: true, check: bool },
    "oauth.accessTokenTTL": { ...OAUTH_OWNER, local: 3600, check: intIn(60, 86400) },
    "oauth.refreshTokenTTL": { ...OAUTH_OWNER, local: 2592000, check: intIn(3600, 365 * 86400) },
    "oauth.refreshReuseGraceSeconds": { ...OAUTH, local: 10, check: intIn(0, 60) },
    "oauth.refreshRetireGraceSeconds": { ...OAUTH, local: 60, check: intIn(0, 3600) },
    "oauth.idTokenTTL": { ...OAUTH, local: 300, check: intIn(60, 3600) },
    "oauth.developerTerms": {
      ...OAUTH,
      local: { url: null, version: null },
      localIsDefault: true,
      check: (v) => {
        const o = (v ?? {}) as Record<string, unknown>;
        if (typeof v !== "object" || v == null || Array.isArray(v)) return "must be object";
        if (Object.keys(o).some((k) => k !== "url" && k !== "version")) return "must NOT have additional properties";
        if (typeof o.url !== "string" || !/^https:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/.test(o.url)) return "url must be an https URL";
        return typeof o.version === "string" && o.version.length > 0 && o.version.length <= 100 && !/\s/.test(o.version) ? null : "version must be a version string";
      },
    },
    "oauth.clientRegistration.limits.appsPerAccount": { ...OAUTH, local: 20, check: intIn(1, 1000) },
    "oauth.clientRegistration.limits.creationsPerDay": { ...OAUTH, local: 5, check: intIn(1, 1000) },
    "oauth.clientRegistration.audiences": { ...OAUTH_OWNER, local: [], check: listWith(httpsUrl, 100) },
    "cmc.trustedPeers": { ...DATA, ...GUARDED, local: [], localIsDefault: true, check: listWith(peer, 100) },
    "cmc.allowedPeerHosts": { ...DATA, ...GUARDED, local: null, check: listWith(hostName, 1000) },
    "cmc.memberAccess.ratePerMinute": { ...DATA, local: 1000, localIsDefault: true, check: intIn(1, 100000) },
    "cmc.memberAccess.mintBurst": { ...DATA, local: 5000, localIsDefault: true, check: intIn(1, 100000) },
    "cmc.memberAccess.askRatePerMinute": { ...DATA, local: 3000, localIsDefault: true, check: intIn(1, 100000) },
    "cmc.memberAccess.askBurst": { ...DATA, local: 10000, localIsDefault: true, check: intIn(1, 100000) },
    "cmc.memberAccess.chatRatePerMinute": { ...DATA, local: 60, localIsDefault: true, check: intIn(1, 100000) },
    "cmc.memberAccess.chatBurst": { ...DATA, local: 120, localIsDefault: true, check: intIn(1, 100000) },
    "cmc.memberAccess.defaultTtl": { ...DATA, appliesAt: "restart", local: 86400, localIsDefault: true, check: intIn(60, 2592000) },
    "cmc.memberAccess.minTtl": {
      ...DATA,
      appliesAt: "restart",
      stepUp: true,
      local: 60,
      localIsDefault: true,
      check: intIn(1, 86400),
      crossCheck: addedProblems("cmc.memberAccess.minTtl", memberAccessTtlProblems),
    },
    "cmc.memberAccess.maxTtl": {
      ...DATA,
      appliesAt: "restart",
      stepUp: true,
      local: 604800,
      localIsDefault: true,
      check: intIn(60, 2592000),
      crossCheck: addedProblems("cmc.memberAccess.maxTtl", memberAccessTtlProblems),
    },
    "cmc.memberAccess.allowNameOnly": { ...DATA, appliesAt: "restart", stepUp: true, local: true, localIsDefault: true, check: bool },
    "delegation.maxPendingInvitesReceived": { ...DATA, local: 50, localIsDefault: true, check: intIn(1, 500) },
    "delegation.maxPendingInvitesSent": { ...DATA, local: 20, localIsDefault: true, check: intIn(1, 500) },
    "delegation.accountCreation.followRegistrationPolicy": { ...DATA, ...GUARDED, local: true, localIsDefault: true, check: bool },
    "delegation.accountCreation.maxPerDay": { ...DATA, stepUp: true, local: 20, localIsDefault: true, check: intIn(1, 1000) },
    "sharedSecrets.enabled": {
      ...DATA,
      ...GUARDED,
      local: true,
      localIsDefault: true,
      check: bool,
      crossCheck: (v, effective) =>
        v === false && effective("sso.enabled") === true
          ? ["sharedSecrets.enabled false while sso.enabled is true on this core: the SSO callback hands the session token through a shared secret only"]
          : [],
    },
    "sharedSecrets.maxSizeBytes": { ...DATA, local: 4096, localIsDefault: true, check: intIn(256, 65536) },
    "sharedSecrets.maxTtl": { ...DATA, stepUp: true, local: 2592000, localIsDefault: true, check: intIn(60, 365 * 86400) },
    "setup.codeTtlHours": { ...DATA, ...GUARDED, local: 24, localIsDefault: true, check: intIn(1, 720) },
    "setup.registrationWhilePending": { ...DATA, ...GUARDED, local: "closed", localIsDefault: true, check: oneOf(["closed", "open"]) },
  };
  const switchCheck = (key: string) => addedProblems(key, mailSwitchProblems);
  keys["services.email.enabled"] = { ...MAIL, stepUp: true, local: true, check: bool, crossCheck: switchCheck("services.email.enabled") };
  for (const kind of MAIL_KINDS) {
    const key = `services.email.send${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
    keys[key] = { ...MAIL, stepUp: true, local: true, check: bool, crossCheck: switchCheck(key) };
  }
  for (const key of MAIL_TEMPLATE_KEYS) {
    const name = key.slice("services.email.".length, -"Template".length).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    keys[key] = { ...MAIL, ...GUARDED, local: name === "welcome" ? "welcome-email" : name, check: matching(TEMPLATE_NAME_RE, 100) };
  }
  const metadata: Array<[string, unknown, (v: unknown) => string | null]> = [
    ["mode", "off", oneOf(["off", "allowList", "any"])],
    ["allowedHosts", [], listWith(metadataHost, 100)],
    ["deniedHosts", [], listWith(metadataHost, 100)],
    ["cacheSeconds", 3600, intIn(1, 30 * 86400)],
    ["staleGraceSeconds", 86400, intIn(0, 30 * 86400)],
    ["negativeCacheSeconds", 60, intIn(0, 86400)],
    ["fetchTimeoutMs", 5000, intIn(1, 60000)],
    ["maxDocumentBytes", 16384, intIn(256, 1024 * 1024)],
    ["fetchesPerMinute", 60, intIn(1, 100000)],
    ["newClientsPerMinute", 10, intIn(1, 100000)],
    ["unconsentedRowSeconds", 3600, intIn(600, 30 * 86400)],
    ["authMethods", ["none", "private_key_jwt"], listWith(oneOf(["none", "private_key_jwt"]), 2)],
    ["client.launchTypes", [], listWith(shortName, 20)],
    ["client.subjectType", "pairwise", oneOf(["pairwise", "public"])],
    ["client.maxEntries", 200, intIn(1, 1000)],
    ["client.offlineAccessAllowed", true, bool],
    ["client.accessTokenTTL", null, intIn(60, 86400)],
    ["client.refreshTokenTTL", null, intIn(3600, 365 * 86400)],
    ["client.refreshTokenAbsoluteTTL", null, intIn(3600, 365 * 86400)],
    ["client.regions", [], listWith(shortName, 100)],
  ];
  for (const [leaf, local, check] of metadata) {
    const key = `oauth.clientMetadataDocuments.${leaf}`;
    keys[key] = { ...OAUTH_OWNER, local, localIsDefault: local != null, check, crossCheck: addedProblems(key, metadataProblems) };
  }
  return keys;
}

// --- sign-in policy keys (the core's schemas, floor orders and guards) --- //

const HIGHER: FloorOrder = { stricter: "higher" };
const LOWER: FloorOrder = { stricter: "lower" };
const LOWER_ZERO_OFF: FloorOrder = { stricter: "lower", zeroIsOff: true };
/** As ajv words a value an `enum` of one refuses. */
const only = (value: boolean) => (v: unknown) => (v === value ? null : "must be equal to one of the allowed values");

/** As the core: the password ages fit each other, and an expiry needs the password-reset mail and its page on this core. */
function passwordAgeProblems(get: (k: string) => unknown): string[] {
  const [min, max] = [get("auth.passwordAgeMinDays"), get("auth.passwordAgeMaxDays")];
  const out: string[] = [];
  if (typeof min === "number" && typeof max === "number" && max > 0 && min >= max) {
    out.push(`auth.passwordAgeMinDays (${min}) is not below auth.passwordAgeMaxDays (${max}): a password would expire before it may be changed`);
  }
  const resetOn = get("services.email.enabled") !== false && get("services.email.sendResetPassword") !== false;
  const page = get("auth.passwordResetPageURL");
  if (typeof max === "number" && max > 0 && (!resetOn || typeof page !== "string" || page === "" || page.includes("REPLACE"))) {
    out.push("auth.passwordAgeMaxDays expires passwords while the password-reset mail (and its page) is not on for this core: an expired password could not be replaced");
  }
  return out;
}

/** As the core's schema and value check of `auth.trustedApps` in a store value. */
function trustedAppsCheck(v: unknown): string | null {
  if (typeof v !== "string") return "must be string";
  if (v.length < 1 || v.length > 20000 || hasControl(v)) return "must match its pattern";
  for (const e of trustedAppEntries(v)) {
    const problem = trustedEntryProblem(e);
    if (problem === "invalid.trustedAppAny") return "must match its pattern (an entry trusting every origin)";
    if (problem === "invalid.trustedAppNearAny") return `the entry of ${e.appId} trusts every host under a public domain: name a domain of your own`;
  }
  return null;
}

function trustedAppsProblems(get: (k: string) => unknown): string[] {
  const entries = trustedAppEntries(get(TRUSTED_APPS_KEY));
  const bad = entries.filter((e) => trustedEntryProblem(e) === "invalid.trustedApp" || trustedEntryProblem(e) === "invalid.trustedAppOrigin");
  if (bad.length > 0) return bad.map((e) => `auth.trustedApps entry is invalid: '${e.appId}@${e.origin}'`);
  return entries.length === 0 ? ["auth.trustedApps holds no entry: no application could sign in from a browser"] : [];
}

/** The local values the mock's cores ship (the release's defaults), with the core's bounds. */
function signInKeys(): Record<string, MockKeyDef> {
  const POLICY = { appliesAt: "live", capability: "config", stepUp: true, ownerOnly: true, localIsDefault: true } as const;
  const ages = (key: string) => addedProblems(key, passwordAgeProblems);
  const keys: Record<string, MockKeyDef> = {
    "auth.passwordComplexityMinLength": { ...POLICY, local: 0, floor: HIGHER, check: intIn(0, 64) },
    "auth.passwordComplexityMinCharCategories": { ...POLICY, local: 0, floor: HIGHER, check: intIn(0, 4) },
    "auth.passwordPreventReuseHistoryLength": { ...POLICY, local: 0, floor: HIGHER, check: intIn(0, 50) },
    "auth.passwordAgeMinDays": { ...POLICY, local: 0, floor: HIGHER, check: intIn(0, 365), crossCheck: ages("auth.passwordAgeMinDays") },
    "auth.passwordAgeMaxDays": {
      ...POLICY,
      local: 0,
      floor: LOWER_ZERO_OFF,
      check: (v) => intIn(0, 3650)(v) ?? ((v as number) >= 1 && (v as number) <= 29 ? "must NOT be valid" : null),
      crossCheck: ages("auth.passwordAgeMaxDays"),
    },
    "auth.passwordAttempts.freeFailures": { ...POLICY, local: 5, floor: LOWER, check: intIn(0, 5) },
    "auth.passwordAttempts.baseSeconds": { ...POLICY, local: 2, floor: HIGHER, check: intIn(2, 300) },
    "auth.passwordAttempts.maxSeconds": { ...POLICY, local: 300, floor: HIGHER, check: intIn(300, 86400) },
    "auth.passwordAttempts.windowSeconds": { ...POLICY, local: 900, floor: HIGHER, check: intIn(900, 86400) },
    "auth.passwordAttempts.perIp.maxFailures": { ...POLICY, local: 30, floor: LOWER_ZERO_OFF, check: intIn(3, 30) },
    "auth.passwordAttempts.perIp.windowSeconds": { ...POLICY, local: 900, floor: HIGHER, check: intIn(900, 86400) },
    "auth.sessionMaxAge": { ...POLICY, local: 14 * DAY_MS, floor: LOWER, check: intIn(5 * 60000, 365 * DAY_MS) },
    "auth.passwordResetRequestMaxAge": { ...POLICY, local: 3600000, floor: LOWER, check: intIn(5 * 60000, 7 * DAY_MS) },
    // No default: the files must hold it (the take-over copies it).
    [TRUSTED_APPS_KEY]: {
      ...POLICY,
      localIsDefault: false,
      local: "pryv-platform-portal@http://localhost:*, pryv-platform-portal@https://*.backloop.dev, pryv-app-web-user-account@https://account.mock.test",
      check: trustedAppsCheck,
      crossCheck: addedProblems(TRUSTED_APPS_KEY, trustedAppsProblems),
    },
    "admin.session.ttlMinutes": { ...POLICY, local: 60, floor: LOWER, check: intIn(5, 1440) },
    "admin.session.stepUpMinutes": { ...POLICY, local: 5, floor: LOWER, check: intIn(1, 60) },
    "admin.session.requireMfa": { ...POLICY, local: true, floor: { stricter: true }, check: only(true), adminMfa: true },
    "services.mfa.active": { ...POLICY, local: true, floor: { stricter: true }, check: only(true), adminMfa: true },
    "services.mfa.methods.totp.active": { ...POLICY, local: true, floor: { stricter: true }, check: only(true) },
    "services.mfa.allowLoginWhenMethodInactive": { ...POLICY, local: false, floor: { stricter: false }, check: only(false) },
    "services.mfa.attempts.perSession": { ...POLICY, local: 5, floor: LOWER, check: intIn(1, 5) },
    "services.mfa.attempts.perAccountWindowSeconds": { ...POLICY, local: 900, floor: HIGHER, check: intIn(900, 86400) },
    "services.mfa.attempts.backoff.freeFailures": { ...POLICY, local: 3, floor: LOWER, check: intIn(0, 3) },
    "services.mfa.attempts.backoff.baseSeconds": { ...POLICY, local: 2, floor: HIGHER, check: intIn(2, 300) },
    "services.mfa.attempts.backoff.maxSeconds": { ...POLICY, local: 300, floor: HIGHER, check: intIn(300, 86400) },
    // The second factor by SMS: its policy, and the provider's endpoints (a secret, a row of one core may replace it there).
    "services.mfa.defaultMethod": { ...POLICY, local: "totp", check: oneOf(["totp", "sms"]) },
    "services.mfa.methods.sms.active": { ...POLICY, local: false, check: bool },
    "services.mfa.methods.sms.mode": { ...POLICY, local: "single", check: oneOf(["single", "challenge-verify"]) },
    "services.mfa.methods.sms.contentKeys": { ...POLICY, local: [], check: listWith(matching(/^[A-Za-z][A-Za-z0-9_-]*$/, 64), 20) },
    "services.mfa.methods.sms.codeLength": { ...POLICY, local: 6, floor: HIGHER, check: intIn(6, 10) },
    "services.mfa.methods.sms.codeTtlSeconds": { ...POLICY, local: 300, floor: LOWER, check: intIn(30, 3600) },
    "services.mfa.methods.sms.sendLimits.minIntervalSeconds": { ...POLICY, local: 30, floor: HIGHER, check: intIn(1, 3600) },
    "services.mfa.methods.sms.sendLimits.perUserPerHour": { ...POLICY, local: 5, floor: LOWER_ZERO_OFF, check: intIn(1, 1000) },
    "services.mfa.methods.sms.sendLimits.perCorePerHour": { ...POLICY, local: 1000, floor: LOWER_ZERO_OFF, check: intIn(1, 1000000) },
    "services.mfa.methods.sms.sendLimits.perDestinationPerDay": { ...POLICY, local: 10, floor: LOWER_ZERO_OFF, check: intIn(1, 1000) },
    "services.mfa.methods.sms.endpoints": { ...POLICY, localIsDefault: false, local: null, sensitive: true, secret: true, perCore: true, check: smsEndpointsCheck },
  };
  return keys;
}

/** As the core's schema of the SMS endpoints (the problem starts with the place refused, never the value). */
function smsEndpointsCheck(v: unknown): string | null {
  if (!isObj(v) || Object.keys(v).length === 0) return "/ must be an object with at least one endpoint";
  for (const [id, e] of Object.entries(v)) {
    if (!["single", "challenge", "verify"].includes(id)) return `/${id} is not an endpoint`;
    if (!isObj(e)) return `/${id} must be an object`;
    if (typeof e.url !== "string" || !smsUrlOk(e.url)) return `/${id}/url must be an https URL (or http to this host), without credentials`;
    if (e.method != null && e.method !== "POST" && e.method !== "GET") return `/${id}/method must be POST or GET`;
    if (e.headers != null && (!isObj(e.headers) || Object.values(e.headers).some((h) => typeof h !== "string" || hasControl(h)))) return `/${id}/headers must hold text values`;
    if (e.success != null) {
      if (id !== "verify" || !isObj(e.success) || typeof e.success.jsonPath !== "string" || e.success.jsonPath === "") return `/${id}/success must be { jsonPath, equals }`;
      const eq = e.success.equals;
      if (!(typeof eq === "string" || typeof eq === "boolean" || (typeof eq === "number" && Number.isFinite(eq)))) return `/${id}/success/equals must be a string, a number or a boolean`;
    }
  }
  return null;
}

/** As the core's check of a row's SMS endpoint URL: https, or http to this host only; no user or password in it. */
function smsUrlOk(url: string): boolean {
  if (!/^https?:\/\/\S+$/.test(url)) return false;
  try {
    const u = new URL(url);
    if (u.username !== "" || u.password !== "") return false;
    return u.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** As the core's schema of the SMTP credential: a user and a password, written together. */
function smtpAuthCheck(v: unknown): string | null {
  if (!isObj(v) || Object.keys(v).some((k) => k !== "user" && k !== "pass")) return "/ must be { user, pass }";
  if (typeof v.user !== "string" || v.user === "" || v.user.length > 320) return "/user must be 1 to 320 characters";
  if (typeof v.pass !== "string" || v.pass === "" || v.pass.length > 1024) return "/pass must be 1 to 1024 characters";
  return null;
}

/** As the core's `floorRank`: a higher rank is stricter; null, no place in the order. */
function floorRank(f: FloorOrder, v: unknown): number | null {
  if (typeof f.stricter === "boolean") return typeof v === "boolean" ? (v === f.stricter ? 1 : 0) : null;
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  if (f.stricter === "higher") return v;
  return f.zeroIsOff === true && v === 0 ? -Infinity : -v;
}

/** What a core's operator set for a key in its files (never the release's default), or undefined. */
function operatorOf(s: ConfigMockState, key: string, coreId: string): unknown {
  const own = s.localByCore[coreId];
  return own != null && Object.prototype.hasOwnProperty.call(own, key) ? own[key] : undefined;
}

/** As the core: a store value laxer than the core's own value (or one with no rank) does not apply there. */
function floorClamp(s: ConfigMockState, key: string, def: MockKeyDef, coreId: string, value: unknown): { local: unknown } | null {
  if (def.floor == null) return null;
  const local = operatorOf(s, key, coreId);
  if (local === undefined) return null;
  const [mine, row] = [floorRank(def.floor, local), floorRank(def.floor, value)];
  if (mine == null) return { local };
  return row != null && row < mine ? { local } : null;
}

const floorDetail = (key: string, local: unknown, value: unknown) =>
  `${key} is ${JSON.stringify(local)} in the files of this core, stricter than ${JSON.stringify(value)}: this core keeps its value (a row applies here only when it is at least as strict; to loosen it here, change or remove the line in this core's files)`;

/** As the core's trusted-apps warnings: every wildcard entry, and the sign-in pages of the called core no entry trusts. */
function trustedAppsWarnings(s: ConfigMockState, coreId: string, value: unknown): string[] {
  const entries = trustedAppEntries(value);
  const out: string[] = [];
  for (const e of entries) {
    const p = parseOriginPattern(e.origin);
    if (p != null && !p.any && p.subdomainsOf) out.push(`the entry of ${e.appId} trusts every host under ${p.host} (${p.protocol}//*.${p.host}): check that each of them is yours`);
  }
  for (const key of ["service.account", "access.defaultAuthUrl", "auth.passwordResetPageURL"]) {
    const page = effectiveOn(s, key, coreId);
    if (typeof page !== "string" || page === "") continue;
    let origin: string;
    try {
      origin = new URL(page).origin;
    } catch {
      continue;
    }
    if (!entries.some((e) => entryTrusts(e, e.appId, origin))) out.push(`no entry trusts ${origin} (${key} on this core): users of ${origin} could no longer sign in`);
  }
  return [...new Set(out)];
}

/** As the core's guard of the trusted apps: the value (a removal: the called core's files) must trust the portal from the request's origin. */
function trustedAppsGuard(s: ConfigMockState, key: string, coreId: string, value: unknown): void {
  if (key !== TRUSTED_APPS_KEY || s.requestOrigin == null) return;
  const v = value === undefined ? localOf(s, key, s.keys[key], coreId) : value;
  if (trustedAppEntries(v).some((e) => entryTrusts(e, PORTAL_APP_ID, s.requestOrigin as string))) return;
  throw new ApiError(
    409,
    "would-lock-out",
    `This portal (${PORTAL_APP_ID} from ${s.requestOrigin}) would no longer be allowed to sign in with this change of "${key}": keep an entry for it, then repeat the request.`,
    { key, origin: s.requestOrigin, appId: PORTAL_APP_ID },
  );
}

/**
 * As the core's guard of the administrators' second factor: a session
 * without one may not write an `adminMfa` key, but turn `services.mfa.active`
 * on through its home core where it is off (answers the warning, else null).
 */
function secondFactorGuard(s: ConfigMockState, key: string, def: MockKeyDef, coreId: string, value: unknown): string | null {
  if (def.adminMfa !== true || value === undefined || s.secondFactor) return null;
  if (key === "services.mfa.active" && s.homeCore === coreId && effectiveOn(s, key, coreId) !== true) {
    return "administrators will need a second factor where admin.session.requireMfa holds, and this session did not pass one: enrol one in the account app before your next sign-in";
  }
  throw new ApiError(
    409,
    "would-lock-out",
    `With this value of "${key}" administrators need a second factor on the cores that apply it, and the sign-in behind this session did not pass one: sign in again with your second factor (set one up in the account app first), then repeat the request.`,
    { key, secondFactor: false },
  );
}

export function seedConfig(): ConfigMockState {
  const keys: Record<string, MockKeyDef> = {
    "service.name": { local: "Pryv Lab", appliesAt: "live", capability: "config", check: (v) => (typeof v === "string" && v.length > 0 && v.length <= 100 ? null : "must be 1 to 100 characters") },
    "service.home": { local: "https://mock.test/", appliesAt: "live", capability: "config", check: httpUrl },
    "service.support": { local: "https://mock.test/support", appliesAt: "live", capability: "config", check: httpUrl },
    "service.terms": { local: "https://mock.test/terms", appliesAt: "live", capability: "config", check: httpUrl },
    "service.eventTypes": { local: "https://mock.test/event-types.json", appliesAt: "restart", stepUp: true, capability: "config", check: httpsUrl },
    "service.assets.definitions": { local: "https://mock.test/assets/index.json", appliesAt: "live", stepUp: true, capability: "config", check: httpsUrl },
    "oauth.clientRegistration.mode": {
      local: "curated",
      appliesAt: "live",
      stepUp: true,
      capability: "oauthClients",
      notApplied: "no OAuth extension serves registry clients on this core: it stays curated",
      check: oneOf(["curated", "delegated"]),
    },
    "oauth.clientRegistration.whoMayRegister": { local: "validatedPublishers", appliesAt: "live", stepUp: true, capability: "oauthClients", check: oneOf(["anyAccount", "validatedPublishers"]) },
    "oauth.clientRegistration.levels.nonValidated.consent": { local: "testers", appliesAt: "live", stepUp: true, capability: "oauthClients", pinnedLocal: true, check: oneOf(["allow", "testers", "refuse"]) },
    "oauth.clientRegistration.levels.nonValidated.maxGrants": {
      local: 100,
      appliesAt: "live",
      stepUp: true,
      capability: "oauthClients",
      check: (v) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? null : "must be a whole number"),
    },
    "portal.spaces": { local: ["admin", "developer"], appliesAt: "live", capability: "config", check: idList(["admin", "developer"]) },
    "portal.modules.disabled": { local: [], appliesAt: "live", capability: "config", locked: true, check: idList() },
    "portal.modules.order": { local: [], localIsDefault: true, appliesAt: "live", capability: "config", check: idList() },
    "service.account": { ...SIGN_IN, local: "https://account.mock.test/", check: httpUrl, crossCheck: notPlaceholder },
    "auth.passwordResetPageURL": { ...SIGN_IN, local: "https://account.mock.test/reset-password", check: httpUrl, crossCheck: notPlaceholder },
    "auth.emailVerificationPageURL": { ...SIGN_IN, local: "https://account.mock.test/verify-email", check: httpUrl, crossCheck: notPlaceholder },
    "access.defaultAuthUrl": { ...SIGN_IN, local: "https://account.mock.test/access/auth.html", check: httpUrl, crossCheck: notPlaceholder },
    "access.trustedAuthUrls": { ...SIGN_IN, local: [], localIsDefault: true, check: listOf(URL_RE, "http(s) URLs", 100) },
    "access.returnOrigins": {
      ...SIGN_IN,
      local: "",
      localIsDefault: true,
      check: (v) => (typeof v === "string" && v.length <= 20000 && ![...v].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f) ? null : "must be text without control characters"),
      crossCheck: (v) =>
        typeof v === "string" && v !== "" && v.split(",").some((e) => !/^[^@\s]+@\S+$/.test(e.trim()))
          ? ["'access:returnOrigins' entry is invalid: expected <appId>@<origin>"]
          : [],
    },
    "access.logoHosts": { ...SIGN_IN, local: ["assets.mock.test"], check: listOf(HOST_RE, "hosts", 100) },
    "oauth.consentUrl": {
      ...SIGN_IN,
      capability: "oauthClients",
      // As after an install that wrote only the files' floor: no consent page until set (the setup check sign-in-pages warns).
      local: "",
      check: urlOrNone,
      crossCheck: (v) => [...notPlaceholder(v), ...(typeof v === "string" && /[^\x21-\x7e]/.test(v) ? ["oauth.consentUrl holds a character that is not ASCII: percent-encode it"] : [])],
    },
    "oauth.logoHosts": { ...SIGN_IN, capability: "oauthClients", local: [], localIsDefault: true, check: listOf(HOST_RE, "hosts", 100) },
    "portal.site": {
      ...SIGN_IN,
      local: "admin",
      check: (v) => (typeof v === "string" && /^$|^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(v) && v.length <= 63 ? null : "must be a site label, or empty"),
      crossCheck: (v, effective) => (v !== "" && isSet(effective("portal.url")) ? [SITE_AND_URL] : []),
    },
    "portal.url": {
      ...SIGN_IN,
      local: null,
      check: (v) => (v === "" || (typeof v === "string" && URL_RE.test(v) && !/[?#]/.test(v)) ? null : "must be an http(s) URL without query nor fragment, or empty"),
      crossCheck: (v, effective) => [...notPlaceholder(v), ...(v !== "" && isSet(effective("portal.site")) ? [SITE_AND_URL] : [])],
    },
    "portal.cors.allowedOrigins": { ...SIGN_IN, local: [], localIsDefault: true, check: listOf(ORIGIN_RE, "origins", 50) },
    "portal.customCapabilities": { local: [], localIsDefault: true, appliesAt: "live", capability: "config", check: listOf(/^x-[a-z0-9-]{1,40}$/, "x-<name> capabilities", 50) },
    ...dataPolicyKeys(),
    ...servicesKeys(),
    ...signInKeys(),
    hostings: { local: MOCK_HOSTINGS, appliesAt: "live", stepUp: true, ownerOnly: true, capability: "config", check: hostingsCheck },
    // Read at boot from the boot cache: a row turns a check on only (the files' default is on).
    "integrity.isActive.events": { local: true, localIsDefault: true, appliesAt: "restart", stepUp: true, ownerOnly: true, capability: "config", early: true, check: only(true) },
    "integrity.isActive.attachments": { local: true, localIsDefault: true, appliesAt: "restart", stepUp: true, ownerOnly: true, capability: "config", early: true, check: only(true) },
    "integrity.isActive.accesses": { local: true, localIsDefault: true, appliesAt: "host-restart", stepUp: true, ownerOnly: true, capability: "config", early: true, check: only(true) },
    ...siteKeys(),
    // The OpenID Connect signing keys: rotated by their acts only (a write of the whole value is refused, its removal
    // stays). The options of the OAuth extension: a JSON object, read when the workers start.
    [SIGNING_KEYS]: { local: null, localIsDefault: false, appliesAt: "live", stepUp: true, ownerOnly: true, sensitive: true, capability: "oauthClients", secret: { boundTo: [] } },
    "oauth.extensionOptions": {
      local: null,
      localIsDefault: false,
      appliesAt: "restart",
      stepUp: true,
      ownerOnly: true,
      sensitive: true,
      early: true,
      capability: "oauthClients",
      secret: { boundTo: [] },
      check: extensionOptionsCheck,
    },
  };
  return {
    rev: 3,
    keys,
    rows: {
      "service.name": { value: "Mock Platform", updatedAt: 1_700_000_000_000, updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" } },
    },
    coreRevs: { "core-a": 3, "core-b": 3 },
    restartRev: 0,
    hostRestartRev: 0,
    bootRevs: { "core-a": 3, "core-b": 3 },
    hostBootRevs: { "core-a": 3, "core-b": 3 },
    restarts: {},
    restartPlan: {},
    masterStarted: {},
    localByCore: {},
    notAppliedByCore: {},
    portalOrigin: null,
    mailConfigured: true,
    // The portal's own origin (as a browser sends it), where there is one.
    requestOrigin: typeof location !== "undefined" ? location.origin : null,
    secondFactor: true,
    homeCore: "core-a",
    pinnedByCore: {},
    coreHostings: {},
    grants: [{ userId: "id-support", role: "support", scope: "hosting:eu-1" }],
    clientRegions: [],
    coreKeys: coreKeysSeed(),
    coreRows: {},
    coreRestartRevs: {},
    permissionsByCore: {},
    earlierRelease: [],
    coreConfigLocked: [],
    bootCacheByCore: {},
    siteNamesHeld: {},
    keyRootSet: true,
    secretsKeyByCore: {},
    secretsOffByCore: [],
    clearFails: [],
    signingKeys: [],
    signingCores: {},
    signingBehind: [],
    signingUnopened: [],
    signingFileKeys: {},
    clockOffset: 0,
    keyRootChangeDeclared: false,
    coreHistory: {},
    history: [
      {
        rev: 3,
        at: 1_700_000_000_000,
        updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" },
        changes: [{ key: "service.name", before: null, after: { value: "Mock Platform" } }],
      },
    ],
  };
}

/**
 * The cores to restart: their workers (or main process) started before the
 * last change of a value read at start, by a platform row or by a row of
 * that core (as the core: the later of the two).
 */
function restartPending(s: ConfigMockState, cores: string[]): { workers: string[]; host: string[] } {
  const workersRev = (id: string) => Math.max(s.restartRev, s.coreRestartRevs[id]?.rev ?? 0);
  const hostRev = (id: string) => Math.max(s.hostRestartRev, s.coreRestartRevs[id]?.hostRev ?? 0);
  return {
    workers: cores.filter((id) => workersRev(id) > 0 && (s.bootRevs[id] ?? 0) < workersRev(id)),
    host: cores.filter((id) => hostRev(id) > 0 && (s.hostBootRevs[id] ?? 0) < hostRev(id)),
  };
}

function historyValue(def: MockKeyDef, row: MockRow | undefined): MockHistoryValue {
  if (row == null) return null;
  if (isSealed(row.value)) return { set: true, fingerprint: row.value.fp };
  return def.sensitive === true ? { set: true, fingerprint: "0f1e2d3c" } : { value: row.value };
}

/** As the core: a change can be undone while its key is known, not sensitive, and still holds what the change wrote. */
function revertProblem(s: ConfigMockState, c: MockHistoryEntry["changes"][number]): string | null {
  if (s.keys[c.key] == null) return "not a key of this release";
  if ((c.before != null && !("value" in c.before)) || (c.after != null && !("value" in c.after))) return "a sensitive value: its history keeps a fingerprint only";
  const row = s.rows[c.key];
  const now = row == null ? null : { value: row.value };
  if (JSON.stringify(now) !== JSON.stringify(c.after)) return "changed since: revert the later changes first, or write the value";
  return null;
}

/** As the core: every restart state tells when the main process started. */
const restartView = (s: ConfigMockState, coreId: string) => ({
  ...(s.restarts[coreId] ?? { state: "idle" as const }),
  masterStartedAt: s.masterStarted[coreId] ?? 1_700_000_000_000,
});

function checkReached(s: ConfigMockState, coreId: string): void {
  if (s.restartPlan[coreId] === "unreachable") throw new ApiError(0, "unreachable", "Failed to fetch");
}

function stateOf(call: MockCall): ConfigMockState {
  const s = call.state as Partial<ConfigMockState>;
  if (s.keys == null) Object.assign(s, seedConfig());
  s.restartRev ??= 0;
  s.hostRestartRev ??= 0;
  s.bootRevs ??= {};
  s.hostBootRevs ??= {};
  s.restarts ??= {};
  s.restartPlan ??= {};
  s.masterStarted ??= {};
  s.history ??= [];
  s.coreHistory ??= {};
  s.localByCore ??= {};
  s.notAppliedByCore ??= {};
  s.portalOrigin ??= null;
  s.mailConfigured ??= true;
  if (s.requestOrigin === undefined) s.requestOrigin = null;
  s.secondFactor ??= true;
  s.homeCore ??= "core-a";
  s.pinnedByCore ??= {};
  s.coreHostings ??= {};
  s.grants ??= [];
  s.clientRegions ??= [];
  s.coreKeys ??= coreKeysSeed();
  s.coreRows ??= {};
  s.coreRestartRevs ??= {};
  s.permissionsByCore ??= {};
  s.earlierRelease ??= [];
  s.coreConfigLocked ??= [];
  s.bootCacheByCore ??= {};
  s.siteNamesHeld ??= {};
  s.keyRootSet ??= true;
  s.secretsKeyByCore ??= {};
  s.secretsOffByCore ??= [];
  s.clearFails ??= [];
  s.signingKeys ??= [];
  s.signingCores ??= {};
  s.signingBehind ??= [];
  s.signingUnopened ??= [];
  s.signingFileKeys ??= {};
  s.clockOffset ??= 0;
  s.keyRootChangeDeclared ??= false;
  return s as ConfigMockState;
}

/** A core's boot cache: by default a usable file, at the revision its workers started with, that it started on. */
function bootCacheOf(s: ConfigMockState, coreId: string): MockBootCache {
  const over = s.bootCacheByCore[coreId] ?? {};
  if (over.enabled === false) {
    return { enabled: false, present: false, rev: null, writtenAt: null, problem: null, usedAtBoot: false, bootRev: null, dropped: [], ...over };
  }
  const rev = s.bootRevs[coreId] ?? s.rev;
  return { enabled: true, present: true, rev, writtenAt: 1_700_000_000_000, problem: null, usedAtBoot: true, bootRev: rev, dropped: [], ...over };
}

/** As the core's `earlyLocalCheck`: a key read at boot cannot take a row on a core without a boot cache. */
function earlyNotApplied(s: ConfigMockState, def: MockKeyDef, coreId: string): string | null {
  return def.early === true && !bootCacheOf(s, coreId).enabled
    ? "this core has no boot cache (platform.configStore.cacheFile: false, or no data directory): a key read before the platform store answers cannot take a row here"
    : null;
}

/** `force` of a removal (`?force=true`): false when absent; a malformed value answers 400, as the core. */
function forceOf(call: MockCall, key: string): boolean {
  const raw = call.query.get("force");
  if (raw == null || raw === "false") return false;
  if (raw === "true") return true;
  throw new ApiError(400, "invalid-parameters-format", "`force` must be `true` or `false`.", { key });
}

/** As the core: the removal of the row of a key the boot checks require, not forced, answers 409 `core-config-boot-required`. */
function bootRequiredCheck(key: string, force: boolean, hasRow: boolean): void {
  if (force || !hasRow || !BOOT_REQUIRED_KEYS.includes(key)) return;
  throw new ApiError(
    409,
    "core-config-boot-required",
    `"${key}" is required at boot: removing its row leaves the cores whose configuration files lack the line without a value at once, ` +
      "and their sign-ins, password resets or service information may break. Repeat with `force=true` to remove it anyway.",
    { key },
  );
}

/** Why a value is refused by the key's schema or by its own check, or null. */
const refusedValue = (def: MockKeyDef, value: unknown): string | null => def.check?.(value) ?? def.valueCheck?.(value) ?? null;

/**
 * As the core's `valueRefusal`: a value the schema refuses answers 400 "does not match its schema" with the
 * schema's errors; a value the key's own check refuses answers 400 with its reason in the message.
 */
function checkValue(key: string, def: MockKeyDef, value: unknown): void {
  const problem = def.check?.(value) ?? null;
  if (problem != null) throw new ApiError(400, "invalid-parameters-format", `The value of "${key}" does not match its schema.`, { key, errors: [{ message: problem }] });
  const refused = def.valueCheck?.(value) ?? null;
  if (refused != null) {
    throw new ApiError(400, "invalid-parameters-format", `The value of "${key}" is refused: ${refused.replace(/\.$/, "")}.`, { key, errors: [{ code: "VALUE_REFUSED", message: refused, path: "#" }] });
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

// --- hosted sites and adapter routes (object rows merged by name with each core's files) --- //

/** The mock cores' files: the portal served from a folder, and one adapter route with its upstream. */
export const MOCK_SITES = { admin: { static: "/app/www/admin/" } };
export const MOCK_ROUTES = { calendar: { upstream: "http://calendar:8080" } };

const SITE_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const ROW_SITE_HEADERS = ["cache-control", "content-security-policy", "cross-origin-embedder-policy", "cross-origin-opener-policy", "cross-origin-resource-policy", "permissions-policy", "x-robots-tag"];
const NOT_PUBLIC = ["localhost", "local", "internal", "intranet", "lan", "home.arpa", "localdomain", "corp", "private", "test", "invalid", "example", "onion"];

/** As the core's closed schema of a `hostedSites` row (the messages name the place in the value). */
function hostedSitesSchema(v: unknown): string | null {
  if (!isObj(v)) return "must be object";
  const names = Object.keys(v);
  if (names.length < 1 || names.length > 20) return "must NOT have fewer than 1 or more than 20 properties";
  for (const [name, site] of Object.entries(v)) {
    if (!SITE_NAME_RE.test(name)) return `must NOT have additional properties (${name})`;
    if (!isObj(site)) return `${name}: must be object`;
    const extra = Object.keys(site).find((k) => !["proxy", "headers", "frameAncestors", "hsts", "forwardQuery"].includes(k));
    if (extra != null) return `${name}: must NOT have additional properties (${extra})`;
    if (typeof site.proxy !== "string" || !/^https:\/\/[^\s"'<>\\@/?#]+(\/[^\s"'<>\\?#]*)?$/.test(site.proxy)) return `${name}/proxy: must match the https pattern`;
    if (site.headers !== undefined) {
      if (!isObj(site.headers)) return `${name}/headers: must be object`;
      const bad = Object.keys(site.headers).find((h) => !ROW_SITE_HEADERS.includes(h));
      if (bad != null) return `${name}/headers: must NOT have additional properties (${bad})`;
    }
    if (site.frameAncestors !== undefined && !(Array.isArray(site.frameAncestors) && site.frameAncestors.length > 0 && site.frameAncestors.every((a) => typeof a === "string" && /^('self'|'none'|https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?)$/.test(a)))) {
      return `${name}/frameAncestors: must match the pattern`;
    }
    if (site.hsts !== undefined && site.hsts !== "auto" && site.hsts !== "always") return `${name}/hsts: must be equal to one of the allowed values`;
    if (site.forwardQuery !== undefined && typeof site.forwardQuery !== "boolean") return `${name}/forwardQuery: must be boolean`;
  }
  return null;
}

/** As the core's `hostedSitesRowProblem`: what the schema cannot say. */
function hostedSitesValue(v: unknown): string | null {
  if (!isObj(v)) return null;
  for (const [name, site] of Object.entries(v)) {
    if (["reg", "access", "mfa", "lsc"].includes(name)) return `hostedSites.${name}: "${name}" is answered by the distribution itself; pick another name`;
    const proxy = isObj(site) && typeof site.proxy === "string" ? site.proxy : "";
    let host = "";
    try {
      host = new URL(proxy).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    } catch {
      return `hostedSites.${name}.proxy is not a URL`;
    }
    if (/^[0-9.]+$/.test(host) || host.includes(":")) return `hostedSites.${name}.proxy: ${host} is an IP address: name a public host`;
    if (!host.includes(".")) return `hostedSites.${name}.proxy: ${host} is a name of one label (a host of a private network): name a public host`;
    const suffix = NOT_PUBLIC.find((x) => host === x || host.endsWith(`.${x}`));
    if (suffix != null) return `hostedSites.${name}.proxy: ${host} is under .${suffix}, not a public domain: name a public host`;
    const ancestors = isObj(site) && Array.isArray(site.frameAncestors) ? site.frameAncestors : [];
    if (ancestors.includes("'none'") && ancestors.length > 1) return `hostedSites.${name}.frameAncestors: "'none'" must be the only entry (browsers ignore it next to others, which would allow them)`;
  }
  return null;
}

/** As the core's cross-check of a `hostedSites` row: a row naming a site of this core's files (static or proxy). */
function filesSites(local: unknown, value: unknown): string[] {
  const files = isObj(local) ? local : {};
  return (isObj(value) ? Object.keys(value) : [])
    .filter((name) => files[name] !== undefined)
    .map((name) => `hostedSites.${name}: a site of this core's files (static or proxy): a row only adds sites, change this one in the files of the cores that hold it, or give the row's site another name`);
}

/** As the core's closed schema of an `adapterRoutes` row. */
function adapterRoutesSchema(v: unknown): string | null {
  if (!isObj(v)) return "must be object";
  const names = Object.keys(v);
  if (names.length < 1 || names.length > 50) return "must NOT have fewer than 1 or more than 50 properties";
  for (const [name, route] of Object.entries(v)) {
    if (!SITE_NAME_RE.test(name)) return `must NOT have additional properties (${name})`;
    if (!isObj(route)) return `${name}: must be object`;
    const extra = Object.keys(route).find((k) => k !== "paths");
    if (extra != null) return `${name}: must NOT have additional properties (${extra})`;
    if (!Array.isArray(route.paths)) return `${name}: must have required property 'paths'`;
    if (route.paths.length > 10 || new Set(route.paths).size !== route.paths.length) return `${name}/paths: must NOT have more than 10 items, each once`;
    if (!route.paths.every((p) => typeof p === "string" && p.length >= 2 && p.length <= 300 && /^\/[^\s?#%]*\/$/.test(p))) return `${name}/paths: must match the path pattern`;
  }
  return null;
}

/** As the core's `adapterRoutesRowProblem`: the name `adapter`, a path outside the route's own prefixes. */
function adapterRoutesValue(v: unknown): string | null {
  if (!isObj(v)) return null;
  for (const [name, route] of Object.entries(v)) {
    if (name === "adapter") return `adapterRoutes.${name}: "adapter" cannot be a route name`;
    for (const p of isObj(route) && Array.isArray(route.paths) ? (route.paths as string[]) : []) {
      if (p.startsWith(`/adapter/${name}/`)) continue;
      const m = /^\/\.well-known\/([a-z0-9-]+)\/adapter\/([a-z0-9-]+)\//.exec(p);
      if (m != null && m[2] === name) {
        if (["oauth-authorization-server", "openid-configuration", "acme-challenge"].includes(m[1])) return `adapterRoutes.${name}.paths: ${JSON.stringify(p)} /.well-known/${m[1]}/ is served by the core`;
        continue;
      }
      return `adapterRoutes.${name}.paths: ${JSON.stringify(p)} must start with /adapter/${name}/ or /.well-known/<label>/adapter/${name}/`;
    }
  }
  return null;
}

/** As the core's `adapterRoutesLocalCheck`: a row none of whose routes has an upstream in this core's files is not applied. */
function adapterRoutesLocal(local: unknown, value: unknown): string | null {
  if (!isObj(value)) return null;
  const files = isObj(local) ? local : {};
  const names = Object.keys(value);
  const served = names.filter((n) => isObj(files[n]) && typeof files[n].upstream === "string" && files[n].upstream !== "");
  if (names.length === 0 || served.length > 0) return null;
  return `no route the row names (${names.join(", ")}) has an upstream in this core's files (adapterRoutes.<name>.upstream): none is served here`;
}

/** The two keys: owner only, a recent second factor, read when the workers start, merged by name with the files. */
function siteKeys(): Record<string, MockKeyDef> {
  const SITES = { appliesAt: "restart", stepUp: true, ownerOnly: true, capability: "config", merges: true } as const;
  return {
    hostedSites: {
      ...SITES,
      local: MOCK_SITES,
      check: hostedSitesSchema,
      valueCheck: hostedSitesValue,
      localCheck: (local, value) => filesSites(local, value).join("; ") || null,
      crossCheck: (value, _effective, local) => filesSites(local, value),
    },
    adapterRoutes: { ...SITES, local: MOCK_ROUTES, check: adapterRoutesSchema, valueCheck: adapterRoutesValue, localCheck: adapterRoutesLocal },
  };
}

/**
 * As the core's guard of a `hostedSites` row (write and dry run): a site name a core id or another name of the
 * platform holds (`siteNamesHeld`) answers 409 `hosted-site-name-in-use` `{ key, names: [{ name, heldBy }] }`.
 */
function siteNamesCheck(call: MockCall, s: ConfigMockState, key: string, value: unknown): void {
  if (key !== "hostedSites" || !isObj(value)) return;
  const holders: Record<string, string> = { account: "an account", core: "a core id", "dns-name": "a name the platform answers (a static DNS entry, an OAuth issuer label or a DNS record)" };
  const held = Object.keys(value).flatMap((name) => {
    const lower = name.toLowerCase();
    const heldBy = call.cores.some((c) => c.id.toLowerCase() === lower) ? "core" : s.siteNamesHeld[lower];
    return heldBy != null ? [{ name, heldBy }] : [];
  });
  if (held.length === 0) return;
  throw new ApiError(
    409,
    "hosted-site-name-in-use",
    "A hosted site would take a name the platform already uses: " + held.map((h) => `"${h.name}" (${holders[h.heldBy]})`).join(", ") + ": pick another site name, or rename the account first.",
    { key, names: held },
  );
}

// --- the hostings hierarchy (one object key, its guard of what is in use) --- //

/** The mock platform's hierarchy in the cores' files: its two cores' hostings under one zone. */
export const MOCK_HOSTINGS = {
  regions: {
    europe: {
      name: "Europe",
      zones: { "eu-west": { name: "Western Europe", hostings: { "eu-1": { name: "Europe 1", url: "https://eu-1.mock.test/" }, "eu-2": { name: "Europe 2" } } } },
    },
  },
};

/** As the core's closed schema and value check of `hostings` (the same rules as the form). */
function hostingsCheck(v: unknown): string | null {
  if (v == null || typeof v !== "object" || Array.isArray(v) || typeof (v as { regions?: unknown }).regions !== "object") return "must have required property 'regions'";
  const problem = modelProblem(toModel(v));
  return problem == null ? null : `${problem.error.replace("invalid.", "")}${problem.line != null ? `: ${problem.line}` : ""}`;
}

/** The region keys of a hierarchy. */
const regionsOf = (h: unknown) => toModel(h).map((r) => r.key);

/** As the core's `scopeState`: whether a grant scope names something the hierarchy knows (`platform` and core scopes always). */
function scopeKnown(scope: string, h: unknown): boolean {
  const [kind, id] = [scope.slice(0, scope.indexOf(":")), scope.slice(scope.indexOf(":") + 1)];
  const model = toModel(h);
  if (kind === "region") return model.some((r) => r.key === id);
  if (kind === "zone") return model.some((r) => r.zones.some((z) => z.key === id));
  if (kind === "hosting") return h == null ? id === DEFAULT_HOSTING : placeOf(h, id) != null;
  return true;
}

/**
 * As the core's guard of the hierarchy (`after` undefined: the removal of the
 * row, the called core's files apply): refused 409 `platform-config-in-use`
 * when a core's hosting or an active grant's scope it knew is left out;
 * answers the warning of the OAuth clients restricted to a region it drops.
 */
function hostingsGuard(call: MockCall, s: ConfigMockState, after: unknown): string[] {
  const coreId = coreIdOf(call);
  const before = effectiveOn(s, "hostings", coreId);
  const next = after === undefined ? localOf(s, "hostings", s.keys.hostings, coreId) : after;
  const coreHostings: Record<string, string> = Object.fromEntries(call.cores.map((c) => [c.id, c.hosting ?? DEFAULT_HOSTING]));
  Object.assign(coreHostings, s.coreHostings);
  // As the core: the first row (a write or a seed where none is yet) becomes every core's: judged as if there were no hierarchy before.
  const firstRow = after !== undefined && s.rows.hostings == null;
  const coresBefore = firstRow ? null : before;
  const cores =
    next == null
      ? []
      : Object.entries(coreHostings)
          .filter(([, h]) => (coresBefore == null || placeOf(coresBefore, h) != null) && placeOf(next, h) == null)
          .map(([id, hosting]) => ({ id, hosting }));
  const grants = s.grants.filter((g) => (scopeKnown(g.scope, before) || (firstRow && scopeKnown(g.scope, null))) && !scopeKnown(g.scope, next));
  if (cores.length > 0 || grants.length > 0) {
    throw new ApiError(
      409,
      "platform-config-in-use",
      `The hostings hierarchy would leave ${cores.length} core(s) and ${grants.length} active administrator grant(s) out: keep them in the hierarchy, or first change the cores' core.hosting (and restart them) and the grants.`,
      { key: "hostings", cores: cores.slice(0, 20), coresTotal: cores.length, grants: grants.slice(0, 20), grantsTotal: grants.length },
    );
  }
  const kept = new Set(regionsOf(next));
  const dropped = regionsOf(before).filter((r) => !kept.has(r));
  const naming = s.clientRegions.filter((list) => list.some((r) => dropped.includes(r))).length;
  return naming > 0 ? [`${naming} OAuth client(s) and 0 publisher(s) are restricted to a region this hierarchy drops (${dropped.join(", ")}): change their regions`] : [];
}

/** A core's own files' value of a key. */
function localOf(s: ConfigMockState, key: string, def: MockKeyDef, coreId: string): unknown {
  const own = s.localByCore[coreId];
  return own != null && Object.prototype.hasOwnProperty.call(own, key) ? own[key] : def.local;
}

/** Why a store value of the key does not apply on the core, or null. */
function notAppliedOn(s: ConfigMockState, key: string, def: MockKeyDef, coreId: string, rows: Record<string, MockRow> = s.rows): string | null {
  const row = rows[key];
  const files = (k: string) => s.localByCore[coreId]?.[k];
  const local = row != null && def.localCheck != null ? def.localCheck(localOf(s, key, def, coreId), row.value, files) : null;
  const clamp = row != null ? floorClamp(s, key, def, coreId, row.value) : null;
  return (
    def.notApplied ?? s.notAppliedByCore[coreId]?.[key] ?? (clamp != null ? floorDetail(key, clamp.local, row!.value) : null) ?? local ?? earlyNotApplied(s, def, coreId) ?? null
  );
}

/** What a core reads of a key, with the given store rows. */
function effectiveOn(s: ConfigMockState, key: string, coreId: string, rows: Record<string, MockRow> = s.rows): unknown {
  const def = s.keys[key];
  if (def == null) return undefined;
  const row = rows[key];
  return row != null && notAppliedOn(s, key, def, coreId, rows) == null && def.pinnedLocal !== true ? applied(def, localOf(s, key, def, coreId), row.value) : localOf(s, key, def, coreId);
}

/** What a core reads of a row it applies: the row, or for a key merged by name, each name of the row over its files' entry. */
function applied(def: MockKeyDef, local: unknown, value: unknown): unknown {
  if (def.merges !== true || !isObj(value)) return value;
  const files = isObj(local) ? local : {};
  const out: Record<string, unknown> = { ...files };
  for (const [name, v] of Object.entries(value)) out[name] = isObj(files[name]) && isObj(v) ? { ...files[name], ...v } : v;
  return out;
}

const coreIdOf = (call: MockCall) => call.core?.id ?? "core-a";

/**
 * As the core's lockout guard: a change of a portal key (a removal when
 * `after` is undefined) after which the called core would no longer accept
 * the portal's origin is refused. The core's own origins (and a portal site
 * it serves) stay accepted: `portalOrigin` is null for them.
 */
function lockoutCheck(call: MockCall, s: ConfigMockState, key: string, after: unknown): void {
  const origin = s.portalOrigin;
  if (origin == null || !PORTAL_ORIGIN_KEYS.includes(key)) return;
  const rows = { ...s.rows };
  if (after === undefined) delete rows[key];
  else rows[key] = { value: after, updatedAt: 0, updatedBy: updatedByOf(call) };
  const coreId = coreIdOf(call);
  const allowed = new Set<string>();
  const url = effectiveOn(s, "portal.url", coreId, rows);
  if (typeof url === "string" && url !== "") {
    try {
      allowed.add(new URL(url).origin);
    } catch {
      // Not an address: no origin.
    }
  }
  const cors = effectiveOn(s, "portal.cors.allowedOrigins", coreId, rows);
  if (Array.isArray(cors)) for (const o of cors) allowed.add(String(o).toLowerCase());
  if (allowed.has(origin)) return;
  throw new ApiError(
    409,
    "would-lock-out",
    `This request comes from ${origin}, which the portal's settings would no longer accept with this change of "${key}": first add it to portal.cors.allowedOrigins, or open the portal from an address that stays accepted, then repeat the request.`,
    { key, origin },
  );
}

/**
 * Why a secret row is not applied on a core (`notAppliedReason` and the core's words), or null: the core takes no
 * secret, has not the key that opens it (another core's row, or no `core.secretsKey`), or the row was sealed for
 * another destination than this core's.
 */
function secretNotApplied(s: ConfigMockState, coreId: string, row: MockRow, destNow: string | undefined): { reason: string; detail: string } | null {
  if (s.secretsOffByCore.includes(coreId)) return { reason: "secrets-off", detail: "this core takes no secret from the platform store (platform.configStore.secrets: false): the local value stays" };
  if (!isSealed(row.value)) return { reason: "secret-damaged", detail: "the row does not hold a sealed value: never applied" };
  const opens = row.value.sealedFor === "platform" || (row.value.sealedFor === coreId && s.secretsKeyByCore[coreId] !== false);
  if (!opens) return { reason: "secret-key", detail: "this core has not the key this row is sealed under: the local value stays" };
  if (row.value.dest !== undefined && destNow !== undefined && row.value.dest !== destNow) {
    return { reason: "secret-destination", detail: "sealed for another destination than this core's: the local value stays" };
  }
  return null;
}

/** As the core's `secretEntryView` of a platform secret: never a value. */
function secretEntryView(s: ConfigMockState, coreId: string, key: string, def: MockKeyDef, row: MockRow | undefined, base: Record<string, unknown>): Record<string, unknown> {
  const pinned = base.pinnedLocal === true;
  const na = row != null ? secretNotApplied(s, coreId, row, undefined) : null;
  const applied = row != null && na == null && !pinned;
  const local = localSecretView("platform", key, localOf(s, key, def, coreId));
  const out: Record<string, unknown> = {
    ...base,
    stepUp: true,
    secret: true,
    set: row != null,
    boundTo: boundToOf(def),
    source: applied ? "platform-db" : "local",
    effective: applied ? { ...sealedView(row.value), source: "platform-db" } : { ...local, source: "local" },
  };
  if (local.set) out.local = local;
  if (row != null) {
    out.fingerprint = isSealed(row.value) ? row.value.fp : null;
    out.updatedAt = row.updatedAt;
    out.updatedBy = row.updatedBy;
    out.opensHere = na?.reason !== "secret-key" && na?.reason !== "secret-damaged";
    if (na != null) Object.assign(out, { notApplied: na.detail, notAppliedReason: na.reason });
  }
  return out;
}

function entryView(s: ConfigMockState, coreId: string, key: string, def: MockKeyDef, row: MockRow | undefined): Record<string, unknown> {
  const notApplied = notAppliedOn(s, key, def, coreId);
  const local = localOf(s, key, def, coreId);
  const pinned = def.pinnedLocal === true || (s.pinnedByCore[coreId] ?? []).includes(key);
  if (def.secret != null) {
    return secretEntryView(s, coreId, key, def, row, {
      key,
      appliesAt: def.appliesAt,
      sensitive: true,
      capability: def.capability,
      locked: def.locked === true,
      ownerOnly: true,
      early: def.early === true,
      ...(pinned ? { pinnedLocal: true } : {}),
    });
  }
  const fromStore = row != null && notApplied == null && !pinned;
  const out: Record<string, unknown> = {
    key,
    effective: fromStore ? applied(def, local, row.value) : local,
    // As the core: a row this core does not apply (pinned, or not applied here) reads as the files.
    source: fromStore ? "platform-db" : "local",
    appliesAt: def.appliesAt,
    sensitive: def.sensitive === true,
    stepUp: def.sensitive === true || def.stepUp === true,
    capability: def.capability,
    locked: def.locked === true,
    ownerOnly: def.ownerOnly === true,
    early: def.early === true,
  };
  if (pinned) out.pinnedLocal = true;
  if (notApplied != null && row != null) out.notApplied = notApplied;
  // A sign-in policy key: which way is stricter, this core's own value, and the store value it keeps out.
  if (def.floor != null) {
    out.floor = def.floor;
    const own = operatorOf(s, key, coreId);
    if (own !== undefined) out.localFloor = { value: own };
    const clamp = row != null ? floorClamp(s, key, def, coreId, row.value) : null;
    if (clamp != null && notApplied === floorDetail(key, clamp.local, row!.value)) out.clampedBy = clamp;
  }
  if (row != null) {
    out.value = row.value;
    out.updatedAt = row.updatedAt;
    out.updatedBy = row.updatedBy;
    // As the core: the files' value is shown beside a store value that applies.
    if (notApplied == null && local != null && JSON.stringify(local) !== JSON.stringify(row.value)) out.localOverride = { value: local };
  }
  return out;
}

/** How a key this core's release does not know is handled (its row can only be removed). */
const UNKNOWN_KEY: MockKeyDef = { local: null, appliesAt: "restart", sensitive: true, ownerOnly: true, capability: "config" };

const unknownKey = (key: string) => new ApiError(404, "unknown-resource", `Unknown platform configuration key "${key}"`);

function keyOf(call: MockCall, s: ConfigMockState): [string, MockKeyDef] {
  const key = call.params.key;
  const def = s.keys[key];
  if (def == null) throw unknownKey(key);
  return [key, def];
}

/**
 * The refusals a core answers before writing a key, in the core's order: the
 * lock, the key's capability, the owner's permission of an owner-only key,
 * the pin (a removal skips it).
 */
function checkAllowed(call: MockCall, key: string, def: MockKeyDef, pin: boolean): void {
  if (def.locked === true) throw new ApiError(403, "admin-lockdown-key", `"${key}" is managed outside the API on this core.`);
  if (def.capability !== "config" && !call.permissions.includes(`${def.capability}:write`)) {
    throw new ApiError(403, "forbidden", `Writing "${key}" also needs ${def.capability}:write.`);
  }
  if (def.ownerOnly === true && !call.permissions.includes("config:security")) {
    throw new ApiError(403, "forbidden", `Writing "${key}" also needs config:security.`, { permission: "config:security" });
  }
  if (pin && def.pinnedLocal === true) throw new ApiError(403, "platform-config-pinned", `"${key}" is pinned to this core's files.`);
}

/** Then, for a write: the key's step-up (a sensitive or step-up key needs a recent second factor), then the revision. */
function checkWrite(call: MockCall, s: ConfigMockState, def: MockKeyDef, ifRev: unknown): void {
  if ((def.sensitive === true || def.stepUp === true) && !call.stepUpFresh) {
    throw new ApiError(403, "forbidden", "This act needs a recent second factor: renew it with POST /system/admin/session/step-up, then repeat the request.", { stepUp: true });
  }
  checkRev(s, ifRev);
}

function checkRev(s: ConfigMockState, ifRev: unknown): void {
  if (ifRev != null && ifRev !== s.rev) {
    throw new ApiError(409, "platform-config-rev-moved", "The platform configuration changed since this revision.", { rev: s.rev });
  }
}

/** A write landed: a new revision, its history row, and the restart revision for a value read at start. */
function written(call: MockCall, s: ConfigMockState, key: string, def: MockKeyDef, before: MockRow | undefined, updatedBy: MockRow["updatedBy"]): void {
  s.rev += 1;
  for (const id of Object.keys(s.coreRevs)) if (id === call.core?.id) s.coreRevs[id] = s.rev;
  if (def.appliesAt === "restart") s.restartRev = s.rev;
  if (def.appliesAt === "host-restart") s.hostRestartRev = s.rev;
  s.history.push({ rev: s.rev, at: Date.now(), updatedBy, changes: [{ key, before: historyValue(def, before), after: historyValue(def, s.rows[key]) }] });
  if (s.history.length > 100) s.history.splice(0, s.history.length - 100);
}

const updatedByOf = (call: MockCall): MockRow["updatedBy"] => ({ kind: "session", userId: `id-${call.username}`, coreId: call.core?.id ?? "core-a" });

// --- the rows of one core (`core-config/<coreId>/<key>`) --- //

/**
 * The keys of the cores only, as the core's `CORE_SCHEMA` (bounds, flags,
 * when they apply). Their files' values are the release's defaults, but the
 * API workers (2 in the mock cores' files: a take-over copies it) and the
 * hosting (the core's own, from the core list).
 */
function coreKeysSeed(): Record<string, MockKeyDef> {
  const LIVE = { appliesAt: "live", capability: "coreConfig", localIsDefault: true } as const;
  const RESTART = { ...LIVE, appliesAt: "restart" } as const;
  const HOST = { ...LIVE, appliesAt: "host-restart" } as const;
  const STEP = { stepUp: true } as const;
  const strictTrue = (v: unknown) => (v === true ? null : "must be equal to one of the allowed values");
  return {
    "core.hosting": { ...LIVE, ...STEP, platformScope: true, localIsDefault: false, local: null, check: matching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 64) },
    "caching.isActive": { ...RESTART, local: true, check: bool },
    "caching.accessMaxAgeSeconds": { ...RESTART, local: 300, check: intIn(1, 300) },
    "limits.batch.maxTotalItems": { ...LIVE, local: 10000, check: intIn(1, 1000000) },
    "limits.requests.maxInflightPerUser": { ...LIVE, local: 100, check: intIn(1, 10000) },
    "limits.requests.maxInflightPerAccess": { ...LIVE, local: 50, check: intIn(1, 10000) },
    "limits.json.maxDepth": { ...LIVE, local: 64, check: intIn(8, 1000) },
    "limits.json.maxObjectKeys": { ...LIVE, local: 100000, check: intIn(100, 1000000) },
    "limits.streams.maxDepth": { ...LIVE, local: 100, check: intIn(1, 1000) },
    "limits.streams.maxPerAccount": { ...LIVE, local: 10000, check: intIn(1, 1000000) },
    "limits.audit.maxConcurrentReadsPerAccess": { ...LIVE, local: 2, check: intIn(1, 100) },
    "limits.audit.maxReadWaitMs": { ...LIVE, local: 30000, check: intIn(1000, 600000) },
    "limits.routing.unknownNamesPerClientPerMinute": { ...LIVE, local: 60, check: intIn(1, 100000) },
    "socketIO.maxConnectionsPerAccess": { ...LIVE, local: 20, check: intIn(1, 100000) },
    "socketIO.maxConnectionsPerUser": { ...LIVE, local: 100, check: intIn(1, 100000) },
    "socketIO.maxInflightCallsPerConnection": { ...LIVE, local: 20, check: intIn(1, 100000) },
    "socketIO.maxScopesPerConnection": { ...LIVE, local: 50, check: intIn(1, 100000) },
    "socketIO.maxMessageBytes": { ...RESTART, local: 1000000, check: intIn(1024, 100000000) },
    "access.maxLiveRequestsPerIp": { ...LIVE, local: 100, check: intIn(1, 100000) },
    "access.unopenedRequestTtl": { ...LIVE, local: 600, check: intIn(30, 86400) },
    "access.openedOnlyByAuthPage": { ...LIVE, ...STEP, local: false, check: strictTrue },
    "access.requesterDisplay": { ...LIVE, ...STEP, local: "declared", check: (v) => (v === "off" ? null : "must be equal to one of the allowed values") },
    "accesses.maxAliasesPerAccount": { ...LIVE, local: 1000, check: intIn(1, 100000) },
    "accesses.deletionRecords.retentionDays": {
      ...HOST,
      ...STEP,
      ownerOnly: true,
      local: 0,
      check: intIn(0, 36500),
      localCheck: deletionRecordsRetention,
      lengthenOnlyLocal: true,
    },
    "dns.defaultTTL": { ...HOST, local: 3600, check: intIn(30, 86400) },
    "dns.responseRateLimit.perSecond": { ...HOST, ...STEP, local: 20, check: intIn(1, 100000) },
    "dns.responseRateLimit.slip": { ...HOST, ...STEP, local: 2, check: intIn(0, 10) },
    "dns.responseRateLimit.missesPerSecond": { ...HOST, ...STEP, local: 100, check: intIn(1, 1000000) },
    "cluster.apiWorkers": { ...HOST, ...STEP, local: 2, localIsDefault: false, check: intIn(1, 64) },
    "cluster.hfsWorkers": { ...HOST, ...STEP, local: 1, check: intIn(0, 16) },
    "cluster.previewsWorker": { ...HOST, ...STEP, local: true, check: bool },
    "cluster.userCoreCache.positiveTtlMs": { ...LIVE, local: 60000, check: intIn(0, 600000) },
    "cluster.userCoreCache.negativeTtlMs": { ...LIVE, local: 5000, check: intIn(0, 600000) },
    "http.trustedProxies": {
      ...RESTART,
      ...STEP,
      ownerOnly: true,
      local: [],
      check: (v) => listWith((x) => (typeof x === "string" && x.length > 0 && x.length <= 100 ? null : "must be a proxy address"), 50)(v) ?? (Array.isArray(v) && v.includes("0.0.0.0/0") ? "an entry trusting every client is refused" : null),
    },
    "http.responseIdleTimeoutMs": { ...RESTART, local: 120000, check: intIn(1000, 3600000) },
    // A row cannot turn the check off (0 stays a file line).
    "storages.platform.integrityCheckIntervalMs": { ...HOST, local: 3600000, check: intIn(60000, 86400000) },
    "auth.passwordCheckConcurrency": { ...RESTART, ...STEP, local: 4, check: intIn(1, 64) },
    "auth.passwordCheckQueue": { ...RESTART, ...STEP, local: 100, check: intIn(0, 10000) },
    "eventFiles.previewsMaxInputPixels": { ...HOST, local: 268402689, check: intIn(1000000, 1000000000) },
    "eventFiles.previewsRenderConcurrency": { ...HOST, local: 2, check: intIn(1, 16) },
    "oauth.audienceBoundSessions": { ...LIVE, ...STEP, ownerOnly: true, local: false, check: strictTrue },
    // Read at boot from the boot cache (the logger is set up before any row). `error` stays a line of the files: refused in a row.
    "logs.console.level": { ...RESTART, ...STEP, early: true, local: "info", check: logLevel, valueCheck: rowLogLevel },
    "logs.file.level": { ...RESTART, ...STEP, early: true, local: "info", check: logLevel, valueCheck: rowLogLevel },
    // Where this core's mails go (owner only, a second factor) and the credentials sent there (secrets bound to them).
    // No host in the mock cores' files (a test gives one in `localByCore`).
    "services.email.smtp.host": { ...LIVE, ...STEP, ownerOnly: true, local: null, check: matching(/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/, 255) },
    "services.email.smtp.port": { ...LIVE, ...STEP, ownerOnly: true, local: 587, check: intIn(1, 65535) },
    "services.email.smtp.secure": { ...LIVE, ...STEP, ownerOnly: true, local: false, check: bool },
    "services.email.smtp.auth": {
      ...LIVE,
      ...STEP,
      ownerOnly: true,
      sensitive: true,
      local: null,
      localIsDefault: false,
      check: smtpAuthCheck,
      secret: { boundTo: ["services.email.smtp.host", "services.email.smtp.port", "services.email.smtp.secure"] },
    },
    "services.email.url": { ...LIVE, ...STEP, ownerOnly: true, local: null, check: (v) => (typeof v === "string" && /^https:\/\/\S+$/.test(v) ? null : "must be an https URL") },
    "services.email.key": {
      ...LIVE,
      ...STEP,
      ownerOnly: true,
      sensitive: true,
      local: null,
      localIsDefault: false,
      check: (v) => (typeof v === "string" && v !== "" && v.length <= 1024 ? null : "/ must be 1 to 1024 characters"),
      secret: { boundTo: ["services.email.url"] },
    },
    // Third-party sign-in of this core (owner only, a second factor, read at the start of the workers through the
    // boot cache). The providers are one sealed secret, bound to nothing (each issuer is sealed with its secret).
    "sso.enabled": { ...RESTART, ...STEP, ownerOnly: true, early: true, local: false, check: bool },
    "sso.landingPageURL": { ...RESTART, ...STEP, ownerOnly: true, early: true, local: "", check: ssoUrlCheck },
    "sso.callbackBaseURL": { ...RESTART, ...STEP, ownerOnly: true, early: true, local: "", check: ssoUrlCheck },
    "sso.providers": { ...RESTART, ...STEP, ownerOnly: true, early: true, sensitive: true, local: null, localIsDefault: false, check: ssoProvidersCheck, secret: { boundTo: [] } },
  };
}

// --- third-party sign-in of one core (the `sso.*` rows, `sso/<coreId>/providers`) --- //

const SSO_PROVIDERS = "sso.providers";
const SSO_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$/;

function httpsWithoutUser(v: unknown): boolean {
  if (typeof v !== "string" || !/^https:\/\/\S+$/.test(v) || v.length > 2048) return false;
  try {
    const u = new URL(v);
    return u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/** As the core's schema of `sso.landingPageURL` and `sso.callbackBaseURL`: https, or empty. */
function ssoUrlCheck(v: unknown): string | null {
  return v === "" || (typeof v === "string" && /^https:\/\/\S+$/.test(v) && v.length <= 2048) ? null : 'must match pattern "^$|^https://"';
}

/** As the core's closed schema of `sso.providers` (at most 10): the place refused, never a value. */
function ssoProvidersCheck(v: unknown): string | null {
  if (!isObj(v) || Object.keys(v).length > 10) return "/ must be a map of at most 10 providers";
  for (const [id, p] of Object.entries(v)) {
    if (!SSO_ID_RE.test(id)) return `/${id} is not a provider id`;
    if (!isObj(p) || Object.keys(p).some((k) => !["issuer", "clientId", "clientSecret", "label"].includes(k))) return `/${id} must be { issuer, clientId, clientSecret, label? }`;
    if (!httpsWithoutUser(p.issuer)) return `/${id}/issuer must be an https URL`;
    if (typeof p.clientId !== "string" || p.clientId === "" || p.clientId.length > 256) return `/${id}/clientId must be 1 to 256 characters`;
    if (typeof p.clientSecret !== "string" || p.clientSecret === "" || p.clientSecret.length > 1024) return `/${id}/clientSecret must be 1 to 1024 characters`;
    if (p.label !== undefined && (typeof p.label !== "string" || p.label === "" || p.label.length > 100)) return `/${id}/label must be 1 to 100 characters`;
  }
  return null;
}

/** What the mock keeps of a clear provider map: the public members, each client secret by its fingerprint. */
function sealedProviders(coreId: string, map: unknown): Record<string, MockProvider> {
  const out: Record<string, MockProvider> = {};
  for (const [id, raw] of Object.entries(isObj(map) ? map : {})) {
    const p = raw as Record<string, unknown>;
    out[id] = {
      issuer: String(p.issuer),
      clientId: String(p.clientId),
      ...(typeof p.label === "string" ? { label: p.label } : {}),
      secretFp: mockFingerprint(coreId, `${SSO_PROVIDERS}.${id}.clientSecret`, p.clientSecret),
    };
  }
  return out;
}

/** The stored providers of a core: none (no row), opened (its map), or why it does not open there. */
function storedProvidersOf(s: ConfigMockState, coreId: string): { row: null } | { row: MockRow; providers: Record<string, MockProvider> } | { row: MockRow; refused: { reason: string; detail: string } } {
  const row = s.coreRows[coreId]?.[SSO_PROVIDERS];
  if (row == null) return { row: null };
  const na = secretNotApplied(s, coreId, row, undefined);
  if (na != null && na.reason !== "secrets-off") return { row, refused: na };
  return { row, providers: isSealed(row.value) ? (row.value.providers ?? {}) : {} };
}

/** The providers a core runs (public members only) and where they come from: its row when it applies there, else its files. */
function runningProviders(s: ConfigMockState, call: MockCall, coreId: string): { source: "core-db" | "local"; providers: Record<string, { issuer: unknown; clientId: unknown; label?: unknown }> } {
  const def = s.coreKeys[SSO_PROVIDERS];
  const stored = storedProvidersOf(s, coreId);
  if ("providers" in stored && !corePinned(s, SSO_PROVIDERS, def, coreId) && secretNotApplied(s, coreId, stored.row, undefined) == null) return { source: "core-db", providers: stored.providers };
  const files = coreLocalOf(s, call, SSO_PROVIDERS, def, coreId);
  return { source: "local", providers: isObj(files) ? (files as Record<string, { issuer: unknown; clientId: unknown; label?: unknown }>) : {} };
}

/**
 * As the core's cross-check of the `sso.*` rows (the boot's check on the candidate), while sign-in would be on: the
 * embedded DNS of a platform of several cores, shared secrets off, the pages' URLs, a landing page with providers,
 * the state key of the core's files (`localByCore[<core>]["sso.stateKey"]` null: missing). `providerCount`: the
 * providers of the candidate (undefined: what the core runs).
 */
function ssoProblems(s: ConfigMockState, call: MockCall, coreId: string, candidate: { key: string; value: unknown }, providerCount?: number): string[] {
  const read = (k: string) => (candidate.key === k ? candidate.value : coreValueOn(s, call, coreId, k));
  if (read("sso.enabled") !== true) return [];
  const out: string[] = [];
  if (call.cores.length > 1) {
    out.push("'sso.enabled: true' is single-core / dnsLess only in this version and cannot run with the embedded DNS ('dns.active: true'). Multi-core SSO is deferred: disable one of the two.");
  }
  const files = s.localByCore[coreId] ?? {};
  if (files["sharedSecrets.enabled"] === false) {
    out.push("'sso.enabled: true' requires 'sharedSecrets.enabled: true': the sign-in callback hands the session token to the auth app via a one-time shared secret and never through the URL. Enable shared secrets, or disable SSO.");
  }
  const callback = read("sso.callbackBaseURL");
  if (typeof callback === "string" && callback !== "" && !/^https:\/\//.test(callback)) out.push("sso.callbackBaseURL must be a valid https URL when set.");
  const landing = read("sso.landingPageURL");
  if (typeof landing === "string" && landing.includes("#")) out.push('sso.landingPageURL must not contain a URL fragment ("#..."): the sign-in callback appends its result as a fragment and an existing one would corrupt it.');
  const count =
    providerCount ?? (candidate.key === SSO_PROVIDERS ? Object.keys(isObj(candidate.value) ? candidate.value : {}).length : Object.keys(runningProviders(s, call, coreId).providers).length);
  if (count > 0 && (landing == null || landing === "")) out.push("sso.landingPageURL is missing or unset (required when sso.enabled is true and providers are configured).");
  if (Object.prototype.hasOwnProperty.call(files, "sso.stateKey") && (files["sso.stateKey"] == null || files["sso.stateKey"] === "")) {
    out.push("sso.stateKey is missing or unset on this core (a line of its configuration files: it signs the sign-in state cookie); required when sso.enabled is true.");
  }
  return out;
}

/** The cross-check of a write of a `sso.*` row: 400 `platform-config-cross-check` with the problems, as the core. */
function ssoCrossCheck(s: ConfigMockState, call: MockCall, coreId: string, key: string, value: unknown, providerCount?: number): void {
  if (!key.startsWith("sso.")) return;
  const problems = ssoProblems(s, call, coreId, { key, value }, providerCount);
  if (problems.length > 0) {
    throw new ApiError(400, "platform-config-cross-check", `The value of "${key}" would make this core's configuration invalid: ${problems.join("; ")}`, { key, problems });
  }
}

/** As the core's provider view of a core: stored (opened there), running, callbacks, restart state; never a client secret. */
function ssoView(s: ConfigMockState, call: MockCall, coreId: string): Record<string, unknown> {
  const stored = storedProvidersOf(s, coreId);
  const out: Record<string, unknown> = {};
  const sorted = <T,>(m: Record<string, T>) => Object.entries(m).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (stored.row == null) out.stored = [];
  else if ("refused" in stored) {
    out.stored = null;
    out.storedNotOpened = { reason: stored.refused.reason, detail: stored.refused.detail };
  } else {
    out.stored = sorted(stored.providers).map(([id, p]) => ({ id, issuer: p.issuer, clientId: p.clientId, label: p.label ?? null, clientSecret: { set: true, fingerprint: p.secretFp } }));
  }
  if (stored.row != null) {
    out.fingerprint = isSealed(stored.row.value) ? stored.row.value.fp : null;
    out.updatedAt = stored.row.updatedAt;
    out.updatedBy = stored.row.updatedBy;
    const na = secretNotApplied(s, coreId, stored.row, undefined);
    if (na != null) Object.assign(out, { notApplied: na.detail, notAppliedReason: na.reason });
  }
  // What the workers run: the values of their last start (the rows written since apply at their next start).
  const running = runningProviders(s, call, coreId);
  out.effective = sorted(running.providers).map(([id, p]) => ({ id, issuer: p.issuer ?? null, clientId: p.clientId ?? null, label: p.label ?? null, source: running.source }));
  out.enabled = coreValueOn(s, call, coreId, "sso.enabled") === true;
  const base = coreValueOn(s, call, coreId, "sso.callbackBaseURL");
  const apiOrigin = (() => {
    const url = call.cores.find((c) => c.id === coreId)?.url ?? "";
    return url.startsWith("https://") ? new URL(url).origin : "";
  })();
  const root = typeof base === "string" && base !== "" ? base.replace(/\/+$/, "") : apiOrigin;
  const callbackUrls: Record<string, string | null> = {};
  for (const p of [...((out.stored as Array<{ id: string }> | null) ?? []), ...(out.effective as Array<{ id: string }>)]) callbackUrls[p.id] = root === "" ? null : `${root}/auth/sso/${p.id}/callback`;
  out.callbackUrls = callbackUrls;
  out.restartPending = restartPending(s, [coreId]).workers.includes(coreId);
  out.coreId = coreId;
  out.rev = s.rev;
  return out;
}

/** The ids of the files' providers a stored map replaces (the core's `warnings` of a provider write), as the core words it. */
function replacedFileProviders(s: ConfigMockState, call: MockCall, coreId: string, stored: Record<string, unknown>): string[] {
  const files = coreLocalOf(s, call, SSO_PROVIDERS, s.coreKeys[SSO_PROVIDERS], coreId);
  if (!isObj(files)) return [];
  const lost = Object.keys(files)
    .filter((id) => !Object.prototype.hasOwnProperty.call(stored, id))
    .sort();
  return lost.length === 0
    ? []
    : [`the stored providers replace those of this core's files at the next start of the workers: ${lost.join(", ")} (from the files) will no longer be offered; add them here to keep them`];
}

/** The refusals of a provider write before its body: lockdown, the owner's permission, the pin, the switch and the key of this core. */
function providerWriteCheck(call: MockCall, s: ConfigMockState, coreId: string): void {
  const def = s.coreKeys[SSO_PROVIDERS];
  if (def.locked === true || s.coreConfigLocked.includes(coreId)) throw new ApiError(403, "admin-lockdown-capability", "The rows of this core are managed outside the API on this core (lockdown).");
  if (!permissionsOnCore(call, s, coreId).includes("coreConfig:security")) {
    throw new ApiError(403, "forbidden", `Writing "${SSO_PROVIDERS}" on this core also needs the permission "coreConfig:security" (owner).`, { permission: "coreConfig:security" });
  }
  if (corePinned(s, SSO_PROVIDERS, def, coreId)) {
    throw new ApiError(403, "platform-config-pinned", `This core takes "${SSO_PROVIDERS}" from its own files (platform.configStore.localOnly): its row of this core is not written.`, { key: SSO_PROVIDERS });
  }
  secretWriteCheck(s, coreId, SSO_PROVIDERS, "core");
}

/**
 * A provider change on the row (`change`: the opened map, answers the new one, or null: no provider left), as the
 * core's `updateSealedEntry`: a row that does not open there is never changed partly, the revision checked, the
 * whole map checked again (its schema, the cross-check), sealed, one revision.
 */
function changeProviders(call: MockCall, s: ConfigMockState, coreId: string, ifRev: unknown, change: (map: Record<string, MockProvider>) => Record<string, MockProvider> | null): MockRow | null {
  const stored = storedProvidersOf(s, coreId);
  if ("refused" in stored) {
    throw new ApiError(409, "platform-config-secret-unreadable", `The stored "${SSO_PROVIDERS}" does not open on this core (${stored.refused.reason}): it is not changed partly.`, {
      key: SSO_PROVIDERS,
      reason: stored.refused.reason,
    });
  }
  if (ifRev != null && ifRev !== "" && Number(ifRev) !== s.rev) {
    throw new ApiError(409, "platform-config-rev-moved", `The platform configuration changed since the revision given (now ${s.rev}): read it again, then repeat the request.`, { rev: s.rev });
  }
  const next = change({ ...("providers" in stored ? stored.providers : {}) });
  ssoCrossCheck(s, call, coreId, SSO_PROVIDERS, null, next == null ? 0 : Object.keys(next).length);
  const rows = (s.coreRows[coreId] ??= {});
  const before = rows[SSO_PROVIDERS];
  if (next == null) delete rows[SSO_PROVIDERS];
  else {
    const sealed: MockSealed = { sealed: "v1", fp: mockFingerprint(coreId, SSO_PROVIDERS, next), sealedFor: coreId, providers: next };
    rows[SSO_PROVIDERS] = { value: sealed, updatedAt: Date.now(), updatedBy: updatedByOf(call) };
  }
  coreWritten(s, coreId, ["restart"], { by: updatedByOf(call), changes: [{ key: SSO_PROVIDERS, before, after: rows[SSO_PROVIDERS] }] });
  return rows[SSO_PROVIDERS] ?? null;
}

/** As the core: the provider routes answer for the core called only, and exist on a core of this release only. */
const SSO_ROUTES: MockRoute[] = [
  {
    method: "GET",
    path: "admin/sso/:coreId/providers",
    permission: "config:read",
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "config:read");
      const coreId = coreRoute(call, s);
      return ssoView(s, call, coreId);
    },
  },
  {
    method: "PUT",
    path: "admin/sso/:coreId/providers/:id",
    permission: "coreConfig:write",
    stepUp: true,
    check(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "coreConfig:write");
      const coreId = coreRoute(call, s);
      const body = (call.body ?? {}) as Record<string, unknown>;
      const extra = Object.keys(body).filter((k) => !["issuer", "clientId", "label", "clientSecret", "ifRev"].includes(k));
      if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
      if (!SSO_ID_RE.test(call.params.id)) throw new ApiError(400, "invalid-parameters-format", 'A provider id is a url-safe slug (lowercase letters, digits, "-" or "_", at most 32).', { id: call.params.id.slice(0, 64) });
      providerWriteCheck(call, s, coreId);
    },
    handle(call) {
      const s = stateOf(call);
      const coreId = coreRoute(call, s);
      if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
      const body = (call.body ?? {}) as Record<string, unknown>;
      const id = call.params.id;
      changeProviders(call, s, coreId, body.ifRev, (map) => {
        const existing = map[id] ?? null;
        const issuerChanged = existing == null || existing.issuer !== body.issuer;
        if (body.clientSecret === undefined && issuerChanged) {
          throw new ApiError(409, "sso-provider-secret-bound", `Provider "${id}": enter the client secret for this issuer (a new provider, or another issuer, never takes a stored client secret).`, {
            key: SSO_PROVIDERS,
            id,
          });
        }
        const candidate = { issuer: body.issuer, clientId: body.clientId, clientSecret: body.clientSecret ?? "kept", ...(body.label !== undefined ? { label: body.label } : {}) };
        const problem = ssoProvidersCheck({ [id]: candidate });
        if (problem != null) {
          throw new ApiError(400, "invalid-parameters-format", `The value of "${SSO_PROVIDERS}" does not match its schema (a secret: the value is not quoted).`, { key: SSO_PROVIDERS, secret: true, paths: [`#${problem.split(" ")[0]}`] });
        }
        const secretFp = body.clientSecret === undefined && existing != null ? existing.secretFp : mockFingerprint(coreId, `${SSO_PROVIDERS}.${id}.clientSecret`, body.clientSecret);
        const next: Record<string, MockProvider> = { ...map, [id]: { issuer: String(body.issuer), clientId: String(body.clientId), ...(typeof body.label === "string" ? { label: body.label } : {}), secretFp } };
        if (Object.keys(next).length > 10) throw new ApiError(400, "invalid-parameters-format", `The value of "${SSO_PROVIDERS}" does not match its schema (a secret: the value is not quoted).`, { key: SSO_PROVIDERS, secret: true, paths: ["#"] });
        return next;
      });
      const view = ssoView(s, call, coreId);
      const stored = Object.fromEntries(((view.stored as Array<{ id: string }> | null) ?? []).map((p) => [p.id, p]));
      const warnings = replacedFileProviders(s, call, coreId, stored);
      return { ...view, appliesAt: "restart", ...(warnings.length > 0 ? { warnings } : {}) };
    },
  },
  {
    method: "DELETE",
    path: "admin/sso/:coreId/providers/:id",
    permission: "coreConfig:write",
    stepUp: true,
    check(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "coreConfig:write");
      const coreId = coreRoute(call, s);
      if (!SSO_ID_RE.test(call.params.id)) throw new ApiError(400, "invalid-parameters-format", 'A provider id is a url-safe slug (lowercase letters, digits, "-" or "_", at most 32).', { id: call.params.id.slice(0, 64) });
      providerWriteCheck(call, s, coreId);
    },
    handle(call) {
      const s = stateOf(call);
      const coreId = coreRoute(call, s);
      if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
      const id = call.params.id;
      const after = changeProviders(call, s, coreId, call.query.get("ifRev"), (map) => {
        if (map[id] == null) throw new ApiError(404, "unknown-resource", `Unknown third-party sign-in provider "${id}"`);
        delete map[id];
        return Object.keys(map).length === 0 ? null : map;
      });
      const view = ssoView(s, call, coreId);
      const stored = Object.fromEntries(((view.stored as Array<{ id: string }> | null) ?? []).map((p) => [p.id, p]));
      const warnings = after == null ? [] : replacedFileProviders(s, call, coreId, stored);
      return { ...view, deleted: true, ...(warnings.length > 0 ? { warnings } : {}) };
    },
  },
];

// --- the destination guard of a platform write (a platform secret bound to the key written) --- //

/**
 * As the core's `destinationGuard` of a platform write of `key` (`value` undefined: its row removed): the platform
 * secrets bound to it with a row (the platform row, and this core's own row of a `perCore` one) that this core would no
 * longer apply (its destination moves), or whose platform row the write moves for the other cores: 409
 * `platform-config-secret-bound` unless `clearSecrets`. The rows of other cores bound to it are answered
 * (`leftSecrets`), never removed. No key of the seed is bound: a test adds one.
 */
function platformBoundCheck(
  call: MockCall,
  s: ConfigMockState,
  key: string,
  value: unknown,
  clearSecrets: boolean,
): { clear: Array<{ family: "platform" | "core"; key: string }>; left: Array<{ coreId: string; key: string }> } {
  const coreId = coreIdOf(call);
  const bound = Object.entries(s.keys).filter(([, d]) => boundToOf(d).includes(key));
  if (bound.length === 0) return { clear: [], left: [] };
  const withRows: Array<{ family: "platform" | "core"; key: string }> = [];
  const left: Array<{ coreId: string; key: string }> = [];
  for (const [k, d] of bound) {
    if (s.rows[k] != null) withRows.push({ family: "platform", key: k });
    if (d.perCore !== true) continue;
    if (s.coreRows[coreId]?.[k] != null) withRows.push({ family: "core", key: k });
    for (const [other, rows] of Object.entries(s.coreRows)) if (other !== coreId && rows[k] != null) left.push({ coreId: other, key: k });
  }
  if (withRows.length === 0 && left.length === 0) return { clear: [], left: [] };
  const def = s.keys[key];
  const ownRow = s.coreRows[coreId]?.[key];
  const now = ownRow != null ? ownRow.value : effectiveOn(s, key, coreId);
  const after = ownRow != null ? ownRow.value : value === undefined ? localOf(s, key, def, coreId) : value;
  const hereMoves = JSON.stringify(now) !== JSON.stringify(after);
  const platformMoves = s.rows[key] != null && JSON.stringify(s.rows[key].value) !== JSON.stringify(value);
  const guarded = withRows.filter((b) => hereMoves || (platformMoves && b.family === "platform"));
  if (guarded.length === 0 || clearSecrets) return { clear: clearSecrets ? guarded : [], left };
  const keys = [...new Set(guarded.map((b) => b.key))];
  throw new ApiError(
    409,
    "platform-config-secret-bound",
    `"${key}" says where the stored credential of ${keys.map((k) => `"${k}"`).join(", ")} is sent: changing it would send that credential elsewhere. Repeat with \`clearSecrets: true\` (the stored credential is removed in the same call), then set the credential for the new destination.`,
    { key, secrets: keys, ...(left.length > 0 ? { leftSecrets: left } : {}) },
  );
}

/** Removes the secret rows a platform write cleared; a removal that fails (`clearFails`) leaves the row. The answer's fields. */
function clearPlatformBound(call: MockCall, s: ConfigMockState, rows: Array<{ family: "platform" | "core"; key: string }>, left: Array<{ coreId: string; key: string }>): Record<string, unknown> {
  const coreId = coreIdOf(call);
  const cleared = new Set<string>();
  const notCleared = new Set<string>();
  for (const b of rows) {
    if (s.clearFails.includes(b.key)) {
      notCleared.add(b.key);
      continue;
    }
    if (b.family === "platform") {
      const before = s.rows[b.key];
      if (before == null) continue;
      delete s.rows[b.key];
      written(call, s, b.key, s.keys[b.key], before, updatedByOf(call));
    } else {
      const before = s.coreRows[coreId]?.[b.key];
      if (before == null) continue;
      delete s.coreRows[coreId][b.key];
      coreWritten(s, coreId, [s.keys[b.key]?.appliesAt ?? "live"], { by: updatedByOf(call), changes: [{ key: b.key, before, after: undefined }] });
    }
    cleared.add(b.key);
  }
  return {
    ...(cleared.size > 0 ? { clearedSecrets: [...cleared] } : {}),
    ...(notCleared.size > 0 ? { notClearedSecrets: [...notCleared] } : {}),
    ...(left.length > 0 ? { leftSecrets: left } : {}),
  };
}

/**
 * As the core, for a row of a core of a destination key: the platform secrets bound to it, with a platform row, that
 * this core no longer applies when its row moves the destination here (`wouldNotApplySecrets`). Nothing is refused
 * on their account.
 */
function platformSecretsNotApplied(call: MockCall, s: ConfigMockState, coreId: string, key: string, value: unknown): string[] {
  const bound = Object.entries(s.keys)
    .filter(([k, d]) => boundToOf(d).includes(key) && s.rows[k] != null)
    .map(([k]) => k);
  if (bound.length === 0) return [];
  const now = s.coreRows[coreId]?.[key]?.value ?? (s.keys[key] != null ? effectiveOn(s, key, coreId) : coreValueOn(s, call, coreId, key));
  return JSON.stringify(now) !== JSON.stringify(value) ? bound : [];
}

/** As the core's schema of a log level: every level the files take (`rowLogLevel` says why a row refuses one). */
function logLevel(v: unknown): string | null {
  return v === "error" || v === "warn" || v === "info" || v === "debug" ? null : "must be equal to one of the allowed values";
}

/** As the core's check of a log level in a row of a core: `warn`, `info` or `debug` (`error` would hide the warnings: a line of the files only). */
function rowLogLevel(v: unknown): string | null {
  if (v === "warn" || v === "info" || v === "debug") return null;
  return `a row may not hide warnings (it holds one of warn, info, debug); set ${JSON.stringify(v)} in the configuration files`;
}

/** As the core's check of the access deletion records' retention: a row keeps them at least as long as the core's own value (0: forever, the longest). */
function deletionRecordsRetention(local: unknown, value: unknown): string | null {
  const own = typeof local === "number" && Number.isInteger(local) && local >= 0 ? local : 0;
  if (value === 0 || typeof value !== "number") return null;
  if (own === 0) return "this core keeps the access deletion records forever (0): a row of it may only keep them forever too";
  return value < own ? `this core keeps the access deletion records ${own} days: a row of it may not keep them less long` : null;
}

/** The key's definition for a row of a core (a key of the cores, or a platform key marked `perCore`), or null. */
function coreDefOf(s: ConfigMockState, key: string): MockKeyDef | null {
  return s.coreKeys[key] ?? (s.keys[key]?.perCore === true ? s.keys[key] : null);
}

/** A core's own files' value of a key of the cores (its hosting: the core list's, unless `localByCore` says otherwise). */
function coreLocalOf(s: ConfigMockState, call: MockCall, key: string, def: MockKeyDef, coreId: string): unknown {
  if (key === "core.hosting" && !Object.prototype.hasOwnProperty.call(s.localByCore[coreId] ?? {}, key)) {
    return call.cores.find((c) => c.id === coreId)?.hosting ?? null;
  }
  return localOf(s, key, def, coreId);
}

const corePinned = (s: ConfigMockState, key: string, def: MockKeyDef, coreId: string) => def.pinnedLocal === true || (s.pinnedByCore[coreId] ?? []).includes(key);

/** Why a row of a core is not applied there, or null. */
function coreNotApplied(s: ConfigMockState, call: MockCall, key: string, def: MockKeyDef, coreId: string, value: unknown): string | null {
  if (corePinned(s, key, def, coreId)) return "pinned to this core's files (platform.configStore.localOnly)";
  // As the core: a stored row its key's own check refuses (an `error` log level) is not applied.
  const refused = def.valueCheck?.(value) ?? null;
  if (refused != null) return refused;
  return def.localCheck?.(coreLocalOf(s, call, key, def, coreId), value, (k) => s.localByCore[coreId]?.[k]) ?? earlyNotApplied(s, def, coreId);
}

/** One key as a core lists it (`GET admin/core-config/<coreId>`), as the core's `entryView`. */
/** What a core reads of a key of its own rows (its row, else its files'). */
function coreValueOn(s: ConfigMockState, call: MockCall, coreId: string, key: string): unknown {
  const def = coreDefOf(s, key);
  if (def == null) return undefined;
  const row = s.coreRows[coreId]?.[key];
  return row != null && coreNotApplied(s, call, key, def, coreId, row.value) == null ? row.value : coreLocalOf(s, call, key, def, coreId);
}

/** The destination a core's secret is sent to now (its `boundTo` keys as this core reads them), as JSON, or undefined. */
function destinationOn(s: ConfigMockState, call: MockCall, coreId: string, def: MockKeyDef, candidate?: { key: string; value: unknown }): string | undefined {
  const bound = boundToOf(def);
  if (bound.length === 0) return undefined;
  return JSON.stringify(bound.map((k) => (candidate?.key === k ? candidate.value : coreValueOn(s, call, coreId, k)) ?? null));
}

/** As the core's `secretEntryView` of a key of a core's rows: never a value. */
function coreSecretEntryView(s: ConfigMockState, call: MockCall, coreId: string, key: string, def: MockKeyDef): Record<string, unknown> {
  const isCore = s.coreKeys[key] != null;
  const row = s.coreRows[coreId]?.[key];
  const pinned = corePinned(s, key, def, coreId);
  const na = row != null ? secretNotApplied(s, coreId, row, destinationOn(s, call, coreId, def)) : null;
  const coreApplied = row != null && na == null && !pinned;
  const platformRow = isCore ? undefined : s.rows[key];
  const platformApplied = platformRow != null && !pinned && secretNotApplied(s, coreId, platformRow, undefined) == null;
  // As the core: the files' value by a fingerprint comparable with the row in effect (under the platform key when this
  // core reads the inherited platform row, else under this core's own key).
  const local = localSecretView(!coreApplied && platformApplied ? "platform" : coreId, key, coreLocalOf(s, call, key, def, coreId));
  const source = coreApplied ? "core-db" : platformApplied ? "platform-db" : "local";
  const out: Record<string, unknown> = {
    key,
    family: isCore ? "core" : "platform",
    source,
    appliesAt: def.appliesAt,
    sensitive: true,
    stepUp: true,
    capability: def.capability,
    ownerOnly: true,
    platformScope: def.platformScope === true,
    early: def.early === true,
    locked: def.locked === true || s.coreConfigLocked.includes(coreId),
    pinnedLocal: pinned,
    secret: true,
    set: row != null,
    boundTo: boundToOf(def),
    effective: coreApplied ? { ...sealedView(row.value), source } : platformApplied ? { ...sealedView(platformRow.value), source } : { ...local, source },
  };
  if (local.set) out.local = local;
  if (platformApplied) out.platformRow = sealedView(platformRow.value);
  if (row != null) {
    out.fingerprint = isSealed(row.value) ? row.value.fp : null;
    out.updatedAt = row.updatedAt;
    out.updatedBy = row.updatedBy;
    out.opensHere = na?.reason !== "secret-key" && na?.reason !== "secret-damaged";
    if (na != null) Object.assign(out, { notApplied: na.detail, notAppliedReason: na.reason });
  }
  return out;
}

function coreEntryView(s: ConfigMockState, call: MockCall, coreId: string, key: string, def: MockKeyDef): Record<string, unknown> {
  if (def.secret != null) return coreSecretEntryView(s, call, coreId, key, def);
  const isCore = s.coreKeys[key] != null;
  const row = s.coreRows[coreId]?.[key];
  const notApplied = row != null ? coreNotApplied(s, call, key, def, coreId, row.value) : null;
  const coreApplied = row != null && notApplied == null;
  const platformRow = isCore ? undefined : s.rows[key];
  const platformApplied = platformRow != null && notAppliedOn(s, key, def, coreId) == null && !corePinned(s, key, def, coreId);
  const local = coreLocalOf(s, call, key, def, coreId);
  const out: Record<string, unknown> = {
    key,
    family: isCore ? "core" : "platform",
    effective: coreApplied ? row.value : platformApplied ? platformRow.value : local,
    source: coreApplied ? "core-db" : platformApplied ? "platform-db" : "local",
    appliesAt: def.appliesAt,
    sensitive: def.sensitive === true,
    stepUp: def.sensitive === true || def.stepUp === true || def.platformScope === true,
    capability: def.capability,
    ownerOnly: def.ownerOnly === true,
    platformScope: def.platformScope === true,
    early: def.early === true,
    locked: def.locked === true || s.coreConfigLocked.includes(coreId),
    pinnedLocal: corePinned(s, key, def, coreId),
  };
  if (platformApplied) out.platformRow = { value: platformRow.value };
  if (row != null) {
    out.value = row.value;
    out.updatedAt = row.updatedAt;
    out.updatedBy = row.updatedBy;
    if (notApplied != null) out.notApplied = notApplied;
    else if (local != null && JSON.stringify(local) !== JSON.stringify(row.value)) out.localOverride = { value: local };
  }
  return out;
}

/** The keys a core lists: its keys, then the platform keys marked `perCore`. */
const coreRowKeys = (s: ConfigMockState) => [...Object.keys(s.coreKeys), ...Object.keys(s.keys).filter((k) => s.keys[k].perCore === true)].sort();

/** A `perCore` key of the platform list: marked so, with the core's own row that hides the platform row (`coreOverride`). */
function withCoreOverride(s: ConfigMockState, coreId: string, key: string, view: Record<string, unknown>): Record<string, unknown> {
  const def = s.keys[key];
  if (def?.perCore !== true) return view;
  const own = s.coreRows[coreId]?.[key];
  if (def.secret != null) {
    // A secret: the core's own row by its fingerprint, never its value.
    const opens = own != null && !corePinned(s, key, def, coreId) && secretNotApplied(s, coreId, own, undefined) == null;
    return { ...view, perCore: true, ...(opens ? { coreOverride: sealedView(own.value) } : {}) };
  }
  const ownApplied = own != null && !corePinned(s, key, def, coreId) && def.check?.(own.value) == null && def.valueCheck?.(own.value) == null;
  return { ...view, perCore: true, ...(ownApplied ? { coreOverride: { value: own.value }, effective: own.value } : {}) };
}

/** As the core: the routes of a core's rows exist on a core of this release only, and answer for that core only. */
function coreRoute(call: MockCall, s: ConfigMockState): string {
  const own = coreIdOf(call);
  if (s.earlierRelease.includes(own)) throw new ApiError(404, "unknown-resource", "Unknown resource");
  if (call.params.coreId !== own) {
    throw new ApiError(
      409,
      "core-config-wrong-core",
      `This core is "${own}": the rows of a core are read and written through that core only. Send the request to the core "${call.params.coreId}".`,
      { coreId: own },
    );
  }
  return own;
}

function coreKeyOf(s: ConfigMockState, key: string): MockKeyDef {
  const def = coreDefOf(s, key);
  if (def == null) throw new ApiError(404, "unknown-resource", `Unknown per-core configuration key "${key}"`);
  return def;
}

/**
 * The permissions held on the core called: what `GET admin/session` answers there (`permissionsByCore`), else
 * the call's (the test harness gives every core the same). The mock refuses as that core would.
 */
const permissionsOnCore = (call: MockCall, s: ConfigMockState, coreId: string) => s.permissionsByCore[coreId] ?? call.permissions;

/** As the admin gate of that core: a permission it does not give answers 404. */
function coreGate(call: MockCall, s: ConfigMockState, coreId: string, permission: string): void {
  if (!permissionsOnCore(call, s, coreId).includes(permission)) throw new ApiError(404, "unknown-resource", "Unknown resource");
}

/** The refusals of a write of a core's row before its value is checked: the lockdown, the permissions, the pin (a removal skips it). */
function coreAllowed(call: MockCall, s: ConfigMockState, coreId: string, key: string, def: MockKeyDef, pin: boolean): void {
  const held = permissionsOnCore(call, s, coreId);
  if (def.locked === true || s.coreConfigLocked.includes(coreId)) {
    throw new ApiError(403, "admin-lockdown-capability", `The rows of this core are managed outside the API on this core (lockdown).`);
  }
  if (def.platformScope === true && !held.includes("config:security")) {
    throw new ApiError(403, "forbidden", `Writing "${key}" on a core needs the permission "config:security" from a role granted at scope platform.`, { permission: "config:security" });
  }
  if (def.ownerOnly === true && !held.includes("coreConfig:security")) {
    throw new ApiError(403, "forbidden", `Writing "${key}" on this core also needs the permission "coreConfig:security" (owner).`, { permission: "coreConfig:security" });
  }
  if (def.capability !== "config" && def.capability !== "coreConfig" && !held.includes(`${def.capability}:write`)) {
    throw new ApiError(403, "forbidden", `Writing "${key}" also needs the permission "${def.capability}:write".`, { permission: `${def.capability}:write` });
  }
  if (pin && corePinned(s, key, def, coreId)) {
    throw new ApiError(403, "platform-config-pinned", `This core takes "${key}" from its own files (platform.configStore.localOnly): its row of this core is not written.`, { key });
  }
}

/** As the core's guard of `core.hosting`: a hosting of the hierarchy this core reads. */
function coreHostingCheck(s: ConfigMockState, coreId: string, key: string, value: unknown): void {
  if (key !== "core.hosting" || value === undefined) return;
  const hierarchy = effectiveOn(s, "hostings", coreId);
  const known = hierarchy == null ? [] : hostingKeys(hierarchy).sort();
  if (typeof value === "string" && known.includes(value)) return;
  throw new ApiError(
    409,
    "core-hosting-unknown",
    hierarchy == null
      ? `This platform declares no hostings hierarchy: "${key}" cannot name a hosting (only the removal of its row is accepted).`
      : `"${String(value)}" is not a hosting of the hierarchy (hostings): name one of ${known.join(", ")}.`,
    { key, hostings: known },
  );
}

/** What a write of rows of a core changed, for that core's history: who, and each key's row before and after (undefined: no row). */
type CoreChanges = { by: MockRow["updatedBy"]; changes: Array<{ key: string; before: MockRow | undefined; after: MockRow | undefined }> };

/** A row of a core landed or left: a new revision, this core's revision and restart revisions, and its history row. */
function coreWritten(s: ConfigMockState, coreId: string, appliesAt: MockKeyDef["appliesAt"][], record: CoreChanges): void {
  s.rev += 1;
  if (s.coreRevs[coreId] != null) s.coreRevs[coreId] = s.rev;
  const revs = (s.coreRestartRevs[coreId] ??= { rev: 0, hostRev: 0 });
  if (appliesAt.includes("restart")) revs.rev = s.rev;
  if (appliesAt.includes("host-restart")) revs.hostRev = s.rev;
  // As the core's history of a core: a key it does not know is recorded as a sensitive one (presence only).
  const defOf = (key: string): MockKeyDef => coreDefOf(s, key) ?? { ...UNKNOWN_KEY, capability: "coreConfig" };
  const history = (s.coreHistory[coreId] ??= []);
  history.push({
    rev: s.rev,
    at: Date.now(),
    updatedBy: record.by,
    changes: record.changes.map((c) => ({ key: c.key, before: historyValue(defOf(c.key), c.before), after: historyValue(defOf(c.key), c.after) })),
  });
  if (history.length > 100) history.splice(0, history.length - 100);
}

/** As the core's `coreRevertProblem`: a change of a core's row can be undone while its key is known, not sensitive, and the row still holds what the change wrote. */
function coreRevertProblem(s: ConfigMockState, coreId: string, c: MockHistoryEntry["changes"][number]): string | null {
  if (coreDefOf(s, c.key) == null) return "not a per-core key of this release";
  if ((c.before != null && !("value" in c.before)) || (c.after != null && !("value" in c.after))) return "a sensitive value: its history keeps a fingerprint only";
  const row = s.coreRows[coreId]?.[c.key];
  const now = row == null ? null : { value: row.value };
  if (JSON.stringify(now) !== JSON.stringify(c.after)) return "changed since: revert the later changes first, or write the value";
  return null;
}

const needsStepUp = (def: MockKeyDef) => def.sensitive === true || def.stepUp === true || def.platformScope === true;
const STEP_UP_REFUSAL = () => new ApiError(403, "forbidden", "This act needs a recent second factor: renew it with POST /system/admin/session/step-up, then repeat the request.", { stepUp: true });

/** The reason a take-over gives for a secret (as the core's API seed: never copied out of a core's files). */
export const SECRET_SEED_SKIP = "secret: set it again, or seed it from this core's shell (bin/platform-config.js seed --with-secrets)";

/**
 * As the core's write of a platform secret: refused through a core that takes none or without the key root, the
 * schema's refusal names places only, a dry run never echoes, the write seals it (the mock keeps a fingerprint only)
 * and answers its fingerprint.
 */
function putPlatformSecret(call: MockCall, s: ConfigMockState, key: string, def: MockKeyDef, body: Record<string, unknown>, validateOnly: boolean): unknown {
  const coreId = coreIdOf(call);
  secretWriteCheck(s, coreId, key, "platform");
  // A change of the key root is declared: the cores still under the other root could not open the row (dry run too).
  const duringChange = s.keyRootChangeDeclared;
  if (duringChange && body.force !== true) {
    throw new ApiError(
      409,
      "platform-config-key-root-change-declared",
      `A change of the key root is declared: the secret "${key}" would be sealed under the key root of the core that writes it, and the cores still running under the other root cannot open it until they are switched (they keep applying their earlier value, or send no telemetry header). Write it once the change is finished (\`node bin/keys.js change-root status\`), or repeat with \`force: true\` to write it now knowingly (recorded in the trail).`,
      { key },
    );
  }
  checkSecretValue(key, def, body.value);
  const changeWarning = duringChange ? { warnings: [KEY_ROOT_CHANGE_FORCED_WARNING] } : {};
  if (validateOnly) {
    checkRev(s, body.ifRev);
    return { valid: true, key, appliesAt: def.appliesAt, stepUp: true, secret: true, wouldApplyHere: true, ...changeWarning };
  }
  if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
  checkRev(s, body.ifRev);
  const before = s.rows[key];
  const updatedBy = updatedByOf(call);
  const sealed: MockSealed = { sealed: "v1", fp: mockFingerprint("platform", key, body.value), sealedFor: "platform" };
  s.rows[key] = { value: sealed, updatedAt: Date.now(), updatedBy };
  written(call, s, key, def, before, updatedBy);
  const row = s.rows[key];
  return { entry: entryView(s, coreId, key, def, row), appliesAt: def.appliesAt, rev: s.rev, key, secret: true, set: true, fingerprint: sealed.fp, updatedAt: row.updatedAt, updatedBy, ...changeWarning };
}

/** The warning of a platform secret written, forced, during a declared change of the key root (the core's words). */
export const KEY_ROOT_CHANGE_FORCED_WARNING =
  "written during a declared change of the key root (forced): the cores still running under the other root cannot open it until they are switched.";

/**
 * As the core's guard of a destination of a core's secrets: a change of `key` (undefined: its row removed) that moves
 * where a stored secret of this core is sent is refused 409 `platform-config-secret-bound` unless `clearSecrets`;
 * answers the secrets to remove.
 */
function boundSecretsCheck(s: ConfigMockState, call: MockCall, coreId: string, key: string, value: unknown, clearSecrets: boolean): string[] {
  const bound = Object.entries(s.coreKeys).filter(([k, d]) => boundToOf(d).includes(key) && s.coreRows[coreId]?.[k] != null).map(([k]) => k);
  if (bound.length === 0) return [];
  const now = coreValueOn(s, call, coreId, key);
  const after = value === undefined ? coreLocalOf(s, call, key, s.coreKeys[key], coreId) : value;
  if (JSON.stringify(now) === JSON.stringify(after)) return [];
  if (clearSecrets) return bound;
  throw new ApiError(
    409,
    "platform-config-secret-bound",
    `"${key}" says where the stored credential of ${bound.map((k) => `"${k}"`).join(", ")} is sent: changing it would send that credential elsewhere. Repeat with \`clearSecrets: true\` (the stored credential is removed in the same call), then set the credential for the new destination.`,
    { key, secrets: bound },
  );
}

/**
 * As the core's `clearBound`: after the write, each bound secret is removed as its own store write (a revision each);
 * a removal that fails (`clearFails`) leaves the row. The answer's fields; `s.rev` is then the revision after the
 * whole operation, which the write answers.
 */
function clearBound(s: ConfigMockState, coreId: string, keys: string[], def: MockKeyDef, by: MockRow["updatedBy"]): Record<string, string[]> {
  const cleared: string[] = [];
  const notCleared: string[] = [];
  for (const k of keys) {
    if (s.clearFails.includes(k)) {
      notCleared.push(k);
      continue;
    }
    const before = s.coreRows[coreId]?.[k];
    if (before == null) continue;
    delete s.coreRows[coreId][k];
    coreWritten(s, coreId, [s.coreKeys[k]?.appliesAt ?? def.appliesAt], { by, changes: [{ key: k, before, after: undefined }] });
    cleared.push(k);
  }
  return { ...(cleared.length > 0 ? { clearedSecrets: cleared } : {}), ...(notCleared.length > 0 ? { notClearedSecrets: notCleared } : {}) };
}

/** `clearSecrets` of a write or a removal: false when absent; a malformed value answers 400, as the core. */
function clearSecretsOf(raw: unknown, key: string): boolean {
  if (raw == null || raw === false || raw === "false") return false;
  if (raw === true || raw === "true") return true;
  throw new ApiError(400, "invalid-parameters-format", "`clearSecrets` must be `true` or `false`.", { key });
}

/** Mock routes of the rows of one core (`admin/core-config/:coreId...`), with the core's checks in its order. */
const CORE_ROUTES: MockRoute[] = [
  {
    method: "GET",
    path: "admin/core-config/:coreId",
    permission: "config:read",
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "config:read");
      const coreId = coreRoute(call, s);
      const pending = restartPending(s, [coreId]);
      return {
        coreId,
        rev: s.rev,
        entries: coreRowKeys(s).map((k) => coreEntryView(s, call, coreId, k, coreDefOf(s, k) as MockKeyDef)),
        restartPending: pending.workers.includes(coreId),
        hostRestartPending: pending.host.includes(coreId),
        configStore: { ignore: false, localOnly: s.pinnedByCore[coreId] ?? [], secrets: !s.secretsOffByCore.includes(coreId) },
        bootCache: bootCacheOf(s, coreId),
      };
    },
  },
  {
    // Before `:key`, as the core's table lists it: the last changes of this core's rows, newest first.
    method: "GET",
    path: "admin/core-config/:coreId/history",
    permission: "config:read",
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "config:read");
      const coreId = coreRoute(call, s);
      return {
        coreId,
        entries: [...(s.coreHistory[coreId] ?? [])].reverse().map((h) => ({
          ...h,
          coreId,
          changes: h.changes.map((c) => {
            const why = coreRevertProblem(s, coreId, c);
            return why == null ? { ...c, revertible: true } : { ...c, revertible: false, notRevertible: why };
          }),
        })),
      };
    },
  },
  {
    method: "GET",
    path: "admin/core-config/:coreId/:key",
    permission: "config:read",
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "config:read");
      const def = coreKeyOf(s, call.params.key);
      const coreId = coreRoute(call, s);
      return { entry: coreEntryView(s, call, coreId, call.params.key, def) };
    },
  },
  {
    method: "PUT",
    path: "admin/core-config/:coreId/:key",
    permission: "coreConfig:write",
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "coreConfig:write");
      const key = call.params.key;
      const def = coreKeyOf(s, key);
      const coreId = coreRoute(call, s);
      const body = (call.body ?? {}) as Record<string, unknown>;
      const extra = Object.keys(body).filter((k) => k !== "value" && k !== "ifRev" && k !== "validateOnly" && k !== "clearSecrets");
      if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
      if (!("value" in body)) throw new ApiError(400, "invalid-parameters-format", 'The body must be `{ "value": ... }`.', { key });
      const validateOnly = body.validateOnly === true || call.query.get("validateOnly") === "true";
      coreAllowed(call, s, coreId, key, def, true);
      const clearSecrets = clearSecretsOf(body.clearSecrets, key);
      if (def.secret != null) {
        // A secret of this core (or a core's own row of a platform secret): sealed under this core's key.
        secretWriteCheck(s, coreId, key, "core");
        checkSecretValue(key, def, body.value);
        ssoCrossCheck(s, call, coreId, key, body.value);
        if (validateOnly) {
          checkRev(s, body.ifRev);
          return { valid: true, key, coreId, appliesAt: def.appliesAt, stepUp: true, secret: true, wouldApplyHere: !corePinned(s, key, def, coreId) };
        }
        if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
        checkRev(s, body.ifRev);
        const dest = destinationOn(s, call, coreId, def);
        const sealed: MockSealed = {
          sealed: "v1",
          fp: mockFingerprint(coreId, key, body.value),
          sealedFor: coreId,
          ...(dest !== undefined ? { dest } : {}),
          ...(key === SSO_PROVIDERS ? { providers: sealedProviders(coreId, body.value) } : {}),
        };
        const rows = (s.coreRows[coreId] ??= {});
        const before = rows[key];
        rows[key] = { value: sealed, updatedAt: Date.now(), updatedBy: updatedByOf(call) };
        coreWritten(s, coreId, [def.appliesAt], { by: updatedByOf(call), changes: [{ key, before, after: rows[key] }] });
        return {
          entry: coreEntryView(s, call, coreId, key, def),
          appliesAt: def.appliesAt,
          rev: s.rev,
          key,
          secret: true,
          set: true,
          fingerprint: sealed.fp,
          updatedAt: rows[key].updatedAt,
          updatedBy: rows[key].updatedBy,
        };
      }
      checkValue(key, def, body.value);
      ssoCrossCheck(s, call, coreId, key, body.value);
      coreHostingCheck(s, coreId, key, body.value);
      const toClear = boundSecretsCheck(s, call, coreId, key, body.value, clearSecrets);
      const notApply = platformSecretsNotApplied(call, s, coreId, key, body.value);
      const notApplyAnswer = notApply.length > 0 ? { wouldNotApplySecrets: notApply } : {};
      if (def.lengthenOnlyLocal === true) {
        const local = coreLocalOf(s, call, key, def, coreId);
        const why = def.localCheck?.(local, body.value, (k) => s.localByCore[coreId]?.[k]) ?? null;
        if (why != null) {
          throw new ApiError(409, "platform-config-lengthen-only", `The value of "${key}" in a row of this core may only keep at least as long as this core's own value: ${why}.`, { key, local });
        }
      }
      if (validateOnly) {
        checkRev(s, body.ifRev);
        const notHere = coreNotApplied(s, call, key, def, coreId, body.value);
        return {
          valid: true,
          key,
          coreId,
          appliesAt: def.appliesAt,
          stepUp: needsStepUp(def),
          wouldApplyHere: notHere == null,
          ...(notHere != null ? { notApplied: notHere } : {}),
          ...(toClear.length > 0 ? { wouldClearSecrets: toClear } : {}),
          ...notApplyAnswer,
        };
      }
      if (needsStepUp(def) && !call.stepUpFresh) throw STEP_UP_REFUSAL();
      checkRev(s, body.ifRev);
      const rows = (s.coreRows[coreId] ??= {});
      const before = rows[key];
      rows[key] = { value: body.value, updatedAt: Date.now(), updatedBy: updatedByOf(call) };
      coreWritten(s, coreId, [def.appliesAt], { by: updatedByOf(call), changes: [{ key, before, after: rows[key] }] });
      const cleared = clearBound(s, coreId, toClear, def, updatedByOf(call));
      return { entry: coreEntryView(s, call, coreId, key, def), appliesAt: def.appliesAt, rev: s.rev, ...cleared, ...notApplyAnswer };
    },
  },
  {
    method: "DELETE",
    path: "admin/core-config/:coreId/:key",
    permission: "coreConfig:write",
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "coreConfig:write");
      const key = call.params.key;
      const coreId = coreRoute(call, s);
      const known = coreDefOf(s, key);
      // A row of a key this release does not know: removable as a sensitive, owner-only one.
      if (known == null && s.coreRows[coreId]?.[key] == null) throw new ApiError(404, "unknown-resource", `Unknown per-core configuration key "${key}"`);
      const def = known ?? { ...UNKNOWN_KEY, capability: "coreConfig" };
      const force = forceOf(call, key);
      coreAllowed(call, s, coreId, key, def, false);
      // A platform key the boot checks require that also takes a row of a core (`perCore`): as the platform row.
      bootRequiredCheck(key, force, s.coreRows[coreId]?.[key] != null);
      // The removal of a destination's row moves the destination to the files' value.
      const toClear = known != null && s.coreRows[coreId]?.[key] != null ? boundSecretsCheck(s, call, coreId, key, undefined, clearSecretsOf(call.query.get("clearSecrets"), key)) : [];
      if (needsStepUp(def) && !call.stepUpFresh) throw STEP_UP_REFUSAL();
      const raw = call.query.get("ifRev");
      checkRev(s, raw == null ? null : Number(raw));
      const before = s.coreRows[coreId]?.[key];
      let cleared: Record<string, string[]> = {};
      if (before != null) {
        delete s.coreRows[coreId][key];
        coreWritten(s, coreId, [def.appliesAt], { by: updatedByOf(call), changes: [{ key, before, after: undefined }] });
        cleared = clearBound(s, coreId, toClear, def, updatedByOf(call));
      }
      return {
        key,
        coreId,
        deleted: before != null,
        ...(known != null ? { entry: coreEntryView(s, call, coreId, key, known) } : {}),
        rev: s.rev,
        ...cleared,
      };
    },
  },
  {
    // As the core: every key is refused or allowed as for a write before anything is copied; always a recent second factor.
    method: "POST",
    path: "admin/core-config/:coreId/seed",
    permission: "coreConfig:write",
    stepUp: true,
    handle(call) {
      const s = stateOf(call);
      coreGate(call, s, coreIdOf(call), "coreConfig:write");
      const coreId = coreRoute(call, s);
      const body = (call.body ?? {}) as Record<string, unknown>;
      const extra = Object.keys(body).filter((k) => k !== "keys");
      if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
      const keys = body.keys;
      if (!Array.isArray(keys) || keys.length === 0 || new Set(keys).size !== keys.length || keys.some((k) => typeof k !== "string")) {
        throw new ApiError(400, "invalid-parameters-format", 'The body must be `{ "keys": [...] }`: a list of distinct per-core configuration keys.');
      }
      for (const key of keys as string[]) coreAllowed(call, s, coreId, key, coreKeyOf(s, key), true);
      if ((keys as string[]).includes("core.hosting")) {
        const local = coreLocalOf(s, call, "core.hosting", s.coreKeys["core.hosting"], coreId);
        if (local != null && local !== "") coreHostingCheck(s, coreId, "core.hosting", local);
      }
      if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
      const written: string[] = [];
      const skipped: Array<{ key: string; reason: string }> = [];
      const rows = (s.coreRows[coreId] ??= {});
      for (const key of keys as string[]) {
        const def = coreKeyOf(s, key);
        const local = coreLocalOf(s, call, key, def, coreId);
        if (def.secret != null) skipped.push({ key, reason: SECRET_SEED_SKIP });
        else if (local == null || local === "") skipped.push({ key, reason: "no local value" });
        else if (def.localIsDefault === true && !Object.prototype.hasOwnProperty.call(s.localByCore[coreId] ?? {}, key)) skipped.push({ key, reason: "default value: nothing to take over" });
        else if (refusedValue(def, local) != null) skipped.push({ key, reason: "the local value does not match the schema" });
        else if (rows[key] != null) skipped.push({ key, reason: "already in the store" });
        else {
          rows[key] = { value: local, updatedAt: Date.now(), updatedBy: updatedByOf(call) };
          written.push(key);
        }
      }
      if (written.length > 0) {
        coreWritten(
          s,
          coreId,
          written.map((k) => coreKeyOf(s, k).appliesAt),
          { by: updatedByOf(call), changes: written.map((k) => ({ key: k, before: undefined, after: rows[k] })) },
        );
      }
      return {
        coreId,
        written,
        skipped,
        entries: [...(keys as string[])].sort().map((k) => coreEntryView(s, call, coreId, k, coreKeyOf(s, k))),
        rev: s.rev,
      };
    },
  },
];

// --- the OpenID Connect signing keys (`oauth.signingKeys`, `oauth/signing-keys`) --- //

const SIGNING_KEYS = "oauth.signingKeys";
/** As the core: at most 4 keys; the waits of a promote and a retire (poll 15 s, ID token lifetime 3600 s). */
const SIGNING_MAX = 4;
const SIGNING_WAITS = { publishSeconds: 300 + 2 * 15, retireSeconds: 3600 + 2 * 15 + 60 };
const SIGNING_RELEASE = "2.0.0-rc.111";

/** As the core's value check of the extension's options: an object, plain JSON, no member named so or holding ":", nested 8 deep, 16 KiB. */
function extensionOptionsCheck(value: unknown): string | null {
  const walk = (v: unknown, depth: number): string | null => {
    if (v === null || typeof v === "string" || typeof v === "boolean") return null;
    if (typeof v === "number") return Number.isFinite(v) ? null : "a number is not finite";
    if (depth > 8) return "nested more than 8 levels deep";
    if (Array.isArray(v)) {
      for (const item of v) {
        const p = walk(item, depth + 1);
        if (p != null) return p;
      }
      return null;
    }
    if (!isObj(v)) return "not plain JSON";
    for (const name of Object.keys(v)) {
      if (["__proto__", "constructor", "prototype"].includes(name)) return "a member named __proto__, constructor or prototype";
      if (name.includes(":")) return 'a member name holding ":"';
      const p = walk(v[name], depth + 1);
      if (p != null) return p;
    }
    return null;
  };
  if (!isObj(value)) return "the options of the OAuth extension: an object";
  const shape = walk(value, 1);
  if (shape != null) return `the options of the OAuth extension: ${shape}`;
  return JSON.stringify(value).length > 16 * 1024 ? "the options of the OAuth extension: at most 16384 bytes serialised" : null;
}

const actsOnlyRefusal = () =>
  new ApiError(
    409,
    "oauth-signing-keys-use-acts",
    `"${SIGNING_KEYS}" is not written whole through the API (no route takes a private key): rotate the keys with POST /system/admin/oauth/signing-keys/generate, /promote and /retire. A key that exists already is stored from a core's shell: \`node bin/platform-config.js signing-keys adopt\` (that core's file keys) or \`set --secret oauth.signingKeys\`. The removal of the row stays.`,
    { key: SIGNING_KEYS, acts: ["generate", "promote", "retire"].map((a) => `/system/admin/oauth/signing-keys/${a}`) },
  );

const signingNow = (s: ConfigMockState) => Date.now() + s.clockOffset;
const secondsLeft = (since: number, wait: number, now: number) => Math.max(0, Math.ceil((since + wait * 1000 - now) / 1000));

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** As the core's thumbprint (RFC 7638, base64url of a SHA-256, 43 characters): a stand-in of the same shape. */
export function mockThumbprint(kid: string): string {
  let h = 0x811c9dc5;
  let out = "";
  for (let i = 0; i < 43; i++) {
    h ^= (kid.charCodeAt(i % Math.max(1, kid.length)) || 0) + i;
    h = Math.imul(h, 0x01000193) >>> 0;
    out += BASE64URL[(h >>> 7) % 64];
  }
  return out;
}

/** The cores of the mock platform, as the core answering lists their readiness. */
function signingReadiness(s: ConfigMockState, call: MockCall) {
  const ids = [...new Set([...call.cores.map((c) => c.id), ...Object.keys(s.signingCores)])].sort();
  return ids.map((coreId) => {
    const c = s.signingCores[coreId] ?? {};
    const behind = s.signingBehind.includes(coreId);
    return { coreId, release: c.release ?? SIGNING_RELEASE, readsRow: c.readsRow !== false, rev: behind ? s.rev - 1 : null, behind };
  });
}

/** As the core's GET: the stored keys by their public part, what the answering core uses, the waits, the cores. Never a private key. */
function signingView(s: ConfigMockState, call: MockCall): Record<string, unknown> {
  const coreId = coreIdOf(call);
  const row = s.rows[SIGNING_KEYS];
  const pinned = (s.pinnedByCore[coreId] ?? []).includes(SIGNING_KEYS);
  const unopened = row != null && s.signingUnopened.includes(coreId);
  const stored = s.signingKeys.map((k, i) => ({ kid: k.kid, thumbprint: k.thumbprint, signing: i === 0, createdAt: k.createdAt, ...(k.signingSince != null ? { signingSince: k.signingSince } : {}), ...(k.signedUntil != null ? { signedUntil: k.signedUntil } : {}) }));
  const applied = row != null && !pinned && !unopened;
  const files = (s.signingFileKeys[coreId] ?? []).map((k, i) => ({ kid: k.kid, thumbprint: k.thumbprint, signing: i === 0, source: "files" }));
  const effective = applied ? stored.map((k) => ({ kid: k.kid, thumbprint: k.thumbprint, signing: k.signing, source: "store" })) : files;
  const out: Record<string, unknown> = {
    stored: unopened ? null : stored,
    effective,
    applied,
    pinnedLocal: pinned,
    oidc: effective.length > 0,
    idTokenTTL: 3600,
    waits: SIGNING_WAITS,
    cores: signingReadiness(s, call),
    keyRootChangeDeclared: s.keyRootChangeDeclared === true,
    coreId,
    rev: s.rev,
  };
  if (unopened) out.storedNotOpened = { reason: "secret-key", detail: "sealed under another key root" };
  if (row != null) {
    out.fingerprint = isSealed(row.value) ? row.value.fp : null;
    out.updatedAt = row.updatedAt;
    out.updatedBy = row.updatedBy;
    if (pinned) Object.assign(out, { notApplied: "pinned to this core's files (platform.configStore.localOnly)", notAppliedReason: "pinned" });
    else if (unopened) Object.assign(out, { notApplied: "this core has not the key this row is sealed under: the local value stays", notAppliedReason: "secret-key" });
  }
  return out;
}

/** As the core: an act lifts a guard with `force` (recorded in `overridden`), else refuses with it. */
function guard(force: boolean, overridden: string[], name: string, refusal: () => ApiError): void {
  if (!force) throw refusal();
  overridden.push(name);
}

function releaseGuard(s: ConfigMockState, call: MockCall, force: boolean, overridden: string[]): void {
  const earlier = signingReadiness(s, call).filter((c) => !c.readsRow).map((c) => c.coreId);
  if (earlier.length > 0) {
    guard(force, overridden, "cores-behind", () =>
      new ApiError(409, "oauth-signing-keys-cores-behind", `Not now: the core(s) ${earlier.join(", ")} run a release that does not read the stored signing keys: they would publish a JWK Set without them. Upgrade them first, or force it.`, { key: SIGNING_KEYS, cores: earlier }),
    );
  }
}

let mockKidCounter = 0;

/** As the core's acts: the guards in its order, the row written (its fingerprint), never a private key. */
function signingAct(call: MockCall, act: "generate" | "promote" | "retire"): unknown {
  const s = stateOf(call);
  const coreId = coreIdOf(call);
  const body = (call.body ?? {}) as Record<string, unknown>;
  for (const permission of ["config:security", "oauthClients:write"]) {
    if (!call.permissions.includes(permission)) {
      throw new ApiError(403, "forbidden", `Rotating the OpenID Connect signing keys also needs the permission "${permission}" from a role granted at scope platform.`, { permission });
    }
  }
  if ((s.pinnedByCore[coreId] ?? []).includes(SIGNING_KEYS)) {
    throw new ApiError(403, "platform-config-pinned", `This core takes "${SIGNING_KEYS}" from its own files (platform.configStore.localOnly): the stored keys are not rotated through it. Use another core.`, { key: SIGNING_KEYS });
  }
  secretWriteCheck(s, coreId, SIGNING_KEYS, "platform");
  if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
  // A change of the key root is declared: the row would be sealed under this core's root (refused unless forced, before any key is generated).
  const duringChange = s.keyRootChangeDeclared === true;
  if (duringChange && body.force !== true) {
    throw new ApiError(
      409,
      "platform-config-key-root-change-declared",
      "A change of the key root is declared: the OpenID Connect signing keys would be sealed under the key root of the core that writes it, and the cores still running under the other root cannot open it until they are switched (they keep applying their earlier value, or send no telemetry header). Write it once the change is finished (`node bin/keys.js change-root status`), or repeat with `force: true` to write it now knowingly (recorded in the trail).",
      { key: SIGNING_KEYS },
    );
  }
  checkRev(s, body.ifRev);
  if (s.rows[SIGNING_KEYS] != null && s.signingUnopened.includes(coreId)) {
    throw new ApiError(409, "platform-config-secret-unreadable", `The stored "${SIGNING_KEYS}" does not open on this core (secret-key): it is not changed partly. Act through a core that opens it, or set the whole value again.`, { key: SIGNING_KEYS, reason: "secret-key" });
  }
  const force = body.force === true;
  const overridden: string[] = [];
  const now = signingNow(s);
  const list = s.signingKeys.map((k) => ({ ...k }));
  const before = list.length;
  let kid = typeof body.kid === "string" ? body.kid : null;
  let next: MockSigningKey[] | null;
  const behind = s.signingBehind.slice();
  if (act === "generate") {
    if (list.length >= SIGNING_MAX) throw new ApiError(409, "oauth-signing-keys-full", `The platform holds the most signing keys it may (${SIGNING_MAX}): retire one first.`, { key: SIGNING_KEYS, max: SIGNING_MAX });
    releaseGuard(s, call, force, overridden);
    const files = s.signingFileKeys[coreId]?.length ?? 0;
    if (list.length === 0 && files > 0) {
      guard(force, overridden, "files-not-adopted", () =>
        new ApiError(409, "oauth-signing-keys-files-not-adopted", `Not now: this core's files hold ${files} signing key(s), which the stored row would replace: adopt them first (\`node bin/platform-config.js signing-keys adopt\` on the shell of each core that has some); or force it.`, { key: SIGNING_KEYS, count: files }),
      );
    }
    mockKidCounter += 1;
    kid = `${new Date(now).toISOString().slice(0, 10)}-${(0x1000 + ((mockKidCounter * 2654435761) >>> 0) % 0xefff).toString(16)}`;
    const entry: MockSigningKey = { kid, thumbprint: mockThumbprint(kid), createdAt: now, ...(list.length === 0 ? { signingSince: now } : {}) };
    next = [...list, entry];
  } else {
    const i = list.findIndex((k) => k.kid === kid);
    if (i < 0) throw new ApiError(404, "unknown-resource", `Unknown OpenID Connect signing key "${kid}".`, { id: kid });
    if (act === "promote") {
      if (i === 0) throw new ApiError(400, "invalid-operation", `Signing key "${kid}": this key signs already.`, { kid });
      releaseGuard(s, call, force, overridden);
      const left = secondsLeft(list[i].createdAt, SIGNING_WAITS.publishSeconds, now);
      if (left > 0 || behind.length > 0) {
        guard(force, overridden, "not-published", () =>
          new ApiError(409, "oauth-signing-key-not-published", `Signing key "${kid}" is not yet published everywhere: ${left > 0 ? `wait ${left} s` : ""}${behind.length > 0 ? `${left > 0 ? "; " : ""}the core(s) ${behind.join(", ")} did not load the current revision` : ""}. Promote it then, or force it.`, {
            key: SIGNING_KEYS,
            kid,
            secondsLeft: left,
            cores: behind,
          }),
        );
      }
      const promoted: MockSigningKey = { ...list[i], signingSince: now };
      delete promoted.signedUntil;
      next = [promoted, { ...list[0], signedUntil: now }, ...list.filter((_k, j) => j !== 0 && j !== i)];
    } else {
      if (i === 0 && list.length > 1) throw new ApiError(400, "invalid-operation", `Signing key "${kid}": this key signs: promote another key first.`, { kid });
      if (list.length === 1) {
        guard(force, overridden, "last-key", () =>
          new ApiError(409, "oauth-signing-key-in-use", `Signing key "${kid}": the last signing key: removing it turns OpenID Connect off on every core that applies the row (force it to do so).`, { key: SIGNING_KEYS, kid, secondsLeft: null, last: true, cores: [] }),
        );
        next = null;
      } else {
        const until = list[i].signedUntil;
        if (until != null) {
          const left = secondsLeft(until, SIGNING_WAITS.retireSeconds, now);
          if (left > 0 || behind.length > 0) {
            guard(force, overridden, "in-use", () =>
              new ApiError(409, "oauth-signing-key-in-use", `Signing key "${kid}": the key may still be in use: ${left > 0 ? `wait ${left} s` : `the core(s) ${behind.join(", ")} did not load the promote`}.`, {
                key: SIGNING_KEYS,
                kid,
                secondsLeft: left,
                last: false,
                cores: behind,
              }),
            );
          }
        }
        next = list.filter((_k, j) => j !== i);
      }
    }
  }
  const def = s.keys[SIGNING_KEYS];
  const prior = s.rows[SIGNING_KEYS];
  const updatedBy = updatedByOf(call);
  s.signingKeys = next ?? [];
  if (next == null) delete s.rows[SIGNING_KEYS];
  else s.rows[SIGNING_KEYS] = { value: { sealed: "v1", fp: mockFingerprint("platform", SIGNING_KEYS, next), sealedFor: "platform" } satisfies MockSealed, updatedAt: Date.now(), updatedBy };
  written(call, s, SIGNING_KEYS, def, prior, updatedBy);
  const after = s.signingKeys.length;
  const warnings = [
    ...(duringChange ? [KEY_ROOT_CHANGE_FORCED_WARNING] : []),
    ...(before === 0 && after > 0
      ? ["the first stored signing key turns OpenID Connect on on every core that applies the row (the openid scope, the discovery document and the JWK Set)"]
      : before > 0 && after === 0
        ? ["no stored signing key left: each core uses the keys of its own files again, OpenID Connect is off on a core without any"]
        : []),
  ];
  // As the core: a forced act during a change names the change first among the guards it lifted.
  if (duringChange) overridden.unshift("key-root-change");
  const subject = s.signingKeys.find((k) => k.kid === kid);
  return {
    ...signingView(s, call),
    action: act,
    kid,
    thumbprint: subject?.thumbprint ?? mockThumbprint(kid ?? ""),
    rev: s.rev,
    ...(force ? { overridden } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/** As the core: an act's body takes the kid (but generate), `force` and `ifRev` only. */
function signingActCheck(call: MockCall, act: "generate" | "promote" | "retire"): void {
  const s = stateOf(call);
  if (s.signingCores[coreIdOf(call)]?.readsRow === false) throw new ApiError(404, "unknown-resource", "Unknown resource");
  const body = (call.body ?? {}) as Record<string, unknown>;
  const allowed = act === "generate" ? ["force", "ifRev"] : ["kid", "force", "ifRev"];
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
  if (body.force !== undefined && typeof body.force !== "boolean") throw new ApiError(400, "invalid-parameters-format", "`force` must be `true` or `false`.", { key: SIGNING_KEYS });
  if (body.ifRev !== undefined && !(typeof body.ifRev === "number" && Number.isInteger(body.ifRev) && body.ifRev >= 0)) {
    throw new ApiError(400, "invalid-parameters-format", "`ifRev` must be a revision (a non-negative integer).", { key: SIGNING_KEYS });
  }
  if (act !== "generate" && (typeof body.kid !== "string" || body.kid === "" || body.kid.length > 128)) {
    throw new ApiError(400, "invalid-parameters-format", "`kid` must name a stored signing key.", { key: SIGNING_KEYS });
  }
}

/** As the core: the routes of the signing keys exist on a core of this release only. */
const SIGNING_ROUTES: MockRoute[] = [
  {
    method: "GET",
    path: "admin/oauth/signing-keys",
    permission: "config:read",
    handle(call) {
      const s = stateOf(call);
      if (s.signingCores[coreIdOf(call)]?.readsRow === false) throw new ApiError(404, "unknown-resource", "Unknown resource");
      return signingView(s, call);
    },
  },
  ...(["generate", "promote", "retire"] as const).map(
    (act): MockRoute => ({
      method: "POST",
      path: `admin/oauth/signing-keys/${act}`,
      permission: "config:write",
      stepUp: true,
      check: (call) => signingActCheck(call, act),
      handle: (call) => signingAct(call, act),
    }),
  ),
];

/** The public JWK Set of a core of the mock (its kids), as `readJwks` reads it: for the tests. */
export function mockJwks(state: Record<string, unknown>, coreId: string): { kids: string[] } | { none: true } {
  const s = state as unknown as ConfigMockState;
  const row = s.rows?.[SIGNING_KEYS];
  const pinned = (s.pinnedByCore?.[coreId] ?? []).includes(SIGNING_KEYS);
  const applied = row != null && !pinned && !(s.signingUnopened ?? []).includes(coreId);
  const kids = applied ? (s.signingKeys ?? []).map((k) => k.kid) : (s.signingFileKeys?.[coreId] ?? []).map((k) => k.kid);
  return kids.length > 0 ? { kids } : { none: true };
}

export default defineMock({
  admin: [
    {
      // The shell answers it in the portal; here for the module's pages alone (the tests): whether the sign-in passed a second factor.
      method: "GET",
      path: "admin/session",
      permission: null,
      handle(call) {
        const s = stateOf(call);
        return {
          adminSession: {
            userId: `id-${call.username ?? "owner"}`,
            homeCore: s.homeCore,
            secondFactor: s.secondFactor,
            stepUpFresh: call.stepUpFresh,
            // As the core answering: the permissions held on it.
            permissions: s.permissionsByCore[coreIdOf(call)] ?? call.permissions,
            expiresAt: Date.now() + 3600000,
          },
        };
      },
    },
    {
      method: "GET",
      path: "admin/platform-config",
      permission: "config:read",
      handle(call) {
        const s = stateOf(call);
        const coresBehind = Object.entries(s.coreRevs)
          .filter(([, rev]) => rev < s.rev)
          .map(([coreId, rev]) => ({ coreId, rev }));
        // The other cores catch up at their next poll.
        for (const id of Object.keys(s.coreRevs)) s.coreRevs[id] = s.rev;
        const pending = restartPending(s, [...new Set([...call.cores.map((c) => c.id), ...Object.keys(s.coreRevs)])]);
        return {
          rev: s.rev,
          entries: Object.keys(s.keys)
            .sort()
            .map((k) => withCoreOverride(s, coreIdOf(call), k, entryView(s, coreIdOf(call), k, s.keys[k], s.rows[k]))),
          coresBehind,
          restartPending: pending.workers,
          hostRestartPending: pending.host,
        };
      },
    },
    {
      // Before `:key`, as the core's table lists it.
      method: "GET",
      path: "admin/platform-config/history",
      permission: "config:read",
      handle(call) {
        const s = stateOf(call);
        return {
          entries: [...s.history].reverse().map((h) => ({
            ...h,
            changes: h.changes.map((c) => {
              const why = revertProblem(s, c);
              return why == null ? { ...c, revertible: true } : { ...c, revertible: false, notRevertible: why };
            }),
          })),
        };
      },
    },
    {
      method: "GET",
      path: "admin/core/restart-workers",
      permission: "cores:read",
      handle(call) {
        const s = stateOf(call);
        const coreId = call.core?.id ?? "core-a";
        checkReached(s, coreId);
        const r = s.restarts[coreId];
        if (r?.state === "running" && s.restartPlan[coreId] === "service-restart") {
          delete s.restartPlan[coreId];
          delete s.restarts[coreId];
          s.masterStarted[coreId] = Date.now();
          s.bootRevs[coreId] = s.hostBootRevs[coreId] = s.rev;
        }
        if (s.restarts[coreId] == null) return { coreId, restart: restartView(s, coreId) };
        // Each read finds one more worker replaced (a new worker that exits stops the run).
        if (r.state === "running") {
          r.replaced = (r.replaced ?? 0) + 1;
          if (s.restartPlan[coreId] === "fail") {
            Object.assign(r, { state: "failed", finishedAt: Date.now(), error: "a new worker exited before it listened" });
            delete s.restartPlan[coreId];
          } else if (r.replaced >= (r.total ?? 0)) {
            Object.assign(r, { state: "done", finishedAt: Date.now() });
            s.bootRevs[coreId] = s.rev;
          }
        }
        return { coreId, restart: restartView(s, coreId) };
      },
    },
    {
      method: "POST",
      path: "admin/core/restart-workers",
      permission: "cores:write",
      stepUp: true,
      handle(call) {
        const s = stateOf(call);
        const coreId = call.core?.id ?? "core-a";
        if (!call.stepUpFresh) throw new ApiError(403, "forbidden", "This act needs a recent second factor.", { stepUp: true });
        checkReached(s, coreId);
        const plan = s.restartPlan[coreId];
        if (plan === "no-master") {
          throw new ApiError(503, "core-restart-unavailable", "This core's process cannot restart its workers: restart the service on its host.", { coreId });
        }
        const r = s.restarts[coreId];
        if (r?.state === "running") throw new ApiError(409, "core-restart-running", "A restart of this core's workers is already running: wait for it to end.", { coreId, restart: restartView(s, coreId) });
        if (plan !== "no-answer-lost") s.restarts[coreId] = { state: "running", startedAt: Date.now(), total: 2, replaced: 0 };
        if (plan === "no-answer" || plan === "no-answer-lost") {
          delete s.restartPlan[coreId];
          throw new ApiError(503, "core-restart-unavailable", "This core's master did not answer in time: read the state before asking again.", { coreId, noAnswer: true });
        }
        return { coreId, restart: restartView(s, coreId) };
      },
    },
    {
      method: "GET",
      path: "admin/platform-config/:key",
      permission: "config:read",
      handle(call) {
        const s = stateOf(call);
        const [key, def] = keyOf(call, s);
        return { entry: withCoreOverride(s, coreIdOf(call), key, entryView(s, coreIdOf(call), key, def, s.rows[key])) };
      },
    },
    {
      method: "PUT",
      path: "admin/platform-config/:key",
      permission: "config:write",
      handle(call) {
        const s = stateOf(call);
        const [key, def] = keyOf(call, s);
        const body = (call.body ?? {}) as Record<string, unknown>;
        const extra = Object.keys(body).filter((k) => k !== "value" && k !== "ifRev" && k !== "validateOnly" && k !== "clearSecrets" && k !== "force");
        if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        if (!("value" in body)) throw new ApiError(400, "invalid-parameters-format", 'The body must be `{ "value": ... }`.', { key });
        if (body.force !== undefined && typeof body.force !== "boolean") throw new ApiError(400, "invalid-parameters-format", "`force` must be `true` or `false`.", { key });
        // `validateOnly`, in the body or the query: every check of the write but the step-up, nothing written.
        const query = call.query.get("validateOnly");
        const validateOnly = body.validateOnly === true || query === "true";
        checkAllowed(call, key, def, true);
        // As the core: no route takes a private key; the acts rotate the signing keys (their dry run still answers).
        if (key === SIGNING_KEYS && !validateOnly) throw actsOnlyRefusal();
        if (def.secret != null) return putPlatformSecret(call, s, key, def, body, validateOnly);
        checkValue(key, def, body.value);
        // `@mail`: whether the called core's mail is configured (not a key); a key the store
        // cannot hold is read from the called core's files (`localByCore`).
        const read = (k: string) =>
          k === "@mail" ? s.mailConfigured : s.keys[k] == null ? s.localByCore[coreIdOf(call)]?.[k] : effectiveOn(s, k, coreIdOf(call));
        const problems = def.crossCheck?.(body.value, read, localOf(s, key, def, coreIdOf(call))) ?? [];
        if (problems.length > 0) {
          throw new ApiError(400, "platform-config-cross-check", `The value of "${key}" would make this core's configuration invalid: ${problems.join("; ")}`, { key, problems });
        }
        lockoutCheck(call, s, key, body.value);
        const coreId = coreIdOf(call);
        trustedAppsGuard(s, key, coreId, body.value);
        const turnsOn = secondFactorGuard(s, key, def, coreId, body.value);
        lengthenOnlyCheck(s, key, def, body.value);
        const dropped = key === "hostings" ? hostingsGuard(call, s, body.value) : [];
        siteNamesCheck(call, s, key, body.value);
        // A destination of a stored platform secret: refused unless the secret goes with it.
        const guard = platformBoundCheck(call, s, key, body.value, clearSecretsOf(body.clearSecrets, key));
        const warnings = [...(key === TRUSTED_APPS_KEY ? trustedAppsWarnings(s, coreId, body.value) : []), ...(turnsOn != null ? [turnsOn] : []), ...dropped];
        const withWarnings = warnings.length > 0 ? { warnings } : {};
        if (validateOnly) {
          checkRev(s, body.ifRev);
          // Whether this core would apply the value (its own stricter value, or another reason).
          const candidate = { ...s.rows, [key]: { value: body.value, updatedAt: 0, updatedBy: updatedByOf(call) } };
          const notHere = def.pinnedLocal === true ? "pinned to this core's files" : notAppliedOn(s, key, def, coreId, candidate);
          const clamp = floorClamp(s, key, def, coreId, body.value);
          return {
            valid: true,
            key,
            appliesAt: def.appliesAt,
            stepUp: def.sensitive === true || def.stepUp === true,
            wouldApplyHere: notHere == null,
            ...(notHere != null ? { notApplied: notHere } : {}),
            ...(notHere != null && clamp != null ? { clampedBy: clamp } : {}),
            ...(guard.clear.length > 0 ? { wouldClearSecrets: [...new Set(guard.clear.map((b) => b.key))] } : {}),
            ...(guard.left.length > 0 ? { leftSecrets: guard.left } : {}),
            ...withWarnings,
          };
        }
        checkWrite(call, s, def, body.ifRev);
        const before = s.rows[key];
        // The value the row already holds: no write, no revision, no history.
        if (before != null && JSON.stringify(before.value) === JSON.stringify(body.value)) {
          return { entry: entryView(s, coreId, key, def, before), appliesAt: def.appliesAt, rev: s.rev, ...withWarnings };
        }
        const updatedBy = updatedByOf(call);
        s.rows[key] = { value: body.value, updatedAt: Date.now(), updatedBy };
        written(call, s, key, def, before, updatedBy);
        const cleared = clearPlatformBound(call, s, guard.clear, guard.left);
        return { entry: entryView(s, coreId, key, def, s.rows[key]), appliesAt: def.appliesAt, rev: s.rev, ...cleared, ...withWarnings };
      },
    },
    {
      method: "DELETE",
      path: "admin/platform-config/:key",
      permission: "config:write",
      handle(call) {
        const s = stateOf(call);
        const key = call.params.key;
        // A key of no release this core knows: sensitive and owner-only.
        const def = s.keys[key] ?? UNKNOWN_KEY;
        const raw = call.query.get("ifRev");
        const force = forceOf(call, key);
        // A key this core pins to its files can still be removed (no added power).
        checkAllowed(call, key, def, false);
        lockoutCheck(call, s, key, undefined);
        trustedAppsGuard(s, key, coreIdOf(call), undefined);
        lengthenOnlyCheck(s, key, def, undefined);
        bootRequiredCheck(key, force, s.rows[key] != null);
        const dropped = key === "hostings" && s.rows[key] != null ? hostingsGuard(call, s, undefined) : [];
        // The removal of a destination's row moves the destination to each core's files.
        const clearSecrets = clearSecretsOf(call.query.get("clearSecrets"), key);
        const guard = def !== UNKNOWN_KEY && s.rows[key] != null ? platformBoundCheck(call, s, key, undefined, clearSecrets) : { clear: [], left: [] };
        checkWrite(call, s, def, raw == null ? null : Number(raw));
        const before = s.rows[key];
        if (before == null && def === UNKNOWN_KEY) throw unknownKey(key);
        delete s.rows[key];
        if (key === SIGNING_KEYS) s.signingKeys = [];
        if (before != null) written(call, s, key, def, before, updatedByOf(call));
        const deleted = before != null;
        const cleared = deleted ? clearPlatformBound(call, s, guard.clear, guard.left) : {};
        // A list that replaced every core's own: each one goes back to its files.
        const warnings =
          key === TRUSTED_APPS_KEY && deleted
            ? { warnings: ["each core goes back to the trusted applications of its own files (auth.trustedApps): check the portal and the sign-in pages are listed there"] }
            : dropped.length > 0
              ? { warnings: dropped }
              : {};
        return { key, deleted, ...(def === UNKNOWN_KEY ? {} : { entry: entryView(s, coreIdOf(call), key, def, undefined) }), rev: s.rev, ...cleared, ...warnings };
      },
    },
    {
      // As the core: every key is refused or allowed as for a write before anything is copied; always a recent second factor.
      method: "POST",
      path: "admin/platform-config/seed",
      permission: "config:write",
      stepUp: true,
      handle(call) {
        const s = stateOf(call);
        const body = (call.body ?? {}) as Record<string, unknown>;
        const extra = Object.keys(body).filter((k) => k !== "keys");
        if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        const keys = body.keys;
        if (!Array.isArray(keys) || keys.length === 0 || new Set(keys).size !== keys.length || keys.some((k) => typeof k !== "string")) {
          throw new ApiError(400, "invalid-parameters-format", "The body must be `{ \"keys\": [...] }`: a list of distinct platform configuration keys.");
        }
        for (const key of keys as string[]) {
          const def = s.keys[key];
          if (def == null) throw unknownKey(key);
          checkAllowed(call, key, def, true);
        }
        const coreId = coreIdOf(call);
        // The guards that speak for the other cores run on what the seed would write.
        for (const key of keys as string[]) {
          const def = s.keys[key];
          const local = localOf(s, key, def, coreId);
          if (s.rows[key] != null || local == null || local === "" || refusedValue(def, local) != null) continue;
          if (def.localIsDefault === true && !Object.prototype.hasOwnProperty.call(s.localByCore[coreId] ?? {}, key)) continue;
          trustedAppsGuard(s, key, coreId, local);
          if (def.adminMfa === true && !s.secondFactor) secondFactorGuard(s, key, def, "", local);
          if (key === "hostings") hostingsGuard(call, s, local);
        }
        if (!call.stepUpFresh) throw new ApiError(403, "forbidden", "This act needs a recent second factor.", { stepUp: true });
        const written: string[] = [];
        const skipped: Array<{ key: string; reason: string }> = [];
        const updatedBy = updatedByOf(call);
        const changes: MockHistoryEntry["changes"] = [];
        for (const key of keys as string[]) {
          const def = s.keys[key];
          const local = localOf(s, key, def, coreId);
          if (def.secret != null) skipped.push({ key, reason: SECRET_SEED_SKIP });
          else if (local == null || local === "") skipped.push({ key, reason: "no local value" });
          else if (def.localIsDefault === true && !Object.prototype.hasOwnProperty.call(s.localByCore[coreId] ?? {}, key)) {
            skipped.push({ key, reason: "default value: nothing to take over" });
          } else if (refusedValue(def, local) != null) skipped.push({ key, reason: "the local value does not match the schema" });
          else if (s.rows[key] != null) skipped.push({ key, reason: "already in the store" });
          else {
            s.rows[key] = { value: local, updatedAt: Date.now(), updatedBy };
            written.push(key);
            changes.push({ key, before: null, after: historyValue(def, s.rows[key]) });
          }
        }
        if (written.length > 0) {
          s.rev += 1;
          if (s.coreRevs[coreId] != null) s.coreRevs[coreId] = s.rev;
          if (written.some((k) => s.keys[k].appliesAt === "restart")) s.restartRev = s.rev;
          s.history.push({ rev: s.rev, at: Date.now(), updatedBy, changes });
        }
        const warnings = written.includes(TRUSTED_APPS_KEY) ? trustedAppsWarnings(s, coreId, s.rows[TRUSTED_APPS_KEY].value) : [];
        return {
          written,
          skipped,
          entries: [...(keys as string[])].sort().map((k) => entryView(s, coreId, k, s.keys[k], s.rows[k])),
          rev: s.rev,
          ...(warnings.length > 0 ? { warnings } : {}),
        };
      },
    },
    ...CORE_ROUTES,
    ...SSO_ROUTES,
    ...SIGNING_ROUTES,
  ],
  seed: () => seedConfig() as unknown as Record<string, unknown>,
});
