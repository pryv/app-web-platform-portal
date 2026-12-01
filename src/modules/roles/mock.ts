import { ApiError } from "../../contract/errors";
import { defineMock, type MockCall } from "../../contract/mock";
import { serverNames } from "../../contract/names";
import { SCOPE_RE, type Grant, type RoleEntry } from "./api";

/**
 * Mock routes of the roles module (`npm run dev:mock`, tests), with the
 * server's shapes and refusals: role rows are platform-wide, a username is
 * known on its home core only, a grant is written by the account's home core
 * only (404 elsewhere) and never to an account with a delegate (400
 * `account-has-delegate`), the last lasting owner grant cannot go.
 */

interface State {
  rows: Array<{ userId: string; grants: Grant[]; updatedAt: number; sessionsRevokedAt: number | null }>;
  /** Accounts by username: their id, home core, and whether they have a delegate (or a pending delegation request). */
  accounts: Record<string, { userId: string; home: string; delegated?: boolean }>;
  minted: number;
}

const KNOWN_SCOPE_IDS = ["eu-1", "eu-2", "core-a", "core-b", "europe"];

function grant(role: string, scope: string, via = "grant", grantedBy = "id-owner"): Grant {
  return { role, scope, grantedAt: 1_700_000_000_000, grantedBy, via, expiresAt: null };
}

function state(call: MockCall): State {
  return call.state as unknown as State;
}

function view(call: MockCall, row: State["rows"][number]): RoleEntry {
  const s = state(call);
  const name = Object.entries(s.accounts).find(([, a]) => a.userId === row.userId);
  const here = name != null && name[1].home === call.core?.id;
  return {
    userId: row.userId,
    username: here ? name[0] : null,
    grants: row.grants
      .filter((g) => g.expiresAt == null || g.expiresAt > Date.now())
      .map((g) => ({ ...g, scopeState: g.scope === "platform" || KNOWN_SCOPE_IDS.includes(g.scope.split(":")[1]) ? "ok" : "orphan" })),
    updatedAt: row.updatedAt,
    sessionsRevokedAt: row.sessionsRevokedAt,
  };
}

function lastingOwners(s: State): number {
  return s.rows.flatMap((r) => r.grants).filter((g) => g.role === "owner" && g.scope === "platform" && g.expiresAt == null).length;
}

const lastOwner = () =>
  new ApiError(400, "invalid-operation", "This is the last lasting owner grant of the platform: grant the owner role to another account first.", { id: "last-owner" });

function check(role: unknown, scope: unknown): void {
  if (typeof role !== "string" || !serverNames.roles.includes(role)) {
    throw new ApiError(400, "invalid-parameters-format", "`role` must be one of: " + serverNames.roles.join(", ") + ".", { role });
  }
  if (typeof scope !== "string" || !SCOPE_RE.test(scope)) throw new ApiError(400, "invalid-parameters-format", "`scope` is not a scope.", { scope });
}

