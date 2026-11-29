import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the DNS records (`npm run dev:mock`, tests), with the
 * server's shapes and order. The list answers `{ dnsRecords: [{ subdomain,
 * records }] }` sorted by name. A write takes `{ subdomain, records }` (adds or
 * replaces): the body is checked first (400), then the recent second factor
 * (the core's method asks for it), then the reserved names (409
 * `dns-name-reserved`: any ACME challenge record, and a NEW record under a
 * name the platform answers itself), then a new name an account holds (409
 * `item-already-exists`). A deletion is by name: the second factor, then an
 * ACME challenge name is refused, then an unknown name answers 404.
 */

export interface DnsMockState {
  records: Record<string, Record<string, unknown>>;
  /** Names accounts hold. */
  accounts: string[];
  /**
   * Names the platform answers itself besides the core ids (the service
   * names, hosted sites, static entries, the OAuth issuer label).
   */
  platformNames: string[];
}

/** The service names every core answers itself. */
const SERVICE_NAMES = ["reg", "access", "mfa", "lsc"];
const ACME_LABEL = "_acme-challenge";

export function seedDns(): DnsMockState {
  return {
    records: {
      status: { cname: "status.example.net" },
      mail: { a: ["10.0.0.10", "10.0.0.11"] },
    },
    accounts: ["alice", "bob"],
    platformNames: [...SERVICE_NAMES, "admin", "sso"],
  };
}

function stateOf(call: MockCall): DnsMockState {
  const s = call.state as Partial<DnsMockState>;
  if (s.records == null) Object.assign(s, seedDns());
  return s as DnsMockState;
}

const NAME = /^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63})*$/;
const invalid = (message: string) => new ApiError(400, "invalid-parameters-format", message);

/** The core's rule: the FIRST label, whatever its case. */
const isAcme = (subdomain: string) => subdomain.split(".")[0].toLowerCase() === ACME_LABEL;

function acmeRefusal(subdomain: string): ApiError {
  return new ApiError(
    409,
    "dns-name-reserved",
    "ACME challenge records are written by the platform's certificate renewal and are not changed from the administration routes: use `bin/dns-records.js` on a core's shell or the admin-key route `/reg/records`.",
    { subdomain },
  );
}

function routedByPlatform(call: MockCall, s: DnsMockState, name: string): boolean {
  const lower = name.toLowerCase();
  return s.platformNames.includes(lower) || call.cores.some((c) => c.id.toLowerCase() === lower) || call.core?.id.toLowerCase() === lower;
}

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
      check(call) {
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
      },
      handle(call) {
        const s = stateOf(call);
        const { subdomain, records } = call.body as { subdomain: string; records: Record<string, unknown> };
        if (isAcme(subdomain)) throw acmeRefusal(subdomain);
        if (s.records[subdomain] == null) {
          if (routedByPlatform(call, s, subdomain)) {
            throw new ApiError(
              409,
              "dns-name-reserved",
              `The platform answers '${subdomain}' itself (a core, a service, a hosted site, a static entry or the OAuth issuer): a record under it would take that host. If this is intended, write it with \`bin/dns-records.js\` on a core's shell or the admin-key route \`/reg/records\`.`,
              { subdomain },
            );
          }
          if (s.accounts.includes(subdomain)) {
            throw new ApiError(409, "item-already-exists", `An account holds the name '${subdomain}': a record under it would take that account's host.`, { subdomain });
          }
        }
        s.records[subdomain] = records;
        return { dnsRecord: { subdomain, records } };
      },
    },
    {
      method: "DELETE",
      path: "admin/dns/records/:subdomain",
      permission: "dns:write",
      stepUp: true,
      check(call) {
        const { subdomain } = call.params;
        if (subdomain === "" || subdomain.length > 253) throw new ApiError(404, "unknown-resource", "Unknown DNS record");
      },
      handle(call) {
        const s = stateOf(call);
        const { subdomain } = call.params;
        if (isAcme(subdomain)) throw acmeRefusal(subdomain);
        if (s.records[subdomain] == null) throw new ApiError(404, "unknown-resource", `Unknown DNS record "${subdomain}"`);
        delete s.records[subdomain];
        return { subdomain, deleted: true };
      },
    },
  ],
  seed: () => seedDns() as unknown as Record<string, unknown>,
});
