import { ApiError, type ModuleApi } from "../../contract";

/**
 * The invitation-token routes of a core (`/system/admin/invitations`). A
 * token is a platform-wide row; the list and the deletion know it by its id
 * (the SHA-256 of the token, or a keyed hash for a still usable token seeded
 * from the configuration), never by the token, which the core answers once,
 * at creation.
 */

/** `createdBy` of the rows seeded from `invitationTokens` of the configuration. */
export const CONFIG_SEED = "config-seed";
/** `consumedBy` of a token whose account was deleted. */
export const CONSUMER_DELETED = "(deleted)";

export interface InvitationRow {
  /**
   * The id the list and the deletion use (64 hex characters), or null: a still
   * usable token seeded from the configuration on a core without a key to list
   * it under (the core does not delete it from an administrator session).
   */
  id: string | null;
  /** Unique in one answer, for the page. */
  key: string;
  createdAt: number | null;
  createdBy: string | null;
  description: string;
  /** The token registered an account (the core's flag; rows of earlier versions may lack a time). */
  consumed: boolean;
  consumedAt: number | null;
  /**
   * The account that registered with the token; `undefined` when the core
   * does not answer it (only to a reader holding `invitations:read` at scope
   * platform), null when it does not know it.
   */
  consumedBy: string | null | undefined;
}

export interface NewInvitation {
  /** The token itself: shown this once. */
  token: string;
  id: string;
  createdAt: number | null;
  description: string;
}

export const MAX_COUNT = 100;
export const MAX_DESCRIPTION = 500;
const ID_RE = /^[0-9a-f]{64}$/;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);

export function parseList(body: unknown): InvitationRow[] {
  const raw = (body as { invitations?: unknown } | null)?.invitations;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown> | null, i: number) => {
    if (r == null || typeof r !== "object") return [];
    // A null id is a row the core lists without a deletable id; any other shape is not a row.
    let id: string | null;
    if (r.id === null) id = null;
    else if (typeof r.id === "string" && ID_RE.test(r.id)) id = r.id;
    else return [];
    const consumedAt = num(r.consumedAt);
    const consumedBy = "consumedBy" in r ? str(r.consumedBy) : undefined;
    const consumed = typeof r.consumed === "boolean" ? r.consumed : consumedAt != null || consumedBy != null;
    return [
      {
        id,
        key: id ?? `unlisted-${i}`,
        createdAt: num(r.createdAt),
        createdBy: str(r.createdBy),
        description: str(r.description) ?? "",
        consumed,
        consumedAt,
        consumedBy,
      },
    ];
  });
}

/** The tokens of a creation answer, and how many entries it held (some may be unreadable). */
export function parseCreated(body: unknown): { tokens: NewInvitation[]; answered: number } {
  const raw = (body as { invitations?: unknown } | null)?.invitations;
  if (!Array.isArray(raw)) return { tokens: [], answered: 0 };
  const tokens = raw.flatMap((r: Record<string, unknown> | null) => {
    const token = str(r?.token);
    const id = str(r?.id);
    if (token == null || token === "" || id == null) return [];
    return [{ token, id, createdAt: num(r?.createdAt), description: str(r?.description) ?? "" }];
  });
  return { tokens, answered: raw.length };
}

export async function listInvitations(api: ModuleApi): Promise<InvitationRow[]> {
  return parseList(await api.admin<unknown>("admin/invitations"));
}

/** A creation: the tokens read, with the count asked (the page warns when fewer were read). */
export interface Creation {
  tokens: NewInvitation[];
  asked: number;
  answered: number;
}

export async function createInvitations(api: ModuleApi, count: number, description: string): Promise<Creation> {
  const body: Record<string, unknown> = { count };
  if (description !== "") body.description = description;
  const created = parseCreated(
    await api.admin<unknown>("admin/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
  return { ...created, asked: count };
}

export async function deleteInvitation(api: ModuleApi, id: string): Promise<void> {
  if (!ID_RE.test(id)) throw new ApiError(0, "invalid-id", "not an invitation id");
  await api.admin(`admin/invitations/${id}`, { method: "DELETE" });
}
/** Why a count or a description cannot be sent, as an i18n key, or null. */
export function formProblem(count: string, description: string): string | null {
  const n = Number(count);
  if (!/^\d+$/.test(count.trim()) || !Number.isInteger(n) || n < 1 || n > MAX_COUNT) return "form.countInvalid";
  if (description.length > MAX_DESCRIPTION) return "form.descriptionTooLong";
  return null;
}

/** The first characters of an id, enough to tell the rows apart on a page. */
export const shortId = (id: string) => id.slice(0, 12);
