import { ApiError, type ModuleApi } from "../../contract";

/**
 * The runtime DNS records of the platform's zone (`/system/admin/dns/records`),
 * held in the platform store and served by every core's DNS server. Static
 * entries of the configuration files are not listed. A record answers before
 * account names, so the core refuses a new record under a name an account
 * holds.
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

export async function deleteRecord(api: ModuleApi, subdomain: string): Promise<void> {
  if (!isValidName(subdomain)) throw new ApiError(0, "invalid-name", "not a record name");
  await api.admin(`admin/dns/records/${encodeURIComponent(subdomain)}`, { method: "DELETE" });
}

export const valuesOf = (v: string | string[] | undefined): string[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** A name the core accepts: lower-case labels of letters, digits, `-` and `_`, dot-separated, at most 253 characters. */
export function isValidName(name: string): boolean {
  return name.length > 0 && name.length <= 253 && name.split(".").every((l) => LABEL.test(l));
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
    cname: typeof r.records.cname === "string" ? r.records.cname : "",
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
  const records: Records = {};
  const a = lines(form.a, true);
  const aaaa = lines(form.aaaa, true);
  const txt = lines(form.txt, false);
  const cname = form.cname.trim().toLowerCase().replace(/\.$/, "");
  if (a.some((v) => !IPV4.test(v))) return { record: null, problem: "form.aInvalid" };
  if (aaaa.some((v) => !v.includes(":") || !/^[0-9a-fA-F:.]+$/.test(v))) return { record: null, problem: "form.aaaaInvalid" };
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
  | { kind: "step-up-cancelled" }
  | { kind: "locked" }
  | { kind: "not-here" }
  | { kind: "invalid"; message: string }
  | { kind: "other"; message: string };

export function refusalOf(err: unknown): Refusal {
  if (!(err instanceof ApiError)) return { kind: "other", message: err instanceof Error ? err.message : String(err) };
  if (err.status === 409 && err.id === "item-already-exists") return { kind: "held" };
  if (err.id === "step-up-cancelled") return { kind: "step-up-cancelled" };
  if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return { kind: "locked" };
  if (err.status === 404) return { kind: "not-here" };
  if (err.status === 400) return { kind: "invalid", message: err.message };
  return { kind: "other", message: err.message };
}
