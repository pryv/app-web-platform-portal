import { ApiError, type ModuleApi } from "../../contract";

/**
 * The observability routes of a core: the telemetry settings stored for the
 * platform (`GET` / `PUT /system/admin/observability`), the OTLP headers
 * (`PUT` / `DELETE /system/admin/observability/headers`) and two read-only
 * status routes of this core (`event-types-status`, `audit-status`). The OTLP
 * headers carry the telemetry backend's credential: written whole, never
 * answered (a count and a fingerprint only, not even their names), and bound to
 * the stored endpoint they are entered for (a core whose endpoint differs does
 * not send them). A core of an earlier release says only whether it sends
 * some (`headersSet`) and takes them from its shell only.
 */

export type Origin = "local" | "db" | "default";
export const FIELDS = ["enabled", "endpoint", "flushIntervalSeconds", "appName", "logLevel"] as const;
export type Field = (typeof FIELDS)[number];
export const LOG_LEVELS = ["error", "warn", "info", "debug"] as const;

export interface ObservabilityView {
  enabled: boolean;
  /** Null when unset; a user part and a query are shown as `***`. */
  endpoint: string | null;
  /** Null: the default (300 s). */
  flushIntervalSeconds: number | null;
  appName: string;
  logLevel: string;
  /** This core sends OTLP headers (from its files or the store). */
  headersSet: boolean;
  /** The stored headers row (null: a core of an earlier release, which does not say). */
  headers: HeadersState | null;
  /** Where each value comes from: this core's files, the platform store, or the default. */
  origins: Record<Field | "headers", Origin>;
  appliesAt: string;
}

/** The stored OTLP headers, as the core answers them: never a name nor a value. */
export interface HeadersState {
  /** A row is stored. */
  set: boolean;
  count: number;
  fingerprint: string | null;
  /** Entered for an endpoint (through the API, or `set-header` with an endpoint stored); false: an unbound row of the shell. */
  bound: boolean;
  /** The endpoint they were entered for is the one this core sends to (null: unbound, or no row). */
  endpointMatches: boolean | null;
  /** This core opens the row (the key root it was sealed under). */
  opensHere: boolean;
  /** Where the headers this core sends come from: its files, the store, or none. */
  origin: Origin;
}

/** What the page says of the OTLP headers: a message key of `observability:headers.*`. */
export type HeadersShown = "notSet" | "local" | "unopened" | "otherEndpoint" | "unbound" | "bound" | "legacySet" | "legacyNotSet";

export function headersShown(v: ObservabilityView): HeadersShown {
  const h = v.headers;
  if (h == null) return v.headersSet ? "legacySet" : "legacyNotSet";
  if (h.origin === "local") return "local";
  if (!h.set) return "notSet";
  if (!h.opensHere) return "unopened";
  if (!h.bound) return "unbound";
  return h.endpointMatches === false ? "otherEndpoint" : "bound";
}

function parseHeaders(raw: unknown): HeadersState | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const h = raw as Record<string, unknown>;
  return {
    set: h.set === true,
    count: num(h.count) ?? 0,
    fingerprint: str(h.fingerprint),
    bound: h.bound === true,
    endpointMatches: typeof h.endpointMatches === "boolean" ? h.endpointMatches : null,
    opensHere: h.opensHere !== false,
    origin: origin(h.origin),
  };
}

export interface EventTypesStatus {
  degraded: boolean;
  everSucceeded: boolean;
  source: string | null;
  version: string | null;
  embeddedVersion: string | null;
  /** Unix ms. */
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
}

export interface AuditStatus {
  active: boolean;
  /** `core`: every process of the core; `process`: the answering process only. */
  scope: string | null;
  /** Unix seconds. */
  since: number | null;
  lostTotal: number;
  /** Unix seconds. */
  lastLossAt: number | null;
}

const ORIGINS: readonly string[] = ["local", "db", "default"];
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const origin = (v: unknown): Origin => (typeof v === "string" && ORIGINS.includes(v) ? (v as Origin) : "default");

export function parseView(body: unknown): ObservabilityView {
  const o = ((body as { observability?: unknown } | null)?.observability ?? {}) as Record<string, unknown>;
  const origins = (o.origins ?? {}) as Record<string, unknown>;
  return {
    enabled: o.enabled === true,
    endpoint: str(o.endpoint),
    flushIntervalSeconds: num(o.flushIntervalSeconds),
    appName: str(o.appName) ?? "",
    logLevel: str(o.logLevel) ?? "",
    headersSet: o.headersSet === true,
    headers: parseHeaders(o.headers),
    origins: {
      enabled: origin(origins.enabled),
      endpoint: origin(origins.endpoint),
      flushIntervalSeconds: origin(origins.flushIntervalSeconds),
      appName: origin(origins.appName),
      logLevel: origin(origins.logLevel),
      headers: origin(origins.headers),
    },
    appliesAt: str(o.appliesAt) ?? "restart",
  };
}

