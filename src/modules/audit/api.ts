import { ApiError } from "../../contract/errors";

/** One record of the platform trail (`auditEvents` of `GET /system/admin/audit`). Times in seconds. */
export interface TrailEvent {
  id: string;
  time: number;
  streamIds?: string[];
  content?: {
    /** The method id of the act. */
    action?: string;
    source?: { name?: string; ip?: string };
    /** A refused act: the error id. */
    id?: string;
    record?: {
      /** `via: cli`: an act of a tool run from a core's shell, with the OS user that ran it (`osUser`). */
      subject?: { kind?: string; via?: string; osUser?: string; userId?: string; role?: string; scope?: string; sessionId?: string };
      target?: unknown;
      diff?: unknown;
      /** A write from a core's shell that lowered or removed the erasure records' retention. */
      shortening?: true;
      result?: unknown;
      methodId?: string;
    };
  };
}

export interface TrailPage {
  auditEvents: TrailEvent[];
  limit: number;
  skip: number;
  hasMore: boolean;
  /** The scan stopped before the page was full: continue with `toTime` = `scannedToTime`, `skip` 0. */
  scanLimitReached?: true;
  scannedToTime?: number;
}

export interface TrailFilters {
  fromTime: number | null;
  toTime: number | null;
  methodId: string;
  subject: string;
  target: string;
  targetUsername: string;
  limit: number;
}

/** `skip` at most on the server: a deeper read narrows `toTime`. */
export const MAX_SKIP = 10000;

/**
 * The method ids of the administration acts the portal can name (the core's
 * `/system` routes, and the shell tools' records). A record with another id
 * shows the id itself. Their names are `audit:acts.<id with "_" for ".">`.
 */
export const KNOWN_ACTS: readonly string[] = [
  "system.createUser",
  "system.getUserInfo",
  "system.deactivateMfa",
  "system.users.delete",
  "system.users.erase",
  "system.users.update",
  "system.listUsers",
  "system.getAccess",
  "system.autoDeletion.reset",
  "system.roles.set",
  "system.roles.delete",
  "system.roles.claim",
  "system.roles.list",
  "system.roles.get",
  "system.roles.getByUsername",
  "system.claimCodes.create",
  "system.adminSession.create",
  "system.adminSession.delete",
  "system.adminSession.updateExpiry",
  "system.adminSession.verifyStepUp",
  "system.audit.get",
  "system.erasures.list",
  "system.erasures.get",
  "system.platformConfig.set",
  "system.platformConfig.delete",
  "system.platformConfig.seed",
  "system.coreConfig.set",
  "system.coreConfig.delete",
  "system.coreConfig.seed",
  "system.coreWorkers.restart",
  "system.cores.setAvailability",
  "system.cores.ack",
  "system.getEffectiveConfig",
  "system.mailTemplates.set",
  "system.mailTemplates.delete",
  "system.mail.sendTest",
  "system.certs.renew",
  "system.dnsRecords.set",
  "system.dnsRecords.delete",
  "system.dnsZone.refresh",
  "system.extIdNamespaces.set",
  "system.extIdNamespaces.delete",
  "system.extIdRelease",
  "system.invitations.create",
  "system.invitations.delete",
  "system.observability.set",
  "system.observability.setHeaders",
  "system.observability.clearHeaders",
  "system.oauthClients.approve",
  "system.oauthClients.approveSubmission",
  "system.oauthClients.rejectSubmission",
  "system.oauthClients.suspend",
  "system.oauthClients.resume",
  "system.oauthClients.unvalidate",
  "system.oauthSigningKeys.generate",
  "system.oauthSigningKeys.promote",
  "system.oauthSigningKeys.retire",
  "system.publishers.set",
  "system.ssoProviders.set",
  "system.ssoProviders.delete",
  "system.setup.createSession",
  "system.setup.createFirstAdmin",
  "system.setup.setReady",
  "system.setup.replaceCode",
  "system.managedStorage.createRoot",
  "system.managedStorage.deleteRoot",
  "system.managedStorage.deleteRetained",
  "system.delegation.createAccount",
  "system.delegation.invite",
  "admin.cli.platformConfig.ledgerRetentionShortened",
];

/** The catalog key of an act's readable name, or null when the portal does not know the id. */
export function actKey(methodId: string): string | null {
  return KNOWN_ACTS.includes(methodId) ? `acts.${methodId.replace(/\./g, "_")}` : null;
}

export function methodOf(e: TrailEvent): string {
  return e.content?.action ?? e.streamIds?.find((s) => s.startsWith("action-"))?.slice("action-".length) ?? "-";
}

export function subjectOf(e: TrailEvent): string {
  const s = e.content?.record?.subject;
  if (s == null) return "-";
  const who = s.userId ?? s.via ?? s.kind ?? "-";
  if (s.role != null) return `${who} (${s.role} @ ${s.scope ?? "-"})`;
  return s.osUser != null ? `${who} (${s.osUser})` : who;
}

function short(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return /^[0-9a-f]{32,}$/.test(text) ? `${text.slice(0, 12)}...` : text;
}

/** What the act names, as `[key, value]` pairs (a single value has the key null); empty when it names nothing. */
export function targetParts(e: TrailEvent): Array<[string | null, string]> {
  const t = e.content?.record?.target;
  if (t == null) return [];
  if (typeof t !== "object") return [[null, short(t)]];
  return Object.entries(t as Record<string, unknown>).map(([k, v]) => [k, short(v)]);
}

export function targetOf(e: TrailEvent): string {
  const parts = targetParts(e);
  if (parts.length === 0) return "-";
  return parts.map(([k, v]) => (k == null ? v : `${k}: ${v}`)).join(", ");
}

/** No answer from the core at all (a network failure, status 0): not a refusal. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id === "unreachable";
}

/** A `datetime-local` value as seconds since the epoch, or null. */
export function secondsOf(local: string): number | null {
  if (local === "") return null;
  const ms = new Date(local).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
