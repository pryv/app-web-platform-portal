import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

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
  /** What the value would break in the core's configuration (`crossCheck`): refused with these problems. */
  crossCheck?: (value: unknown) => string[];
}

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
}

const httpUrl = (v: unknown) => (typeof v === "string" && /^https?:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/.test(v) ? null : "must be an http(s) URL");
const httpsUrl = (v: unknown) => (typeof v === "string" && /^https:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/.test(v) ? null : "must be an https URL");
const oneOf = (values: string[]) => (v: unknown) => (typeof v === "string" && values.includes(v) ? null : `must be one of ${values.join(", ")}`);
const idList = (values?: string[]) => (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && /^[a-z][a-z0-9-]*$/.test(x) && (values == null || values.includes(x)))
    ? null
    : values != null
      ? `must be a list of ${values.join(", ")}`
      : "must be a list of module ids";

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
    "portal.modules.order": { local: [], appliesAt: "live", capability: "config", check: idList() },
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

/** The cores to restart: their workers (or main process) started before the last change of a value read at start. */
function restartPending(s: ConfigMockState, cores: string[]): { workers: string[]; host: string[] } {
  return {
    workers: s.restartRev > 0 ? cores.filter((id) => (s.bootRevs[id] ?? 0) < s.restartRev) : [],
    host: s.hostRestartRev > 0 ? cores.filter((id) => (s.hostBootRevs[id] ?? 0) < s.hostRestartRev) : [],
  };
}

function historyValue(def: MockKeyDef, row: MockRow | undefined): MockHistoryValue {
  if (row == null) return null;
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
  return s as ConfigMockState;
}

function entryView(key: string, def: MockKeyDef, row: MockRow | undefined): Record<string, unknown> {
  const fromStore = row != null && def.notApplied == null && def.pinnedLocal !== true;
  const out: Record<string, unknown> = {
    key,
    effective: fromStore ? row.value : def.local,
    source: row != null && def.pinnedLocal !== true ? "platform-db" : "local",
    appliesAt: def.appliesAt,
    sensitive: def.sensitive === true,
    stepUp: def.sensitive === true || def.stepUp === true,
    capability: def.capability,
    locked: def.locked === true,
    ownerOnly: def.ownerOnly === true,
  };
  if (def.pinnedLocal === true) out.pinnedLocal = true;
  if (def.notApplied != null && row != null) out.notApplied = def.notApplied;
  if (row != null) {
    out.value = row.value;
    out.updatedAt = row.updatedAt;
    out.updatedBy = row.updatedBy;
    if (def.local != null && JSON.stringify(def.local) !== JSON.stringify(row.value)) out.localOverride = { value: def.local };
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

export default defineMock({
  admin: [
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
            .map((k) => entryView(k, s.keys[k], s.rows[k])),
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
        return { entry: entryView(key, def, s.rows[key]) };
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
        const extra = Object.keys(body).filter((k) => k !== "value" && k !== "ifRev" && k !== "validateOnly");
        if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        if (!("value" in body)) throw new ApiError(400, "invalid-parameters-format", 'The body must be `{ "value": ... }`.', { key });
        // `validateOnly`, in the body or the query: every check of the write but the step-up, nothing written.
        const query = call.query.get("validateOnly");
        const validateOnly = body.validateOnly === true || query === "true";
        checkAllowed(call, key, def, true);
        const problem = def.check?.(body.value) ?? null;
        if (problem != null) {
          throw new ApiError(400, "invalid-parameters-format", `The value of "${key}" does not match its schema.`, { key, errors: [{ message: problem }] });
        }
        const problems = def.crossCheck?.(body.value) ?? [];
        if (problems.length > 0) {
          throw new ApiError(400, "platform-config-cross-check", `The value of "${key}" would make this core's configuration invalid: ${problems.join("; ")}`, { key, problems });
        }
        if (validateOnly) {
          checkRev(s, body.ifRev);
          return { valid: true, key, appliesAt: def.appliesAt, stepUp: def.sensitive === true || def.stepUp === true };
        }
        checkWrite(call, s, def, body.ifRev);
        const before = s.rows[key];
        // The value the row already holds: no write, no revision, no history.
        if (before != null && JSON.stringify(before.value) === JSON.stringify(body.value)) {
          return { entry: entryView(key, def, before), appliesAt: def.appliesAt, rev: s.rev };
        }
        const updatedBy = updatedByOf(call);
        s.rows[key] = { value: body.value, updatedAt: Date.now(), updatedBy };
        written(call, s, key, def, before, updatedBy);
        return { entry: entryView(key, def, s.rows[key]), appliesAt: def.appliesAt, rev: s.rev };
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
        // A key this core pins to its files can still be removed (no added power).
        checkAllowed(call, key, def, false);
        checkWrite(call, s, def, raw == null ? null : Number(raw));
        const before = s.rows[key];
        if (before == null && def === UNKNOWN_KEY) throw unknownKey(key);
        delete s.rows[key];
        if (before != null) written(call, s, key, def, before, updatedByOf(call));
        const deleted = before != null;
        return { key, deleted, ...(def === UNKNOWN_KEY ? {} : { entry: entryView(key, def, undefined) }), rev: s.rev };
      },
    },
  ],
  seed: () => seedConfig() as unknown as Record<string, unknown>,
});
