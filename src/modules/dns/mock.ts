import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the DNS zone (`npm run dev:mock`, tests), with the server's
 * shapes and order. The list answers `{ dnsRecords: [{ subdomain, records }] }`
 * sorted by name, the bare domain's row `@` included. A write takes
 * `{ subdomain, records, acknowledge? }` (adds or replaces): the body is
 * checked first (400), then `dns:zone` for the bare domain and for a static
 * entry of a core's files moved to the store (403 naming it), then the
 * recent second factor, then the reserved names (409 `dns-name-reserved`: any
 * ACME challenge record, and a NEW record under a name the platform answers
 * itself), then the guards of the zone (409 `dns-cores-not-ready`,
 * `dns-caa-blocks-certificates`, `would-lock-out`), then a new name an
 * account holds (409 `item-already-exists`). A deletion is by name: `dns:zone`
 * for `@`, the second factor, then an ACME challenge name is refused, then an
 * unknown name answers 404.
 *
 * Each core keeps the rows it loaded last: the writing core reloads at once,
 * another core at `POST admin/dns/refresh` (unless listed in `lagging`), and
 * `GET admin/dns/zone` answers from those rows with their digest.
 */

type Row = Record<string, unknown>;

export interface DnsMockState {
  records: Record<string, Row>;
  /** Names accounts hold. */
  accounts: string[];
  /**
   * Names the platform answers itself besides the core ids (the service
   * names, hosted sites, the OAuth issuer label).
   */
  platformNames: string[];
  /** The platform's domain, as recorded in the store. */
  domain?: string;
  /** A core's own `dns.domain` when it differs from the recorded one. */
  coreDomains?: Record<string, string>;
  /** Each core's configuration files: the bare domain (`dns.records.root`) and the static entries. */
  files?: Record<string, { root: Row; staticEntries: Record<string, Row> }>;
  /** Cores of an earlier release (no `release` on their core-info row). */
  coresNotReady?: string[];
  /** The platform renews its certificates with Let's Encrypt. */
  letsEncrypt?: boolean;
  /** The rows each core loaded last, by core id (absent: the current rows). */
  loaded?: Record<string, { rows: Record<string, Row>; at: number }>;
  /** Cores whose refresh does not reload (a core that missed it). */
  lagging?: string[];
  /** Cores without a DNS server (the view is computed). */
  noDnsServer?: string[];
  /** Cores whose DNS server did not answer in time. */
  noAnswer?: string[];
}

/** The service names every core answers itself. */
const SERVICE_NAMES = ["reg", "access", "mfa", "lsc"];
/** The OAuth issuer label of the mock platform. */
const ISSUER_LABEL = "sso";
const ACME_LABEL = "_acme-challenge";
const APEX = "@";
const LE_CAA = { flags: 0, tag: "issue", value: "letsencrypt.org" };

export function seedDns(): DnsMockState {
  return {
    records: {
      status: { cname: "status.example.net" },
      mail: { a: ["10.0.0.10", "10.0.0.11"] },
      [APEX]: { caa: [LE_CAA], updatedAt: 1764633600000 },
    },
    accounts: ["alice", "bob"],
    platformNames: [...SERVICE_NAMES, "admin", ISSUER_LABEL],
    domain: "mock.test",
    coreDomains: { "core-b": "mock-old.test" },
    files: {
      "core-a": {
        root: { a: ["192.0.2.1"], mx: [{ priority: 10, exchange: "mail.mock.test" }], txt: ["v=spf1 mx -all"] },
        staticEntries: { www: { cname: "core-a.mock.test" }, status: { cname: "status.example.net" } },
      },
      "core-b": {
        root: { a: ["192.0.2.2"], mx: [{ priority: 10, exchange: "mail.mock.test" }] },
        staticEntries: { status: { cname: "status.other.example.net" } },
      },
    },
    coresNotReady: [],
    letsEncrypt: true,
    lagging: [],
    noDnsServer: [],
    noAnswer: [],
  };
}

function stateOf(call: MockCall): DnsMockState {
  const s = call.state as Partial<DnsMockState>;
  if (s.records == null) Object.assign(s, seedDns());
  return s as DnsMockState;
}

const NAME = /^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63})*$/;
const KEYS = ["a", "aaaa", "cname", "txt", "mx", "caa"];
const APEX_KEYS = ["a", "aaaa", "txt", "mx", "caa", "ns", "soa"];
const invalid = (message: string) => new ApiError(400, "invalid-parameters-format", message);
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObject = (v: unknown): v is Row => v != null && typeof v === "object" && !Array.isArray(v);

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

