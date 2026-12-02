import { ApiError } from "../../contract/errors";
import { defineMock, type MockCall } from "../../contract/mock";
import type { AutoDeletionReset, UserInfo, UserRow } from "./api";

/**
 * Mock routes of the users module (`npm run dev:mock`, tests), with the
 * server's shapes. Each core lists its own accounts. A release sent to a core
 * that does not hold the id, or an auto-deletion reset of an account of
 * another core, answers as the API client reports the server's `307` (it
 * never follows a redirect): status 0, id `redirected`.
 */

interface Account extends UserRow {
  mfa: boolean;
  schedule: "inactivity" | "date" | "none";
  registered: boolean;
}

interface State {
  accounts: Record<string, Account[]>;
  /** `<namespace>:<blinded value>` to the core holding it. */
  extIds: Record<string, string>;
  /** Erasure: a deletion guard's objection, by username. */
  guards?: Record<string, { id: string; guard: string; unavailable?: boolean }>;
  /** Erasure: accounts holding an administrator role. */
  administrators?: string[];
  /** Erasure: `user-account.delete` does not list `adminToken` on the cores. */
  deletionsOff?: boolean;
  /** Erasure: an erasure of these accounts is already running (a dry run says so). */
  inProgress?: string[];
}

function account(username: string, schedule: Account["schedule"] = "none"): Account {
  return { username, id: `id-${username}`, email: `${username}@example.test`, language: "en", mfa: true, schedule, registered: true };
}

function state(call: MockCall): State {
  return call.state as unknown as State;
}

function onCore(call: MockCall, username: string): Account | undefined {
  return state(call).accounts[call.core?.id ?? ""]?.find((a) => a.username === username.toLowerCase());
}

function homeOf(call: MockCall, username: string): string | null {
  for (const [coreId, list] of Object.entries(state(call).accounts)) {
    if (list.some((a) => a.username === username.toLowerCase())) return coreId;
  }
  return null;
}

const unknown = (what: string) => new ApiError(404, "unknown-resource", `Unknown ${what}`);
/** What the API client reports for a `307`. */
const redirected = () => new ApiError(0, "redirected", "the core answered with a redirect");

