import { ApiError } from "../../contract";

/** One key of `GET /system/admin/platform-config`, as the core answers it. */
export interface ConfigEntry {
  key: string;
  /** The store row's value, when the key has a row this core loads. */
  value?: unknown;
  /** What this core reads. */
  effective: unknown;
  source: "platform-db" | "local";
  /**
   * When a change applies: at once (`live`), after the core's workers restart
   * (`restart`), or after the service restarts on its host (`host-restart`, a
   * value the core's main process reads).
   */
  appliesAt: "live" | "restart" | "host-restart";
  sensitive: boolean;
  /** A write needs a recent second factor. */
  stepUp?: boolean;
  /** A write also needs the owner's permission `config:security` (absent on a core that does not mark keys so). */
  ownerOnly?: boolean;
  /** The administration capability the key belongs to: a write needs `<capability>:write` too when it is not `config`. */
  capability: string;
  /** The operator locked the key (or its capability) on this core. */
  locked: boolean;
  /** This core's files hold another value, hidden by the store row. */
  localOverride?: { value: unknown };
  updatedAt?: number;
  updatedBy?: { kind: string; userId?: string; coreId: string };
  /** This core takes the key from its own files (`platform.configStore.localOnly`): a write through this core is refused. */
  pinnedLocal?: boolean;
  /** The store row is valid but cannot apply on this core: why. */
  notApplied?: string;
  /**
   * A sign-in policy key: which way is stricter (`zeroIsOff`: 0 turns the
   * rule off, the laxest value). A core's own value is a minimum there: a
   * store value laxer than it does not apply on that core.
   */
  floor?: FloorOrder;
  /** This core's own value of a sign-in policy key (set by its operator, not a default), whether or not a store value exists. */
  localFloor?: { value: unknown };
  /** The store value is not applied here because this core's own value is stricter (`notApplied` says so too). */
  clampedBy?: { local: unknown };
  /** The key may also have a row of one core (the per-core tab), which hides the platform row on that core. */
  perCore?: boolean;
  /** This core's own row of a `perCore` key, applied here over the platform row (a secret: `{ set, fingerprint }`, never its value). */
  coreOverride?: { value: unknown } | { set: true; fingerprint?: string };
  /**
   * Read at boot from the core's boot cache, before the platform store answers
   * (absent on a core of an earlier release). A core without a boot cache does
   * not apply its row (`notApplied` says so).
   */
  early?: boolean;
  /**
   * A secret: stored sealed, written only, never answered. The entry then has
   * no `value`; `effective` is `{ set, fingerprint, source }` and the other
   * fields below say the rest (`secretView` reads them).
   */
  secret?: true;
  /** A secret: a row exists in the store. */
  set?: boolean;
  /** A secret: the fingerprint of the row (equal on every core that holds the key it is sealed under). */
  fingerprint?: string | null;
  /** A secret: this core holds the key that opens the row. */
  opensHere?: boolean;
  /** A secret not applied here: `secret-key`, `secret-destination`, `secret-damaged`, `secrets-off`, or another reason of the core. */
  notAppliedReason?: string;
  /** A secret: this core's files hold one (its fingerprint, under the key of the row's family, when the core has it). */
  local?: { set: boolean; fingerprint?: string };
  /** A secret: the keys that say where it is sent (a change of one of them clears the stored secret). */
  boundTo?: string[];
}

/** What the page knows of a secret key: never a value. */
export interface SecretView {
  /** A row exists in the store. */
  set: boolean;
  fingerprint: string | null;
  /** This core holds the key that opens it (null: the core does not say, or no row). */
  opensHere: boolean | null;
  /** Why the row is not applied on this core (`notAppliedReason`), and the core's words. */
  reason: string | null;
  detail: string | null;
  /** What this core uses: `set` false when it has none; `source` `platform-db`, `core-db` or `local`. */
  effective: { set: boolean; fingerprint: string | null; source: string };
  /** This core's files hold one. */
  local: { set: boolean; fingerprint: string | null } | null;
  boundTo: string[];
  pinnedLocal: boolean;
  updatedAt?: number;
  updatedBy?: { kind: string; userId?: string; coreId: string };
}

