import type { TFunction } from "i18next";
import { ApiError } from "../../contract";
import { HOME_CORE_UNASKED, HOME_CORE_UNREACHED } from "./homeCore";
import type { ClientAnswer, ClientListItem, ClientRowView } from "./types";

/** Rows per page of the client and publisher lists. */
export const PAGE_SIZE = 25;
/** The core's largest `limit`. */
export const SERVER_LIMIT_MAX = 1000;
/** An older core, which does not apply the level, region and owner filters: at most this many rows are read, then filtered here. */
export const LOCAL_FILTER_MAX_ROWS = 10_000;

/** Longest reason the core accepts (characters). */
export const REASON_MAX = 500;

/**
 * Characters a reviewer cannot see, shown as `<U+XXXX>`: controls (`Cc`),
 * format characters (`Cf`: direction marks, embeddings, overrides and isolates,
 * which reorder what follows them so `https://evil.example/‮moc.elpmaxe` reads
 * as another host; zero-width space and joiners, word joiner and invisible
 * operators, the byte order mark, the soft hyphen, the Mongolian vowel
 * separator, the tag characters), the line and paragraph separators, and the
 * filler letters that draw nothing (Hangul fillers, half-width filler).
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}ᅟᅠㅤﾠ\u{E0000}-\u{E007F}]/u;

/** A text from a client row as a reviewer must see it: each hidden character as `<U+XXXX>`. */
export function visible(text: string): string {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    out += HIDDEN.test(ch) ? `<U+${c.toString(16).toUpperCase().padStart(4, "0")}>` : ch;
  }
  return out;
}

/** A client's display name: its name (or the first of a localized one), else its id; shown with `visible()`. */
export function clientName(name: unknown, clientId: string): string {
  if (typeof name === "string" && name !== "") return visible(name);
  if (name != null && typeof name === "object" && !Array.isArray(name)) {
    const values = name as Record<string, unknown>;
    const first = typeof values.en === "string" ? values.en : Object.values(values).find((v) => typeof v === "string");
    if (typeof first === "string" && first !== "") return visible(first);
  }
  return visible(clientId);
}

/** An `https:` or `http:` URL without user-info, as a link target; anything else (a `javascript:` URL) is null. */
export function linkableUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username !== "" || u.password !== "") return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Why a reviewer's reason would be refused by the core (null: accepted). */
export function reasonProblem(reason: string): "empty" | "too-long" | "control" | null {
  if (reason.trim() === "") return "empty";
  // Counted as the core counts it (UTF-16 code units).
  if (reason.length > REASON_MAX) return "too-long";
  // The core refuses control characters (line breaks included) and bidirectional controls.
  for (const ch of reason) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return "control";
  }
  return null;
}

/**
 * The vetted fields changed and not approved since (the `review` entries of
 * the trail after its last `approve`), or null: the core's own rule.
 */
export function unapprovedChanges(row: ClientRowView): string[] | null {
  const log = Array.isArray(row.statusLog) ? row.statusLog : [];
  let lastApprove = -1;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i]?.reason === "approve") {
      lastApprove = i;
      break;
    }
  }
  const pending = log.slice(lastApprove + 1).filter((e) => e?.reason === "review");
  if (pending.length === 0) return null;
  return [...new Set(pending.flatMap((e) => (Array.isArray(e.fields) ? e.fields : [])))];
}

/** A registry client whose approval would also approve held changes (status `review`, or suspended with unapproved changes). */
export function holdsChanges(row: ClientRowView): boolean {
  if (row.kind !== "registry") return false;
  const status = row.status ?? "active";
  return status === "review" || (status === "suspended" && unapprovedChanges(row) != null);
}

export type ActId = "approve" | "unvalidate" | "suspend" | "resume";

/** Whether an act applies to the client as read, and when not, why (an i18n key of this module). */
export type ActState = { available: true } | { available: false; why: string };

/** The review acts that apply to a client as it was read (the core judges again). */
export function actStates(answer: ClientAnswer): Record<ActId, ActState> {
  const row = answer.client;
  const origin = row.origin ?? "operator";
  const status = row.status ?? "active";
  const no = (why: string): ActState => ({ available: false, why });
  const yes: ActState = { available: true };
  const approvable = (origin === "developer" && !answer.reviewStands) || holdsChanges(row);
  let approve: ActState;
  if (approvable) approve = answer.digest == null ? no("acts.why.noDigest") : yes;
  else if (origin === "developer") approve = no("acts.why.reviewStands");
  else approve = no(origin === "metadata-document" ? "acts.why.metadataLevel" : "acts.why.operatorLevel");
  const unvalidate = origin !== "developer" ? no("acts.why.notDeveloper") : row.validation?.app == null ? no("acts.why.noReview") : yes;
  const suspend = status === "suspended" ? no("acts.why.alreadySuspended") : yes;
  let resume: ActState;
  if (status === "review") resume = no("acts.why.underReview");
  else if (status !== "suspended") resume = no("acts.why.notSuspended");
  else if (row.kind === "registry" && unapprovedChanges(row) != null) resume = no("acts.why.heldChanges");
  else resume = yes;
  return { approve, unvalidate, suspend, resume };
}

/** A JSON value shown to a reviewer: indented, each text through `visible()`. */
export function visibleJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "string" ? visible(v) : v), 2) ?? "";
}

/**
 * Filters of the client list (`GET /system/admin/oauth/clients`). `level`,
 * `region` (`-`: clients listing none) and `owner` (an account id) are
 * applied by the core since it answers `total`; an older core refuses them as
 * unknown parameters, and then they run here on the rows it lists.
 */
