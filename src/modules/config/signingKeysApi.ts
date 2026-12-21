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

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v != null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function storedKey(raw: unknown): StoredKey | null {
  const o = obj(raw);
  const kid = str(o.kid);
  if (kid == null || kid === "") return null;
  const out: StoredKey = { kid, thumbprint: str(o.thumbprint), signing: o.signing === true, createdAt: num(o.createdAt) };
  const since = num(o.signingSince);
  const until = num(o.signedUntil);
  if (since != null) out.signingSince = since;
  if (until != null) out.signedUntil = until;
  return out;
}

function effectiveKey(raw: unknown): EffectiveKey | null {
  const o = obj(raw);
  const kid = str(o.kid);
  if (kid == null || kid === "") return null;
  return { kid, thumbprint: str(o.thumbprint), signing: o.signing === true, source: o.source === "store" ? "store" : "files" };
}

function readiness(raw: unknown): CoreReadiness | null {
  const o = obj(raw);
  const coreId = str(o.coreId);
  if (coreId == null || coreId === "") return null;
  return { coreId, release: str(o.release), readsRow: o.readsRow === true, rev: num(o.rev), behind: o.behind === true };
}

/** The view, named public members only (anything else the core may send is dropped here). */
export function parseSigningKeys(body: unknown): SigningKeysView {
  const b = obj(body);
  const notOpened = obj(b.storedNotOpened);
  const by = obj(b.updatedBy);
  const waits = obj(b.waits);
  return {
    stored: Array.isArray(b.stored) ? b.stored.map(storedKey).filter((k): k is StoredKey => k != null) : b.stored === null ? null : [],
    storedNotOpened: typeof notOpened.reason === "string" ? { reason: notOpened.reason, detail: str(notOpened.detail) ?? "" } : null,
    fingerprint: str(b.fingerprint),
    updatedAt: num(b.updatedAt),
    updatedBy: typeof by.kind === "string" && typeof by.coreId === "string" ? { kind: by.kind, coreId: by.coreId, ...(typeof by.userId === "string" ? { userId: by.userId } : {}) } : null,
    effective: Array.isArray(b.effective) ? b.effective.map(effectiveKey).filter((k): k is EffectiveKey => k != null) : [],
    effectiveProblem: str(b.effectiveProblem),
    applied: b.applied === true,
    notApplied: str(b.notApplied),
    notAppliedReason: str(b.notAppliedReason),
    pinnedLocal: b.pinnedLocal === true,
    oidc: b.oidc === true,
    idTokenTTL: num(b.idTokenTTL),
    waits: { publishSeconds: num(waits.publishSeconds) ?? 0, retireSeconds: num(waits.retireSeconds) ?? 0 },
    cores: Array.isArray(b.cores) ? b.cores.map(readiness).filter((c): c is CoreReadiness => c != null) : [],
    coreId: str(b.coreId) ?? "",
    rev: num(b.rev) ?? 0,
  };
}

export function parseActAnswer(body: unknown): ActAnswer {
  const b = obj(body);
  return {
    view: parseSigningKeys(body),
    action: str(b.action),
    kid: str(b.kid),
    thumbprint: str(b.thumbprint),
    overridden: strings(b.overridden),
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
 * keys not adopted, the last key).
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
  | { kind: "other"; message: string };

export const LIFTABLE: ReadonlyArray<ActRefusal["kind"]> = ["not-published", "in-use", "cores-behind", "files-not-adopted"];

export function actRefusal(err: unknown): ActRefusal {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  const data = obj(err.data);
  const message = err.message;
  switch (err.id) {
    case "oauth-signing-key-not-published":
      return { kind: "not-published", kid: str(data.kid) ?? "", secondsLeft: Math.max(0, num(data.secondsLeft) ?? 0), cores: strings(data.cores), message };
    case "oauth-signing-key-in-use": {
      const left = num(data.secondsLeft);
      return { kind: "in-use", kid: str(data.kid) ?? "", secondsLeft: left == null ? null : Math.max(0, left), last: data.last === true, cores: strings(data.cores), message };
    }
    case "oauth-signing-keys-cores-behind":
      return { kind: "cores-behind", cores: strings(data.cores), message };
    case "oauth-signing-keys-files-not-adopted":
      return { kind: "files-not-adopted", count: num(data.count) ?? 0, message };
    case "oauth-signing-keys-full":
      return { kind: "full", max: num(data.max) ?? SIGNING_KEYS_MAX, message };
    case "platform-config-secret-unreadable":
      return { kind: "unreadable", reason: str(data.reason) ?? "", message };
    case "platform-config-rev-moved":
      return { kind: "stale", message };
    case "platform-config-key-root-unset":
      return { kind: "key-root-unset", message };
    case "platform-config-pinned":
      return { kind: "pinned", message };
    case "platform-config-secrets-off":
      return { kind: "secrets-off", message };
    case "step-up-cancelled":
      return { kind: "step-up", message };
    default:
      break;
  }
  if (err.stepUpRequired) return { kind: "step-up", message };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked", message };
  if (err.status === 403) return { kind: "permission", permission: str(data.permission), message };
  if (err.status === 404) return { kind: "unknown-kid", message };
  if (err.status === 400 && err.id === "invalid-operation") return { kind: "state", message };
  return { kind: "other", message };
}

/** Seconds left before `since + wait` (0: over). `now` and `since` in ms. */
export const secondsLeftOf = (since: number, waitSeconds: number, now: number) => Math.max(0, Math.ceil((since + waitSeconds * 1000 - now) / 1000));

/** A countdown as the page shows it: `m:ss`, or `h:mm:ss` past an hour. */
export function countdownText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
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
  | { state: "behind"; cores: string[] }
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
  if (earlier.length > 0) return { state: "behind", cores: earlier };
  return { state: "ready" };
}

export function promoteState(v: SigningKeysView, key: StoredKey, now: number): ActState {
  if (v.stored == null) return { state: "never", why: "unreadable" };
  if (key.signing) return { state: "never", why: "signs" };
  const earlier = notReading(v);
  if (earlier.length > 0) return { state: "behind", cores: earlier };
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

/** What a core publishes, read from its public JWK Set: the kids, none (404: no key), or why not read. */
export type JwksRead = { kids: string[] } | { none: true } | { failed: string } | { notRead: true };

/**
 * The kids of a core's public JWK Set (`<core>/oauth2/jwks`, open to any
 * origin by the OAuth CORS policy, no credential sent). Only `kid` of each key
 * is kept.
 */
export async function readJwks(core: CoreRef, fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<JwksRead> {
  try {
    const url = new URL("oauth2/jwks", core.url);
    // The in-memory mock (`npm run dev:mock`, the tests) has no core to ask: its cores are on the reserved `.test` domain.
    if (import.meta.env.VITE_PORTAL_API === "mock" || url.hostname.endsWith(".test")) return { notRead: true };
    const res = await fetchImpl(url.toString(), { credentials: "omit", cache: "no-store" });
    if (res.status === 404) return { none: true };
    if (!res.ok) return { failed: `HTTP ${res.status}` };
    const body = obj(await res.json());
    return { kids: Array.isArray(body.keys) ? body.keys.map((k) => str(obj(k).kid)).filter((k): k is string => k != null) : [] };
  } catch (err) {
    return { failed: err instanceof Error ? err.message : String(err) };
  }
}