const fpOf = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** The secret part of an entry, or null for a key that is not a secret. */
export function secretView(e: Pick<ConfigEntry, "secret" | "effective" | "set" | "fingerprint" | "opensHere" | "notAppliedReason" | "notApplied" | "local" | "boundTo" | "pinnedLocal" | "updatedAt" | "updatedBy">): SecretView | null {
  if (e.secret !== true) return null;
  const eff = (e.effective ?? {}) as { set?: unknown; fingerprint?: unknown; source?: unknown };
  const local = e.local as { set?: unknown; fingerprint?: unknown } | undefined;
  return {
    set: e.set === true,
    fingerprint: fpOf(e.fingerprint),
    opensHere: typeof e.opensHere === "boolean" ? e.opensHere : null,
    reason: typeof e.notAppliedReason === "string" ? e.notAppliedReason : null,
    detail: typeof e.notApplied === "string" ? e.notApplied : null,
    effective: { set: eff.set === true, fingerprint: fpOf(eff.fingerprint), source: typeof eff.source === "string" ? eff.source : "local" },
    local: local != null && local.set === true ? { set: true, fingerprint: fpOf(local.fingerprint) } : null,
    boundTo: Array.isArray(e.boundTo) ? e.boundTo.filter((k): k is string => typeof k === "string") : [],
    pinnedLocal: e.pinnedLocal === true,
    ...(typeof e.updatedAt === "number" ? { updatedAt: e.updatedAt } : {}),
    ...(e.updatedBy != null && typeof e.updatedBy.kind === "string" ? { updatedBy: e.updatedBy } : {}),
  };
}

/** A fingerprint as the page shows it: two groups of four (`0f1e 2d3c`). */
export const fingerprintText = (fp: string) => (/^[0-9a-f]{8}$/i.test(fp) ? `${fp.slice(0, 4)} ${fp.slice(4)}` : fp);

/** The fingerprint of a `{ set, fingerprint }` view (a secret's `coreOverride` or `platformRow`), or null. */
export function fingerprintOf(v: unknown): string | null {
  return v != null && typeof v === "object" && (v as { set?: unknown }).set === true ? fpOf((v as { fingerprint?: unknown }).fingerprint) : null;
}

/** A row of another core bound to a destination a platform write moves: not removed by this core, not applied there. */
export type LeftSecret = { coreId: string; key: string };

const stringsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);

/** `leftSecrets` of an answer or a refusal: the rows of other cores, items of another shape left out. */
export function leftSecretsOf(v: unknown): LeftSecret[] {
  if (!Array.isArray(v)) return [];
  return (v as Array<Record<string, unknown> | null>).flatMap((x) => (x != null && typeof x.coreId === "string" && typeof x.key === "string" ? [{ coreId: x.coreId, key: x.key }] : []));
}

/**
 * What the core answers to a write: the revision after the whole operation (the removals of `clearSecrets`
 * included), a secret's new fingerprint (never the value), the secrets a change of destination removed, the
 * ones whose removal failed (`notClearedSecrets`: still stored, sealed for the former destination, so not applied),
 * the rows of other cores bound to the moved destination (`leftSecrets`: not this core's to remove, not applied
 * there) and the platform secrets this core no longer applies (`wouldNotApplySecrets`: a row of this core moved
 * their destination here only).
 */
