import { ApiError } from "../../contract/errors";
import { defineMock, type MockCall } from "../../contract/mock";
import type { TrailEvent } from "./api";

/**
 * Mock route of the audit module (`npm run dev:mock`, tests): each core's own
 * trail, read as the server reads it (most recent first, filters applied
 * before the page is cut, a filtered scan bounded: here 40 records instead of
 * the server's 20000, so that a stopped scan can be seen).
 */

const SCAN_MAX = 40;
const METHODS = ["system.roles.set", "system.getUserInfo", "system.users.delete", "system.deactivateMfa"];

/** The mock's keyed hash of an account name. */
const nameHash = (name: string) => `hash-${name.toLowerCase()}`;

function trail(coreId: string, count: number): TrailEvent[] {
  return Array.from({ length: count }, (_, i) => {
    const name = i % 30 === 5 ? "dave" : "bob";
    return {
      id: `${coreId}-${i}`,
      time: 1_700_000_000 - i * 60,
      streamIds: ["access-admin-session", `action-${METHODS[i % METHODS.length]}`],
      content: {
        action: METHODS[i % METHODS.length],
        source: { name: "http", ip: "192.0.2.1" },
        ...(i % 7 === 3 ? { id: "forbidden" } : {}),
        record: {
          subject: i % 11 === 0 ? { via: "admin-key" } : { kind: "session", userId: "id-owner", role: "owner", scope: "platform", sessionId: "0123456789abcdef" },
          target: { userId: `id-${name}`, usernameHash: nameHash(name), hashKeyId: "k1" },
        },
      },
    };
  });
}

function number(call: MockCall, key: string): number | null {
  const v = call.query.get(key);
  return v == null ? null : Number(v);
}

export default defineMock({
  seed: () => ({ trails: { "core-a": trail("core-a", 130), "core-b": trail("core-b", 3) } }),
  admin: [
    {
      method: "GET",
      path: "admin/audit",
      permission: "audit:read",
      handle: (call) => {
        const all = ((call.state.trails as Record<string, TrailEvent[]>)[call.core?.id ?? ""] ?? []).slice().sort((a, b) => b.time - a.time);
        const limit = number(call, "limit") ?? 100;
        const skip = number(call, "skip") ?? 0;
        if (skip > 10000) throw new ApiError(400, "invalid-parameters-format", "`skip` must be a whole number from 0 to 10000.");
        const fromTime = number(call, "fromTime");
        const toTime = number(call, "toTime");
        const methodId = call.query.get("methodId");
        const subject = call.query.get("subject");
        const target = call.query.get("target");
        const name = call.query.get("targetUsername");
        const inRange = all.filter((e) => (fromTime == null || e.time >= fromTime) && (toTime == null || e.time <= toTime) && (methodId == null || e.content?.action === methodId));
        const matches = (e: TrailEvent) => {
          const r = e.content?.record;
          const t = (r?.target ?? {}) as Record<string, unknown>;
          return (
            (subject == null || r?.subject?.userId === subject || r?.subject?.via === subject) &&
            (target == null || Object.values(t).includes(target)) &&
            (name == null || t.usernameHash === nameHash(name))
          );
        };
        if (subject == null && target == null && name == null) {
          return { auditEvents: inRange.slice(skip, skip + limit), limit, skip, hasMore: inRange.length > skip + limit };
        }
        const wanted = skip + limit + 1;
        const scanned = inRange.slice(0, SCAN_MAX);
        const found = scanned.filter(matches);
        const ended = inRange.length <= SCAN_MAX;
        const page = found.slice(skip, skip + limit);
        if (ended || found.length >= wanted) return { auditEvents: page, limit, skip, hasMore: found.length > skip + limit };
        return { auditEvents: page, limit, skip, hasMore: true, scanLimitReached: true, scannedToTime: scanned[scanned.length - 1].time };
      },
    },
  ],
});