function zoneRefusal(what: string): ApiError {
  return new ApiError(
    403,
    "forbidden",
    `${what} needs the permission \`dns:zone\` (the owner's, at scope platform): it decides the mail, the certificate authorities or the delegation of every name of the platform.`,
    { permission: "dns:zone" },
  );
}

function routedByPlatform(call: MockCall, s: DnsMockState, name: string): boolean {
  const lower = name.toLowerCase();
  return s.platformNames.includes(lower) || call.cores.some((c) => c.id.toLowerCase() === lower) || call.core?.id.toLowerCase() === lower;
}

const isStaticName = (s: DnsMockState, name: string) => Object.values(s.files ?? {}).some((f) => f.staticEntries[name] != null);

/** JSON with sorted keys, so equal rows give equal text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/** A short digest of the rows (FNV-1a, twice): equal rows, equal digest. */
function digestOf(rows: Record<string, Row>): string {
  const text = canonical(rows);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ text.charCodeAt(i), 0x811c9dc5) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function loadedOf(s: DnsMockState, coreId: string): { rows: Record<string, Row>; at: number } {
  s.loaded ??= {};
  s.loaded[coreId] ??= { rows: copy(s.records), at: Date.now() };
  return s.loaded[coreId];
}

function reload(s: DnsMockState, coreId: string): void {
  s.loaded ??= {};
  s.loaded[coreId] = { rows: copy(s.records), at: Date.now() };
}

const list = (v: unknown): string[] | undefined => (typeof v === "string" ? [v] : Array.isArray(v) ? (v as string[]) : undefined);

/** The zone as core `coreId` serves it, from the rows it loaded. */
function zoneOf(call: MockCall, s: DnsMockState, coreId: string, refreshed: boolean) {
  const loaded = loadedOf(s, coreId);
  const domain = s.coreDomains?.[coreId] ?? s.domain ?? "";
  const store = loaded.rows[APEX] ?? null;
  const files = s.files?.[coreId] ?? { root: {}, staticEntries: {} };
  const apex: Record<string, { value: unknown; source: string | null }> = {};
  for (const type of ["a", "aaaa", "txt"]) {
    if (store?.[type] !== undefined) apex[type] = { value: list(store[type]), source: "store" };
    else if (files.root[type] !== undefined) apex[type] = { value: list(files.root[type]), source: "files" };
    else apex[type] = { value: [], source: null };
  }
  for (const type of ["mx", "caa"]) {
    if (store?.[type] !== undefined) apex[type] = { value: store[type], source: "store" };
    else if (files.root[type] !== undefined) apex[type] = { value: files.root[type], source: "files" };
    else apex[type] = { value: [], source: null };
  }
  const generatedNs = call.cores.map((c) => `${c.id.toLowerCase()}.${domain}`).sort();
  if (store?.ns !== undefined) apex.ns = { value: store.ns, source: "store" };
  else if (files.root.ns !== undefined) apex.ns = { value: files.root.ns, source: "files" };
  else apex.ns = { value: generatedNs, source: "generated" };
  const ns = apex.ns.value as string[];
  const updatedAt = typeof store?.updatedAt === "number" ? store.updatedAt : 0;
  const generatedSoa = { primary: ns[0] ?? "", admin: `hostmaster.${domain}`, serial: updatedAt > 0 ? Math.floor(updatedAt / 1000) : 1, refresh: 3600, retry: 600, expiration: 604800, minimum: 60 };
  if (isObject(store?.soa)) {
    const o = store.soa;
    apex.soa = { value: { ...generatedSoa, ...o, admin: typeof o.admin === "string" ? o.admin.replace("@", ".") : generatedSoa.admin }, source: "store" };
  } else if (files.root.soa !== undefined) apex.soa = { value: files.root.soa, source: "files" };
  else apex.soa = { value: generatedSoa, source: "generated" };
  const staticEntries = Object.keys(files.staticEntries)
    .sort()
    .map((subdomain) => {
      const records = files.staticEntries[subdomain];
      const stored = loaded.rows[subdomain];
      return { subdomain, records, inStore: stored == null ? "absent" : canonical(stored) === canonical(records) ? "same" : "different" };
    });
  const generated = [
    ...call.cores.map((c) => ({ name: c.id, kind: "core" })),
    ...s.platformNames.map((name) => ({ name, kind: SERVICE_NAMES.includes(name) ? "service" : name === ISSUER_LABEL ? "issuer" : "site" })),
  ];
  const dnsServer = !(s.noDnsServer ?? []).includes(coreId) && !(s.noAnswer ?? []).includes(coreId);
  return {
    zone: {
      domain,
      loadedAt: loaded.at,
      digest: digestOf(loaded.rows),
      apex,
      staticEntries,
      generated,
      coresNotReady: [...(s.coresNotReady ?? [])].sort(),
      dnsServer,
      noAnswer: (s.noAnswer ?? []).includes(coreId),
      refreshed,
      recordedDomain: s.domain ?? null,
      domainMismatch: s.domain != null && domain !== s.domain,
    },
  };
}