export function parseWriteAnswer(body: unknown): {
  rev: number | null;
  fingerprint: string | null;
  clearedSecrets: string[];
  notClearedSecrets: string[];
  leftSecrets: LeftSecret[];
  wouldNotApplySecrets: string[];
} {
  const b = (body ?? {}) as { rev?: unknown; fingerprint?: unknown; clearedSecrets?: unknown; notClearedSecrets?: unknown; leftSecrets?: unknown; wouldNotApplySecrets?: unknown };
  return {
    rev: typeof b.rev === "number" ? b.rev : null,
    fingerprint: fpOf(b.fingerprint),
    clearedSecrets: stringsOf(b.clearedSecrets),
    notClearedSecrets: stringsOf(b.notClearedSecrets),
    leftSecrets: leftSecretsOf(b.leftSecrets),
    wouldNotApplySecrets: stringsOf(b.wouldNotApplySecrets),
  };
}

export type FloorOrder = { stricter: "higher" } | { stricter: "lower"; zeroIsOff?: true } | { stricter: true } | { stricter: false };

/** The floor order of an entry's `floor`, or undefined when absent or not understood. */
export function floorOf(e: Pick<ConfigEntry, "floor">): FloorOrder | undefined {
  const f = e.floor as { stricter?: unknown; zeroIsOff?: unknown } | undefined;
  if (f == null || typeof f !== "object") return undefined;
  if (f.stricter === "lower") return f.zeroIsOff === true ? { stricter: "lower", zeroIsOff: true } : { stricter: "lower" };
  if (f.stricter === "higher" || f.stricter === true || f.stricter === false) return { stricter: f.stricter } as FloorOrder;
  return undefined;
}

export interface ConfigList {
  rev: number;
  entries: ConfigEntry[];
  /** Cores whose processes run an older revision (null: none loaded yet). */
  coresBehind: Array<{ coreId: string; rev: number | null }>;
  /**
   * Cores whose workers started before the last change of a value read at
   * boot: a restart of their workers applies it. Undefined when the core does
   * not say (a release without restart tracking).
   */
  restartPending?: string[];
  /** Cores whose service must restart on its host to apply a value its main process reads. */
  hostRestartPending?: string[];
}

const idList = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);

export function parseList(body: unknown): ConfigList {
  const b = (body ?? {}) as Partial<Record<keyof ConfigList, unknown>>;
  return {
    rev: typeof b.rev === "number" ? b.rev : 0,
    entries: Array.isArray(b.entries) ? (b.entries as ConfigEntry[]).filter((e) => typeof e?.key === "string") : [],
    coresBehind: Array.isArray(b.coresBehind) ? (b.coresBehind as ConfigList["coresBehind"]) : [],
    restartPending: idList(b.restartPending),
    hostRestartPending: idList(b.hostRestartPending),
  };
}

export const keyPath = (key: string) => `admin/platform-config/${encodeURIComponent(key)}`;

/** A value in the change history: the value, a sensitive value (never shown), or null (no store value: the files). */
export type HistoryValue = { value: unknown } | { set: true; fingerprint?: string } | null;

export interface HistoryChange {
  key: string;
  before: HistoryValue;
  after: HistoryValue;
  /** The core can write `before` back now (never for a value the history does not hold: sensitive, or of an unknown key). */
  revertible: boolean;
  /** Why not, when it cannot. */
  notRevertible?: string;
}

/** One revision of `GET /system/admin/platform-config/history` (newest first). */
export interface HistoryEntry {
  rev: number;
  at: number;
  updatedBy: { kind: string; userId?: string; coreId: string } | null;
  changes: HistoryChange[];
}

function historyValue(v: unknown): HistoryValue {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.set === true) return typeof o.fingerprint === "string" ? { set: true, fingerprint: o.fingerprint } : { set: true };
  return Object.prototype.hasOwnProperty.call(o, "value") ? { value: o.value } : null;
}

/** `{ set: true }`: the history holds no value (a sensitive key, or one the core does not know). */
const hiddenValue = (v: HistoryValue) => v != null && !("value" in v);