export default defineMock({
  seed: () =>
    ({
      rows: [
        { userId: "id-owner", grants: [grant("owner", "platform", "setup", "setup")], updatedAt: 1_700_000_000_000, sessionsRevokedAt: null },
        { userId: "id-support", grants: [grant("support", "hosting:eu-1"), grant("support", "zone:gone")], updatedAt: 1_700_000_000_000, sessionsRevokedAt: null },
        { userId: "id-carol", grants: [grant("auditor", "core:core-b", "claim-code")], updatedAt: 1_700_000_000_000, sessionsRevokedAt: null },
      ],
      accounts: {
        owner: { userId: "id-owner", home: "core-a" },
        support: { userId: "id-support", home: "core-a" },
        developer: { userId: "id-developer", home: "core-a" },
        carol: { userId: "id-carol", home: "core-b" },
        // The group account `developer` acts for: it has a delegate.
        acme: { userId: "id-acme", home: "core-a", delegated: true },
      },
      minted: 0,
    }) satisfies State as unknown as Record<string, unknown>,
  admin: [
    {
      method: "GET",
      path: "admin/roles",
      permission: "roles:read",
      handle: (call) => ({ roles: state(call).rows.map((r) => view(call, r)) }),
    },
    {
      method: "GET",
      path: "admin/roles/by-username/:username",
      permission: "roles:read",
      handle: (call) => {
        const s = state(call);
        const name = call.params.username.toLowerCase();
        const account = s.accounts[name];
        if (account != null && account.home !== call.core?.id) {
          const home = call.cores.find((c) => c.id === account.home);
          throw new ApiError(400, "invalid-operation", "This account's home core answers this request: send it there.", { homeCoreUrl: home?.url });
        }
        if (account == null) throw new ApiError(404, "unknown-resource", "Unknown user");
        const row = s.rows.find((r) => r.userId === account.userId) ?? { userId: account.userId, grants: [], updatedAt: 0, sessionsRevokedAt: null };
        return { role: view(call, row) };
      },
    },
    {
      method: "GET",
      path: "admin/roles/:userId",
      permission: "roles:read",
      handle: (call) => {
        const row = state(call).rows.find((r) => r.userId === call.params.userId);
        if (row == null) throw new ApiError(404, "unknown-resource", "Unknown role");
        return { role: view(call, row) };
      },
    },
    {
      method: "PUT",
      path: "admin/roles/:userId",
      permission: "roles:grant",
      handle: (call) => {
        const s = state(call);
        const { role, scope, expiresAt } = (call.body ?? {}) as { role?: unknown; scope?: unknown; expiresAt?: number | null };
        check(role, scope);
        // A core grants roles to its own accounts only (another core answers 404, nothing written).
        const account = Object.values(s.accounts).find((a) => a.userId === call.params.userId);
        if (account == null || account.home !== call.core?.id) throw new ApiError(404, "unknown-resource", `Unknown account "${call.params.userId}"`);
        // No administration while delegated: nothing written.
        if (account.delegated === true) {
          throw new ApiError(400, "invalid-operation", "This account has a delegate (or a pending delegation request): it gets no administrator role until it detaches its delegates.", {
            id: "account-has-delegate",
          });
        }
        let row = s.rows.find((r) => r.userId === call.params.userId);
        if (row == null) {
          row = { userId: call.params.userId, grants: [], updatedAt: Date.now(), sessionsRevokedAt: null };
          s.rows.push(row);
        }
        const before = row.grants;
        row.grants = [...before.filter((g) => !(g.role === role && g.scope === scope)), { ...grant(role as string, scope as string), expiresAt: expiresAt ?? null }];
        if (lastingOwners(s) === 0) {
          row.grants = before;
          throw lastOwner();
        }
        row.updatedAt = Date.now();
        return { role: view(call, row) };
      },
    },
    {
      method: "DELETE",
      path: "admin/roles/:userId",
      permission: "roles:grant",
      handle: (call) => {
        const s = state(call);
        const row = s.rows.find((r) => r.userId === call.params.userId);
        const role = call.query.get("role");
        const scope = call.query.get("scope");
        const gone = (g: Grant) => (role == null || g.role === role) && (scope == null || g.scope === scope);
        if (row == null || !row.grants.some(gone)) throw new ApiError(404, "unknown-resource", "Unknown role");
        const before = row.grants;
        row.grants = before.filter((g) => !gone(g));
        if (lastingOwners(s) === 0) {
          row.grants = before;
          throw lastOwner();
        }
        if (row.grants.length === 0) s.rows = s.rows.filter((r) => r !== row);
        return { revoked: true };
      },
    },
    {
      method: "POST",
      path: "admin/claim-codes",
      permission: "claimCodes:mint",
      handle: (call) => {
        const s = state(call);
        const { role = "owner", scope = "platform", ttlMinutes } = (call.body ?? {}) as { role?: unknown; scope?: unknown; ttlMinutes?: unknown };
        check(role, scope);
        if (ttlMinutes != null && (typeof ttlMinutes !== "number" || !Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440)) {
          throw new ApiError(400, "invalid-parameters-format", "`ttlMinutes` must be a whole number of minutes from 1 to 1440.");
        }
        s.minted += 1;
        const minutes = typeof ttlMinutes === "number" ? ttlMinutes : 60;
        return { claimCode: { code: `MOCK-INVITE-${s.minted}`, role, scope, expiresAt: Date.now() + minutes * 60_000 } };
      },
    },
  ],
});
