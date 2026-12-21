import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the observability module (`npm run dev:mock`, tests), with
 * the server's shapes: `GET admin/observability` answers `{ observability: {
 * enabled, endpoint, flushIntervalSeconds, appName, logLevel, headersSet,
 * headers: { set, count, fingerprint, bound, endpointMatches, opensHere, origin },
 * origins, appliesAt: "restart" } }`; `PUT` takes the fields to change (`null`
 * removes the stored value) and `clearHeaders`, needs a recent second factor,
 * and refuses a new endpoint while stored headers would follow it (409
 * `observability-headers-bound`) or while this core's files set them (409
 * `observability-headers-local`). `PUT admin/observability/headers` `{ headers }`
 * (the whole map) and `DELETE`: the owner (`config:security`, 403 before the
 * step-up), a recent second factor, then 409 `observability-endpoint-unset`,
 * `platform-config-key-root-unset`, `observability-headers-local`; the mock keeps
 * a count, a fingerprint and the stored endpoint they are bound to, never a name
 * nor a value. A core of an earlier release (`earlierRelease`, or by id in
 * `earlierCores`) answers no `headers` object and has no headers route. Plus
 * this core's event-types and audit status.
 */

type Field = "enabled" | "endpoint" | "flushIntervalSeconds" | "appName" | "logLevel";
const FIELDS: readonly Field[] = ["enabled", "endpoint", "flushIntervalSeconds", "appName", "logLevel"];
const DEFAULTS: Record<Field, unknown> = { enabled: false, endpoint: "", flushIntervalSeconds: null, appName: "open-pryv.io", logLevel: "info" };

export interface ObservabilityMockState {
  /** Values of the platform store. */
  stored: Partial<Record<Field, unknown>>;
  /** Values of this core's files (they win over the store). */
  local: Partial<Record<Field, unknown>>;
  /** Where the OTLP headers are set, or null. */
  headers: "db" | "local" | null;
  /**
   * The stored headers row (`headers: "db"`): how many, a fingerprint, the endpoint they were entered for (null: an
   * unbound row of a core's shell). Never a name nor a value.
   */
  headersRow?: { count: number; fingerprint: string; endpoint: string | null } | null;
  /** This core cannot open the stored row (another key root). */
  headersUnopened?: boolean;
  /** This core's files do not set `auth.keyRoot` (a header write is refused). */
  keyRootUnset?: boolean;
  /** A core of an earlier release: no `headers` object in the view, no headers route. */
  earlierRelease?: boolean;
  /** The cores of an earlier release, by id, on a platform of several cores (the others run this one). */
  earlierCores?: string[];
  /** A change of the key root is declared: a header write is refused unless `force` (409 `platform-config-key-root-change-declared`). */
  keyRootChangeDeclared?: boolean;
  eventTypes: Record<string, unknown>;
  audit: Record<string, unknown>;
}

export function seedObservability(): ObservabilityMockState {
  return {
    stored: { enabled: true, endpoint: "https://otel.mock.test:4318", appName: "Mock Platform" },
    local: { logLevel: "warn" },
    headers: "db",
    headersRow: { count: 1, fingerprint: "4c5d6e7f", endpoint: "https://otel.mock.test:4318" },
    eventTypes: {
      everSucceeded: true,
      degraded: false,
      source: "https://mock.test/event-types.json",
      version: "1.4.0",
      embeddedVersion: "1.3.0",
      lastSuccessAt: 1_700_000_000_000,
      lastAttemptAt: 1_700_000_000_000,
      lastError: null,
    },
    audit: {
      active: true,
      scope: "core",
      since: 1_700_000_000,
      lost: { total: 0, byKind: { valid: 0, error: 0, event: 0 }, byReason: {}, lastAt: null },
    },
  };
}

function stateOf(call: MockCall): ObservabilityMockState {
  const s = call.state as Partial<ObservabilityMockState>;
  if (s.stored == null) Object.assign(s, seedObservability());
  return s as ObservabilityMockState;
}

/** The core's precedence: the stored row first for the log level and the app name, this core's files first for the rest. */
const STORE_FIRST: readonly Field[] = ["logLevel", "appName"];

function resolve(s: ObservabilityMockState, field: Field): { value: unknown; origin: "local" | "db" | "default" } {
  const storeFirst = STORE_FIRST.includes(field) || (field === "enabled" && s.local.enabled !== false);
  if (storeFirst && field in s.stored) return { value: s.stored[field], origin: "db" };
  if (field in s.local) return { value: s.local[field], origin: "local" };
  if (field in s.stored) return { value: s.stored[field], origin: "db" };
  return { value: DEFAULTS[field], origin: "default" };
}

/** The endpoint as the core answers it: through the URL parser, a user part and a query masked. */
function shownEndpoint(endpoint: string): string | null {
  if (endpoint === "") return null;
  try {
    const url = new URL(endpoint);
    if (url.username !== "" || url.password !== "") {
      url.username = "***";
      url.password = "";
    }
    if (url.search !== "") url.search = "?***";
    url.hash = "";
    return url.toString();
  } catch {
    return "***";
  }
}

/** An endpoint as the binding compares it: a trailing `/` dropped. */
const normalized = (e: unknown) => (typeof e === "string" ? e.replace(/\/+$/, "") : null);

/** As the core's view of the stored headers row: never a name nor a value. */
function headersView(s: ObservabilityMockState, effectiveEndpoint: unknown) {
  const row = s.headers === "db" ? (s.headersRow ?? { count: 1, fingerprint: "4c5d6e7f", endpoint: null }) : null;
  const bound = row != null && row.endpoint != null;
  return {
    set: row != null,
    count: row?.count ?? 0,
    fingerprint: row?.fingerprint ?? null,
    bound,
    endpointMatches: bound ? normalized(effectiveEndpoint) === normalized(row.endpoint) : null,
    opensHere: s.headersUnopened !== true,
    origin: s.headers ?? "default",
  };
}

/** The answering core runs an earlier release. */
const earlierHere = (s: ObservabilityMockState, call: MockCall) => s.earlierRelease === true || (call.core != null && (s.earlierCores ?? []).includes(call.core.id));

function view(s: ObservabilityMockState, call: MockCall) {
  const r = Object.fromEntries(FIELDS.map((f) => [f, resolve(s, f)])) as Record<Field, { value: unknown; origin: string }>;
  const headers = headersView(s, r.endpoint.value);
  return {
    observability: {
      enabled: r.enabled.value,
      endpoint: shownEndpoint(r.endpoint.value as string),
      flushIntervalSeconds: r.flushIntervalSeconds.value,
      appName: r.appName.value,
      logLevel: r.logLevel.value,
      // What this core sends: its files' headers, or the stored ones it opens and that were entered for its endpoint.
      headersSet: s.headers === "local" || (headers.set && headers.opensHere && headers.endpointMatches !== false),
      ...(earlierHere(s, call) ? {} : { headers }),
      origins: { ...Object.fromEntries(FIELDS.map((f) => [f, r[f].origin])), headers: s.headers ?? "default" },
      appliesAt: "restart",
    },
  };
}

/** A keyed-hash stand-in of the headers' fingerprint (FNV-1a, 8 hex): equal for the same map, of no use to recover it. */
function headersFingerprint(headers: Record<string, string>): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(Object.entries(headers).sort(([a], [b]) => (a < b ? -1 : 1)))) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** As the core's check of a header map (1 to 16; names an HTTP token; values without control characters): quotes nothing. */
function headersProblem(headers: unknown): string | null {
  if (headers == null || typeof headers !== "object" || Array.isArray(headers)) return "`headers` must be an object of header names to values.";
  const entries = Object.entries(headers as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 16) return "`headers` must hold 1 to 16 headers.";
  for (const [name, value] of entries) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name)) return "a header name must be an HTTP token of 1 to 100 characters (the name is not quoted).";
    // eslint-disable-next-line no-control-regex
    if (typeof value !== "string" || value.length === 0 || value.length > 4096 || /[\u0000-\u0008\u000a-\u001f\u007f]/.test(value)) {
      return "a header value must be a text of 1 to 4096 characters without control characters (the value is not quoted).";
    }
  }
  return null;
}

/** As the core: the headers are the backend's credential, written by the owner only (before the second factor is asked). */
function ownerCheck(call: MockCall, act: "write" | "remove"): void {
  if (!call.permissions.includes("config:security")) {
    throw new ApiError(
      403,
      "forbidden",
      act === "write"
        ? 'The OTLP headers carry the telemetry backend\'s credential: writing them also needs the permission "config:security" (owner, scope platform).'
        : 'Removing the OTLP headers also needs the permission "config:security" (owner, scope platform).',
      { permission: "config:security" },
    );
  }
}

const STEP_UP_REFUSAL = () => new ApiError(403, "forbidden", "This act needs a recent second factor: renew it with POST /system/admin/session/step-up, then repeat the request.", { stepUp: true });

/** As the core: the headers route exists on a core of this release only. */
function headersRoute(s: ObservabilityMockState, call: MockCall): void {
  if (earlierHere(s, call)) throw new ApiError(404, "unknown-resource", "Unknown resource");
}

const invalid = (message: string, data: unknown = null) => new ApiError(400, "invalid-parameters-format", message, data);

function problem(field: Field, v: unknown): string | null {
  if (v === null) return null;
  switch (field) {
    case "enabled":
      return typeof v === "boolean" ? null : "`enabled` must be true or false.";
    case "flushIntervalSeconds":
      return typeof v === "number" && Number.isInteger(v) && v >= 60 && v <= 3600 ? null : "`flushIntervalSeconds` must be a whole number of seconds from 60 to 3600.";
    case "logLevel":
      return typeof v === "string" && ["error", "warn", "info", "debug"].includes(v) ? null : "`logLevel` must be one of: error, warn, info, debug.";
    case "appName":
      return typeof v === "string" && v.length > 0 && v.length <= 128 ? null : "`appName` must be a text of 1 to 128 characters.";
    case "endpoint": {
      if (typeof v !== "string" || v === "") return "`endpoint` must be a URL.";
      // The emitter's rule: https, or http to a loopback or private collector.
      if (!/^https:\/\//.test(v) && !/^http:\/\/(localhost|127\.|10\.|192\.168\.)/.test(v)) return "`endpoint`: cleartext http is only allowed to a loopback or private address.";
      if (/[?#]/.test(v) || /\/\/[^/]*@/.test(v)) return "`endpoint` must not carry a user part, a query or a fragment.";
      return null;
    }
  }
}

export default defineMock({
  admin: [
    { method: "GET", path: "admin/observability", permission: "observability:read", handle: (call) => view(stateOf(call), call) },
    {
      method: "PUT",
      path: "admin/observability",
      permission: "observability:write",
      // The core's method asks for it (the endpoint decides where telemetry goes), after its checks of the body.
      stepUp: true,
      check(call) {
        const body = (call.body ?? {}) as Record<string, unknown>;
        if ("headers" in body || "otlp" in body) throw invalid("The OTLP headers carry the backend's credential: they are set with `bin/observability.js set-header` on a core's shell, never through the API.");
        const extra = Object.keys(body).filter((k) => !(FIELDS as readonly string[]).includes(k) && k !== "clearHeaders");
        if (extra.length > 0) throw invalid(`Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        if (body.clearHeaders != null && typeof body.clearHeaders !== "boolean") throw invalid("`clearHeaders` must be true or false.");
        const fields = FIELDS.filter((f) => f in body);
        if (fields.length === 0 && body.clearHeaders !== true) throw invalid("Give at least one field.");
        for (const f of fields) {
          const p = problem(f, body[f]);
          if (p != null) throw invalid(p, { field: f });
        }
      },
      handle(call) {
        const s = stateOf(call);
        const body = (call.body ?? {}) as Record<string, unknown>;
        const fields = FIELDS.filter((f) => f in body);
        // The core compares with the stored row (what every core loads), whatever this core's files say.
        const newEndpoint = fields.includes("endpoint") && body.endpoint !== null ? (body.endpoint as string) : null;
        const changes = newEndpoint != null && s.stored.endpoint !== newEndpoint;
        if (changes && s.headers === "local" && !("endpoint" in s.local)) {
          throw new ApiError(409, "observability-headers-local", "This core's configuration files set the OTLP headers: they would be sent to the new endpoint.");
        }
        if (changes && s.headers === "db" && body.clearHeaders !== true) {
          throw new ApiError(409, "observability-headers-bound", "OTLP headers are stored for the current endpoint: they would be sent to the new one.");
        }
        if (body.clearHeaders === true && s.headers === "db") {
          s.headers = null;
          s.headersRow = null;
        }
        for (const f of fields) {
          if (body[f] === null) delete s.stored[f];
          else s.stored[f] = body[f];
        }
        return view(s, call);
      },
    },
    {
      method: "PUT",
      path: "admin/observability/headers",
      permission: "observability:write",
      // The core's method asks for it (after the owner's permission), on every call.
      stepUp: true,
      check(call) {
        const s = stateOf(call);
        headersRoute(s, call);
        const body = (call.body ?? {}) as Record<string, unknown>;
        const extra = Object.keys(body).filter((k) => k !== "headers" && k !== "force");
        if (extra.length > 0) throw invalid(`Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        const p = headersProblem(body.headers);
        if (p != null) throw invalid(p);
        if (body.force !== undefined && typeof body.force !== "boolean") throw invalid("`force` must be `true` or `false`.");
        ownerCheck(call, "write");
      },
      handle(call) {
        const s = stateOf(call);
        if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
        const endpoint = s.stored.endpoint;
        if (typeof endpoint !== "string" || endpoint === "") {
          throw new ApiError(409, "observability-endpoint-unset", "The OTLP headers are bound to the endpoint they are entered for, and none is stored: set the endpoint first, then the headers.");
        }
        if (s.keyRootUnset === true) throw new ApiError(409, "platform-config-key-root-unset", "auth.keyRoot is not set on this core: the headers are sealed under the key root.");
        if (s.headers === "local") {
          throw new ApiError(409, "observability-headers-local", "This core's configuration files set the OTLP headers: they win on this core over a stored value.");
        }
        // The headers row is sealed under the key root: during a declared change, the cores under the other root cannot open it.
        const duringChange = s.keyRootChangeDeclared === true;
        if (duringChange && (call.body as { force?: unknown }).force !== true) {
          throw new ApiError(
            409,
            "platform-config-key-root-change-declared",
            "A change of the key root is declared: the OTLP headers would be sealed under the key root of the core that writes it, and the cores still running under the other root cannot open it until they are switched (they keep applying their earlier value, or send no telemetry header). Write it once the change is finished (`node bin/keys.js change-root status`), or repeat with `force: true` to write it now knowingly (recorded in the trail).",
          );
        }
        const headers = (call.body as { headers: Record<string, string> }).headers;
        // The mock keeps a count and a fingerprint, never a name nor a value.
        s.headers = "db";
        s.headersRow = { count: Object.keys(headers).length, fingerprint: headersFingerprint(headers), endpoint };
        s.headersUnopened = false;
        return {
          ...view(s, call),
          ...(duringChange ? { warnings: ["written during a declared change of the key root (forced): the cores still running under the other root cannot open it until they are switched."] } : {}),
        };
      },
    },
    {
      method: "DELETE",
      path: "admin/observability/headers",
      permission: "observability:write",
      stepUp: true,
      check(call) {
        headersRoute(stateOf(call), call);
        ownerCheck(call, "remove");
      },
      handle(call) {
        const s = stateOf(call);
        if (!call.stepUpFresh) throw STEP_UP_REFUSAL();
        if (s.headers === "db") {
          s.headers = null;
          s.headersRow = null;
        }
        return view(s, call);
      },
    },
    { method: "GET", path: "event-types-status", permission: "observability:read", handle: (call) => ({ eventTypes: stateOf(call).eventTypes }) },
    { method: "GET", path: "audit-status", permission: "observability:read", handle: (call) => ({ audit: stateOf(call).audit }) },
  ],
  seed: () => seedObservability() as unknown as Record<string, unknown>,
});