/** The history answer, malformed rows left out. */
export function parseHistory(body: unknown): HistoryEntry[] {
  const list = (body as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(list)) return [];
  const out: HistoryEntry[] = [];
  for (const raw of list) {
    const e = raw as Record<string, unknown> | null;
    if (e == null || typeof e.rev !== "number" || !Array.isArray(e.changes)) continue;
    const changes: HistoryChange[] = [];
    for (const c of e.changes as Array<Record<string, unknown> | null>) {
      if (c == null || typeof c.key !== "string") continue;
      const [before, after] = [historyValue(c.before), historyValue(c.after)];
      changes.push({
        key: c.key,
        before,
        after,
        revertible: c.revertible === true && !hiddenValue(before) && !hiddenValue(after),
        ...(typeof c.notRevertible === "string" ? { notRevertible: c.notRevertible } : {}),
      });
    }
    const by = e.updatedBy as HistoryEntry["updatedBy"];
    out.push({ rev: e.rev, at: typeof e.at === "number" ? e.at : 0, updatedBy: by != null && typeof by.kind === "string" ? by : null, changes });
  }
  return out;
}

/**
 * What a core's dry run says beyond "valid": whether it would apply the
 * value itself (`wouldApplyHere` false: its own stricter value, `clampedBy`,
 * or another reason, `notApplied`), and the non-blocking `warnings` of the
 * write. Empty for a core that says nothing of it.
 */
export interface DryRun {
  wouldApplyHere?: boolean;
  notApplied?: string;
  clampedBy?: { local: unknown };
  warnings: string[];
  /** The stored secrets the write would remove (`clearSecrets`: a change of the destination they are sent to). */
  wouldClearSecrets?: string[];
  /** Platform secrets this core would no longer apply (a row of this core moves their destination here only). */
  wouldNotApplySecrets?: string[];
  /** Rows of other cores bound to the destination: left, and not applied there once it moves. */
  leftSecrets?: LeftSecret[];
}

/** `warnings` of an answer: its strings, or none. */
export function warningsOf(body: unknown): string[] {
  const w = (body as { warnings?: unknown } | null)?.warnings;
  return Array.isArray(w) ? w.filter((x): x is string => typeof x === "string") : [];
}

export function parseDryRun(body: unknown): DryRun {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: DryRun = { warnings: warningsOf(body) };
  if (typeof b.wouldApplyHere === "boolean") out.wouldApplyHere = b.wouldApplyHere;
  if (typeof b.notApplied === "string") out.notApplied = b.notApplied;
  const clamp = b.clampedBy as { local?: unknown } | null | undefined;
  if (clamp != null && typeof clamp === "object" && "local" in clamp) out.clampedBy = { local: clamp.local };
  if (Array.isArray(b.wouldClearSecrets)) out.wouldClearSecrets = stringsOf(b.wouldClearSecrets);
  if (Array.isArray(b.wouldNotApplySecrets)) out.wouldNotApplySecrets = stringsOf(b.wouldNotApplySecrets);
  if (Array.isArray(b.leftSecrets)) out.leftSecrets = leftSecretsOf(b.leftSecrets);
  return out;
}

/**
 * The checks of a write without the write: `PUT <key>` with `validateOnly`
 * in the body. Sent in the body, not the query: a core that does not know
 * `validateOnly` then refuses the unknown parameter (400) instead of writing.
 * Answers what the core said of the value (`ok`, empty when it does not
 * check ahead: that refusal), else what the write would be refused with.
 */
export async function validateWrite(
  admin: (path: string, init?: RequestInit) => Promise<unknown>,
  key: string,
  value: unknown,
  ifRev: number,
  clearSecrets = false,
): Promise<{ ok: DryRun } | { failure: WriteFailure }> {
  try {
    const body = await admin(keyPath(key), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value, ifRev, validateOnly: true, ...(clearSecrets ? { clearSecrets: true } : {}) }),
    });
    return { ok: parseDryRun(body) };
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) {
      const parameters = (err.data as { parameters?: unknown } | null)?.parameters;
      if (Array.isArray(parameters) && parameters.includes("validateOnly")) return { ok: { warnings: [] } };
    }
    return { failure: writeFailure(err) };
  }
}

