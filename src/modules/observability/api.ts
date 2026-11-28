import { ApiError, type ModuleApi } from "../../contract";

/**
 * The observability routes of a core: the telemetry settings stored for the
 * platform (`GET` / `PUT /system/admin/observability`) and two read-only
 * status routes of this core (`event-types-status`, `audit-status`). The OTLP
 * headers carry the telemetry backend's credential: the core never answers
 * them (only whether they are set) and never takes them over the API.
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
  headersSet: boolean;
  /** Where each value comes from: this core's files, the platform store, or the default. */
  origins: Record<Field | "headers", Origin>;
  appliesAt: string;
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
  | { kind: "step-up-cancelled" }
  | { kind: "locked" }
  | { kind: "not-here" }
  | { kind: "invalid"; message: string }
  | { kind: "other"; message: string };

export function refusalOf(err: unknown): Refusal {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  if (err.id === "observability-headers-bound") return { kind: "headers-bound" };
  if (err.id === "observability-headers-local") return { kind: "headers-local" };
  if (err.id === "step-up-cancelled") return { kind: "step-up-cancelled" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.status === 400) return { kind: "invalid", message: err.message };
  return { kind: "other", message: err.message };
}
