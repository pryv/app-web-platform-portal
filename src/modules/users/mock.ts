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
          .map(({ username, id, email, language }) => ({ username, id, email, language, core: call.core?.url ?? null }));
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
      path: "admin/ext-id/release",
      permission: "extId:release",
      handle: (call) => {
        const { namespace, blindedValue, reason } = (call.body ?? {}) as Record<string, unknown>;
        if (typeof namespace !== "string" || typeof blindedValue !== "string" || typeof reason !== "string" || reason === "") {
          throw new ApiError(400, "invalid-parameters-format", "namespace, blindedValue and reason are required");
        }
        const key = `${namespace}:${blindedValue}`;
        const holder = state(call).extIds[key];
        if (holder == null) throw unknown("external id");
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
