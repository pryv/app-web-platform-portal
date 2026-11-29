import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the observability module (`npm run dev:mock`, tests), with
 * the server's shapes: `GET admin/observability` answers `{ observability: {
 * enabled, endpoint, flushIntervalSeconds, appName, logLevel, headersSet,
 * origins, appliesAt: "restart" } }`; `PUT` takes the fields to change (`null`
 * removes the stored value) and `clearHeaders`, needs a recent second factor,
 * and refuses a new endpoint while stored headers would follow it (409
 * `observability-headers-bound`) or while this core's files set them (409
 * `observability-headers-local`). Plus this core's event-types and audit status.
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
  eventTypes: Record<string, unknown>;
  audit: Record<string, unknown>;
}

export function seedObservability(): ObservabilityMockState {
  return {
    stored: { enabled: true, endpoint: "https://otel.mock.test:4318", appName: "Mock Platform" },
    local: { logLevel: "warn" },
    headers: "db",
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

function view(s: ObservabilityMockState) {
  const r = Object.fromEntries(FIELDS.map((f) => [f, resolve(s, f)])) as Record<Field, { value: unknown; origin: string }>;
  return {
    observability: {
      enabled: r.enabled.value,
      endpoint: shownEndpoint(r.endpoint.value as string),
      flushIntervalSeconds: r.flushIntervalSeconds.value,
      appName: r.appName.value,
      logLevel: r.logLevel.value,
      headersSet: s.headers != null,
      origins: { ...Object.fromEntries(FIELDS.map((f) => [f, r[f].origin])), headers: s.headers ?? "default" },
      appliesAt: "restart",
    },
  };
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
    { method: "GET", path: "admin/observability", permission: "observability:read", handle: (call) => view(stateOf(call)) },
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
        if (body.clearHeaders === true && s.headers === "db") s.headers = null;
        for (const f of fields) {
          if (body[f] === null) delete s.stored[f];
          else s.stored[f] = body[f];
        }
        return view(s);
      },
    },
    { method: "GET", path: "event-types-status", permission: "observability:read", handle: (call) => ({ eventTypes: stateOf(call).eventTypes }) },
    { method: "GET", path: "audit-status", permission: "observability:read", handle: (call) => ({ audit: stateOf(call).audit }) },
  ],
  seed: () => seedObservability() as unknown as Record<string, unknown>,
});
