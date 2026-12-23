import { ApiError, type CoreRef } from "../../contract";

/**
 * The OpenID Connect signing keys of the platform (`oauth.signingKeys`, one
 * sealed platform row every core reads at each use), as the page sees them:
 * `GET /system/admin/oauth/signing-keys` and the three acts
 * (`POST .../generate`, `.../promote { kid }`, `.../retire { kid }`, each with
 * `force?` and `ifRev?`). The core generates a key on itself and never
 * answers a private key: the parsers below keep the named public members
 * only, so a member the page does not know (a private key a faulty core would
 * send) never reaches the page's state nor the screen.
 */

export const SIGNING_KEYS_KEY = "oauth.signingKeys";
export const SIGNING_KEYS_PATH = "admin/oauth/signing-keys";
/** At most this many keys in the row (the core refuses a generate beyond, `oauth-signing-keys-full`). */
export const SIGNING_KEYS_MAX = 4;

export type SigningAct = "generate" | "promote" | "retire";

/** A stored key, by its public part: kid, RFC 7638 thumbprint, which signs, the times of its rotation (ms). */
export interface StoredKey {
  kid: string;
  thumbprint: string | null;
  signing: boolean;
  createdAt: number | null;
  signingSince?: number;
  signedUntil?: number;
}

/** A key a core uses now, and where it comes from: the stored row, or that core's files. */
export interface EffectiveKey {
  kid: string;
  thumbprint: string | null;
  signing: boolean;
  source: "store" | "files";
}

/** A core as the answering core sees it: its release, whether it reads the row, whether it loaded the current revision. */
export interface CoreReadiness {
  coreId: string;
  release: string | null;
  readsRow: boolean;
  rev: number | null;
  behind: boolean;
}

export interface SigningKeysView {
  /** The stored keys; null: the row does not open on the answering core (`storedNotOpened` says why). */
  stored: StoredKey[] | null;
  storedNotOpened: { reason: string; detail: string } | null;
  fingerprint: string | null;
  updatedAt: number | null;
  updatedBy: { kind: string; userId?: string; coreId: string } | null;
  /** The keys the answering core uses now (what its JWK Set publishes). */
  effective: EffectiveKey[];
  effectiveProblem: string | null;
  /** The answering core applies the stored row. */
  applied: boolean;
  notApplied: string | null;
  notAppliedReason: string | null;
  /** The answering core keeps the keys of its own files (`platform.configStore.localOnly`). */
  pinnedLocal: boolean;
  /** OpenID Connect is on on the answering core (it has a key). */
  oidc: boolean;
  idTokenTTL: number | null;
  waits: { publishSeconds: number; retireSeconds: number };
  cores: CoreReadiness[];
  /**
   * A change of the platform key root is declared: every act is refused unless forced, and a forced act writes the
   * row under the answering core's key root (false from a core that does not say).
   */
  keyRootChangeDeclared: boolean;
  coreId: string;
  rev: number;
}

/** What an act answers besides the view. */
export interface ActAnswer {
  view: SigningKeysView;
  action: string | null;
  kid: string | null;
  thumbprint: string | null;
  /** The guards `force` lifted (recorded by the core). */
  overridden: string[];
  warnings: string[];
}

/** The most characters of a text of the core the page keeps (a message, a reason). */
export const TEXT_MAX = 300;
/** What replaces a text of the core that holds key material (a faulty core): never drawn. */
export const WITHHELD = "[withheld: the core's text looked like key material]";
const KEY_MATERIAL = /-----BEGIN|PRIVATE KEY/i;
/** A kid as the core allows it: printable ASCII, no space, 1 to 128 characters. */
const KID_RE = /^[!-~]{1,128}$/;
/** An RFC 7638 thumbprint: the base64url of a SHA-256, 43 characters. */
const THUMBPRINT_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A text of the core as the page keeps it: key material is replaced by a
 * fixed text, a long text is cut. Every string member the parsers keep passes
 * here, so even a named member cannot carry a private key to the page.
 */
