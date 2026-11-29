import { ApiError, type ModuleApi } from "../../contract";

/**
 * The runtime DNS records of the platform's zone (`/system/admin/dns/records`),
 * held in the platform store and served by every core's DNS server. Static
 * entries of the configuration files are not listed. A record answers before
 * account names, so the core refuses a new record under a name an account
 * holds (409 `item-already-exists`). It also refuses (409 `dns-name-reserved`)
 * any ACME challenge record (first label `_acme-challenge`: the platform's
 * certificate renewal writes and removes them) and a new record under a name
 * the platform answers itself (a core, a service, a hosted site, a static
 * entry, the OAuth issuer): those are changed on a core's shell
 * (`bin/dns-records.js`) or with the admin key.
 */

export const RECORD_TYPES = ["a", "aaaa", "cname", "txt"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export type Records = Partial<Record<RecordType, string | string[]>>;

export interface DnsRecord {
  subdomain: string;
  records: Records;
}

const LABEL = /^[a-z0-9_-]{1,63}$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function recordsOf(raw: unknown): Records {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Records = {};
  for (const type of RECORD_TYPES) {
    const v = (raw as Record<string, unknown>)[type];
    if (typeof v === "string") out[type] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[type] = v as string[];
  }
  return out;
}

export function parseList(body: unknown): DnsRecord[] {
  const raw = (body as { dnsRecords?: unknown } | null)?.dnsRecords;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown> | null) =>
    typeof r?.subdomain === "string" && r.subdomain !== "" ? [{ subdomain: r.subdomain, records: recordsOf(r.records) }] : [],
  );
}

export const listRecords = async (api: ModuleApi) => parseList(await api.admin<unknown>("admin/dns/records"));

export async function setRecord(api: ModuleApi, record: DnsRecord): Promise<void> {
  await api.admin("admin/dns/records", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(record) });
}

/** Deletes by the name as listed: a row an earlier version stored (upper case, trailing dot) is deleted as it is. */
export async function deleteRecord(api: ModuleApi, subdomain: string): Promise<void> {
  await api.admin(`admin/dns/records/${encodeURIComponent(subdomain)}`, { method: "DELETE" });
}

export const valuesOf = (v: string | string[] | undefined): string[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** A name the core accepts: lower-case labels of letters, digits, `-` and `_`, dot-separated, at most 253 characters. */
export function isValidName(name: string): boolean {
  return name.length > 0 && name.length <= 253 && name.split(".").every((l) => LABEL.test(l));
}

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

/** The form's text: one value per line (or comma-separated) for A, AAAA and TXT; one host name for CNAME. */
export interface FormValues {
  subdomain: string;
  a: string;
  aaaa: string;
  cname: string;
  txt: string;
}

export const emptyForm = (): FormValues => ({ subdomain: "", a: "", aaaa: "", cname: "", txt: "" });

export function formOf(r: DnsRecord): FormValues {
  return {
    subdomain: r.subdomain,
    a: valuesOf(r.records.a).join("\n"),
    aaaa: valuesOf(r.records.aaaa).join("\n"),
    // A list stored by an earlier version is shown, and refused on save (one host name only).
    cname: valuesOf(r.records.cname).join("\n"),
    txt: valuesOf(r.records.txt).join("\n"),
  };
}

const lines = (text: string, commas: boolean) =>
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
  if (a.length > 0) records.a = a.length === 1 ? a[0] : a;
  if (aaaa.length > 0) records.aaaa = aaaa.length === 1 ? aaaa[0] : aaaa;
  if (cname !== "") records.cname = cname;
  if (txt.length > 0) records.txt = txt.length === 1 ? txt[0] : txt;
  if (Object.keys(records).length === 0) return { record: null, problem: "form.empty" };
  return { record: { subdomain, records }, problem: null };
}

export type Refusal =
  | { kind: "held" }
  /** 409 `dns-name-reserved`: an ACME challenge record, or a new record under a name the platform answers. */
  | { kind: "reserved"; acme: boolean }
  | { kind: "step-up-cancelled" }
  | { kind: "locked" }
  | { kind: "not-here" }
  | { kind: "invalid"; message: string }
  | { kind: "other"; message: string };

export function refusalOf(err: unknown, subdomain = ""): Refusal {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  if (err.status === 409 && err.id === "item-already-exists") return { kind: "held" };
  if (err.status === 409 && err.id === "dns-name-reserved") {
    const named = (err.data as { subdomain?: unknown } | null)?.subdomain;
    return { kind: "reserved", acme: isAcmeName(typeof named === "string" ? named : subdomain) };
  }
  if (err.id === "step-up-cancelled") return { kind: "step-up-cancelled" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.status === 400) return { kind: "invalid", message: err.message };
  return { kind: "other", message: err.message };
}
