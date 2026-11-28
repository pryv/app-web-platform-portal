import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the invitation tokens (`npm run dev:mock`, tests), with the
 * server's shapes: the list answers `{ invitations: [{ id, createdAt,
 * createdBy, description, consumedAt, consumedBy }] }` (ids only), a creation
 * takes `{ count?, description? }` and answers the new tokens once, a deletion
 * is by id and keeps the last token while `invitationTokens` is not set in the
 * configuration (registration would open).
 */

export interface InvitationMockRow {
  token: string;
  id: string;
  createdAt: number;
  createdBy: string;
  description: string;
  consumedAt: number | null;
  consumedBy: string | null;
}

export interface InvitationsMockState {
  rows: InvitationMockRow[];
  /** `invitationTokens` is set in the core's configuration. */
  configTokensSet: boolean;
  counter: number;
}

/** A stand-in for the SHA-256 of a token: 64 hex characters, stable per token. */
export function mockId(token: string): string {
  let out = "";
  for (let seed = 0; seed < 8; seed++) {
    let h = 0x811c9dc5 ^ seed;
    for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 0x01000193);
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return out;
}

function row(token: string, extra: Partial<InvitationMockRow> = {}): InvitationMockRow {
  return { token, id: mockId(token), createdAt: 1_700_000_000_000, createdBy: "id-owner", description: "", consumedAt: null, consumedBy: null, ...extra };
}

export function seedInvitations(): InvitationsMockState {
  return {
    rows: [
      row("mock-invite-welcome", { description: "Pilot clinic" }),
      row("mock-invite-used", { description: "Pilot clinic", createdAt: 1_700_000_100_000, consumedAt: 1_700_000_500_000, consumedBy: "alice" }),
    ],
    configTokensSet: false,
    counter: 0,
  };
}

function stateOf(call: MockCall): InvitationsMockState {
  const s = call.state as Partial<InvitationsMockState>;
  if (s.rows == null) Object.assign(s, seedInvitations());
  return s as InvitationsMockState;
}

const invalid = (message: string, data: unknown = null) => new ApiError(400, "invalid-parameters-format", message, data);

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/invitations",
      permission: "invitations:read",
      handle: (call) => ({
        invitations: stateOf(call)
          .rows.map(({ token: _token, ...rest }) => rest)
          .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)),
      }),
    },
    {
      method: "POST",
      path: "admin/invitations",
      permission: "invitations:write",
      handle(call) {
        const s = stateOf(call);
        const body = (call.body ?? {}) as Record<string, unknown>;
        const extra = Object.keys(body).filter((k) => k !== "count" && k !== "description");
        if (extra.length > 0) throw invalid(`Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        const count = body.count ?? 1;
        if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 100) throw invalid("`count` must be a whole number from 1 to 100.", { count });
        const description = body.description ?? "";
        if (typeof description !== "string" || description.length > 500) throw invalid("`description` must be a text of at most 500 characters.");
        const created: InvitationMockRow[] = [];
        for (let i = 0; i < count; i++) {
          s.counter += 1;
          created.push(row(`mock-invite-${s.counter}-${Math.random().toString(36).slice(2, 10)}`, { createdAt: Date.now(), createdBy: `id-${call.username}`, description }));
        }
        s.rows.push(...created);
        return { invitations: created.map(({ token, id, createdAt, createdBy, description: d }) => ({ token, id, createdAt, createdBy, description: d })) };
      },
    },
    {
      method: "DELETE",
      path: "admin/invitations/:id",
      permission: "invitations:write",
      handle(call) {
        const s = stateOf(call);
        const { id } = call.params;
        if (!s.rows.some((r) => r.id === id)) throw new ApiError(404, "unknown-resource", "Unknown invitation token");
        if (!s.configTokensSet && s.rows.length === 1) {
          throw new ApiError(
            409,
            "invitations-last-token",
            "This is the last invitation token: without it registration would be open to anyone (`invitationTokens` is not set in the configuration).",
            { id },
          );
        }
        s.rows = s.rows.filter((r) => r.id !== id);
        return { id, deleted: true };
      },
    },
  ],
  seed: () => seedInvitations() as unknown as Record<string, unknown>,
});