type Admin = (path: string, init?: RequestInit) => Promise<unknown>;

/** What one core answered to a check or a read made on every core. */
export type CoreAnswer<T> = { coreId: string } & ({ ok: T } | { failure: WriteFailure } | { skipped: "not-joined" });

/**
 * A core a check or a read is made on. `joined: false`: a pre-registered core
 * that has not joined the platform (nothing answers there), not asked. A core
 * closed to new accounts still runs and serves: it is asked.
 */
export type CoreCall = { id: string; joined?: boolean; admin: Admin };

/**
 * The dry run of a write on each of `cores` (the current one included when
 * listed): what each would refuse it with, or null. A core that has not
 * joined is not asked.
 */
export async function validateOnCores(cores: CoreCall[], key: string, value: unknown, ifRev: number): Promise<Array<CoreAnswer<DryRun>>> {
  return Promise.all(
    cores.map(async (c): Promise<CoreAnswer<DryRun>> => {
      if (c.joined === false) return { coreId: c.id, skipped: "not-joined" };
      return { coreId: c.id, ...(await validateWrite(c.admin, key, value, ifRev)) };
    }),
  );
}

/** A read on each of `cores` (`GET <path>`), parsed; a core that has not joined is not asked. */
export async function readOnCores<T>(cores: CoreCall[], path: string, parse: (body: unknown) => T): Promise<Array<CoreAnswer<T>>> {
  return Promise.all(
    cores.map(async (c): Promise<CoreAnswer<T>> => {
      if (c.joined === false) return { coreId: c.id, skipped: "not-joined" };
      try {
        return { coreId: c.id, ok: parse(await c.admin(path)) };
      } catch (err) {
        return { coreId: c.id, failure: writeFailure(err) };
      }
    }),
  );
}

/**
 * What a core reads once the store value of a key is removed: its files'
 * value when they hold another one (`localOverride`), what it already reads
 * when the row does not apply there, else `same` (its files hold the same
 * value, or none and the release's default applies).
 */
export function valueAfterRemoval(e: ConfigEntry): { value: unknown } | "same" {
  if (e.source === "local" || e.notApplied != null || e.pinnedLocal === true) return { value: e.effective };
  if (e.localOverride != null) return { value: e.localOverride.value };
  return "same";
}

/** `POST /system/admin/platform-config/seed`: what was copied from the files and what was not (with the core's reason). */
export interface SeedResult {
  written: string[];
  skipped: Array<{ key: string; reason: string }>;
  rev: number;
  /** Non-blocking warnings of what was written (the trusted applications). */
  warnings: string[];
}

export function parseSeed(body: unknown): SeedResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const written = Array.isArray(b.written) ? b.written.filter((k): k is string => typeof k === "string") : [];
  const skipped = Array.isArray(b.skipped)
    ? (b.skipped as Array<Record<string, unknown> | null>)
        .filter((s) => s != null && typeof s.key === "string")
        .map((s) => ({ key: s!.key as string, reason: typeof s!.reason === "string" ? s!.reason : "" }))
    : [];
  return { written, skipped, rev: typeof b.rev === "number" ? b.rev : 0, warnings: warningsOf(body) };
}

/**
 * A value as the page shows it: a key the core marks `sensitive` is never
 * shown (in the table, the before / after summary, nor the edit form).
 */
export function shownValue(entry: Pick<ConfigEntry, "sensitive">, value: unknown, show: (v: unknown) => string, hidden: string): string {
  return entry.sensitive === true ? hidden : show(value);
}

