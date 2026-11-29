import { ApiError } from "../../contract";

/** One key of `GET /system/admin/platform-config`, as the core answers it. */
export interface ConfigEntry {
  key: string;
  /** The store row's value, when the key has a row this core loads. */
  value?: unknown;
  /** What this core reads. */
  effective: unknown;
  source: "platform-db" | "local";
  appliesAt: "live" | "restart";
  sensitive: boolean;
  /** A write needs a recent second factor. */
  stepUp?: boolean;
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
}

export interface ConfigList {
  rev: number;
  entries: ConfigEntry[];
  /** Cores whose processes run an older revision (null: none loaded yet). */
  coresBehind: Array<{ coreId: string; rev: number | null }>;
}

export function parseList(body: unknown): ConfigList {
  const b = (body ?? {}) as Partial<ConfigList>;
  return {
    rev: typeof b.rev === "number" ? b.rev : 0,
    entries: Array.isArray(b.entries) ? b.entries.filter((e) => typeof e?.key === "string") : [],
    coresBehind: Array.isArray(b.coresBehind) ? b.coresBehind : [],
  };
}

export const keyPath = (key: string) => `admin/platform-config/${encodeURIComponent(key)}`;

/** A core that does not take `ifRev` yet refuses it as an unknown parameter. */
export function refusesIfRev(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 400) return false;
  const parameters = (err.data as { parameters?: unknown } | null)?.parameters;
  return Array.isArray(parameters) && parameters.includes("ifRev");
}

export type WriteFailure =
  | { kind: "stale" }
  | { kind: "invalid"; messages: string[] }
  | { kind: "locked" }
  | { kind: "pinned" }
  | { kind: "step-up" }
  | { kind: "not-here" }
  | { kind: "permission"; message: string }
  | { kind: "other"; message: string };

export function writeFailure(err: unknown): WriteFailure {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  if (err.status === 409) return { kind: "stale" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.stepUpRequired || err.id === "step-up-cancelled") return { kind: "step-up" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 403 && err.id === "platform-config-pinned") return { kind: "pinned" };
  if (err.status === 403) return { kind: "permission", message: err.message };
  if (err.status === 400) {
    const errors = (err.data as { errors?: unknown } | null)?.errors;
    const messages = Array.isArray(errors)
      ? errors.map((e) => (typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : JSON.stringify(e)))
      : [];
    return { kind: "invalid", messages: messages.length > 0 ? messages : [err.message] };
  }
  return { kind: "other", message: err.message };
}