export function safeText(v: unknown, max = TEXT_MAX): string | null {
  if (typeof v !== "string") return null;
  if (KEY_MATERIAL.test(v)) return WITHHELD;
  return v.length > max ? `${v.slice(0, max)}...` : v;
}
/** A kid, or null when it is not one (key material included). */
export const kidOf = (v: unknown): string | null => (typeof v === "string" && KID_RE.test(v) && !KEY_MATERIAL.test(v) ? v : null);
const thumbprintOf = (v: unknown): string | null => (typeof v === "string" && THUMBPRINT_RE.test(v) ? v : null);

const str = (v: unknown, max = TEXT_MAX): string | null => safeText(v, max);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v != null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown, max = TEXT_MAX): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter((x): x is string => x != null) : []);
/** A core id, a release: short. */
const ID_MAX = 128;

function storedKey(raw: unknown): StoredKey | null {
  const o = obj(raw);
  const kid = kidOf(o.kid);
  if (kid == null) return null;
  const out: StoredKey = { kid, thumbprint: thumbprintOf(o.thumbprint), signing: o.signing === true, createdAt: num(o.createdAt) };
  const since = num(o.signingSince);
  const until = num(o.signedUntil);
  if (since != null) out.signingSince = since;
  if (until != null) out.signedUntil = until;
  return out;
}

function effectiveKey(raw: unknown): EffectiveKey | null {
  const o = obj(raw);
  const kid = kidOf(o.kid);
  if (kid == null) return null;
  return { kid, thumbprint: thumbprintOf(o.thumbprint), signing: o.signing === true, source: o.source === "store" ? "store" : "files" };
}

function readiness(raw: unknown): CoreReadiness | null {
  const o = obj(raw);
  const coreId = str(o.coreId, ID_MAX);
  if (coreId == null || coreId === "") return null;
  return { coreId, release: str(o.release, ID_MAX), readsRow: o.readsRow === true, rev: num(o.rev), behind: o.behind === true };
}

/** The view, named public members only (anything else the core may send is dropped here). */
export function parseSigningKeys(body: unknown): SigningKeysView {
  const b = obj(body);
  const notOpened = obj(b.storedNotOpened);
  const by = obj(b.updatedBy);
  const waits = obj(b.waits);
  return {
    stored: Array.isArray(b.stored) ? b.stored.map(storedKey).filter((k): k is StoredKey => k != null) : b.stored === null ? null : [],
    storedNotOpened: typeof notOpened.reason === "string" ? { reason: str(notOpened.reason, ID_MAX) ?? "", detail: str(notOpened.detail) ?? "" } : null,
    fingerprint: str(b.fingerprint, ID_MAX),
    updatedAt: num(b.updatedAt),
    updatedBy:
      typeof by.kind === "string" && typeof by.coreId === "string"
        ? { kind: str(by.kind, ID_MAX) ?? "", coreId: str(by.coreId, ID_MAX) ?? "", ...(typeof by.userId === "string" ? { userId: str(by.userId, ID_MAX) ?? "" } : {}) }
        : null,
    effective: Array.isArray(b.effective) ? b.effective.map(effectiveKey).filter((k): k is EffectiveKey => k != null) : [],
    effectiveProblem: str(b.effectiveProblem),
    applied: b.applied === true,
    notApplied: str(b.notApplied),
    notAppliedReason: str(b.notAppliedReason, ID_MAX),
    pinnedLocal: b.pinnedLocal === true,
    oidc: b.oidc === true,
    idTokenTTL: num(b.idTokenTTL),
    waits: { publishSeconds: num(waits.publishSeconds) ?? 0, retireSeconds: num(waits.retireSeconds) ?? 0 },
    cores: Array.isArray(b.cores) ? b.cores.map(readiness).filter((c): c is CoreReadiness => c != null) : [],
    keyRootChangeDeclared: b.keyRootChangeDeclared === true,
    coreId: str(b.coreId, ID_MAX) ?? "",
    rev: num(b.rev) ?? 0,
  };
}

