/**
 * Whether a core accepts new accounts, as `GET /system/admin/cores` says it
 * (a core of an earlier release sends `available` only), and what an
 * administrator holding `cores:write` may do about it
 * (`PUT /system/admin/cores/:coreId/availability`, body `{ available }`).
 */

/**
 * What closing or reopening a core needs: `cores:write` and the lockable
 * `cores:availability` (both at scope platform). The operator may refuse
 * `cores:availability` alone (`admin.lockdown.permissions.refused`, as the
 * `gitops` profile does), leaving the restart of workers available.
 */
export const AVAILABILITY_PERMISSIONS: readonly string[] = ["cores:write", "cores:availability"];

/** What the cores list says of a core's availability and place. */
export interface CoreAvailability {
  available: boolean;
  /** An administrator closed it to new accounts. */
  closed?: boolean;
  /** When and by whom (the answer of a close; the list may not say). */
  closedAt?: number;
  closedBy?: string;
  /** `core.available: false` in the core's own files: it cannot be opened from here. */
  closedInFiles?: boolean;
  /** The core joined the platform (a pre-registered core is opened by its join acknowledgement only). */
  joined?: boolean;
}

/**
 * - `open`: takes new accounts (it may be closed);
 * - `closed`: an administrator closed it (it may be reopened);
 * - `closedInFiles`: its files close it (no switch here);
 * - `joining`: not joined yet (no switch: its join acknowledgement opens it);
 * - `unavailable`: closed for another reason the core does not tell (a row
 *   written by an earlier release of that core): no switch, the core refuses to open it;
 * - `legacy-open` / `legacy-closed`: the answering core does not tell why (an
 *   earlier release): no switch, it has no route to change it.
 */
export type AvailabilityState = "open" | "closed" | "closedInFiles" | "joining" | "unavailable" | "legacy-open" | "legacy-closed";

export function availabilityState(c: CoreAvailability): AvailabilityState {
  if (typeof c.closed !== "boolean") return c.available ? "legacy-open" : "legacy-closed";
  if (c.joined === false) return "joining";
  if (c.closedInFiles === true) return "closedInFiles";
  if (c.closed) return "closed";
  return c.available ? "open" : "unavailable";
}

/** The act the switch offers in a state: close it, open it again, or none (the core would refuse it, or has no route). */
export function availabilityAct(state: AvailabilityState): "close" | "open" | null {
  if (state === "open") return "close";
  if (state === "closed") return "open";
  return null;
}

/** `warnings` of the availability answer (the core says when a closure does not keep new accounts out), its strings only. */
export function warningsOf(body: unknown): string[] {
  const w = (body as { warnings?: unknown } | null)?.warnings;
  return Array.isArray(w) ? w.filter((x): x is string => typeof x === "string") : [];
}

/** The fields of the availability answer (`{ core: { ... } }`) that update a row, fields of another type left out. */
export function availabilityAnswer(body: unknown): CoreAvailability | null {
  const c = (body as { core?: unknown } | null)?.core as Record<string, unknown> | null | undefined;
  if (c == null || typeof c !== "object" || typeof c.available !== "boolean") return null;
  const out: CoreAvailability = { available: c.available };
  if (typeof c.closed === "boolean") out.closed = c.closed;
  if (typeof c.closedAt === "number") out.closedAt = c.closedAt;
  if (typeof c.closedBy === "string") out.closedBy = c.closedBy;
  if (typeof c.closedInFiles === "boolean") out.closedInFiles = c.closedInFiles;
  if (typeof c.joined === "boolean") out.joined = c.joined;
  return out;
}
