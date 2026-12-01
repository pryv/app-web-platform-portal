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
  /** The row key: a metadata-document client's is `url~<digest>` on a core that answers `metadataUrl` (its URL on older ones). */
  clientId: string;
  /** A metadata-document client: its id on the wire (a URL). */
  metadataUrl?: string;
  kind: string;
  origin: ClientOrigin;
  owner?: { userId: string };
  name: unknown;
  status: ClientStatus;
  regions?: string[];
  /** A developer's submission waiting for a reviewer (its content is in the owner's account). */
  pending?: { digest: string; submittedAt: number; by: string };
  updatedAt?: number;
}

/** A developer's submission as the client row holds it: no content, the draft event's id and version. */
export interface PendingSubmission {
  digest: string;
  submittedAt: number;
  /** The account id, or `delegate:<relationship id>`. */
  by: string;
  eventId: string;
  eventModified?: number;
}

/**
 * `GET /system/admin/oauth/clients/:clientId/submission` (on the owner's home
 * core): the draft read again on the live row.
 */
export interface SubmissionView {
  pending: PendingSubmission;
  /** The review digest of the draft as read now. */
  digest: string;
  /** The draft read still gives the submitted digest. */
  matches: boolean;
  /** The draft event is no longer the version submitted. */
  changedSinceSubmit: boolean;
  /** The row already holds the submitted content (applied at submit). */
  applied: boolean;
  /** The reviewed fields the submission changes. */
  fields: string[];
  /** Audiences of the draft the platform no longer offers to developers' clients. */
  audiencesOutsideBound: string[];
  /** Each changed field, as the client is answered. */
  diff: Record<string, { from: unknown; to: unknown }>;
  /** The row approving it would write. */
  candidate: ClientRowView;
}

export interface SubmissionAnswer extends ClientAnswer {
  submission: SubmissionView;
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
  /** A developer's submission waiting for a reviewer. */
  pending?: PendingSubmission;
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
