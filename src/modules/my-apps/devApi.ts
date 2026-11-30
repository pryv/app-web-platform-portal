import { ApiError, type ModuleApi } from "../../contract";

/**
 * The developer API of the signed-in account (`/<username>/oauth-apps`,
 * `/<username>/oauth-publisher`, called with `api.account()`), and the events
 * of the developer space in that account (drafts, tester proposals, thread
 * messages, decision notices), read and written with the events API.
 *
 * Shared by the developer modules (`my-apps`, `app-team`, `publisher`,
 * `review-thread`): they import it from this folder.
 *
 * The core answers the developer API to the account's personal token (or a
 * delegate's token) only; every method answers 451 `unavailable-method`
 * unless the platform's registration mode is `delegated`. A client secret is
 * answered once, by `create` and `rotateSecret`: the callers keep it in a
 * component's state only (never storage, a URL or a log line).
 */

/** The app id under which the developer space keeps its streams in an account. */
export const PORTAL_APP_ID = "pryv-platform-portal";
/** The developer space's stream in a publisher account: the parent of every app stream. */
export const SPACE_STREAM_ID = `:_cmc:apps:${PORTAL_APP_ID}`;
/** The parent the developer space stream is created under (the CMC app area of the account). */
export const CMC_APPS_STREAM_ID = ":_cmc:apps";

/** Event types of an app's stream and of the developer space stream. */
export const EVENT_TYPES = {
  /** A draft registration (the content is a registration). Read by the core at submit only. */
  draft: "oauth-app/draft",
  /** A team member's proposal of testers (`{ usernames: [..], note? }`). Never read by the core. */
  testerProposal: "oauth-app/tester-proposal",
  /** A message of the app's review thread (`{ text }`). Never read by the core. */
  message: "oauth-app/message",
  /** A reviewer's decision about the app, written by the core (genuine only when `createdBy` and `modifiedBy` are both `system`). */
  decision: "oauth-app/decision",
  /** A reviewer's decision about the publisher, on the developer space stream. */
  publisherDecision: "oauth-publisher/decision",
  /** The acceptance of the developer terms, written by the core on the developer space stream. */
  agreement: "oauth-publisher/agreement",
} as const;

/** The stream of an app in its owner's account: drafts, tester proposals, the review thread. */
export function appStreamId(clientId: string): string {
  return `${SPACE_STREAM_ID}:${clientId}`;
}

/** The fields a developer sets on its application (the core refuses any other). */
export const REGISTRATION_FIELDS = [
  "name",
  "description",
  "logoUri",
  "clientUri",
  "policyUri",
  "tosUri",
  "contacts",
  "softwareId",
  "redirectUris",
  "scope",
  "allowedAudiences",
  "grantTypes",
  "applicationType",
  "subjectType",
  "tokenEndpointAuthMethod",
  "jwks",
  "jwksUri",
  "tokenEndpointAuthSigningAlgs",
] as const;

export type Registration = Partial<Record<(typeof REGISTRATION_FIELDS)[number], unknown>>;

export type ValidationLevel = "nonValidated" | "publisherValidated" | "appValidated";

/** The level the consent screen shows for the app now. */
export interface AppValidation {
  level: ValidationLevel;
  /** The publisher (this account); `name` only once validated. */
  publisher?: { name?: string; validated: boolean };
  validatedAt?: number;
}

/** A submission waiting for a reviewer: no content, the draft stays in the account. */
export interface Pending {
  digest: string;
  submittedAt: number;
  /** The account id, or `delegate:<relationship id>`. */
  by: string;
  eventId: string;
  eventModified?: number;
}

/** One entry of an app's trail, as the owner sees it (no reviewer id). */
export interface AppLogEntry {
  at: number;
  from: string;
  to: string;
  /** `developer-submit`, `validate`, `approve`, `reject`, `suspend`, `resume`, `unvalidate`, `review`, ... */
  reason: string;
  /** The reviewer's words. */
  note?: string;
  fields?: string[];
}

/** An application as `oauthApps.get` answers it. */
export interface App {
  clientId: string;
  registration: Registration;
  regions: string[] | null;
  status: string;
  statusLog: AppLogEntry[];
  testers: string[];
  pending: Pending | null;
  hasSecret: boolean;
  previousSecretExpiresAt: number | null;
  digest: string | null;
  reviewStands: boolean;
  validation: AppValidation;
  appStreamId: string;
  registeredAt: number | null;
  updatedAt: number | null;
}

