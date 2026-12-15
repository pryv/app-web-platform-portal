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
  /** This core's boot cache (null: a core of an earlier release does not say). */
  bootCache: BootCache | null;
}

/**
 * The boot cache of a core (`bootCache` of its list): the file the core
 * writes after each load of the platform store and reads at its next start,
 * before the store answers (the keys marked `early` come from it). What the
 * file is now, and what the process that answered did with it at its start.
 * No value.
 */
export interface BootCache {
  /** The core has a boot cache (`platform.configStore.cacheFile` not `false`). */
  enabled: boolean;
  /** The file is there and passes its checks. */
  present: boolean;
  /** The revision of the platform store the file holds, and when it was written (null: no usable file). */
  rev: number | null;
  writtenAt: number | null;
  /** Why the file there is not usable (another core's, edited, wrong owner or mode...), or null. */
  problem: string | null;
  /** The process that answered started on the file's values (until the store answered). */
  usedAtBoot: boolean;
  /** The revision of the file it started on (null: none read). */
  bootRev: number | null;
  /** Entries it left out at its start (`<family>:<key>`): refused when read, or dropped by the boot checks. */
  dropped: string[];
}

const numberOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** `bootCache` of a core's list, or null when absent or not an object. */
export function parseBootCache(raw: unknown): BootCache | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  return {
    enabled: b.enabled === true,
    present: b.present === true,
    rev: numberOrNull(b.rev),
    writtenAt: numberOrNull(b.writtenAt),
    problem: typeof b.problem === "string" && b.problem !== "" ? b.problem : null,
    usedAtBoot: b.usedAtBoot === true,
    bootRev: numberOrNull(b.bootRev),
    dropped: Array.isArray(b.dropped) ? b.dropped.filter((d): d is string => typeof d === "string") : [],
  };
}

export function parseCoreList(body: unknown): CoreConfigList {
  const b = (body ?? {}) as Record<string, unknown>;
  return {
    coreId: typeof b.coreId === "string" ? b.coreId : "",
    rev: typeof b.rev === "number" ? b.rev : 0,
    entries: Array.isArray(b.entries) ? (b.entries as CoreConfigEntry[]).filter((e) => typeof e?.key === "string") : [],
    restartPending: b.restartPending === true,
    hostRestartPending: b.hostRestartPending === true,
    bootCache: parseBootCache(b.bootCache),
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

/**
 * Remove a row of a core (`ifRev`: the revision read). `force`: the removal of
 * a key the boot checks require, confirmed after the core's 409
 * `core-config-boot-required`.
 */
export async function removeCoreRow(admin: Admin, coreId: string, key: string, ifRev: number, force = false): Promise<unknown> {
  return admin(`${coreKeyPath(coreId, key)}?ifRev=${ifRev}${force ? "&force=true" : ""}`, { method: "DELETE" });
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