export type WriteFailure =
  | { kind: "stale" }
  /**
   * The change would lock this portal out (409 `would-lock-out`), as `lockout`
   * says: `origin`, the core would no longer accept the origin this portal
   * calls it from (`portal.*` keys); `trustedApps`, this portal (`appId`)
   * could no longer sign in from `origin`; `secondFactor`, administrators
   * would need a second factor the sign-in behind this session did not pass.
   */
  | { kind: "would-lock-out"; lockout: "origin" | "trustedApps" | "secondFactor"; key: string; origin: string; appId?: string; message: string }
  /**
   * The key's store value may only be lengthened (`current`: the value in
   * force); shortening it is done in each core's files. A row of one core
   * (`local`: that core's own value) may not keep less long than its files.
   */
  | { kind: "lengthen-only"; key: string; current: unknown; local?: unknown; message: string }
  /** A row of one core was sent to another core (409 `core-config-wrong-core`): `answered` is the core that answered. */
  | { kind: "wrong-core"; answered: string; message: string }
  /** `core.hosting` names no hosting of the hierarchy (409 `core-hosting-unknown`): `hostings`, the ones it knows. */
  | { kind: "hosting-unknown"; hostings: string[]; message: string }
  /**
   * The removal of the row of a key the cores' boot checks require (409
   * `core-config-boot-required`): the cores whose files lack the line would
   * lose the value at once. The same removal with `force=true` goes through.
   */
  | { kind: "boot-required"; key: string; message: string }
  /**
   * The hostings hierarchy would leave out what is in use (409
   * `platform-config-in-use`): the cores whose hosting it would no longer
   * list and the active administrator grants whose scope it would no longer
   * know (20 of each at most; the totals beside).
   */
  | { kind: "in-use"; key: string; cores: InUseCore[]; coresTotal: number; grants: InUseGrant[]; grantsTotal: number; message: string }
  /**
   * A hosted site would take a name the platform already uses (409
   * `hosted-site-name-in-use`): each name and what holds it (`account`,
   * `core`, `dns-name`).
   */
  | { kind: "names-in-use"; key: string; names: HeldName[]; message: string }
  /**
   * A platform secret written through a core whose own key root is not set
   * (409 `platform-config-key-root-unset`): it still derives from the admin
   * key, which is also sent as a credential.
   */
  | { kind: "key-root-unset"; message: string }
  /** A secret of a core written where `core.secretsKey` is not set (409 `core-secrets-key-missing`). */
  | { kind: "secrets-key-missing"; message: string }
  /** The core takes no secret from the store (403 `platform-config-secrets-off`, `platform.configStore.secrets: false`). */
  | { kind: "secrets-off"; message: string }
  /**
   * The key says where stored secrets are sent (409 `platform-config-secret-bound`):
   * changing it would send them elsewhere. The same write with `clearSecrets`
   * removes those secrets in the same call; `left`, the rows of other cores
   * bound to it, which no core removes from here.
   */
  | { kind: "secret-bound"; key: string; secrets: string[]; left: LeftSecret[]; message: string }
  /** A secret refused by its schema: the places refused only (the core never quotes a secret back). */
  | { kind: "secret-invalid"; paths: string[]; message: string }
  /**
   * A key written through its own acts only (409 `oauth-signing-keys-use-acts`, the OpenID Connect signing keys):
   * `acts`, the paths of those acts.
   */
  | { kind: "use-acts"; key: string; acts: string[]; message: string }
  /**
   * A platform secret written while a change of the key root is declared (409
   * `platform-config-key-root-change-declared`): the cores still under the other root could not open it. The
   * same write with `force: true` goes through (recorded, answered with a warning).
   */
  | { kind: "key-root-change"; key: string; message: string }
  | { kind: "invalid"; messages: string[] }
  | { kind: "cross-check"; messages: string[] }
  | { kind: "owner-only" }
  | { kind: "locked" }
  | { kind: "pinned" }
  | { kind: "step-up" }
  | { kind: "not-here" }
  /** A 403 of a permission (`permission`, when the core names it). */
  | { kind: "permission"; message: string; permission?: string }
  | { kind: "other"; message: string };