export type PublisherStatus = "none" | "pending" | "validated" | "suspended";

export interface PublisherView {
  status: PublisherStatus;
  displayName?: string;
  regions?: string[];
  agreement?: { version: string; acceptedAt: number };
  decisions: Array<{ at: number; from: string; to: string; reason: string }>;
}

export interface PublisherAnswer {
  publisher: PublisherView;
  terms: { url: string; version: string } | null;
  policy: { registration: string; whoMayRegister: string };
  limits: { appsPerAccount: number; creationsPerDay: number };
}

/** An event of the developer space, as the events API answers it. */
export interface DevEvent {
  id: string;
  streamIds: string[];
  type: string;
  content: unknown;
  time: number;
  created: number | null;
  createdBy: string | null;
  modified: number | null;
  modifiedBy: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

function parsePending(v: unknown): Pending | null {
  if (!isObject(v) || typeof v.digest !== "string" || typeof v.eventId !== "string") return null;
  return {
    digest: v.digest,
    submittedAt: num(v.submittedAt) ?? 0,
    by: str(v.by) ?? "",
    eventId: v.eventId,
    ...(num(v.eventModified) != null ? { eventModified: num(v.eventModified) as number } : {}),
  };
}

function parseValidation(v: unknown): AppValidation {
  const o = isObject(v) ? v : {};
  const level = (["nonValidated", "publisherValidated", "appValidated"] as const).find((l) => l === o.level) ?? "nonValidated";
  const out: AppValidation = { level };
  if (isObject(o.publisher)) {
    out.publisher = { validated: o.publisher.validated === true, ...(typeof o.publisher.name === "string" ? { name: o.publisher.name } : {}) };
  }
  if (num(o.validatedAt) != null) out.validatedAt = num(o.validatedAt) as number;
  return out;
}

/** An application from the core's answer, or null when it is not one. */
export function parseApp(raw: unknown): App | null {
  if (!isObject(raw) || typeof raw.clientId !== "string" || raw.clientId === "") return null;
  const registration: Registration = {};
  for (const k of REGISTRATION_FIELDS) if (raw[k] != null) registration[k] = raw[k];
  const log = Array.isArray(raw.statusLog) ? raw.statusLog : [];
  return {
    clientId: raw.clientId,
    registration,
    regions: Array.isArray(raw.regions) ? strings(raw.regions) : null,
    status: str(raw.status) ?? "active",
    statusLog: log.flatMap((e: unknown) =>
      isObject(e) && typeof e.reason === "string"
        ? [
            {
              at: num(e.at) ?? 0,
              from: str(e.from) ?? "",
              to: str(e.to) ?? "",
              reason: e.reason,
              ...(typeof e.note === "string" ? { note: e.note } : {}),
              ...(Array.isArray(e.fields) ? { fields: strings(e.fields) } : {}),
            },
          ]
        : [],
    ),
    testers: strings(raw.testers),
    pending: parsePending(raw.pending),
    hasSecret: raw.hasSecret === true,
    previousSecretExpiresAt: num(raw.previousSecretExpiresAt),
    digest: str(raw.digest),
    reviewStands: raw.reviewStands === true,
    validation: parseValidation(raw.validation),
    appStreamId: str(raw.appStreamId) ?? appStreamId(raw.clientId),
    registeredAt: num(raw.registeredAt),
    updatedAt: num(raw.updatedAt),
  };
}

export function parsePublisherAnswer(raw: unknown): PublisherAnswer {
  const o = isObject(raw) ? raw : {};
  const p = isObject(o.publisher) ? o.publisher : {};
  const statuses: PublisherStatus[] = ["none", "pending", "validated", "suspended"];
  const status = statuses.find((s) => s === p.status) ?? "none";
  const publisher: PublisherView = {
    status,
    decisions: (Array.isArray(p.decisions) ? p.decisions : []).flatMap((d: unknown) =>
      isObject(d) ? [{ at: num(d.at) ?? 0, from: str(d.from) ?? "", to: str(d.to) ?? "", reason: str(d.reason) ?? "" }] : [],
    ),
  };
  if (typeof p.displayName === "string") publisher.displayName = p.displayName;
  if (Array.isArray(p.regions)) publisher.regions = strings(p.regions);
  if (isObject(p.agreement) && typeof p.agreement.version === "string") {
    publisher.agreement = { version: p.agreement.version, acceptedAt: num(p.agreement.acceptedAt) ?? 0 };
  }
  const terms = isObject(o.terms) && typeof o.terms.url === "string" && typeof o.terms.version === "string" ? { url: o.terms.url, version: o.terms.version } : null;
  const policy = isObject(o.policy) ? o.policy : {};
  const limits = isObject(o.limits) ? o.limits : {};
  return {
    publisher,
    terms,
    policy: { registration: str(policy.registration) ?? "curated", whoMayRegister: str(policy.whoMayRegister) ?? "anyAccount" },
    limits: { appsPerAccount: num(limits.appsPerAccount) ?? 20, creationsPerDay: num(limits.creationsPerDay) ?? 5 },
  };
}

export function parseEvent(raw: unknown): DevEvent | null {
  if (!isObject(raw) || typeof raw.id !== "string" || typeof raw.type !== "string") return null;
  return {
    id: raw.id,
    streamIds: strings(raw.streamIds),
    type: raw.type,
    content: raw.content ?? null,
    time: num(raw.time) ?? 0,
    created: num(raw.created),
    createdBy: str(raw.createdBy),
    modified: num(raw.modified),
    modifiedBy: str(raw.modifiedBy),
  };
}

/**
 * A decision notice the core wrote: `createdBy` and `modifiedBy` both
 * `system`, a value no access can write. The team may write events of the
 * same type on the app's stream, and edit the core's ones: anything else is
 * not shown as a decision.
 */
export function isGenuineNotice(e: DevEvent): boolean {
  return e.createdBy === "system" && e.modifiedBy === "system";
}

const JSON_HEADERS = { "content-type": "application/json" };
const enc = encodeURIComponent;

function json(method: string, body: unknown): RequestInit {
  return { method, headers: JSON_HEADERS, body: JSON.stringify(body) };
}

function appOf(body: unknown): App {
  const app = parseApp((body as { app?: unknown } | null)?.app);
  if (app == null) throw new ApiError(0, "invalid-answer", "the core's answer holds no application");
  return app;
}

// --- Developer API --- //

export async function listApps(api: ModuleApi): Promise<App[]> {
  const body = await api.account<{ apps?: unknown }>("oauth-apps");
  return (Array.isArray(body?.apps) ? body.apps : []).flatMap((a: unknown) => {
    const app = parseApp(a);
    return app == null ? [] : [app];
  });
}

export async function getApp(api: ModuleApi, clientId: string): Promise<App> {
  return appOf(await api.account(`oauth-apps/${enc(clientId)}`));
}

/** A creation: the application and, for a `client_secret_basic` one, its secret (answered this once). */
export interface Creation {
  app: App;
  clientSecret: string | null;
}

export async function createApp(api: ModuleApi, registration: Registration): Promise<Creation> {
  const body = await api.account<{ clientSecret?: unknown }>("oauth-apps", json("POST", registration));
  return { app: appOf(body), clientSecret: typeof body?.clientSecret === "string" && body.clientSecret !== "" ? body.clientSecret : null };
}

export interface SubmitOutcome {
  app: App;
  /** The draft's content is on the application now. */
  applied: boolean;
  /** A review request waits. */
  pending: boolean;
}

export async function submitApp(api: ModuleApi, clientId: string, draft: { eventId: string; modified: number }, requestReview: boolean): Promise<SubmitOutcome> {
  const body = await api.account<{ applied?: unknown; pending?: unknown }>(
    `oauth-apps/${enc(clientId)}/submit`,
    json("POST", { draftEventId: draft.eventId, draftModified: draft.modified, requestReview }),
  );
  return { app: appOf(body), applied: body?.applied === true, pending: body?.pending === true };
}

export async function withdrawApp(api: ModuleApi, clientId: string): Promise<{ app: App; withdrawn: boolean }> {
  const body = await api.account<{ withdrawn?: unknown }>(`oauth-apps/${enc(clientId)}/withdraw`, { method: "POST" });
  return { app: appOf(body), withdrawn: body?.withdrawn === true };
}

export async function deleteApp(api: ModuleApi, clientId: string): Promise<void> {
  await api.account(`oauth-apps/${enc(clientId)}`, { method: "DELETE" });
}

export async function rotateSecret(api: ModuleApi, clientId: string, keepPreviousSeconds: number): Promise<{ app: App; clientSecret: string }> {
  const body = await api.account<{ clientSecret?: unknown }>(`oauth-apps/${enc(clientId)}/rotate-secret`, json("POST", { keepPreviousSeconds }));
  if (typeof body?.clientSecret !== "string" || body.clientSecret === "") throw new ApiError(0, "invalid-answer", "the core's answer holds no secret");
  return { app: appOf(body), clientSecret: body.clientSecret };
}

export async function setTesters(api: ModuleApi, clientId: string, testers: string[]): Promise<App> {
  return appOf(await api.account(`oauth-apps/${enc(clientId)}/testers`, json("PUT", { testers })));
}

export async function getPublisher(api: ModuleApi): Promise<PublisherAnswer> {
  return parsePublisherAnswer(await api.account("oauth-publisher"));
}

export async function requestPublisher(api: ModuleApi, params: { displayName?: string; termsVersion?: string }): Promise<PublisherAnswer> {
  return parsePublisherAnswer(await api.account("oauth-publisher/request", json("POST", params)));
}

// --- Events of the developer space --- //

const MISSING_STREAM = ["unknown-referenced-resource", "unknown-resource"];

/** The events of one stream of the account with these types, newest first (none when the stream does not exist yet). */
export async function streamEvents(api: ModuleApi, streamId: string, types: readonly string[], limit = 200): Promise<DevEvent[]> {
  const q = new URLSearchParams();
  q.append("streams[]", streamId);
  for (const t of types) q.append("types[]", t);
  q.set("limit", String(limit));
  let body: { events?: unknown };
  try {
    body = await api.account<{ events?: unknown }>(`events?${q.toString()}`);
  } catch (err) {
    if (err instanceof ApiError && err.id != null && MISSING_STREAM.includes(err.id)) return [];
    throw err;
  }
  const events = (Array.isArray(body?.events) ? body.events : []).flatMap((e: unknown) => {
    const ev = parseEvent(e);
    // Only the events of that very stream (a child stream's are another app's).
    return ev != null && ev.streamIds.includes(streamId) ? [ev] : [];
  });
  return events.sort((a, b) => (b.modified ?? b.time) - (a.modified ?? a.time));
}

async function createStream(api: ModuleApi, id: string, name: string, parentId: string): Promise<void> {
  try {
    await api.account("streams", json("POST", { id, name, parentId }));
  } catch (err) {
    // Created before (by this portal, or by the core for a decision notice).
    if (err instanceof ApiError && err.id === "item-already-exists") return;
    throw err;
  }
}

/**
 * The app's stream in the account, created when absent (under the developer
 * space stream, itself created under the account's CMC app area). The core
 * may have created it first, for a decision notice.
 */
export async function ensureAppStream(api: ModuleApi, clientId: string, name: string): Promise<string> {
  await createStream(api, SPACE_STREAM_ID, "Developer space", CMC_APPS_STREAM_ID);
  const id = appStreamId(clientId);
  await createStream(api, id, name || clientId, SPACE_STREAM_ID);
  return id;
}

export async function createEvent(api: ModuleApi, streamId: string, type: string, content: unknown): Promise<DevEvent> {
  const body = await api.account<{ event?: unknown }>("events", json("POST", { streamIds: [streamId], type, content }));
  const ev = parseEvent(body?.event);
  if (ev == null) throw new ApiError(0, "invalid-answer", "the core's answer holds no event");
  return ev;
}

export async function updateEventContent(api: ModuleApi, eventId: string, content: unknown): Promise<DevEvent> {
  const body = await api.account<{ event?: unknown }>(`events/${enc(eventId)}`, json("PUT", { content }));
  const ev = parseEvent(body?.event);
  if (ev == null) throw new ApiError(0, "invalid-answer", "the core's answer holds no event");
  return ev;
}

/** The registration fields of an object (the others left out). */
export function registrationOf(source: Record<string, unknown> | null | undefined): Registration {
  const out: Registration = {};
  if (source == null) return out;
  for (const k of REGISTRATION_FIELDS) if (source[k] != null) out[k] = source[k];
  return out;
}

/** A display name: a name, or the English (else first) text of a localized one, else the fallback. */
export function textOf(value: unknown, fallback = ""): string {
  if (typeof value === "string" && value !== "") return value;
  if (isObject(value)) {
    const first = typeof value.en === "string" ? value.en : Object.values(value).find((v) => typeof v === "string");
    if (typeof first === "string" && first !== "") return first;
  }
  return fallback;
}

export function appName(app: App): string {
  return textOf(app.registration.name, app.clientId);
}
