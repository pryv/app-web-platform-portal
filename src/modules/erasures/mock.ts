import { ApiError } from "../../contract/errors";
import { defineMock, type MockCall } from "../../contract/mock";
import type { ErasureEntry } from "./api";

/**
 * Mock routes of the erasures module (`npm run dev:mock`, tests): one
 * platform-wide ledger that every core answers, in the server's order
 * (erasure time, then account hash) with its `after` cursor.
 */

interface Seeded extends ErasureEntry {
  /** Mock only: what a lookup matches (the server matches keyed hashes). */
  who: { userId: string; username: string };
}

function entry(i: number): Seeded {
  const username = `gone-${String(i).padStart(2, "0")}`;
  return {
    userIdHash: `${String(i).padStart(4, "0")}${"a".repeat(60)}`,
    usernameHash: `${String(i).padStart(4, "0")}${"b".repeat(60)}`,
    keyId: "k1",
    startedAt: 1_700_000_000_000 + i * 3_600_000 - 1000,
    deletedAt: 1_700_000_000_000 + i * 3_600_000,
    trigger: i % 3 === 0 ? "auto-deletion" : "account",
    coreId: i % 2 === 0 ? "core-a" : "core-b",
    stepsCompleted: ["events", "streams", "accesses"],
    auditMode: i % 4 === 0 ? "keep" : "erase",
    attempts: 1,
    serverVersion: "2.0.0",
    ...(i === 7 ? { restoredAt: 1_700_100_000_000 } : {}),
    who: { userId: `id-${username}`, username },
  };
}

function ledger(call: MockCall): Seeded[] {
  return call.state.ledger as Seeded[];
}

const visible = ({ who: _who, ...rest }: Seeded): ErasureEntry => rest;

export default defineMock({
  seed: () => ({ ledger: Array.from({ length: 60 }, (_, i) => entry(i + 1)) }),
  admin: [
    {
      method: "GET",
      path: "admin/erasures",
      permission: "erasures:read",
      handle: (call) => {
        const since = Number(call.query.get("since") ?? 0);
        const limit = Number(call.query.get("limit") ?? 200);
        const after = call.query.get("after");
        const all = ledger(call).filter((e) => e.deletedAt >= since);
        const start = after == null ? 0 : all.findIndex((e) => `${e.deletedAt}:${e.userIdHash}` === after) + 1;
        if (after != null && start === 0) throw new ApiError(400, "invalid-parameters-format", "`after` must be the `next` value of a previous answer.");
        const page = all.slice(start, start + limit);
        const last = page[page.length - 1];
        return { erasures: page.map(visible), next: start + limit < all.length && last != null ? `${last.deletedAt}:${last.userIdHash}` : null };
      },
    },
    {
      method: "POST",
      path: "admin/erasures/lookup",
      permission: "erasures:read",
      handle: (call) => {
        const { userId, username } = (call.body ?? {}) as { userId?: unknown; username?: unknown };
        if ((typeof userId === "string") === (typeof username === "string")) {
          throw new ApiError(400, "invalid-parameters-format", "Give exactly one of `userId` or `username` (a non-empty string).");
        }
        const found = ledger(call).filter((e) => (typeof userId === "string" ? e.who.userId === userId : e.who.username === String(username).toLowerCase()));
        return { erased: found.length > 0, erasures: found.map(visible), keyId: "k1", otherKeyRecords: 0 };
      },
    },
  ],
});
