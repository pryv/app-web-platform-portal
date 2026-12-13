import { ApiError } from "../../contract";
import { parseDryRun, writeFailure, type ConfigEntry, type DryRun, type WriteFailure } from "./api";

/**
 * The rows of one core in the platform store (`GET|PUT|DELETE
 * /system/admin/core-config/<coreId>[/<key>]`, `POST .../seed`): the keys
 * each core decides for itself (placement, processes, limits, network) and
 * the platform keys marked `perCore` (the mail sender). A core answers for
 * its own rows only (another `coreId`: 409 `core-config-wrong-core`), so the
 * page calls each core at its own address.
 */

/** One key of a core's list. */
export interface CoreConfigEntry extends Omit<ConfigEntry, "source"> {
  /** `core`: a key of the cores only; `platform`: a platform key that also takes a row of a core (`perCore`). */
  family: "core" | "platform";
  /** Where the value this core reads comes from: its own row, the platform row (a `perCore` key), or its files. */
  source: "core-db" | "platform-db" | "local";
  /** The platform row this core applies (a `perCore` key): what it reads once its own row is removed. */
  platformRow?: { value: unknown };
  /** A write needs `config:security` from a role granted at scope platform (`core.hosting`), and a recent second factor. */
  platformScope?: boolean;
}

export interface CoreConfigList {
  coreId: string;
  rev: number;
  entries: CoreConfigEntry[];
  /** This core's workers started before the last change of a value they read at start. */
  restartPending: boolean;
  /** This core's service must restart on its host to apply a value its main process reads. */
  hostRestartPending: boolean;
}

export function parseCoreList(body: unknown): CoreConfigList {
  const b = (body ?? {}) as Record<string, unknown>;
  return {
    coreId: typeof b.coreId === "string" ? b.coreId : "",
    rev: typeof b.rev === "number" ? b.rev : 0,
    entries: Array.isArray(b.entries) ? (b.entries as CoreConfigEntry[]).filter((e) => typeof e?.key === "string") : [],
    restartPending: b.restartPending === true,
    hostRestartPending: b.hostRestartPending === true,
  };
}

export const coreListPath = (coreId: string) => `admin/core-config/${encodeURIComponent(coreId)}`;
export const coreKeyPath = (coreId: string, key: string) => `${coreListPath(coreId)}/${encodeURIComponent(key)}`;

type Admin = (path: string, init?: RequestInit) => Promise<unknown>;

/** The checks of a row's write on its core, without the write (`validateOnly` in the body): what the core says of it, or its refusal. */
export async function validateCoreWrite(admin: Admin, coreId: string, key: string, value: unknown, ifRev: number): Promise<{ ok: DryRun } | { failure: WriteFailure }> {
  try {
    const body = await admin(coreKeyPath(coreId, key), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value, ifRev, validateOnly: true }),
    });
    return { ok: parseDryRun(body) };
  } catch (err) {
    return { failure: writeFailure(err) };
  }
}

/** Write a row on its core (`ifRev`: the revision read); answers the revision after the write. */
export async function writeCoreRow(admin: Admin, coreId: string, key: string, value: unknown, ifRev: number): Promise<number | null> {
  const body = (await admin(coreKeyPath(coreId, key), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ value, ifRev }),
  })) as { rev?: unknown } | null;
  return typeof body?.rev === "number" ? body.rev : null;
}

/** Remove a row of a core (`ifRev`: the revision read). */
export async function removeCoreRow(admin: Admin, coreId: string, key: string, ifRev: number): Promise<unknown> {
  return admin(`${coreKeyPath(coreId, key)}?ifRev=${ifRev}`, { method: "DELETE" });
}

/**
 * What a core reads once its row is removed: the platform row it applies
 * (a `perCore` key), else its files' value when they hold another one
 * (`localOverride`), else `same` (its files hold the same value, or none and
 * the release's default applies). A row that does not apply changes nothing.
 */
export function valueAfterCoreRemoval(e: CoreConfigEntry): { value: unknown; from: "platform" | "files" } | "same" {
  if (e.source !== "core-db") return "same";
  if (e.platformRow != null) return { value: e.platformRow.value, from: "platform" };
  if (e.localOverride != null) return { value: e.localOverride.value, from: "files" };
  return "same";
}

/** What the page knows of a core to tell whether a row there can be written. */
export interface CoreWriteContext {
  /** The administrator's permissions on that core (null: not known, the core decides). */
  permissions: string[] | null;
  /**
   * The operator refuses the per-core rows on that core (lockdown `coreConfig`, or `coreConfig:write` refused), as
   * the page knows it beside the list's `locked`. Each core's own lockdown only: a lockdown of the current core never
   * locks another core's rows.
   */
  lockedThere: boolean;
}

/** Why a row of `e` cannot be written on its core (a message key of `config:perCore.blocked.*` and its permission), or null. */
export function coreBlocked(e: CoreConfigEntry, c: CoreWriteContext): { reason: string; permission?: string } | null {
  if (e.locked || c.lockedThere) return { reason: "locked" };
  if (e.pinnedLocal === true) return { reason: "pinned" };
  const p = c.permissions;
  if (p == null) return null;
  if (!p.includes("coreConfig:write")) return { reason: "permission", permission: "coreConfig:write" };
  if (e.platformScope === true && !p.includes("config:security")) return { reason: "platformScope", permission: "config:security" };
  if (e.ownerOnly === true && !p.includes("coreConfig:security")) return { reason: "permission", permission: "coreConfig:security" };
  if (e.capability !== "config" && e.capability !== "coreConfig" && !p.includes(`${e.capability}:write`)) return { reason: "permission", permission: `${e.capability}:write` };
  return null;
}

/** `adminSession.permissions` of `GET admin/session` on a core: the permissions held there, or null. */
export function sessionPermissions(body: unknown): string[] | null {
  const p = (body as { adminSession?: { permissions?: unknown } } | null)?.adminSession?.permissions;
  return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : null;
}

/** A refusal of the core's list read, as the fan-out reports it: the core that answered at that address, when it is another one. */
export function wrongCoreOf(err: unknown): string | null {
  return err instanceof ApiError && err.status === 409 && err.id === "core-config-wrong-core"
    ? String((err.data as { coreId?: unknown } | null)?.coreId ?? "")
    : null;
}
