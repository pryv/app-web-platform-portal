import type { ModuleApi } from "../../contract";
import { SPACE_STREAM_ID } from "../my-apps/devApi";

/**
 * The team of an application: the members of this (group) account whose
 * membership reaches the app's stream. A membership is an access of the
 * account with `clientData.cmc.role: member` (created when an owner or a
 * delegate approves a member's request); ending it is a `consent/revoke-cmc`
 * event on the membership's scope stream, after which the account's core
 * removes the access and what the group gave the member elsewhere.
 */

/** The event type that ends a membership. */
export const REVOKE_TYPE = "consent/revoke-cmc";

export interface TeamMember {
  accessId: string;
  username: string | null;
  host: string | null;
  displayName: string | null;
  /** The member's level on this app's stream (`read` or `contribute`). */
  level: string;
  /** Every team stream the membership reaches (the app's among them). */
  teams: string[];
  /** Where a revoke of this membership is written; null: not known (no revoke from here). */
  scopeStreamId: string | null;
  /** `owner`, or the delegate's username. */
  approvedBy: { kind: "owner" } | { kind: "delegate"; username: string | null } | null;
  /** Unix seconds. */
  created: number | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

/** The members whose membership holds a permission on `streamId`. */
export function membersOf(accesses: unknown, streamId: string): TeamMember[] {
  if (!Array.isArray(accesses)) return [];
  return accesses.flatMap((a: unknown) => {
    if (!isObject(a) || typeof a.id !== "string") return [];
    const cmc = isObject(a.clientData) && isObject(a.clientData.cmc) ? a.clientData.cmc : null;
    if (cmc?.role !== "member") return [];
    const permissions = Array.isArray(a.permissions) ? a.permissions.filter(isObject) : [];
    const here = permissions.find((p) => p.streamId === streamId);
    if (here == null) return [];
    const cp = isObject(cmc.counterparty) ? cmc.counterparty : {};
    // The core writes `membership.approvedBy` at the approval: null when the
    // owner approved, `{ delegate: { username, hostSlug? }, relId }` when a
    // delegate did. Absent (no `membership` record): not known.
    const membership = isObject(cmc.membership) ? cmc.membership : null;
    let approvedBy: TeamMember["approvedBy"] = null;
    if (membership != null && "approvedBy" in membership) {
      const approved = membership.approvedBy;
      if (approved === null) approvedBy = { kind: "owner" };
      else if (isObject(approved) && isObject(approved.delegate)) approvedBy = { kind: "delegate", username: str(approved.delegate.username) };
    }
    return [
      {
        accessId: a.id,
        username: str(cp.username),
        host: str(cp.host),
        displayName: str(cp.displayName),
        level: str(here.level) ?? "read",
        // Developer-space app streams only (`:_cmc:apps:` also holds other applications' areas of the account).
        // An app stream is a direct child of the space (the stream id ends with the client id); the
        // core's own streams below it (a member's `<app stream>:collectors:<member>`) are not teams.
        teams: permissions
          .map((p) => p.streamId)
          .filter((s): s is string => typeof s === "string" && s.startsWith(`${SPACE_STREAM_ID}:`) && !s.slice(SPACE_STREAM_ID.length + 1).includes(":")),
        scopeStreamId: str(cmc.scopeStreamId),
        approvedBy,
        created: typeof a.created === "number" ? a.created : null,
      },
    ];
  });
}

export async function listMembers(api: ModuleApi, streamId: string): Promise<TeamMember[]> {
  const body = await api.account<{ accesses?: unknown }>("accesses");
  return membersOf(body?.accesses, streamId);
}

/** Whether the app's stream exists in the account (members can be given it only then). */
export async function appStreamExists(api: ModuleApi, streamId: string): Promise<boolean> {
  try {
    const body = await api.account<{ streams?: unknown }>(`streams?parentId=${encodeURIComponent(SPACE_STREAM_ID)}`);
    return Array.isArray(body?.streams) && body.streams.some((s: unknown) => isObject(s) && s.id === streamId);
  } catch (err) {
    // No developer space stream yet: no app stream either.
    if ((err as { id?: unknown } | null)?.id === "unknown-referenced-resource") return false;
    throw err;
  }
}

/** End a membership: the account's core removes the access and what the group gave the member elsewhere. */
export async function endMembership(api: ModuleApi, member: TeamMember): Promise<void> {
  if (member.scopeStreamId == null) throw new Error("no scope stream to write the revoke on");
  await api.account("events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ streamIds: [member.scopeStreamId], type: REVOKE_TYPE, content: { accessId: member.accessId } }),
  });
}

/** `username@host`, or the username. */
export function memberLabel(m: TeamMember, unknown: string): string {
  if (m.username == null) return unknown;
  return m.host != null ? `${m.username}@${m.host}` : m.username;
}
