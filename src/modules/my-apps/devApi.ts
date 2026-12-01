import { ApiError, type ModuleApi, type PublisherContext } from "../../contract";

/**
 * The developer API of the publisher account (`/<username>/oauth-apps`,
 * `/<username>/oauth-publisher`, called with `api.account()`: the signed-in
 * account, or the account it acts for as a delegate), and the events of the
 * developer space in that account (drafts, tester proposals, thread messages,
 * decision notices), read and written with the events API.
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
  /** The developer terms in force; `url` is null when the core's is not an https URL (no link is shown then). */
  terms: { url: string | null; version: string } | null;
  policy: { registration: string; whoMayRegister: string };
  limits: { appsPerAccount: number; creationsPerDay: number };
  /**
   * The audiences an application may list (`oauth.clientRegistration.audiences`),
   * or null when the core does not answer them (an older core): the form then
   * takes them as free text.
   */
  audiences: string[] | null;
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
  const terms = isObject(o.terms) && typeof o.terms.version === "string" ? { url: httpsUrl(o.terms.url), version: o.terms.version } : null;
  const policy = isObject(o.policy) ? o.policy : {};
  const limits = isObject(o.limits) ? o.limits : {};
  return {
    publisher,
    terms,
    policy: { registration: str(policy.registration) ?? "curated", whoMayRegister: str(policy.whoMayRegister) ?? "anyAccount" },
    limits: { appsPerAccount: num(limits.appsPerAccount) ?? 20, creationsPerDay: num(limits.creationsPerDay) ?? 5 },
    audiences: Array.isArray(o.audiences) ? [...new Set(strings(o.audiences).filter((a) => a !== ""))] : null,
  };
}

/** The value when it is an absolute https URL, else null (never a link to another scheme). */
function httpsUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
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

const secretOf = (body: { clientSecret?: unknown } | null | undefined): string | null =>
  typeof body?.clientSecret === "string" && body.clientSecret !== "" ? body.clientSecret : null;

/**
 * A creation: the application and, for a `client_secret_basic` one, its
 * secret (answered this once). When the answer holds a secret next to an
 * application this page cannot read, the secret is still returned (the
 * creation happened on the core; this is its only copy): `app` is null then,
 * and `clientId` is the answer's when it names one.
 */
export interface Creation {
  app: App | null;
  clientId: string | null;
  clientSecret: string | null;
}