export default defineMock({
  seed: () =>
    ({
      accounts: {
        "core-a": [
          account("alice", "date"),
          account("bobby", "inactivity"),
          account("owner"),
          ...Array.from({ length: 55 }, (_, i) => account(`member-${String(i + 1).padStart(2, "0")}`)),
        ],
        "core-b": [account("carol", "inactivity"), account("david")],
      },
      extIds: { "school:blind-1": "core-b", "school:blind-2": "core-a" },
    }) satisfies State as unknown as Record<string, unknown>,
  admin: [
    {
      method: "GET",
      path: "admin/users",
      permission: "users:read",
      handle: (call) => {
        const limit = Number(call.query.get("limit") ?? 1000);
        const skip = Number(call.query.get("skip") ?? 0);
        const search = (call.query.get("search") ?? "").toLowerCase();
        const all = (state(call).accounts[call.core?.id ?? ""] ?? [])
          .filter((a) => a.username.startsWith(search))
          .sort((a, b) => (a.username < b.username ? -1 : 1));
        const users: UserRow[] = all
          .slice(skip, skip + limit)
          // A core from 2.0.0-rc.98 adds the account fields the platform shows.
          .map(({ username, id, email, language }) => ({ username, id, email, language, core: call.core?.url ?? null, storageUsed: { dbDocuments: 12, attachedFiles: 0 } }));
        return { users, total: all.length };
      },
    },
    {
      method: "GET",
      path: "user-info/:username",
      permission: "users:read",
      handle: (call) => {
        const a = onCore(call, call.params.username);
        if (a == null) throw unknown("user");
        const userInfo: UserInfo = {
          username: a.username,
          storageUsed: { dbDocuments: 120, attachedFiles: 2048 },
          lastAccess: 1_700_000_000,
          callsTotal: 42,
          callsDetail: { "events:get": 40, "streams:get": 2 },
          callsPerAccess: { "pryv-platform-portal": 30, shared: 12 },
        };
        return { userInfo };
      },
    },
    {
      method: "DELETE",
      path: "users/:username/mfa",
      permission: "users:resetMfa",
      handle: (call) => {
        const a = onCore(call, call.params.username);
        if (a == null) throw unknown("user");
        a.mfa = false;
        return null;
      },
    },
    {
      method: "DELETE",
      path: "users/:username",
      permission: "users:delete",
      handle: (call) => {
        if (call.query.get("onlyReg") !== "true") {
          throw new ApiError(400, "invalid-operation", "Pass ?onlyReg=true to acknowledge the partial-delete semantic.");
        }
        const a = onCore(call, call.params.username);
        if (a == null || !a.registered) throw unknown("user");
        const dryRun = call.query.get("dryRun") === "true";
        if (!dryRun) a.registered = false;
        return { result: { dryRun, deleted: !dryRun } };
      },
    },
    {
      method: "POST",
      path: "admin/users/erase",
      permission: "users:erase",
      // The core's method asks for it on every call, dry runs included.
      stepUp: true,
      check: (call) => {
        const body = (call.body ?? {}) as Record<string, unknown>;
        const extra = Object.keys(body).filter((k) => !["username", "userId", "dryRun"].includes(k));
        if (extra.length > 0) throw new ApiError(400, "invalid-parameters-format", `Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
        if (typeof body.username !== "string" || body.username === "" || body.username.length > 100) {
          throw new ApiError(400, "invalid-parameters-format", "`username` must be the name of the account to erase.");
        }
        if (body.userId != null && (typeof body.userId !== "string" || body.userId === "" || body.userId.length > 128)) {
          throw new ApiError(400, "invalid-parameters-format", "`userId`, when given, must be the id of the account to erase (as a dry run answers it).");
        }
        if (body.dryRun != null && typeof body.dryRun !== "boolean") throw new ApiError(400, "invalid-parameters-format", "`dryRun` must be true or false.", { dryRun: body.dryRun });
        if (state(call).deletionsOff === true) {
          throw new ApiError(403, "forbidden", "Account deletion by an administrator is switched off on this core: `user-account.delete` does not list adminToken.", { setting: "user-account.delete" });
        }
      },
      handle: (call) => {
        const s = state(call);
        const body = call.body as { username: string; userId?: string; dryRun?: boolean };
        const home = homeOf(call, body.username);
        if (home != null && home !== call.core?.id) {
          throw new ApiError(400, "invalid-operation", "This account's home core answers this request: send it there.", { homeCoreUrl: call.cores.find((c) => c.id === home)?.url });
        }
        const a = onCore(call, body.username);
        if (a == null) throw unknown("user");
        if (body.userId != null && body.userId !== a.id) {
          throw new ApiError(400, "invalid-operation", "The name now resolves to another account than the one given by `userId`: look the account up again.", { id: "account-changed" });
        }
        const roleGrants = (s.administrators ?? []).includes(a.username) ? [{ role: "support", scope: "platform" }] : [];
        if (roleGrants.length > 0 && !call.permissions.includes("roles:grant")) {
          throw new ApiError(400, "invalid-operation", "This account holds an administrator role: only an administrator who can revoke roles (a platform owner) erases it; revoke its roles first.", { id: "administrator-account" });
        }
        if (body.dryRun === true && (s.inProgress ?? []).includes(a.username)) {
          throw new ApiError(400, "invalid-operation", "An erasure of this account is already in progress.", { userId: a.id });
        }
        const objection = s.guards?.[a.username];
        if (objection != null) {
          // The core's shapes: an objection names its guard; a guard that could not decide has no id.
          const data = objection.unavailable === true ? { guard: objection.guard, unavailable: true } : { id: objection.id, guard: objection.guard };
          const message = objection.unavailable === true
            ? `the deletion check "${objection.guard}" could not be done (see the server log)`
            : "This account holds the last owner role of the platform: grant the owner role to another account first.";
          throw new ApiError(400, "invalid-operation", message, data);
        }
        const erasure = { userId: a.id, username: a.username, dryRun: body.dryRun === true, roleGrants };
        if (body.dryRun === true) return { erasure };
        s.accounts[call.core?.id ?? ""] = (s.accounts[call.core?.id ?? ""] ?? []).filter((x) => x !== a);
        return { erasure, userDeletion: { username: a.username } };
      },
    },
    {
      method: "POST",
      path: "admin/ext-id/release",
      permission: "extId:release",
      handle: (call) => {
        const { namespace, blindedValue, reason } = (call.body ?? {}) as Record<string, unknown>;
        if (typeof namespace !== "string" || typeof blindedValue !== "string" || typeof reason !== "string" || reason === "") {
          throw new ApiError(400, "invalid-parameters-format", "namespace, blindedValue and reason are required");
        }
        const key = `${namespace}:${blindedValue}`;
        const holder = state(call).extIds[key];
        if (holder == null) throw new ApiError(404, "unknown-resource", "Unknown external id", { id: "unknown-external-id" });
        if (holder !== call.core?.id) throw redirected();
        delete state(call).extIds[key];
        return { released: true, notified: "audit-only" };
      },
    },
    {
      method: "POST",
      path: "admin/auto-deletion/clear",
      permission: "autoDeletion:clear",
      handle: (call) => {
        const { username, reason, removeSetting } = (call.body ?? {}) as { username?: string; reason?: string; removeSetting?: boolean };
        if (typeof username !== "string" || typeof reason !== "string" || reason === "") {
          throw new ApiError(400, "invalid-parameters-format", "username and reason are required");
        }
        const a = onCore(call, username);
        if (a == null) {
          if (homeOf(call, username) != null) throw redirected();
          throw unknown("user");
        }
        if (a.schedule === "date" && removeSetting !== true) {
          throw new ApiError(400, "invalid-operation", "This account is set to be deleted on a date the holder chose.", { reason: "date-schedule" });
        }
        const was = { source: "user" as const, mode: a.schedule === "none" ? "never" : a.schedule, action: "delete", deleteAt: 1_800_000_000, remindersSent: 1 };
        const result: AutoDeletionReset =
          a.schedule === "none"
            ? { cleared: false, removedSetting: false, transferCancelled: false, was, autoDeletion: { ...was }, notified: "none" }
            : {
                cleared: true,
                removedSetting: removeSetting === true,
                transferCancelled: false,
                was,
                autoDeletion: { source: removeSetting === true ? "operator" : "user", mode: "inactivity", action: "delete", deleteAt: 1_900_000_000 },
                notified: "audit-only",
              };
        if (removeSetting === true) a.schedule = "inactivity";
        return result;
      },
    },
  ],
});
