import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the invitation tokens (`npm run dev:mock`, tests), with the
 * server's shapes. The list answers `{ invitations: [{ id, createdAt,
 * createdBy, description, consumed, consumedAt, consumedBy? }] }`: ids only;
 * a still usable row seeded from the configuration is listed under a keyed id,
 * or with a null id when the core has no key; `consumedBy` only to a reader
 * holding `invitations:read` at scope platform. A creation takes `{ count?,
 * description? }` and answers the new tokens once. A deletion is by the listed
 * id and keeps the last row unless the configuration sets `invitationTokens`
 * to `[]` (registration would fall back to the configuration).
 */

export interface InvitationMockRow {
  token: string;
  /** The token's own id (its SHA-256 on a core). */
  id: string;
  createdAt: number;
  createdBy: string;
  description: string;
  consumedAt: number | null;
  consumedBy: string | null;
}

export interface InvitationsMockState {
  rows: InvitationMockRow[];
  /** `invitationTokens` of the core's configuration: not set, a list of static tokens, or `[]`. */
  configTokens: "unset" | "static" | "closed";
  /** The core has a key to list seeded rows under (`accountErasure.ledger.hmacKey` or `auth.adminAccessKey`). */
  ledgerKey: boolean;
  /** The reader holds `invitations:read` at scope platform (the list then names who used a token). */
  platformWide: boolean;
  counter: number;
}

export const CONFIG_SEED = "config-seed";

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

/** The id a row is listed and deleted by, as the core decides it. */
export function listedId(s: InvitationsMockState, r: InvitationMockRow): string | null {
  if (r.createdBy !== CONFIG_SEED || r.consumedBy != null || r.consumedAt != null) return r.id;
  return s.ledgerKey ? mockId(`invitation-id:${r.id}`) : null;
}

function row(token: string, extra: Partial<InvitationMockRow> = {}): InvitationMockRow {
  return { token, id: mockId(token), createdAt: 1_700_000_000_000, createdBy: "id-owner", description: "", consumedAt: null, consumedBy: null, ...extra };
}

export function seedInvitations(): InvitationsMockState {
  return {
    rows: [
      row("mock-config-token", { createdAt: 1_699_000_000_000, createdBy: CONFIG_SEED, description: "Seeded from invitationTokens config" }),
      row("mock-invite-welcome", { description: "Pilot clinic" }),
      row("mock-invite-used", { description: "Pilot clinic", createdAt: 1_700_000_100_000, consumedAt: 1_700_000_500_000, consumedBy: "alice" }),
    ],
    configTokens: "static",
    ledgerKey: true,
    platformWide: true,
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
      handle: (call) => {
        const s = stateOf(call);
        return {
          invitations: s.rows
            .map((r) => ({
              id: listedId(s, r),
              createdAt: r.createdAt,
              createdBy: r.createdBy,
              description: r.description,
              consumed: r.consumedBy != null || r.consumedAt != null,
              consumedAt: r.consumedAt,
              ...(s.platformWide ? { consumedBy: r.consumedBy } : {}),
            }))
            .sort((a, b) => a.createdAt - b.createdAt || ((a.id ?? "") < (b.id ?? "") ? -1 : 1)),
        };
      },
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
        if (!/^[0-9a-f]{64}$/.test(id)) throw new ApiError(404, "unknown-resource", "Unknown invitation token");
        const target = s.rows.find((r) => listedId(s, r) === id);
        if (target == null) throw new ApiError(404, "unknown-resource", "Unknown invitation token");
        if (s.configTokens !== "closed" && s.rows.length === 1) {
          throw new ApiError(
            409,
            "invitations-last-token",
            "This is the last invitation token: without it registration would fall back to `invitationTokens` of the configuration (open to anyone when it is not set, its static tokens reusable when it lists some). Create another token first, or set `invitationTokens` to [] to close registration.",
            { id },
          );
        }
        s.rows = s.rows.filter((r) => r !== target);
        return { id, deleted: true };
      },
    },
  ],
  seed: () => seedInvitations() as unknown as Record<string, unknown>,
});
