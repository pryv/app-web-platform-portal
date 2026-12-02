import { ApiError, type CoreRef, type ModuleApi } from "../../contract";

/**
 * The DNS zone of the platform, as the administration routes give it.
 *
 * Runtime records (`/system/admin/dns/records`) are held in the platform
 * store and served by every core's DNS server. A record answers before
 * account names, so the core refuses a new record under a name an account
 * holds (409 `item-already-exists`). It also refuses (409 `dns-name-reserved`)
 * any ACME challenge record (first label `_acme-challenge`: the platform's
 * certificate renewal writes and removes them) and a new record under a name
 * the platform answers itself (a core, a service, a hosted site, the OAuth
 * issuer): those are changed on a core's shell (`bin/dns-records.js`) or with
 * the admin key. A static entry of a core's configuration files may be moved
 * to the store by an administrator holding `dns:zone`.
 *
 * The bare domain is the reserved row `@` (`a`, `aaaa`, `txt`, `mx`, `caa`,
 * `ns`, `soa`), written whole and only with `dns:zone`. Per type, a core serves
 * the row's value when the row carries the type (an empty list is a value:
 * none), else its own files' value, else (NS, SOA) a generated one.
 *
 * `GET /system/admin/dns/zone` tells what a core serves (with the source of
 * each type of the bare domain and a digest of the store rows it loaded);
 * `POST /system/admin/dns/refresh` answers the same after the core reloaded
 * the store rows (at most once per second per core).
 */

export const RECORD_TYPES = ["a", "aaaa", "cname", "txt", "mx", "caa"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
/** The types typed as text (one value per line). */
export type TextType = "a" | "aaaa" | "cname" | "txt";

export interface MxRecord {
  priority: number;
  exchange: string;
}

export const CAA_TAGS = ["issue", "issuewild", "iodef"] as const;
export type CaaTag = (typeof CAA_TAGS)[number];

export interface CaaRecord {
  /** 0, or 128: issuer critical. */
  flags?: number;
  tag: string;
  value: string;
}

export interface Records {
  a?: string | string[];
  aaaa?: string | string[];
  cname?: string | string[];
  txt?: string | string[];
  mx?: MxRecord[];
  caa?: CaaRecord[];
}

export interface DnsRecord {
  subdomain: string;
  records: Records;
}

/** Upper bounds the core applies to the MX, CAA and NS records of one name. */
export const MAX_MX = 16;
export const MAX_CAA = 16;
export const MAX_NS = 16;
const MAX_SOA_NUMBER = 2147483647;

const LABEL = /^[a-z0-9_-]{1,63}$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
/** A CAA issuer parameter: `tag=value` (RFC 8659 section 4.2). */
const CAA_PARAM = /^[A-Za-z0-9]+=[\x21-\x3a\x3c-\x7e]*$/;

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

function mxListOf(v: unknown): MxRecord[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.filter((m): m is MxRecord => isObject(m) && typeof m.priority === "number" && typeof m.exchange === "string");
}

function caaListOf(v: unknown): CaaRecord[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter((c): c is CaaRecord => isObject(c) && typeof c.tag === "string" && typeof c.value === "string")
    .map((c) => ({ flags: typeof c.flags === "number" ? c.flags : 0, tag: c.tag, value: c.value }));
}

function recordsOf(raw: unknown): Records {
  if (!isObject(raw)) return {};
  const out: Records = {};
  for (const type of ["a", "aaaa", "cname", "txt"] as const) {
    const v = raw[type];
    if (typeof v === "string") out[type] = v;
    else if (isStrings(v)) out[type] = v;
  }
  const mx = mxListOf(raw.mx);
  if (mx != null) out.mx = mx;
  const caa = caaListOf(raw.caa);
  if (caa != null) out.caa = caa;
  return out;
}

/** The runtime records of a list answer, the bare domain's row left out (see `apexRowOf`). */
export function parseList(body: unknown): DnsRecord[] {
  const raw = (body as { dnsRecords?: unknown } | null)?.dnsRecords;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown> | null) =>
    typeof r?.subdomain === "string" && r.subdomain !== "" && r.subdomain !== APEX ? [{ subdomain: r.subdomain, records: recordsOf(r.records) }] : [],
  );
}

