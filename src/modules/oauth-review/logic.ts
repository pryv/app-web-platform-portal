import type { TFunction } from "i18next";
import { ApiError } from "../../contract";
import type { ClientAnswer, ClientListItem, ClientRowView } from "./types";

/** Rows per page of the client and publisher lists. */
export const PAGE_SIZE = 25;
/** The core's largest `limit`. */
export const SERVER_LIMIT_MAX = 1000;
/** With a filter the core does not apply (level, region): at most this many rows are read, then filtered here. */
export const LOCAL_FILTER_MAX_ROWS = 10_000;

/** Longest reason the core accepts (characters). */
export const REASON_MAX = 500;

/** A client's display name: its name (or the first of a localized one), else its id. */
export function clientName(name: unknown, clientId: string): string {
  if (typeof name === "string" && name !== "") return name;
  if (name != null && typeof name === "object" && !Array.isArray(name)) {
    const values = name as Record<string, unknown>;
    const first = typeof values.en === "string" ? values.en : Object.values(values).find((v) => typeof v === "string");
    if (typeof first === "string" && first !== "") return first;
  }
  return clientId;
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

/** Filters the core does not apply: they run on the rows read. */
export interface LocalFilters {
  level: string;
  /** A region key, `-` for clients listing none, empty for any. */
  region: string;
}

export function hasLocalFilter(f: LocalFilters): boolean {
  return f.level !== "" || f.region.trim() !== "";
}

export function matchesLocal(item: ClientListItem, f: LocalFilters): boolean {
  if (f.level !== "" && item.validation?.level !== f.level) return false;
  const region = f.region.trim();
  if (region === "-") return !Array.isArray(item.regions) || item.regions.length === 0;
  if (region !== "") return Array.isArray(item.regions) && item.regions.includes(region);
  return true;
}

/** A refused or failed call, as this module tells it. */
export function errorText(t: TFunction, err: unknown): string {
  if (err instanceof ApiError) {
    if (err.id === "step-up-cancelled") return t("errors.stepUpCancelled");
    if (err.status === 404) return t("errors.notFound");
    if (err.status === 409) return t("errors.stale");
    if (err.status === 429) return t("errors.tooMany");
    if (err.status === 0) return t("errors.unreachable", { message: err.message });
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/** A time as the module shows it (the browser's locale and time zone). */
export function formatTime(ms: unknown): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "-";
  return new Date(ms).toLocaleString();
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
