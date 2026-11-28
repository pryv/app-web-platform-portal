/**
 * The shapes the core answers on `/system/admin/oauth/*` (the review of OAuth
 * clients and of app publishers). Only the fields this module reads are
 * typed; a row view carries more (`ClientRowView`).
 */

export type ValidationLevel = "nonValidated" | "publisherValidated" | "appValidated";
export const LEVELS: readonly ValidationLevel[] = ["nonValidated", "publisherValidated", "appValidated"];

export type ClientStatus = "active" | "suspended" | "review";
export const CLIENT_STATUSES: readonly ClientStatus[] = ["active", "suspended", "review"];

export type ClientOrigin = "operator" | "metadata-document" | "developer";
export const CLIENT_ORIGINS: readonly ClientOrigin[] = ["operator", "metadata-document", "developer"];

export type PublisherStatus = "none" | "pending" | "validated" | "suspended";
export const PUBLISHER_STATUSES: readonly PublisherStatus[] = ["none", "pending", "validated", "suspended"];

/** Who vouches for the client now, as the consent screen is told. */
export interface ClientValidation {
  level: ValidationLevel;
  /** A developer's client: its publisher (the owning account); `name` only once validated. */
  publisher?: { name?: string; validated: boolean };
  /** App Validated by review: when (Unix ms). */
  validatedAt?: number;
}

/** What every client answer carries about its review. */
export interface ReviewState {
  validation: ClientValidation;
  /** The review digest of the row as it is now: the one an approval must name. */
  digest: string | null;
  /** The stored app review still matches the row. */
  reviewStands: boolean;
  /** The row waits for a reviewer. */
  inQueue: boolean;
}

/** One client in `GET /system/admin/oauth/clients`. */
export interface ClientListItem extends ReviewState {
  clientId: string;
  kind: string;
  origin: ClientOrigin;
  owner?: { userId: string };
  name: unknown;
  status: ClientStatus;
  regions?: string[];
  updatedAt?: number;
}

/** One entry of a client's status trail (the last 50). */
export interface ClientLogEntry {
  at: number;
  by: string;
  from: string;
  to: string;
  /** The act: `validate`, `unvalidate`, `approve`, `suspend`, `resume`, `review` (a held change), ... */
  reason: string;
  /** The reviewer's own words. */
  note?: string;
  /** `review` entries: the vetted fields that changed. */
  fields?: string[];
}

/** The client row as answered: no secret hash (said `(set)`), keys by thumbprint. */
export interface ClientRowView {
  clientId: string;
  kind?: string;
  origin?: ClientOrigin;
  owner?: { userId: string };
  name?: unknown;
  clientName?: unknown;
  status?: ClientStatus;
  regions?: string[];
  statusLog?: ClientLogEntry[];
  validation?: { app?: { at?: number; by?: string; digest?: string; v?: number } };
  updatedAt?: number;
  [field: string]: unknown;
}

/** `GET /system/admin/oauth/clients/:clientId`, and the answer of every act (with `changed`). */
export interface ClientAnswer extends ReviewState {
  client: ClientRowView;
  changed?: boolean;
}

export interface PublisherLogEntry {
  at: number;
  by: string;
  from: string;
  to: string;
  reason: string;
}

/** A publisher row; `statusLog` in the answer of one row only. */
export interface Publisher {
  userId: string;
  status: PublisherStatus;
  displayName?: string;
  /** The regions whose reviewers decide about it; absent: a reviewer at scope `platform`. */
  regions?: string[];
  updatedAt?: number;
  statusLog?: PublisherLogEntry[];
}