export type HeldName = { name: string; heldBy: string };
export type InUseCore = { id: string; hosting: string };
export type InUseGrant = { userId: string; role: string; scope: string };

/** The `data` of a 409 `platform-config-in-use`, items of another shape left out. */
function inUseFailure(raw: unknown, message: string): Extract<WriteFailure, { kind: "in-use" }> {
  const data = (raw ?? {}) as Record<string, unknown>;
  const items = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown> | null>).filter((x): x is Record<string, unknown> => x != null && typeof x === "object") : []);
  const cores = items(data.cores).flatMap((c) => (typeof c.id === "string" ? [{ id: c.id, hosting: typeof c.hosting === "string" ? c.hosting : "" }] : []));
  const grants = items(data.grants).flatMap((g) =>
    typeof g.scope === "string" ? [{ userId: typeof g.userId === "string" ? g.userId : "", role: typeof g.role === "string" ? g.role : "", scope: g.scope }] : [],
  );
  return {
    kind: "in-use",
    key: typeof data.key === "string" ? data.key : "hostings",
    cores,
    coresTotal: typeof data.coresTotal === "number" ? Math.max(data.coresTotal, cores.length) : cores.length,
    grants,
    grantsTotal: typeof data.grantsTotal === "number" ? Math.max(data.grantsTotal, grants.length) : grants.length,
    message,
  };
}

/**
 * One error of a value the core refused (400): its message, after the place
 * in the value it names (`#/docs/headers`: `docs/headers: ...`) and the
 * property an object may not hold. A refusal of the key's own check
 * (`VALUE_REFUSED`) is its reason alone.
 */