export function parseActAnswer(body: unknown): ActAnswer {
  const b = obj(body);
  return {
    view: parseSigningKeys(body),
    action: str(b.action, ID_MAX),
    kid: kidOf(b.kid),
    thumbprint: thumbprintOf(b.thumbprint),
    overridden: strings(b.overridden, ID_MAX),
    warnings: strings(b.warnings),
  };
}

/** The body of an act: never a key, only which one and whether the guards are lifted. */
export function actBody(act: SigningAct, kid: string | null, ifRev: number, force: boolean): string {
  return JSON.stringify({ ...(act === "generate" ? {} : { kid }), ifRev, ...(force ? { force: true } : {}) });
}

/**
 * Why an act was refused. `liftable`: the core would take it with `force`
 * (the guards it names: a wait, cores behind, an earlier release, the files'
 * keys not adopted, the last key, a declared change of the key root).
 */
export type ActRefusal =
  | { kind: "not-published"; kid: string; secondsLeft: number; cores: string[]; message: string }
  | { kind: "in-use"; kid: string; secondsLeft: number | null; last: boolean; cores: string[]; message: string }
  | { kind: "cores-behind"; cores: string[]; message: string }
  | { kind: "files-not-adopted"; count: number; message: string }
  | { kind: "full"; max: number; message: string }
  | { kind: "unreadable"; reason: string; message: string }
  | { kind: "stale"; message: string }
  | { kind: "key-root-unset"; message: string }
  | { kind: "pinned"; message: string }
  | { kind: "secrets-off"; message: string }
  | { kind: "locked"; message: string }
  | { kind: "permission"; permission: string | null; message: string }
  | { kind: "step-up"; message: string }
  | { kind: "state"; message: string }
  | { kind: "unknown-kid"; message: string }
  /**
   * A change of the key root is declared (409 `platform-config-key-root-change-declared`): the core takes the act with
   * `force`, which also lifts the rotation's guards, and writes the row under its own key root (the cores still under
   * the other root cannot open it until they are switched).
   */
  | { kind: "key-root-change"; message: string }
  /** No answer of the core (network, an answer the portal does not read): the act may have been applied. */
  | { kind: "no-answer"; message: string }
  | { kind: "other"; message: string };

export const LIFTABLE: ReadonlyArray<ActRefusal["kind"]> = ["not-published", "in-use", "cores-behind", "files-not-adopted", "key-root-change"];

/** Status 0 ids that mean the call may have reached the core, with no answer read back. */
const NO_ANSWER_IDS = ["unreachable", "invalid-answer"];

export function actRefusal(err: unknown): ActRefusal {
  if (!(err instanceof ApiError)) return { kind: "no-answer", message: str(err instanceof Error ? err.message : String(err)) ?? "" };
  const data = obj(err.data);
  const message = str(err.message) ?? "";
  switch (err.id) {
    case "oauth-signing-key-not-published":
      return { kind: "not-published", kid: kidOf(data.kid) ?? "", secondsLeft: Math.max(0, num(data.secondsLeft) ?? 0), cores: strings(data.cores, ID_MAX), message };
    case "oauth-signing-key-in-use": {
      const left = num(data.secondsLeft);
      return { kind: "in-use", kid: kidOf(data.kid) ?? "", secondsLeft: left == null ? null : Math.max(0, left), last: data.last === true, cores: strings(data.cores, ID_MAX), message };
    }
    case "oauth-signing-keys-cores-behind":
      return { kind: "cores-behind", cores: strings(data.cores, ID_MAX), message };
    case "oauth-signing-keys-files-not-adopted":
      return { kind: "files-not-adopted", count: num(data.count) ?? 0, message };
    case "oauth-signing-keys-full":
      return { kind: "full", max: num(data.max) ?? SIGNING_KEYS_MAX, message };
    case "platform-config-secret-unreadable":
      return { kind: "unreadable", reason: str(data.reason, ID_MAX) ?? "", message };
    case "platform-config-rev-moved":
      return { kind: "stale", message };
    case "platform-config-key-root-unset":
      return { kind: "key-root-unset", message };
    case "platform-config-key-root-change-declared":
      return { kind: "key-root-change", message };
    case "platform-config-pinned":
      return { kind: "pinned", message };
    case "platform-config-secrets-off":
      return { kind: "secrets-off", message };
    case "step-up-cancelled":
      return { kind: "step-up", message };
    default:
      break;
  }
  if (err.status === 0 && err.id != null && NO_ANSWER_IDS.includes(err.id)) return { kind: "no-answer", message };
  if (err.stepUpRequired) return { kind: "step-up", message };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked", message };
  if (err.status === 403) return { kind: "permission", permission: str(data.permission, ID_MAX), message };
  if (err.status === 404) return { kind: "unknown-kid", message };
  if (err.status === 400 && err.id === "invalid-operation") return { kind: "state", message };
  return { kind: "other", message };
}