/** Whether a CAA set stops Let's Encrypt: an `issue` or `issuewild` set that does not name it. */
function caaBlocks(caa: unknown): boolean {
  if (!Array.isArray(caa)) return false;
  for (const tag of ["issue", "issuewild"]) {
    const set = caa.filter((c: Row) => c?.tag === tag).map((c: Row) => String(c.value).split(";")[0].trim().toLowerCase());
    if (set.length > 0 && !set.includes("letsencrypt.org")) return true;
  }
  return false;
}

function checkMx(mx: unknown): void {
  if (!Array.isArray(mx) || mx.length > 16) throw invalid("Invalid DNS record: mx must be an array of at most 16 { priority, exchange }");
  for (const m of mx as Row[]) {
    if (!isObject(m) || !Number.isInteger(m.priority) || (m.priority as number) < 0 || (m.priority as number) > 65535 || typeof m.exchange !== "string") {
      throw invalid("Invalid DNS record: mx: priority must be a whole number from 0 to 65535, exchange a host name");
    }
    if (m.exchange === "." && (mx.length !== 1 || m.priority !== 0)) throw invalid('Invalid DNS record: mx: the null MX (exchange ".") must be the only MX, with priority 0');
  }
}

function checkCaa(caa: unknown): void {
  if (!Array.isArray(caa) || caa.length > 16) throw invalid("Invalid DNS record: caa must be an array of at most 16 { flags, tag, value }");
  for (const c of caa as Row[]) {
    if (!isObject(c) || (c.flags != null && c.flags !== 0 && c.flags !== 128)) throw invalid("Invalid DNS record: caa: flags must be 0 or 128 (issuer critical)");
    if (!["issue", "issuewild", "iodef"].includes(c.tag as string)) throw invalid("Invalid DNS record: caa: tag must be one of issue, issuewild, iodef");
    if (typeof c.value !== "string") throw invalid("Invalid DNS record: caa: value must be at most 255 characters of printable ASCII");
  }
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
        const body = (call.body ?? {}) as Row;
        const extra = Object.keys(body).filter((k) => k !== "subdomain" && k !== "records" && k !== "acknowledge");
        if (extra.length > 0) throw invalid(`Unknown parameter(s): ${extra.join(", ")}.`);
        const { subdomain, records, acknowledge } = body;
        if (typeof subdomain !== "string" || subdomain === "") throw invalid("Missing or invalid subdomain");
        if (!isObject(records)) throw invalid("Missing or invalid records");
        if (acknowledge != null && !(Array.isArray(acknowledge) && acknowledge.every((a) => typeof a === "string"))) {
          throw invalid("`acknowledge` must be a list of acknowledgement names (caa-blocks-certificates, ns-delegates-away).");
        }
        const apex = subdomain === APEX;
        if (!apex && (!NAME.test(subdomain) || subdomain.length > 253)) {
          throw invalid("Invalid DNS record: subdomain must be lowercase letters, digits, hyphen or underscore (labels <= 63, total <= 253)");
        }
        const allowed = apex ? APEX_KEYS : KEYS;
        const keys = Object.keys(records);
        const unknown = keys.filter((k) => !allowed.includes(k));
        if (unknown.length > 0) throw invalid(`Invalid DNS record: unknown record key(s): ${unknown.join(", ")} (allowed: ${allowed.join(", ")})`);
        if (keys.length === 0) throw invalid(`Invalid DNS record: no recognised record data (expected one of: ${allowed.join(", ")})`);
        if (records.cname != null && (records.mx != null || records.caa != null)) {
          throw invalid("Invalid DNS record: a name with a cname holds no other record: mx and caa are refused next to it");
        }
        if (records.mx != null) checkMx(records.mx);
        if (records.caa != null) checkCaa(records.caa);
        if (apex && records.ns != null && (!Array.isArray(records.ns) || records.ns.length === 0 || records.ns.length > 16)) {
          throw invalid("Invalid DNS record: ns must hold 1 to 16 host names");
        }
        const s = stateOf(call);
        if (apex && !call.permissions.includes("dns:zone")) throw zoneRefusal("The bare domain's records");
        if (!apex && s.records[subdomain] == null && isStaticName(s, subdomain) && !call.permissions.includes("dns:zone")) {
          throw zoneRefusal("Moving a static entry of the configuration files to the platform");
        }
      },
      handle(call) {
        const s = stateOf(call);
        const { subdomain, records, acknowledge } = call.body as { subdomain: string; records: Row; acknowledge?: string[] };
        const ack = acknowledge ?? [];
        const apex = subdomain === APEX;
        if (isAcme(subdomain)) throw acmeRefusal(subdomain);
        let adopted = false;
        if (!apex && s.records[subdomain] == null) {
          if (isStaticName(s, subdomain)) adopted = true;
          else if (routedByPlatform(call, s, subdomain)) {
            throw new ApiError(
              409,
              "dns-name-reserved",
              `The platform answers '${subdomain}' itself (a core, a service, a hosted site, a static entry or the OAuth issuer): a record under it would take that host. If this is intended, write it with \`bin/dns-records.js\` on a core's shell or the admin-key route \`/reg/records\`.`,
              { subdomain },
            );
          }
        }
        const notReady = s.coresNotReady ?? [];
        if ((apex || records.mx != null || records.caa != null) && notReady.length > 0) {
          throw new ApiError(
            409,
            "dns-cores-not-ready",
            `These cores run an earlier release, which drops the bare domain's record and any record holding MX or CAA (the name would stop resolving there): ${notReady.join(", ")}. Upgrade them first.`,
            { cores: [...notReady].sort() },
          );
        }
        if (records.caa != null && s.letsEncrypt === true && (apex || adopted || routedByPlatform(call, s, subdomain)) && caaBlocks(records.caa) && !ack.includes("caa-blocks-certificates")) {
          throw new ApiError(
            409,
            "dns-caa-blocks-certificates",
            'This CAA set does not allow letsencrypt.org, with which the platform renews its certificates: they would stop renewing. Add { tag: "issue", value: "letsencrypt.org" }, or repeat with acknowledge: ["caa-blocks-certificates"].',
            { subdomain },
          );
        }
        if (apex && Array.isArray(records.ns) && !ack.includes("ns-delegates-away")) {
          const own = call.cores.map((c) => `${c.id.toLowerCase()}.${s.domain ?? ""}`);
          if (!(records.ns as string[]).some((n) => own.includes(n.toLowerCase().replace(/\.$/, "")))) {
            throw new ApiError(
              409,
              "would-lock-out",
              'None of these NS names resolves, through the platform\'s own records, to a core that runs the DNS server: the zone would be delegated away from the platform. Point a name at a DNS core first (its core name <coreId>.<domain> does), or repeat with acknowledge: ["ns-delegates-away"].',
              { subdomain, ns: records.ns },
            );
          }
        }
        if (!apex && s.records[subdomain] == null && s.accounts.includes(subdomain)) {
          throw new ApiError(409, "item-already-exists", `An account holds the name '${subdomain}': a record under it would take that account's host.`, { subdomain });
        }
        s.records[subdomain] = apex ? { ...records, updatedAt: Date.now() } : records;
        if (call.core != null) reload(s, call.core.id);
        return { dnsRecord: { subdomain, records }, ...(adopted ? { adopted: true } : {}) };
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
        if (subdomain === APEX && !call.permissions.includes("dns:zone")) throw zoneRefusal("The bare domain's records");
      },
      handle(call) {
        const s = stateOf(call);
        const { subdomain } = call.params;
        if (isAcme(subdomain)) throw acmeRefusal(subdomain);
        if (s.records[subdomain] == null) throw new ApiError(404, "unknown-resource", `Unknown DNS record "${subdomain}"`);
        delete s.records[subdomain];
        if (call.core != null) reload(s, call.core.id);
        return { subdomain, deleted: true };
      },
    },
    {
      method: "GET",
      path: "admin/dns/zone",
      permission: "dns:read",
      planned: true,
      handle: (call) => {
        const s = stateOf(call);
        return zoneOf(call, s, call.core?.id ?? "", false);
      },
    },
    {
      method: "POST",
      path: "admin/dns/refresh",
      permission: "dns:read",
      planned: true,
      handle: (call) => {
        const s = stateOf(call);
        const id = call.core?.id ?? "";
        const reloads = !(s.lagging ?? []).includes(id);
        if (reloads) reload(s, id);
        return zoneOf(call, s, id, reloads);
      },
    },
  ],
  seed: () => seedDns() as unknown as Record<string, unknown>,
});