function valueErrorText(e: unknown): string {
  const o = (e ?? {}) as { message?: unknown; path?: unknown; code?: unknown; params?: unknown };
  if (typeof o.message !== "string") return JSON.stringify(e);
  const where = typeof o.path === "string" ? o.path.replace(/^#\/?/, "").replace(/\/$/, "") : "";
  const extra = o.code === "OBJECT_ADDITIONAL_PROPERTIES" && Array.isArray(o.params) && typeof o.params[0] === "string" ? ` (${o.params[0]})` : "";
  return `${where !== "" ? `${where}: ` : ""}${o.message}${extra}`;
}

export function writeFailure(err: unknown): WriteFailure {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  if (err.status === 409 && err.id === "would-lock-out") {
    const data = (err.data ?? {}) as { key?: unknown; origin?: unknown; appId?: unknown; secondFactor?: unknown };
    const lockout = typeof data.appId === "string" ? "trustedApps" : data.secondFactor === false ? "secondFactor" : "origin";
    return {
      kind: "would-lock-out",
      lockout,
      key: typeof data.key === "string" ? data.key : "",
      origin: typeof data.origin === "string" ? data.origin : "",
      ...(typeof data.appId === "string" ? { appId: data.appId } : {}),
      message: err.message,
    };
  }
  if (err.status === 409 && err.id === "platform-config-lengthen-only") {
    const data = (err.data ?? {}) as { key?: unknown; current?: unknown; local?: unknown };
    return {
      kind: "lengthen-only",
      key: typeof data.key === "string" ? data.key : "",
      current: data.current,
      ...("local" in data ? { local: data.local } : {}),
      message: err.message,
    };
  }
  if (err.status === 409 && err.id === "platform-config-in-use") return inUseFailure(err.data, err.message);
  if (err.status === 409 && err.id === "core-config-wrong-core") {
    const answered = (err.data as { coreId?: unknown } | null)?.coreId;
    return { kind: "wrong-core", answered: typeof answered === "string" ? answered : "", message: err.message };
  }
  if (err.status === 409 && err.id === "core-hosting-unknown") {
    const hostings = (err.data as { hostings?: unknown } | null)?.hostings;
    return { kind: "hosting-unknown", hostings: Array.isArray(hostings) ? hostings.filter((h): h is string => typeof h === "string") : [], message: err.message };
  }
  if (err.status === 409 && err.id === "core-config-boot-required") {
    const key = (err.data as { key?: unknown } | null)?.key;
    return { kind: "boot-required", key: typeof key === "string" ? key : "", message: err.message };
  }
  if (err.status === 409 && err.id === "hosted-site-name-in-use") {
    const data = (err.data ?? {}) as { key?: unknown; names?: unknown };
    const names = Array.isArray(data.names)
      ? (data.names as Array<Record<string, unknown> | null>).flatMap((n) => (n != null && typeof n.name === "string" ? [{ name: n.name, heldBy: typeof n.heldBy === "string" ? n.heldBy : "" }] : []))
      : [];
    return { kind: "names-in-use", key: typeof data.key === "string" ? data.key : "hostedSites", names, message: err.message };
  }
  if (err.status === 409 && err.id === "platform-config-key-root-unset") return { kind: "key-root-unset", message: err.message };
  if (err.status === 409 && err.id === "core-secrets-key-missing") return { kind: "secrets-key-missing", message: err.message };
  if (err.status === 409 && err.id === "platform-config-secret-bound") {
    const data = (err.data ?? {}) as { key?: unknown; secrets?: unknown; leftSecrets?: unknown };
    return { kind: "secret-bound", key: typeof data.key === "string" ? data.key : "", secrets: stringsOf(data.secrets), left: leftSecretsOf(data.leftSecrets), message: err.message };
  }
  if (err.status === 409 && err.id === "oauth-signing-keys-use-acts") {
    const data = (err.data ?? {}) as { key?: unknown; acts?: unknown };
    return { kind: "use-acts", key: typeof data.key === "string" ? data.key : "", acts: stringsOf(data.acts), message: err.message };
  }
  if (err.status === 409 && err.id === "platform-config-key-root-change-declared") {
    const key = (err.data as { key?: unknown } | null)?.key;
    return { kind: "key-root-change", key: typeof key === "string" ? key : "", message: err.message };
  }
  if (err.status === 403 && err.id === "platform-config-secrets-off") return { kind: "secrets-off", message: err.message };
  if (err.status === 409) return { kind: "stale" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.stepUpRequired || err.id === "step-up-cancelled") return { kind: "step-up" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 403 && err.id === "platform-config-pinned") return { kind: "pinned" };
  if (err.status === 403 && (err.data as { permission?: unknown } | null)?.permission === "config:security") return { kind: "owner-only" };
  if (err.status === 403) {
    const permission = (err.data as { permission?: unknown } | null)?.permission;
    return typeof permission === "string" ? { kind: "permission", message: err.message, permission } : { kind: "permission", message: err.message };
  }
  if (err.status === 400 && err.id === "platform-config-cross-check") {
    const problems = (err.data as { problems?: unknown } | null)?.problems;
    const messages = Array.isArray(problems) ? problems.map((p) => (typeof p === "string" ? p : JSON.stringify(p))) : [];
    return { kind: "cross-check", messages: messages.length > 0 ? messages : [err.message] };
  }
  if (err.status === 400 && (err.data as { secret?: unknown } | null)?.secret === true) {
    const paths = (err.data as { paths?: unknown }).paths;
    const where = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string").map((p) => p.replace(/^#\/?/, "").replace(/\/$/, "")) : [];
    return { kind: "secret-invalid", paths: where.filter((p) => p !== ""), message: err.message };
  }
  if (err.status === 400) {
    // The reason of a refusal of the key's own check is also in the message ("The value of ... is refused: <reason>.").
    const errors = (err.data as { errors?: unknown } | null)?.errors;
    const messages = Array.isArray(errors) ? errors.map(valueErrorText) : [];
    return { kind: "invalid", messages: messages.length > 0 ? messages : [err.message] };
  }
  return { kind: "other", message: err.message };
}