export interface ClientFilters {
  queue?: boolean;
  origin?: string;
  status?: string;
  level?: string;
  region?: string;
  owner?: string;
}

/** The filters an older core does not know. */
export const NEWER_FILTERS = ["level", "region", "owner"] as const;

export function hasNewerFilter(f: ClientFilters): boolean {
  return NEWER_FILTERS.some((k) => (f[k] ?? "").trim() !== "");
}

/** The newer filters, applied to a row an older core listed. */
export function matchesLocal(item: ClientListItem, f: ClientFilters): boolean {
  const level = f.level ?? "";
  if (level !== "" && item.validation?.level !== level) return false;
  const owner = (f.owner ?? "").trim();
  if (owner !== "" && item.owner?.userId !== owner) return false;
  const region = (f.region ?? "").trim();
  if (region === "-") return !Array.isArray(item.regions) || item.regions.length === 0;
  if (region !== "") return Array.isArray(item.regions) && item.regions.includes(region);
  return true;
}

/** An older core refusing the newer filters as unknown parameters (400, data `{ parameters }`). */
export function refusesNewerFilters(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 400) return false;
  const parameters = (err.data as { parameters?: unknown } | null)?.parameters;
  return Array.isArray(parameters) && parameters.some((p) => (NEWER_FILTERS as readonly unknown[]).includes(p));
}

/** Why the core refused a review act to this administrator (403 `review-conflict-of-interest`), or null. */
export function conflictReason(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.id !== "review-conflict-of-interest") return null;
  const reason = (err.data as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : "";
}

/** The core ids of a home-core search's refusal (`data.cores`: not reached; `data.refused`: outside the roles). */
function searchCores(err: ApiError): { unreached: string[]; refused: string[] } {
  const data = (err.data ?? {}) as { cores?: unknown; refused?: unknown };
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { unreached: ids(data.cores), refused: ids(data.refused) };
}

/**
 * A home-core search where no core answered for the account, as sentences:
 * the cores not reached, the cores outside the roles, then what it means. A
 * core that was not reached (a server error, a network failure) may have done
 * an act sent there: for a write (`write`) the outcome is then unknown.
 */
export function homeUnaskedText(t: TFunction, err: ApiError, opts: { write?: boolean; subject?: "act" | "submission" } = {}): string {
  const { unreached, refused } = searchCores(err);
  const parts = [t(opts.subject === "submission" ? "errors.unasked.submission" : "errors.unasked.act")];
  if (unreached.length > 0) parts.push(t("errors.unasked.unreached", { cores: unreached.join(", ") }));
  if (refused.length > 0) parts.push(t("errors.unasked.refused", { cores: refused.join(", ") }));
  parts.push(t(opts.write === true ? (unreached.length > 0 ? "errors.outcomeUnknown" : "errors.unasked.nothingDone") : "errors.unasked.later"));
  return parts.join(" ");
}

/** A server error or a network failure: an act sent may have been done or not. */
function unknownOutcome(err: ApiError): boolean {
  return err.id !== "review-conflict-unavailable" && ((err.status === 0 && err.id === "unreachable") || err.status >= 500);
}

/**
 * A refused or failed call, as this module tells it. `write`: the call was an
 * act; a server error or a network failure then leaves its outcome unknown
 * (never "nothing was changed").
 */
export function errorText(t: TFunction, err: unknown, opts: { write?: boolean } = {}): string {
  if (err instanceof ApiError) {
    const conflict = conflictReason(err);
    if (conflict != null) return t(`errors.conflict.${conflict === "" ? "other" : conflict}`, { defaultValue: t("errors.conflict.other") });
    if (err.id === "review-conflict-unavailable") return t("errors.conflictUnavailable");
    if (err.id === HOME_CORE_UNREACHED) return t("errors.homeUnreached");
    if (err.id === HOME_CORE_UNASKED) return homeUnaskedText(t, err, opts);
    if (err.id === "step-up-cancelled") return t("errors.stepUpCancelled");
    if (opts.write === true && unknownOutcome(err)) return t("errors.outcomeUnknownCore", { message: err.message });
    if (err.status === 404) return t("errors.notFound");
    if (err.status === 409) return t("errors.stale");
    if (err.status === 429) return t("errors.tooMany");
    if (err.status === 0) return t("errors.unreachable", { message: err.message });
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/** A time as the module shows it: the portal's one format (UTC). */
export { formatTime } from "../../contract";

/** Classes of an identifier in a table cell: never broken on a wide table, broken anywhere only when the rows stack. */
export const ID_CELL = "md:whitespace-nowrap max-md:break-all";

/** A registration value as a list of entries, when it is one (an array of texts or numbers); else null. */
function entriesOf(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  return v.every((x) => typeof x === "string" || typeof x === "number") ? v.map(String) : null;
}

/**
 * What a submission changes in one field. A list (redirect addresses, scope,
 * audiences...) is compared entry by entry: `removed` are in the live value
 * only, `added` in the submitted one only. Any other value changed as a
 * whole: `whole` is true. Null on either side counts as an empty list.
 */
export function fieldChange(from: unknown, to: unknown): { kind: "list"; live: string[]; submitted: string[]; removed: string[]; added: string[] } | { kind: "whole" } {
  const a = from == null ? [] : entriesOf(from);
  const b = to == null ? [] : entriesOf(to);
  if (a == null || b == null || (from == null && to == null)) return { kind: "whole" };
  return { kind: "list", live: a, submitted: b, removed: a.filter((x) => !b.includes(x)), added: b.filter((x) => !a.includes(x)) };
}

/** `limit` / `skip` query of a list call. */
export function pageQuery(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s === "" ? "" : `?${s}`;
}

/** A page number from the query string (1 or more). */
export function pageNumber(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}