/** Seconds left before `since + wait` (0: over). `now` and `since` in ms. */
export const secondsLeftOf = (since: number, waitSeconds: number, now: number) => Math.max(0, Math.ceil((since + waitSeconds * 1000 - now) / 1000));

/** A duration or countdown as the page shows it, with its units: `5 min 30 s`, `1 h 1 min 30 s`, `45 s`. */
export function countdownText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts = [h > 0 ? `${h} h` : null, h > 0 || m > 0 ? `${m} min` : null, s % 60 > 0 || s < 60 ? `${s % 60} s` : null];
  return parts.filter((p) => p != null).join(" ");
}

/**
 * What an act on a key would meet now, as the page judges it from the view
 * (the core judges again, and its refusal wins): `ready`, a wait (`secondsLeft`,
 * liftable by `force`), a state the core refuses whatever `force` says
 * (`never`), or only with `force` (`forceOnly`: the last key).
 */
export type ActState =
  | { state: "ready" }
  | { state: "wait"; secondsLeft: number }
  /** Cores that did not load the current revision yet (they follow at their next poll). */
  | { state: "behind"; cores: string[] }
  /** Cores of an earlier release, which do not read the stored keys (they follow once upgraded). */
  | { state: "earlier"; cores: string[] }
  /** Cores whose public JWK Set was read and does not publish the key yet (promote only). */
  | { state: "unpublished"; cores: string[] }
  /** The cores' JWK Sets are being read (promote only). */
  | { state: "checking" }
  | { state: "forceOnly"; why: "last" }
  | { state: "never"; why: "signs" | "full" | "unreadable" };

/** Cores that would make a generate or a promote refused (a release that does not read the row). */
export const notReading = (v: SigningKeysView) => v.cores.filter((c) => !c.readsRow).map((c) => c.coreId);
/** Cores that did not load the current revision. */
export const behindCores = (v: SigningKeysView) => v.cores.filter((c) => c.behind).map((c) => c.coreId);

export function generateState(v: SigningKeysView): ActState {
  if (v.stored == null) return { state: "never", why: "unreadable" };
  if (v.stored.length >= SIGNING_KEYS_MAX) return { state: "never", why: "full" };
  const earlier = notReading(v);
  if (earlier.length > 0) return { state: "earlier", cores: earlier };
  return { state: "ready" };
}

export function promoteState(v: SigningKeysView, key: StoredKey, now: number): ActState {
  if (v.stored == null) return { state: "never", why: "unreadable" };
  if (key.signing) return { state: "never", why: "signs" };
  const earlier = notReading(v);
  if (earlier.length > 0) return { state: "earlier", cores: earlier };
  const left = key.createdAt == null ? 0 : secondsLeftOf(key.createdAt, v.waits.publishSeconds, now);
  if (left > 0) return { state: "wait", secondsLeft: left };
  const behind = behindCores(v);
  if (behind.length > 0) return { state: "behind", cores: behind };
  return { state: "ready" };
}