/** The bare domain's row as stored (without the server's `updatedAt`), or null when the store holds none. */
export function apexRowOf(body: unknown): ApexRow | null {
  const raw = (body as { dnsRecords?: unknown } | null)?.dnsRecords;
  if (!Array.isArray(raw)) return null;
  const row = raw.find((r: Record<string, unknown> | null) => r?.subdomain === APEX) as { records?: unknown } | undefined;
  if (row == null || !isObject(row.records)) return null;
  const out: ApexRow = {};
  for (const key of APEX_TYPES) {
    if (row.records[key] !== undefined) (out as Record<string, unknown>)[key] = row.records[key];
  }
  return out;
}

export const listRecords = async (api: ModuleApi) => parseList(await api.admin<unknown>("admin/dns/records"));

/** The runtime records and the bare domain's row, from one list call. */
export async function readRecords(api: ModuleApi): Promise<{ rows: DnsRecord[]; apex: ApexRow | null }> {
  const body = await api.admin<unknown>("admin/dns/records");
  return { rows: parseList(body), apex: apexRowOf(body) };
}

/** What a write answers besides the record: a moved static entry, warnings to show. */
export interface WriteAnswer {
  adopted?: boolean;
  warnings?: string[];
}

export async function setRecord(api: ModuleApi, record: { subdomain: string; records: Records | ApexRow }, acknowledge: readonly string[] = []): Promise<WriteAnswer> {
  const body = acknowledge.length > 0 ? { ...record, acknowledge } : record;
  const answer = await api.admin<{ adopted?: unknown; warnings?: unknown } | null>("admin/dns/records", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { adopted: answer?.adopted === true, warnings: isStrings(answer?.warnings) ? answer.warnings : [] };
}

/** Deletes by the name as listed: a row an earlier version stored (upper case, trailing dot) is deleted as it is. */
export async function deleteRecord(api: ModuleApi, subdomain: string): Promise<void> {
  await api.admin(`admin/dns/records/${encodeURIComponent(subdomain)}`, { method: "DELETE" });
}

export const valuesOf = (v: string | string[] | undefined): string[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

export const mxText = (m: MxRecord) => `${m.priority} ${m.exchange}`;
export const caaText = (c: CaaRecord) => `${c.flags ?? 0} ${c.tag} "${c.value}"`;

/** The values of one type of a record, as text, one per entry. */
export function describeValues(type: RecordType, records: Records): string[] {
  if (type === "mx") return (records.mx ?? []).map(mxText);
  if (type === "caa") return (records.caa ?? []).map(caaText);
  return valuesOf(records[type]);
}

/** A name the core accepts: lower-case labels of letters, digits, `-` and `_`, dot-separated, at most 253 characters. */
export function isValidName(name: string): boolean {
  return name.length > 0 && name.length <= 253 && name.split(".").every((l) => LABEL.test(l));
}

/** A host name an MX or NS record may name: a valid name, never an address. */
const isHostName = (name: string) => isValidName(name) && !IPV4.test(name);

/** First label of the ACME challenge records. */
export const ACME_LABEL = "_acme-challenge";

/** An ACME challenge record, by the core's rule: its FIRST label (any case) is `_acme-challenge`. */
export function isAcmeName(name: string): boolean {
  return name.split(".")[0].toLowerCase() === ACME_LABEL;
}

/** An IPv6 address, as the URL parser reads one (the core checks with `isIPv6`). */
export function isIPv6(v: string): boolean {
  if (!v.includes(":") || /[[\]/%\s]/.test(v)) return false;
  try {
    return new URL(`http://[${v}]/`).hostname !== "";
  } catch {
    return false;
  }
}

/**
 * The issuer domain of a CAA `issue` / `issuewild` value (lowercased), null
 * for a value that names no CA (`;`, or parameters only), undefined when the
 * value is not of that form (the core's rule).
 */
export function caaIssuer(value: string): string | null | undefined {
  const semi = value.indexOf(";");
  const domainPart = (semi < 0 ? value : value.slice(0, semi)).trim().toLowerCase();
  if (semi >= 0) {
    const params = value
      .slice(semi + 1)
      .split(";")
      .map((p) => p.trim())
      .filter((p) => p !== "");
    if (!params.every((p) => CAA_PARAM.test(p))) return undefined;
  }
  if (domainPart === "") return semi >= 0 ? null : undefined;
  return isValidName(domainPart) && !IPV4.test(domainPart) ? domainPart : undefined;
}

/** A CAA `iodef` value: a `mailto:` or `https:` URL. */
function isIodefUrl(value: string): boolean {
  if (!/^(mailto|https):/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "mailto:" ? url.pathname.includes("@") : url.hostname !== "";
  } catch {
    return false;
  }
}

/** One MX record as typed: its priority and exchange as text. */
export interface MxRow {
  priority: string;
  exchange: string;
}

/** One CAA record as typed: the critical tick (flags 128), the tag, the value. */
export interface CaaRow {
  critical: boolean;
  tag: CaaTag;
  value: string;
}

export const emptyMxRow = (): MxRow => ({ priority: "10", exchange: "" });
export const emptyCaaRow = (): CaaRow => ({ critical: false, tag: "issue", value: "" });
export const mxRowsOf = (mx: MxRecord[] | undefined): MxRow[] => (mx ?? []).map((m) => ({ priority: String(m.priority), exchange: m.exchange }));
export const caaRowsOf = (caa: CaaRecord[] | undefined): CaaRow[] =>
  (caa ?? []).map((c) => ({ critical: c.flags === 128, tag: (CAA_TAGS as readonly string[]).includes(c.tag) ? (c.tag as CaaTag) : "issue", value: c.value }));

/**
 * The MX records the rows describe (rows left blank are ignored), or the
 * first problem (an i18n key): priority 0 to 65535, a host name, or the null
 * MX (exchange `.`, priority 0, alone: "this name receives no mail").
 */
export function mxOf(rows: readonly MxRow[]): { value: MxRecord[]; problem: string | null } {
  const used = rows.filter((r) => r.exchange.trim() !== "");
  if (used.length > MAX_MX) return { value: [], problem: "form.mxTooMany" };
  const value: MxRecord[] = [];
  for (const r of used) {
    const p = r.priority.trim();
    if (!/^\d{1,5}$/.test(p) || Number(p) > 65535) return { value: [], problem: "form.mxPriority" };
    const exchange = r.exchange.trim().toLowerCase();
    if (exchange === ".") {
      if (used.length !== 1 || Number(p) !== 0) return { value: [], problem: "form.mxNull" };
      value.push({ priority: 0, exchange: "." });
      continue;
    }
    const host = exchange.replace(/\.$/, "");
    if (!isHostName(host)) return { value: [], problem: "form.mxExchange" };
    value.push({ priority: Number(p), exchange: host });
  }
  return { value, problem: null };
}

/**
 * The CAA records the rows describe (rows with no value are ignored), or the
 * first problem (an i18n key): at most 255 characters of printable ASCII; for
 * `issue` / `issuewild` an issuer domain with optional `; name=value`
 * parameters, or `;` (no CA may issue); for `iodef` a `mailto:` or `https:` URL.
 */
export function caaOf(rows: readonly CaaRow[]): { value: CaaRecord[]; problem: string | null } {
  const used = rows.filter((r) => r.value.trim() !== "");
  if (used.length > MAX_CAA) return { value: [], problem: "form.caaTooMany" };
  const value: CaaRecord[] = [];
  for (const r of used) {
    const v = r.value.trim();
    if (v.length > 255 || !PRINTABLE_ASCII.test(v)) return { value: [], problem: "form.caaValue" };
    if (r.tag === "iodef") {
      if (!isIodefUrl(v)) return { value: [], problem: "form.caaIodef" };
    } else if (caaIssuer(v) === undefined) return { value: [], problem: "form.caaIssuer" };
    value.push({ flags: r.critical ? 128 : 0, tag: r.tag, value: v });
  }
  return { value, problem: null };
}

/** The form's text: one value per line (or comma-separated) for A, AAAA and TXT; one host name for CNAME; rows for MX and CAA. */
export interface FormValues {
  subdomain: string;
  a: string;
  aaaa: string;
  cname: string;
  txt: string;
  mx?: MxRow[];
  caa?: CaaRow[];
}

export const emptyForm = (): FormValues => ({ subdomain: "", a: "", aaaa: "", cname: "", txt: "", mx: [], caa: [] });

export function formOf(r: DnsRecord): FormValues {
  return {
    subdomain: r.subdomain,
    a: valuesOf(r.records.a).join("\n"),
    aaaa: valuesOf(r.records.aaaa).join("\n"),
    // A list stored by an earlier version is shown, and refused on save (one host name only).
    cname: valuesOf(r.records.cname).join("\n"),
    txt: valuesOf(r.records.txt).join("\n"),
    mx: mxRowsOf(r.records.mx),
    caa: caaRowsOf(r.records.caa),
  };
}

export const lines = (text: string, commas: boolean) =>
  text
    .split(commas ? /[\n,]/ : /\n/)
    .map((s) => s.trim())
    .filter((s) => s !== "");

/** The record the form describes, or the first problem (an i18n key). The core checks again. */
export function recordOf(form: FormValues): { record: DnsRecord | null; problem: string | null } {
  const subdomain = form.subdomain.trim().toLowerCase().replace(/\.$/, "");
  if (!isValidName(subdomain)) return { record: null, problem: "form.nameInvalid" };
  // The core refuses it from an administrator session whatever the values: no call, no step-up.
  if (isAcmeName(subdomain)) return { record: null, problem: "form.nameAcme" };
  const records: Records = {};
  const a = lines(form.a, true);
  const aaaa = lines(form.aaaa, true);
  const txt = lines(form.txt, false);
  const cnames = lines(form.cname, false);
  const cname = (cnames[0] ?? "").toLowerCase().replace(/\.$/, "");
  if (a.some((v) => !IPV4.test(v))) return { record: null, problem: "form.aInvalid" };
  if (aaaa.some((v) => !isIPv6(v))) return { record: null, problem: "form.aaaaInvalid" };
  if (cnames.length > 1) return { record: null, problem: "form.cnameOne" };
  if (cname !== "" && !isValidName(cname)) return { record: null, problem: "form.cnameInvalid" };
  const mx = mxOf(form.mx ?? []);
  if (mx.problem != null) return { record: null, problem: mx.problem };
  const caa = caaOf(form.caa ?? []);
  if (caa.problem != null) return { record: null, problem: caa.problem };
  // A name with a CNAME holds nothing else (RFC 1034 section 3.6.2): the core refuses MX or CAA next to it.
  if (cname !== "" && (mx.value.length > 0 || caa.value.length > 0)) return { record: null, problem: "form.cnameAlone" };
  if (a.length > 0) records.a = a.length === 1 ? a[0] : a;
  if (aaaa.length > 0) records.aaaa = aaaa.length === 1 ? aaaa[0] : aaaa;
  if (cname !== "") records.cname = cname;
  if (txt.length > 0) records.txt = txt.length === 1 ? txt[0] : txt;
  if (mx.value.length > 0) records.mx = mx.value;
  if (caa.value.length > 0) records.caa = caa.value;
  if (Object.keys(records).length === 0) return { record: null, problem: "form.empty" };
  return { record: { subdomain, records }, problem: null };
}

// ------------------------------------------------------------ bare domain

/** The bare domain's row name in the platform store. */
export const APEX = "@";
export const APEX_TYPES = ["a", "aaaa", "mx", "txt", "caa", "ns", "soa"] as const;
export type ApexType = (typeof APEX_TYPES)[number];
/** Where a type of the bare domain comes from; null when nothing gives it. */
export type ApexSource = "store" | "files" | "generated" | null;

export interface SoaRecord {
  primary: string;
  admin: string;
  serial: number;
  refresh: number;
  retry: number;
  expiration: number;
  minimum: number;
}

/** The SOA fields the bare domain's row may set; `primary` and `serial` stay generated. */
export const SOA_FIELDS = ["admin", "refresh", "retry", "expiration", "minimum"] as const;
export type SoaField = (typeof SOA_FIELDS)[number];
export type SoaOverride = Partial<Pick<SoaRecord, SoaField>>;

/** The bare domain's row as stored (`@`). */
export interface ApexRow {
  a?: string | string[];
  aaaa?: string | string[];
  txt?: string | string[];
  mx?: MxRecord[];
  caa?: CaaRecord[];
  ns?: string[];
  soa?: SoaOverride;
}

/** A value of the bare domain, as typed in its own editor. */
export type ApexValue = ApexRow[ApexType];

/** What a core's DNS serves for its zone (`GET /system/admin/dns/zone`). */
export interface ZoneView {
  domain: string;
  /** When the core last read the store rows (ms), null before its first read. */
  loadedAt: number | null;
  /** Digest of the store rows the core loaded: equal on cores that read the same rows. */
  digest: string;
  apex: Record<ApexType, { value: unknown; source: ApexSource }>;
  staticEntries: Array<{ subdomain: string; records: Records; inStore: "same" | "different" | "absent" }>;
  generated: Array<{ name: string; kind: "core" | "service" | "site" | "issuer" }>;
  /** Cores of an earlier release: they drop the bare domain's row and any record holding MX or CAA. */
  coresNotReady: string[];
  /** This core's `dns.domain` differs from the one the platform recorded. */
  domainMismatch: boolean;
  recordedDomain: string | null;
  /** True: the core's DNS server answered, the digest is what it serves. */
  dnsServer: boolean;
  /** With `dnsServer` false: the core runs a DNS server that did not answer in time (else it runs none; the view is what one would serve). */
  noAnswer: boolean;
}

/** How far a core's answer tells what its DNS server serves. */
export function servingOf(zone: ZoneView): "served" | "no-dns-server" | "no-answer" {
  if (zone.dnsServer) return "served";
  return zone.noAnswer ? "no-answer" : "no-dns-server";
}

const SOURCES: readonly ApexSource[] = ["store", "files", "generated"];
const GENERATED_KINDS = ["core", "service", "site", "issuer"] as const;

export function parseZone(body: unknown): ZoneView {
  const z = (body as { zone?: unknown } | null)?.zone;
  if (!isObject(z) || typeof z.digest !== "string") throw new ApiError(0, "invalid-answer", "The core's answer holds no zone.");
  const apex = {} as ZoneView["apex"];
  const rawApex = isObject(z.apex) ? z.apex : {};
  for (const type of APEX_TYPES) {
    const entry = isObject(rawApex[type]) ? rawApex[type] : {};
    const source = SOURCES.includes(entry.source as ApexSource) ? (entry.source as ApexSource) : null;
    apex[type] = { value: entry.value ?? null, source };
  }
  const staticEntries: ZoneView["staticEntries"] = (Array.isArray(z.staticEntries) ? z.staticEntries : []).flatMap((e: unknown) =>
    isObject(e) && typeof e.subdomain === "string"
      ? [{ subdomain: e.subdomain, records: recordsOf(e.records), inStore: e.inStore === "same" || e.inStore === "different" ? e.inStore : ("absent" as const) }]
      : [],
  );
  const generated = (Array.isArray(z.generated) ? z.generated : []).flatMap((g: unknown) =>
    isObject(g) && typeof g.name === "string" && (GENERATED_KINDS as readonly unknown[]).includes(g.kind) ? [{ name: g.name, kind: g.kind as ZoneView["generated"][number]["kind"] }] : [],
  );
  return {
    domain: typeof z.domain === "string" ? z.domain : "",
    loadedAt: typeof z.loadedAt === "number" ? z.loadedAt : null,
    digest: z.digest,
    apex,
    staticEntries,
    generated,
    coresNotReady: isStrings(z.coresNotReady) ? z.coresNotReady : [],
    domainMismatch: z.domainMismatch === true,
    recordedDomain: typeof z.recordedDomain === "string" ? z.recordedDomain : null,
    dnsServer: z.dnsServer === true,
    noAnswer: z.noAnswer === true,
  };
}

/** What a core serves now. */
export const getZone = async (api: ModuleApi, core: CoreRef) => parseZone(await api.adminOn<unknown>(core, "admin/dns/zone"));

/** The same, after the core reloaded the store rows (at most once per second per core). */
export const refreshZone = async (api: ModuleApi, core: CoreRef) => parseZone(await api.adminOn<unknown>(core, "admin/dns/refresh", { method: "POST" }));

/** The served value of a type, in the shape its editor and the row take. */
export function apexValueOf(type: ApexType, value: unknown): ApexValue {
  switch (type) {
    case "mx":
      return mxListOf(value) ?? [];
    case "caa":
      return caaListOf(value) ?? [];
    case "soa": {
      if (!isObject(value)) return {};
      const out: SoaOverride = {};
      if (typeof value.admin === "string") out.admin = value.admin;
      for (const f of ["refresh", "retry", "expiration", "minimum"] as const) if (typeof value[f] === "number") out[f] = value[f];
      return out;
    }
    default:
      return typeof value === "string" ? [value] : isStrings(value) ? value : [];
  }
}

/** The generated parts of the served SOA (`primary`, `serial`), shown read-only. */
export function soaOf(value: unknown): SoaRecord | null {
  if (!isObject(value) || typeof value.primary !== "string") return null;
  const num = (k: string) => (typeof value[k] === "number" ? (value[k] as number) : 0);
  return {
    primary: value.primary,
    admin: typeof value.admin === "string" ? value.admin : "",
    serial: num("serial"),
    refresh: num("refresh"),
    retry: num("retry"),
    expiration: num("expiration"),
    minimum: num("minimum"),
  };
}

/** A type of the bare domain as text, one entry per line. */
export function describeApex(type: ApexType, value: unknown): string[] {
  if (type === "mx") return (mxListOf(value) ?? []).map(mxText);
  if (type === "caa") return (caaListOf(value) ?? []).map(caaText);
  if (type === "soa") {
    const soa = soaOf(value);
    if (soa == null) {
      const o = apexValueOf("soa", value) as SoaOverride;
      return SOA_FIELDS.filter((f) => o[f] != null).map((f) => `${f} ${o[f]}`);
    }
    return (["primary", "admin", "serial", "refresh", "retry", "expiration", "minimum"] as const).map((f) => `${f} ${soa[f]}`);
  }
  return apexValueOf(type, value) as string[];
}

/**
 * The `@` row after a change of some types: it is written whole, so the
 * types not changed keep their stored value. A type set to `undefined` leaves
 * the row (the core serves its files' value again, or the generated one).
 */
export function mergeApex(stored: ApexRow | null, change: Partial<Record<ApexType, ApexValue | undefined>>): ApexRow {
  const out: Record<string, unknown> = { ...(stored ?? {}) };
  for (const [type, value] of Object.entries(change)) {
    if (value === undefined) delete out[type];
    else out[type] = value;
  }
  return out as ApexRow;
}

/** An SOA mailbox: `user@host` or its DNS form `user.host`. */
function isSoaAdmin(v: string): boolean {
  if (v.length === 0 || v.length > 253) return false;
  const at = v.indexOf("@");
  if (at < 0) return isValidName(v.toLowerCase());
  return /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/.test(v.slice(0, at)) && isValidName(v.slice(at + 1).toLowerCase());
}

/** The bare domain's editor, as typed: text for the lists, rows for MX and CAA, fields for the SOA. */
export interface ApexForm {
  text: string;
  mx: MxRow[];
  caa: CaaRow[];
  soa: Record<SoaField, string>;
}

export function apexFormOf(type: ApexType, value: ApexValue): ApexForm {
  const soa = { admin: "", refresh: "", retry: "", expiration: "", minimum: "" };
  if (type === "soa") {
    const o = (value ?? {}) as SoaOverride;
    for (const f of SOA_FIELDS) soa[f] = o[f] == null ? "" : String(o[f]);
  }
  return {
    text: type === "a" || type === "aaaa" || type === "txt" || type === "ns" ? valuesOf(value as string[] | undefined).join("\n") : "",
    mx: type === "mx" ? mxRowsOf(value as MxRecord[]) : [],
    caa: type === "caa" ? caaRowsOf(value as CaaRecord[]) : [],
    soa,
  };
}

/**
 * The value an editor of the bare domain describes, or the first problem (an
 * i18n key). An empty A, AAAA, TXT, MX or CAA list is a value ("none"); an SOA
 * with no field set is `undefined` (back to the files' or the generated one).
 */
export function apexValueFromForm(type: ApexType, form: ApexForm): { value: ApexValue | undefined; problem: string | null } {
  switch (type) {
    case "a": {
      const v = lines(form.text, true);
      return v.every((x) => IPV4.test(x)) ? { value: v, problem: null } : { value: undefined, problem: "form.aInvalid" };
    }
    case "aaaa": {
      const v = lines(form.text, true);
      return v.every(isIPv6) ? { value: v, problem: null } : { value: undefined, problem: "form.aaaaInvalid" };
    }
    case "txt":
      return { value: lines(form.text, false), problem: null };
    case "mx": {
      const r = mxOf(form.mx);
      return r.problem == null ? { value: r.value, problem: null } : { value: undefined, problem: r.problem };
    }
    case "caa": {
      const r = caaOf(form.caa);
      return r.problem == null ? { value: r.value, problem: null } : { value: undefined, problem: r.problem };
    }
    case "ns": {
      const v = lines(form.text, true).map((n) => n.toLowerCase().replace(/\.$/, ""));
      // None typed: back to the files' NS or the generated one.
      if (v.length === 0) return { value: undefined, problem: null };
      if (v.length > MAX_NS) return { value: undefined, problem: "form.nsCount" };
      return v.every(isHostName) ? { value: v, problem: null } : { value: undefined, problem: "form.nsInvalid" };
    }
    case "soa": {
      const out: SoaOverride = {};
      const admin = form.soa.admin.trim();
      if (admin !== "") {
        if (!isSoaAdmin(admin)) return { value: undefined, problem: "form.soaAdmin" };
        out.admin = admin;
      }
      for (const f of ["refresh", "retry", "expiration", "minimum"] as const) {
        const v = form.soa[f].trim();
        if (v === "") continue;
        if (!/^\d{1,10}$/.test(v) || Number(v) > MAX_SOA_NUMBER) return { value: undefined, problem: "form.soaNumber" };
        out[f] = Number(v);
      }
      return { value: Object.keys(out).length > 0 ? out : undefined, problem: null };
    }
  }
}

// ------------------------------------------------------------ refusals

/** Acknowledgements a write may carry to pass a guard knowingly. */
export const ACK_CAA_BLOCKS_CERTIFICATES = "caa-blocks-certificates";
export const ACK_NS_DELEGATES_AWAY = "ns-delegates-away";

export type Refusal =
  | { kind: "held" }
  /** 409 `dns-name-reserved`: an ACME challenge record, or a new record under a name the platform answers. */
  | { kind: "reserved"; acme: boolean }
  /** 409 `dns-cores-not-ready`: cores of an earlier release would drop the record. */
  | { kind: "cores-not-ready"; cores: string[] }
  /** 409 `dns-caa-blocks-certificates`: the CAA set stops the platform's certificate renewal. */
  | { kind: "caa-blocks" }
  /** 409 `would-lock-out`: the NS set delegates the zone away from the platform. */
  | { kind: "lock-out" }
  /** 403 naming `dns:zone`: the bare domain, or moving a static entry, needs it. */
  | { kind: "needs-zone" }
  /** 403 `admin-lockdown-permission` naming `dns:zone`: this core's lockdown refuses the bare domain and the moves. */
  | { kind: "zone-locked" }
  | { kind: "step-up-cancelled" }
  | { kind: "locked" }
  | { kind: "not-here" }
  | { kind: "invalid"; message: string }
  | { kind: "other"; message: string };

export function refusalOf(err: unknown, subdomain = ""): Refusal {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  const data = isObject(err.data) ? err.data : {};
  if (err.status === 409 && err.id === "item-already-exists") return { kind: "held" };
  if (err.status === 409 && err.id === "dns-name-reserved") {
    const named = data.subdomain;
    return { kind: "reserved", acme: isAcmeName(typeof named === "string" ? named : subdomain) };
  }
  if (err.status === 409 && err.id === "dns-cores-not-ready") return { kind: "cores-not-ready", cores: isStrings(data.cores) ? data.cores : [] };
  if (err.status === 409 && err.id === "dns-caa-blocks-certificates") return { kind: "caa-blocks" };
  if (err.status === 409 && err.id === "would-lock-out") return { kind: "lock-out" };
  if (err.id === "step-up-cancelled") return { kind: "step-up-cancelled" };
  if (err.status === 403 && err.id === "admin-lockdown-permission" && data.permission === "dns:zone") return { kind: "zone-locked" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 403 && data.permission === "dns:zone") return { kind: "needs-zone" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.status === 400) return { kind: "invalid", message: err.message };
  return { kind: "other", message: err.message };
}