export async function createApp(api: ModuleApi, registration: Registration): Promise<Creation> {
  const body = await api.account<{ clientSecret?: unknown; app?: unknown }>("oauth-apps", json("POST", registration));
  const clientSecret = secretOf(body);
  const app = parseApp(body?.app);
  if (app == null && clientSecret == null) throw new ApiError(0, "invalid-answer", "the core's answer holds no application");
  const raw = isObject(body?.app) ? body.app.clientId : null;
  return { app, clientId: app?.clientId ?? (typeof raw === "string" && raw !== "" ? raw : null), clientSecret };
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

/** The new secret (answered this once) and the application, or null when the answer's cannot be read (the secret is kept: the rotation happened). */
export async function rotateSecret(api: ModuleApi, clientId: string, keepPreviousSeconds: number): Promise<{ app: App | null; clientSecret: string }> {
  const body = await api.account<{ clientSecret?: unknown; app?: unknown }>(`oauth-apps/${enc(clientId)}/rotate-secret`, json("POST", { keepPreviousSeconds }));
  const clientSecret = secretOf(body);
  if (clientSecret == null) throw new ApiError(0, "invalid-answer", "the core's answer holds no secret");
  return { app: parseApp(body?.app), clientSecret };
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

/** A delegate of the publisher account, as `delegations.listDelegates` names it. */
export interface DelegateRef {
  relId: string;
  username: string;
}

/**
 * The publisher account's delegates (`GET delegations/delegates`, answered to
 * the owner and to a delegate), to name who submitted. Any refusal: none
 * known (the pages then say "a delegate").
 */
export async function listDelegates(api: ModuleApi): Promise<DelegateRef[]> {
  try {
    const body = await api.account<{ delegates?: unknown }>("delegations/delegates");
    return (Array.isArray(body?.delegates) ? body.delegates : []).flatMap((d: unknown) => {
      if (!isObject(d) || typeof d.relId !== "string" || !isObject(d.delegate) || typeof d.delegate.username !== "string") return [];
      return [{ relId: d.relId, username: d.delegate.username }];
    });
  } catch {
    return [];
  }
}

/** Who made an act the core recorded as `by` (an account id, or `delegate:<relationship id>`), as the page says it. */
export type ByLabel =
  | { kind: "you" }
  | { kind: "youDelegate" }
  | { kind: "delegate"; username: string }
  | { kind: "aDelegate" }
  | { kind: "owner" };

export const DELEGATE_TAG = "delegate:";

/**
 * `by` for the reader: the signed-in account acting as a delegate sees its own
 * relationship as "you (as delegate)"; another delegate is named when the
 * publisher's delegates list it; anything else that is not a delegate's is
 * the account owner (the reader itself when not acting).
 */
export function byLabel(by: string, publisher: PublisherContext | null | undefined, delegates: readonly DelegateRef[]): ByLabel | null {
  if (by === "") return null;
  if (by.startsWith(DELEGATE_TAG)) {
    const relId = by.slice(DELEGATE_TAG.length);
    if (publisher?.acting != null && publisher.acting.relId === relId) return { kind: "youDelegate" };
    const known = delegates.find((d) => d.relId === relId);
    return known != null ? { kind: "delegate", username: known.username } : { kind: "aDelegate" };
  }
  return publisher?.acting != null ? { kind: "owner" } : { kind: "you" };
}

/** The id of the access this portal calls with (`access-info`), or null when the core does not say. */
export async function ownAccessId(api: ModuleApi): Promise<string | null> {
  const body = await api.account<{ id?: unknown }>("access-info");
  return typeof body?.id === "string" && body.id !== "" ? body.id : null;
}

// --- Events of the developer space --- //

const MISSING_STREAM = ["unknown-referenced-resource", "unknown-resource"];
/** Events asked per call. */
export const EVENTS_PAGE = 200;
/** Pages asked at most per stream and type: past that, the window is full and the page says so. */
export const EVENTS_PAGES = 5;

/**
 * The events of one type on one stream, newest first, read in pages of
 * `EVENTS_PAGE` (at most `EVENTS_PAGES`). A stream query of the core includes
 * the child streams: their events are left out of `events` and counted in
 * `others`. `full`: the last page asked was full, so older events of this
 * type were not read (a team member can write many events: the page says the
 * window is full rather than "none").
 */
export interface EventWindow {
  events: DevEvent[];
  others: number;
  full: boolean;
}

/** One type per query, so events of another type never crowd out the ones asked (none when the stream does not exist yet). */
export async function streamEvents(api: ModuleApi, streamId: string, type: string): Promise<EventWindow> {
  const out: EventWindow = { events: [], others: 0, full: false };
  for (let page = 0; page < EVENTS_PAGES; page++) {
    const q = new URLSearchParams();
    q.append("streams[]", streamId);
    q.append("types[]", type);
    q.set("limit", String(EVENTS_PAGE));
    if (page > 0) q.set("skip", String(page * EVENTS_PAGE));
    let body: { events?: unknown };
    try {
      body = await api.account<{ events?: unknown }>(`events?${q.toString()}`);
    } catch (err) {
      if (err instanceof ApiError && err.id != null && MISSING_STREAM.includes(err.id)) return out;
      throw err;
    }
    const raw = Array.isArray(body?.events) ? body.events : [];
    for (const e of raw) {
      const ev = parseEvent(e);
      if (ev == null || ev.type !== type) continue;
      // Only the events of that very stream (a child stream's are another app's).
      if (ev.streamIds.includes(streamId)) out.events.push(ev);
      else out.others++;
    }
    if (raw.length < EVENTS_PAGE) break;
    if (page === EVENTS_PAGES - 1) out.full = true;
  }
  out.events.sort((a, b) => (b.modified ?? b.time) - (a.modified ?? a.time));
  return out;
}

/** Whether the stream `id` is a child of `parentId` in the account. */
async function isChildOf(api: ModuleApi, id: string, parentId: string): Promise<boolean> {
  try {
    const body = await api.account<{ streams?: unknown }>(`streams?parentId=${enc(parentId)}`);
    return Array.isArray(body?.streams) && body.streams.some((s: unknown) => isObject(s) && s.id === id);
  } catch (err) {
    if (err instanceof ApiError && err.id != null && MISSING_STREAM.includes(err.id)) return false;
    throw err;
  }
}

/** Status 409, id `stream-name-taken`: another stream under the same parent holds every name tried. */
export const STREAM_NAME_TAKEN = "stream-name-taken";

/**
 * The stream `id`, created under `parentId` when absent. The core refuses a
 * creation with `item-already-exists` for the id (the stream is there:
 * created before by this portal, or by the core for a decision notice) and
 * for the NAME of a sibling stream (then it is not there): only the first
 * counts as done; on a name conflict the creation is tried again under the
 * name followed by the id.
 */
async function createStream(api: ModuleApi, id: string, name: string, parentId: string): Promise<void> {
  for (const tried of [name, `${name} (${id})`]) {
    try {
      await api.account("streams", json("POST", { id, name: tried, parentId }));
      return;
    } catch (err) {
      if (!(err instanceof ApiError) || err.id !== "item-already-exists") throw err;
      const data = isObject(err.data) ? err.data : {};
      if (data.id === id) return;
      if (data.name == null) {
        // The conflict does not say which: look.
        if (await isChildOf(api, id, parentId)) return;
        throw err;
      }
    }
  }
  throw new ApiError(409, STREAM_NAME_TAKEN, `other streams under ${parentId} hold the names tried for ${id}`, { id, name });
}

/**
 * The app's stream in the account, created when absent (under the developer
 * space stream, itself created under the account's CMC app area). Named by
 * the client id, as the core names it when it creates it first (for a
 * decision notice): two applications may share a display name, never a
 * client id.
 */
export async function ensureAppStream(api: ModuleApi, clientId: string): Promise<string> {
  // The core writes the same name (not a text of the catalog: it is stored in the account).
  await createStream(api, SPACE_STREAM_ID, "Developer space", CMC_APPS_STREAM_ID);
  const id = appStreamId(clientId);
  await createStream(api, id, clientId, SPACE_STREAM_ID);
  return id;
}

/** One event of the account, or null when it is gone. */
export async function getEvent(api: ModuleApi, eventId: string): Promise<DevEvent | null> {
  try {
    const body = await api.account<{ event?: unknown }>(`events/${enc(eventId)}`);
    return parseEvent(body?.event);
  } catch (err) {
    if (err instanceof ApiError && err.id === "unknown-resource") return null;
    throw err;
  }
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