export function parseEventTypes(body: unknown): EventTypesStatus | null {
  const e = (body as { eventTypes?: unknown } | null)?.eventTypes as Record<string, unknown> | undefined;
  if (e == null || typeof e !== "object") return null;
  return {
    degraded: e.degraded === true,
    everSucceeded: e.everSucceeded === true,
    source: str(e.source),
    version: str(e.version),
    embeddedVersion: str(e.embeddedVersion),
    lastSuccessAt: num(e.lastSuccessAt),
    lastAttemptAt: num(e.lastAttemptAt),
    lastError: str(e.lastError),
  };
}

export function parseAudit(body: unknown): AuditStatus | null {
  const a = (body as { audit?: unknown } | null)?.audit as Record<string, unknown> | undefined;
  if (a == null || typeof a !== "object") return null;
  const lost = (a.lost ?? {}) as Record<string, unknown>;
  return { active: a.active === true, scope: str(a.scope), since: num(a.since), lostTotal: num(lost.total) ?? 0, lastLossAt: num(lost.lastAt) };
}

export const getObservability = async (api: ModuleApi) => parseView(await api.admin<unknown>("admin/observability"));
export const getEventTypesStatus = async (api: ModuleApi) => parseEventTypes(await api.admin<unknown>("event-types-status"));
export const getAuditStatus = async (api: ModuleApi) => parseAudit(await api.admin<unknown>("audit-status"));

/** The body of a change: the fields to set (`null` removes the stored value), and `clearHeaders`. */
export type Change = Partial<Record<Field, unknown>> & { clearHeaders?: boolean };

export async function setObservability(api: ModuleApi, change: Change): Promise<ObservabilityView> {
  return parseView(
    await api.admin<unknown>("admin/observability", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }),
  );
}

/**
 * Store the OTLP headers (the whole map, replacing the stored one), bound to the stored endpoint. Sent once, never
 * repeated after a step-up (the values are in the body): the caller asks for the second factor first.
 */
export async function setHeaders(api: ModuleApi, headers: Record<string, string>): Promise<ObservabilityView> {
  return (await setHeadersAnswer(api, headers)).view;
}

/**
 * The same write, with `force` (while a change of the key root is declared: written knowingly, recorded) and the
 * answer's `warnings`. `force` is sent only when true: a core of an earlier release refuses the unknown parameter.
 */
export async function setHeadersAnswer(api: ModuleApi, headers: Record<string, string>, force = false): Promise<{ view: ObservabilityView; warnings: string[] }> {
  const body = await api.admin<unknown>(
    "admin/observability/headers",
    { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ headers, ...(force ? { force: true } : {}) }) },
    { once: true },
  );
  const w = (body as { warnings?: unknown } | null)?.warnings;
  return { view: parseView(body), warnings: Array.isArray(w) ? w.filter((x): x is string => typeof x === "string") : [] };
}

/** Remove the stored OTLP headers. */
export async function clearHeaders(api: ModuleApi): Promise<ObservabilityView> {
  return parseView(await api.admin<unknown>("admin/observability/headers", { method: "DELETE" }));
}

/** A header typed in the dialog. */
export interface HeaderRow {
  name: string;
  value: string;
}

export const MAX_HEADERS = 16;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;

/**
 * The map to send, or why the dialog refuses it (a message key of `observability:headersDialog.invalid.*` and the
 * row it names, never a value). Rows left empty are skipped.
 */
export function headersOf(rows: HeaderRow[]): { headers: Record<string, string> } | { error: string; row?: number } {
  const out: Record<string, string> = {};
  let i = 0;
  for (const r of rows) {
    i += 1;
    const name = r.name.trim();
    if (name === "" && r.value === "") continue;
    if (!HEADER_NAME.test(name)) return { error: "headersDialog.invalid.name", row: i };
    if (Object.keys(out).some((n) => n.toLowerCase() === name.toLowerCase())) return { error: "headersDialog.invalid.twice", row: i };
    // eslint-disable-next-line no-control-regex
    if (r.value === "" || r.value.length > 4096 || /[\u0000-\u0008\u000a-\u001f\u007f]/.test(r.value)) return { error: "headersDialog.invalid.value", row: i };
    out[name] = r.value;
  }
  const count = Object.keys(out).length;
  if (count === 0) return { error: "headersDialog.invalid.none" };
  if (count > MAX_HEADERS) return { error: "headersDialog.invalid.many" };
  return { headers: out };
}