export function retireState(v: SigningKeysView, key: StoredKey, now: number): ActState {
  if (v.stored == null) return { state: "never", why: "unreadable" };
  if (v.stored.length === 1) return { state: "forceOnly", why: "last" };
  if (key.signing) return { state: "never", why: "signs" };
  // A key that never signed retires at once; one that signed waits for the id_tokens it signed.
  if (key.signedUntil == null) return { state: "ready" };
  const left = secondsLeftOf(key.signedUntil, v.waits.retireSeconds, now);
  if (left > 0) return { state: "wait", secondsLeft: left };
  const behind = behindCores(v);
  if (behind.length > 0) return { state: "behind", cores: behind };
  return { state: "ready" };
}

/** A key's state as the table says it: signs, published (not signing yet), or retiring (signed until, kept until). */
export function keyState(v: SigningKeysView, key: StoredKey): { state: "signs" } | { state: "published" } | { state: "retiring"; until: number } {
  if (key.signing) return { state: "signs" };
  if (key.signedUntil != null) return { state: "retiring", until: key.signedUntil + v.waits.retireSeconds * 1000 };
  return { state: "published" };
}

/**
 * What a core publishes, read from its public JWK Set: the kids, none (404: no key, or no such route), why not
 * read, no answer in time, or not asked (the in-memory mock).
 */
export type JwksRead = { kids: string[] } | { none: true } | { failed: string } | { noAnswer: true } | { notRead: true };

/** How long the read of one core's JWK Set may take (ms). */
export const JWKS_TIMEOUT_MS = 10_000;
/** The largest JWK Set read (bytes): a set of a few public keys is far smaller. */
const JWKS_MAX_BYTES = 256 * 1024;

/**
 * The kids of a core's public JWK Set (`<core>/oauth2/jwks`, open to any
 * origin by the OAuth CORS policy, no credential sent, no redirect followed,
 * at most 10 s). Only `kid` of each key is kept.
 */
export async function readJwks(core: CoreRef, fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<JwksRead> {
  try {
    const url = new URL("oauth2/jwks", core.url);
    // The in-memory mock (`npm run dev:mock`) has no core to ask.
    if (import.meta.env.VITE_PORTAL_API === "mock") return { notRead: true };
    const timeout = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) } : {};
    const res = await fetchImpl(url.toString(), { credentials: "omit", cache: "no-store", redirect: "error", ...timeout });
    if (res.status === 404) return { none: true };
    if (!res.ok) return { failed: `HTTP ${res.status}` };
    const text = await res.text();
    if (text.length > JWKS_MAX_BYTES) return { failed: "too large" };
    const body = obj(JSON.parse(text) as unknown);
    return { kids: Array.isArray(body.keys) ? body.keys.map((k) => kidOf(obj(k).kid)).filter((k): k is string => k != null) : [] };
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return { noAnswer: true };
    return { failed: str(err instanceof Error ? err.message : String(err), ID_MAX) ?? "" };
  }
}

/**
 * Whether the cores publish a key, from their JWK Sets: the cores whose set was read and lacks it (they hold a
 * promote back), those whose set could not be read (named, not holding it back), and whether reads are pending.
 * `cores`: the cores that should publish it (pinned cores and cores of an earlier release left out by the caller).
 */
export function publication(kid: string, cores: readonly string[], reads: Record<string, JwksRead | undefined>): { missing: string[]; unread: string[]; pending: boolean } {
  const missing: string[] = [];
  const unread: string[] = [];
  let pending = false;
  for (const id of cores) {
    const r = reads[id];
    if (r == null) pending = true;
    else if ("kids" in r) {
      if (!r.kids.includes(kid)) missing.push(id);
    } else unread.push(id);
  }
  return { missing, unread, pending };
}
