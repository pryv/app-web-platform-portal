import { ApiError, type ModuleApi } from "../../contract";

/**
 * The invitation-token routes of a core (`/system/admin/invitations`). A
 * token is a platform-wide row; the list and the deletion know it by its id
 * (the SHA-256 of the token), never by the token, which the core answers once,
 * at creation.
 */

export interface InvitationRow {
  /** SHA-256 (hex) of the token. */
  id: string;
  createdAt: number | null;
  createdBy: string | null;
  description: string;
  consumedAt: number | null;
  /** The account that registered with the token. */
  consumedBy: string | null;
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
  return raw.flatMap((r: Record<string, unknown> | null) => {
    const id = str(r?.id);
    if (id == null || !ID_RE.test(id)) return [];
    return [
      {
        id,
        createdAt: num(r?.createdAt),
        createdBy: str(r?.createdBy),
        description: str(r?.description) ?? "",
        consumedAt: num(r?.consumedAt),
        consumedBy: str(r?.consumedBy),
      },
    ];
  });
}

export function parseCreated(body: unknown): NewInvitation[] {
  const raw = (body as { invitations?: unknown } | null)?.invitations;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown> | null) => {
    const token = str(r?.token);
    const id = str(r?.id);
    if (token == null || token === "" || id == null) return [];
    return [{ token, id, createdAt: num(r?.createdAt), description: str(r?.description) ?? "" }];
  });
}

export async function listInvitations(api: ModuleApi): Promise<InvitationRow[]> {
  return parseList(await api.admin<unknown>("admin/invitations"));
}

export async function createInvitations(api: ModuleApi, count: number, description: string): Promise<NewInvitation[]> {
  const body: Record<string, unknown> = { count };
  if (description !== "") body.description = description;
  return parseCreated(
    await api.admin<unknown>("admin/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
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
