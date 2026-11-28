import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the DNS records (`npm run dev:mock`, tests), with the
 * server's shapes: the list answers `{ dnsRecords: [{ subdomain, records }] }`
 * sorted by name, a write takes `{ subdomain, records }` (adds or replaces,
 * refuses a new name an account holds with 409 `item-already-exists`), a
 * deletion is by name. Writes need a recent second factor (the core's method
 * asks for it).
 */

export interface DnsMockState {
  records: Record<string, Record<string, unknown>>;
  /** Names accounts hold. */
  accounts: string[];
}

export function seedDns(): DnsMockState {
  return {
    records: {
      "_acme-challenge": { txt: "mock-challenge-token" },
      status: { cname: "status.example.net" },
      mail: { a: ["10.0.0.10", "10.0.0.11"] },
    },
    accounts: ["alice", "bob"],
  };
}

function stateOf(call: MockCall): DnsMockState {
  const s = call.state as Partial<DnsMockState>;
  if (s.records == null) Object.assign(s, seedDns());
  return s as DnsMockState;
}

const NAME = /^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63})*$/;
const invalid = (message: string) => new ApiError(400, "invalid-parameters-format", message);

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/dns/records",
      permission: "dns:read",
      handle: (call) => {
        const s = stateOf(call);
        return { dnsRecords: Object.keys(s.records).sort().map((subdomain) => ({ subdomain, records: s.records[subdomain] })) };
      },
    },
    {
      method: "POST",
      path: "admin/dns/records",
      permission: "dns:write",
      stepUp: true,
      handle(call) {
        const s = stateOf(call);
        const body = (call.body ?? {}) as Record<string, unknown>;
        const extra = Object.keys(body).filter((k) => k !== "subdomain" && k !== "records");
        if (extra.length > 0) throw invalid(`Unknown parameter(s): ${extra.join(", ")}.`);
        const { subdomain, records } = body;
        if (typeof subdomain !== "string" || subdomain === "") throw invalid("Missing or invalid subdomain");
        if (records == null || typeof records !== "object" || Array.isArray(records)) throw invalid("Missing or invalid records");
        if (!NAME.test(subdomain) || subdomain.length > 253) throw invalid("Invalid DNS record: subdomain must be lowercase letters, digits, hyphen or underscore (labels <= 63, total <= 253)");
        const keys = Object.keys(records);
        const unknown = keys.filter((k) => !["a", "aaaa", "cname", "txt"].includes(k));
        if (unknown.length > 0) throw invalid(`Invalid DNS record: unknown record key(s): ${unknown.join(", ")} (allowed: a, aaaa, cname, txt)`);
        if (keys.length === 0) throw invalid("Invalid DNS record: no recognised record data (expected one of: a, aaaa, cname, txt)");
        if (s.records[subdomain] == null && s.accounts.includes(subdomain)) {
          throw new ApiError(409, "item-already-exists", `An account holds the name '${subdomain}': a record under it would take that account's host.`, { subdomain });
        }
        s.records[subdomain] = records as Record<string, unknown>;
        return { dnsRecord: { subdomain, records } };
      },
    },
    {
      method: "DELETE",
      path: "admin/dns/records/:subdomain",
      permission: "dns:write",
      stepUp: true,
      handle(call) {
        const s = stateOf(call);
        const { subdomain } = call.params;
        if (s.records[subdomain] == null) throw new ApiError(404, "unknown-resource", `Unknown DNS record "${subdomain}"`);
        delete s.records[subdomain];
        return { subdomain, deleted: true };
      },
    },
  ],
  seed: () => seedDns() as unknown as Record<string, unknown>,
});