/** The form's text values. */
export interface FormValues {
  enabled: boolean;
  endpoint: string;
  flushIntervalSeconds: string;
  appName: string;
  logLevel: string;
}

export function formOf(view: ObservabilityView): FormValues {
  return {
    enabled: view.enabled,
    endpoint: view.endpoint ?? "",
    flushIntervalSeconds: view.flushIntervalSeconds == null ? "" : String(view.flushIntervalSeconds),
    appName: view.appName,
    logLevel: view.logLevel,
  };
}

/**
 * The fields the form changes, with the value to send, and the first problem
 * the core would refuse (as an i18n key with its field), or null. An emptied
 * endpoint or interval removes the stored value (`null`). The core checks
 * again, with the emitter's own endpoint rule.
 */
export function changeOf(view: ObservabilityView, form: FormValues): { change: Change; problem: { field: Field; key: string } | null } {
  const before = formOf(view);
  const change: Change = {};
  let problem: { field: Field; key: string } | null = null;
  const fail = (field: Field, key: string) => {
    problem ??= { field, key };
  };
  if (form.enabled !== before.enabled) change.enabled = form.enabled;
  const endpoint = form.endpoint.trim();
  if (endpoint !== before.endpoint) {
    if (endpoint === "") change.endpoint = null;
    else {
      change.endpoint = endpoint;
      const p = endpointProblem(endpoint);
      if (p != null) fail("endpoint", p);
    }
  }
  const interval = form.flushIntervalSeconds.trim();
  if (interval !== before.flushIntervalSeconds) {
    if (interval === "") change.flushIntervalSeconds = null;
    else {
      const n = Number(interval);
      change.flushIntervalSeconds = n;
      if (!/^\d+$/.test(interval) || n < 60 || n > 3600) fail("flushIntervalSeconds", "form.intervalInvalid");
    }
  }
  if (form.appName !== before.appName) {
    change.appName = form.appName;
    // eslint-disable-next-line no-control-regex
    if (form.appName.length < 1 || form.appName.length > 128 || /[\u0000-\u001f\u007f]/.test(form.appName)) fail("appName", "form.appNameInvalid");
  }
  if (form.logLevel !== before.logLevel) {
    change.logLevel = form.logLevel;
    if (!(LOG_LEVELS as readonly string[]).includes(form.logLevel)) fail("logLevel", "form.logLevelInvalid");
  }
  return { change, problem };
}

/** The form checks of an endpoint (the core also applies the emitter's cleartext rule). */
export function endpointProblem(value: string): string | null {
  if (value.length > 2048) return "form.endpointInvalid";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "form.endpointInvalid";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "form.endpointInvalid";
  if (url.username !== "" || url.password !== "") return "form.endpointCredentials";
  if (url.search !== "" || url.hash !== "" || value.includes("?") || value.includes("#")) return "form.endpointQuery";
  return null;
}

export type Refusal =
  | { kind: "headers-bound" }
  | { kind: "headers-local" }
  | { kind: "endpoint-unset" }
  | { kind: "key-root-unset" }
  /** A change of the key root is declared (409 `platform-config-key-root-change-declared`): the same write with `force` goes. */
  | { kind: "key-root-change"; message: string }
  | { kind: "owner-only" }
  | { kind: "step-up-cancelled" }
  | { kind: "step-up" }
  | { kind: "locked" }
  | { kind: "not-here" }
  | { kind: "invalid"; message: string }
  /** No answer at all (a network failure): not a refusal. */
  | { kind: "unreachable" }
  /** Not an answer of the core (the portal's own failure). */
  | { kind: "failed"; message: string }
  | { kind: "other"; message: string };

export function refusalOf(err: unknown): Refusal {
  if (!(err instanceof ApiError)) return { kind: "failed", message: err instanceof Error ? err.message : String(err) };
  if (err.status === 0 && err.id === "unreachable") return { kind: "unreachable" };
  if (err.id === "observability-headers-bound") return { kind: "headers-bound" };
  if (err.id === "observability-headers-local") return { kind: "headers-local" };
  if (err.id === "observability-endpoint-unset") return { kind: "endpoint-unset" };
  if (err.id === "platform-config-key-root-unset") return { kind: "key-root-unset" };
  if (err.id === "platform-config-key-root-change-declared") return { kind: "key-root-change", message: err.message };
  if (err.id === "step-up-cancelled") return { kind: "step-up-cancelled" };
  if (err.stepUpRequired) return { kind: "step-up" };
  if (err.status === 403 && (err.data as { permission?: unknown } | null)?.permission === "config:security") return { kind: "owner-only" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.status === 400) return { kind: "invalid", message: err.message };
  return { kind: "other", message: err.message };
}
