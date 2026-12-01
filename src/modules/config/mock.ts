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
 */

export interface MockKeyDef {
  /** What the core's own files say (null: nothing). */
  local: unknown;
  appliesAt: "live" | "restart";
  sensitive?: boolean;
  stepUp?: boolean;
  capability: string;
  locked?: boolean;
  pinnedLocal?: boolean;
  notApplied?: string;
  /** Accepted values, checked like a closed schema. */
  check?: (value: unknown) => string | null;
}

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
  };
}

function stateOf(call: MockCall): ConfigMockState {
  const s = call.state as Partial<ConfigMockState>;
  if (s.keys == null) Object.assign(s, seedConfig());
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

function keyOf(call: MockCall, s: ConfigMockState): [string, MockKeyDef] {
  const key = call.params.key;
  const def = s.keys[key];
  if (def == null) throw new ApiError(404, "unknown-resource", `Unknown platform configuration key "${key}"`);
  return [key, def];
}

/**
 * The refusals a core answers before writing a key, in the core's order: the
 * lock, the key's capability, the pin, the key's step-up (a sensitive or
 * step-up key needs a recent second factor), then the revision.
 */
function checkWrite(call: MockCall, s: ConfigMockState, key: string, def: MockKeyDef, ifRev: unknown): void {
  if (def.locked === true) throw new ApiError(403, "admin-lockdown-key", `"${key}" is managed outside the API on this core.`);
  if (def.capability !== "config" && !call.permissions.includes(`${def.capability}:write`)) {
    throw new ApiError(403, "forbidden", `Writing "${key}" also needs ${def.capability}:write.`);
  }
  if (def.pinnedLocal === true) throw new ApiError(403, "platform-config-pinned", `"${key}" is pinned to this core's files.`);
  if ((def.sensitive === true || def.stepUp === true) && !call.stepUpFresh) {
    throw new ApiError(403, "forbidden", "This act needs a recent second factor: renew it with POST /system/admin/session/step-up, then repeat the request.", { stepUp: true });
  }
  if (ifRev != null && ifRev !== s.rev) {
    throw new ApiError(409, "platform-config-rev-changed", "The platform configuration changed since this revision.", { rev: s.rev });
  }
}

function written(call: MockCall, s: ConfigMockState): void {
  s.rev += 1;
  for (const id of Object.keys(s.coreRevs)) if (id === call.core?.id) s.coreRevs[id] = s.rev;
}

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
        return {
          rev: s.rev,
          entries: Object.keys(s.keys)
            .sort()
            .map((k) => entryView(k, s.keys[k], s.rows[k])),
          coresBehind,
        };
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
        const extra = Object.keys(body).filter((k) => k !== "value" && k !== "ifRev");
        if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        if (!("value" in body)) throw new ApiError(400, "invalid-parameters-format", 'The body must be `{ "value": ... }`.', { key });
        checkWrite(call, s, key, def, body.ifRev);
        const problem = def.check?.(body.value) ?? null;
        if (problem != null) {
          throw new ApiError(400, "invalid-parameters-format", `The value of "${key}" does not match its schema.`, { key, errors: [{ message: problem }] });
        }
        s.rows[key] = { value: body.value, updatedAt: Date.now(), updatedBy: { kind: "session", userId: `id-${call.username}`, coreId: call.core?.id ?? "core-a" } };
        written(call, s);
        return { entry: entryView(key, def, s.rows[key]), appliesAt: def.appliesAt, rev: s.rev };
      },
    },
    {
      method: "DELETE",
      path: "admin/platform-config/:key",
      permission: "config:write",
      handle(call) {
        const s = stateOf(call);
        const [key, def] = keyOf(call, s);
        const raw = call.query.get("ifRev");
        checkWrite(call, s, key, def, raw == null ? null : Number(raw));
        const deleted = s.rows[key] != null;
        delete s.rows[key];
        if (deleted) written(call, s);
        return { key, deleted, entry: entryView(key, def, undefined), rev: s.rev };
      },
    },
  ],
  seed: () => seedConfig() as unknown as Record<string, unknown>,
});
