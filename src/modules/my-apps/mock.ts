import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";
import { appStreamId, CMC_APPS_STREAM_ID, EVENT_TYPES, REGISTRATION_FIELDS, SPACE_STREAM_ID, type Pending } from "./devApi";

/**
 * Mock of the account routes the developer modules call (`npm run dev:mock`,
 * tests): the developer API of the signed-in account (`oauth-apps`,
 * `oauth-publisher`) and the parts of the events, streams and accesses API
 * they use. One mock for the four developer modules, so a draft written with
 * the events API is the one `submit` reads.
 *
 * It answers with the core's shapes and refuses with its ids and statuses:
 * 451 `unavailable-method` unless the mode is `delegated`, 403
 * `publisher-suspended` / `publisher-not-validated` /
 * `developer-terms-not-accepted`, 400 `invalid-registration` /
 * `invalid-draft` (`data.problems`), 404 `unknown-draft`, 409
 * `draft-changed` (`data.modified`), 400 `unknown-testers`
 * (`data.usernames`), 429 `too-many-attempts` (`data.id`, `data.limit`,
 * `data.retryAfterSeconds`). A secret is answered once (the mock keeps it in
 * `minted` for the tests only; no answer carries it again). A delegate token
 * is the shell mock's (it calls these routes as the account acted for, on
 * the same state). Not mocked: membership tokens (the portal does not hold
 * one), the scope grammar, the registration rules beyond the ones listed in
 * `registrationProblems`.
 */

const T0 = 1_760_000_000_000;
const S0 = T0 / 1000;

export interface MockDevApp {
  clientId: string;
  registration: Record<string, unknown>;
  status: "active" | "suspended" | "review";
  statusLog: Array<{ at: number; by: string; from: string; to: string; reason: string; note?: string; fields?: string[] }>;
  testers: string[];
  pending: Pending | null;
  hasSecret: boolean;
  previousSecretExpiresAt: number | null;
  regions: string[] | null;
  /** The digest the app review was given on (absent: never reviewed). */
  reviewedDigest: string | null;
  registeredAt: number;
  updatedAt: number;
}

export interface MockEvent {
  id: string;
  streamIds: string[];
  type: string;
  content: unknown;
  time: number;
  created: number;
  createdBy: string;
  modified: number;
  modifiedBy: string;
  trashed?: boolean;
}

export interface DevMockState {
  mode: "curated" | "delegated";
  whoMayRegister: "anyAccount" | "validatedPublishers";
  terms: { url: string; version: string } | null;
  limits: { appsPerAccount: number; creationsPerDay: number };
  /** `oauth.clientRegistration.audiences` of the platform. */
  audiences: string[];
  /** The publisher answer lists `audiences` (false: an older core that does not). */
  answerAudiences: boolean;
  /** Usernames of the platform (testers must be accounts). */
  accounts: string[];
  publisher: {
    status: "none" | "pending" | "validated" | "suspended";
    displayName?: string;
    regions?: string[];
    agreement?: { version: string; acceptedAt: number };
    decisions: Array<{ at: number; from: string; to: string; reason: string }>;
  } | null;
  apps: Record<string, MockDevApp>;
  creationsToday: number;
  rotationsToday: Record<string, number>;
  requestsToday: number;
  streams: Array<{ id: string; name: string; parentId: string | null }>;
  events: MockEvent[];
  accesses: Array<Record<string, unknown>>;
  /** The account's delegates, as `delegations.listDelegates` answers them. */
  delegates: Array<{ relId: string; delegate: { username: string; hostSlug: string }; status: string; origin: string; requestedAt: number; activatedAt?: number }>;
  /** Every secret minted (tests only: the mock never answers it again). */
  minted: string[];
  seq: number;
  [key: string]: unknown;
}

/** The access the mock's writes are recorded under (the portal's personal token). */
export const MOCK_ACCESS_ID = "mock-portal-access";
/** An access of a team member (writes events on the app stream). */
export const MOCK_MEMBER_ACCESS_ID = "mock-member-access";

/** The mock's review digest: a hash over the reviewed fields (the core uses SHA-256 over its own list). */
export function mockAppDigest(registration: Record<string, unknown>, regions: string[] | null): string {
  const vetted = JSON.stringify([...REGISTRATION_FIELDS.filter((k) => registration[k] != null).map((k) => [k, registration[k]]), ["regions", regions]]);
  let h = 0x811c9dc5;
  for (const ch of vetted) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `mock-${h.toString(16).padStart(8, "0")}`;
}

const digestOf = (a: MockDevApp) => mockAppDigest(a.registration, a.regions);
const stands = (a: MockDevApp) => a.reviewedDigest != null && a.reviewedDigest === digestOf(a);

function seed(): DevMockState {
  const sleep: MockDevApp = {
    clientId: "dev-sleep-diary",
    registration: {
      name: "Sleep diary",
      redirectUris: ["https://sleep.example/callback"],
      scope: ["read:sleep"],
      allowedAudiences: ["https://api.mock.test/"],
      grantTypes: ["authorization_code", "refresh_token"],
      tokenEndpointAuthMethod: "none",
    },
    status: "active",
    statusLog: [],
    testers: [],
    pending: null,
    hasSecret: false,
    previousSecretExpiresAt: null,
    regions: null,
    reviewedDigest: null,
    registeredAt: T0,
    updatedAt: T0,
  };
  const steps: MockDevApp = {
    clientId: "dev-step-counter",
    registration: {
      name: "Step counter",
      description: "Counts your steps.",
      redirectUris: ["https://steps.example/callback"],
      scope: ["read:steps"],
      allowedAudiences: ["https://api.mock.test/"],
      grantTypes: ["authorization_code", "refresh_token"],
      tokenEndpointAuthMethod: "client_secret_basic",
    },
    status: "active",
    statusLog: [
      { at: T0 + 1000, by: "id-reviewer", from: "active", to: "active", reason: "validate", note: "Checked the privacy policy" },
    ],
    testers: ["carol"],
    pending: null,
    hasSecret: true,
    previousSecretExpiresAt: null,
    regions: null,
    reviewedDigest: null,
    registeredAt: T0,
    updatedAt: T0 + 1000,
  };
  steps.reviewedDigest = digestOf(steps);
  const stepsDraft = { ...steps.registration, scope: ["read:steps", "read:heart"] };
  steps.pending = {
    digest: mockAppDigest(stepsDraft, null),
    submittedAt: T0 + 5000,
    by: "id-developer",
    eventId: "evt-steps-draft",
    eventModified: S0 + 4,
  };
  const ev = (id: string, streamId: string, type: string, content: unknown, at: number, createdBy: string, modifiedBy = createdBy): MockEvent => ({
    id,
    streamIds: [streamId],
    type,
    content,
    time: at,
    created: at,
    createdBy,
    modified: at,
    modifiedBy,
  });
  const stepsStream = appStreamId(steps.clientId);
  const sleepStream = appStreamId(sleep.clientId);
  return {
    mode: "delegated",
    whoMayRegister: "anyAccount",
    terms: { url: "https://terms.mock.test/developer", version: "2" },
    limits: { appsPerAccount: 20, creationsPerDay: 5 },
    audiences: ["https://api.mock.test/", "https://{username}.mock.test/"],
    answerAudiences: true,
    accounts:["developer", "carol", "dave", "erin"],
    publisher: {
      status: "validated",
      displayName: "Alice Health",
      agreement: { version: "2", acceptedAt: T0 },
      decisions: [
        { at: T0 - 2000, from: "absent", to: "pending", reason: "request" },
        { at: T0 - 1000, from: "pending", to: "validated", reason: "Contract signed" },
      ],
    },
    apps: { [sleep.clientId]: sleep, [steps.clientId]: steps },
    creationsToday: 0,
    rotationsToday: {},
    requestsToday: 0,
    streams: [
      { id: CMC_APPS_STREAM_ID, name: "Apps", parentId: null },
      { id: SPACE_STREAM_ID, name: "Developer space", parentId: CMC_APPS_STREAM_ID },
      // App streams are named by the client id (the core names them so when it creates them first).
      { id: stepsStream, name: steps.clientId, parentId: SPACE_STREAM_ID },
      { id: sleepStream, name: sleep.clientId, parentId: SPACE_STREAM_ID },
    ],
    events: [
      ev("evt-sleep-draft", sleepStream, EVENT_TYPES.draft, { ...sleep.registration, redirectUris: ["https://sleep.example/callback", "https://sleep.example/v2/callback"] }, S0 + 2, MOCK_MEMBER_ACCESS_ID),
      ev("evt-steps-draft", stepsStream, EVENT_TYPES.draft, stepsDraft, S0 + 4, MOCK_ACCESS_ID),
      ev("evt-steps-proposal", stepsStream, EVENT_TYPES.testerProposal, { usernames: ["dave"], note: "QA" }, S0 + 5, MOCK_MEMBER_ACCESS_ID),
      ev("evt-steps-message", stepsStream, EVENT_TYPES.message, { text: "The heart rate scope is for the new chart." }, S0 + 6, MOCK_MEMBER_ACCESS_ID),
      ev("evt-steps-decision", stepsStream, EVENT_TYPES.decision, { act: "approve", clientId: steps.clientId, status: "active", level: "appValidated", reason: "Checked the privacy policy", at: T0 + 1000 }, S0 + 1, "system"),
      ev("evt-steps-forged", stepsStream, EVENT_TYPES.decision, { act: "approveSubmission", clientId: steps.clientId, status: "active", level: "appValidated", reason: "Approved, ship it", at: T0 + 7000 }, S0 + 7, MOCK_MEMBER_ACCESS_ID),
      ev("evt-steps-edited", stepsStream, EVENT_TYPES.decision, { act: "suspend", clientId: steps.clientId, status: "suspended", reason: "Edited notice", at: T0 + 8000 }, S0 + 8, "system", MOCK_MEMBER_ACCESS_ID),
      ev("evt-publisher-decision", SPACE_STREAM_ID, EVENT_TYPES.publisherDecision, { act: "decide", status: "validated", reason: "Contract signed", at: T0 - 1000 }, S0 - 1, "system"),
      ev("evt-publisher-forged", SPACE_STREAM_ID, EVENT_TYPES.publisherDecision, { act: "decide", status: "validated", reason: "Forged by a member", at: T0 + 9000 }, S0 + 9, MOCK_MEMBER_ACCESS_ID),
    ],
    accesses: [
      { id: "acc-personal", type: "personal", name: "pryv-platform-portal" },
      {
        id: "acc-member-bob",
        type: "shared",
        name: "membership bob",
        // As the core writes a membership: the inbox and a collector stream below the app stream come with it.
        permissions: [
          { streamId: stepsStream, level: "contribute" },
          { streamId: ":_cmc:inbox", level: "create-only" },
          { streamId: `${stepsStream}:collectors:bob--mock-test`, level: "contribute" },
        ],
        created: S0,
        clientData: {
          cmc: {
            role: "member",
            counterparty: { username: "bob", host: "mock.test" },
            scopeStreamId: SPACE_STREAM_ID,
            // Approved by the owner: the core writes null.
            membership: { approvedBy: null, requestedScopes: [stepsStream] },
          },
        },
      },
      {
        id: "acc-member-erin",
        type: "shared",
        name: "membership erin",
        permissions: [{ streamId: sleepStream, level: "read" }],
        created: S0,
        clientData: {
          cmc: {
            role: "member",
            counterparty: { username: "erin", host: "mock.test" },
            scopeStreamId: SPACE_STREAM_ID,
            membership: { approvedBy: { delegate: { username: "dana", hostSlug: "mock-test" }, relId: "rel-dana" }, requestedScopes: [sleepStream] },
          },
        },
      },
    ],
    delegates: [
      // The shell mock's delegation: `developer` acts for `acme`.
      { relId: "rel-developer-acme", delegate: { username: "developer", hostSlug: "mock-test" }, status: "active", origin: "attached", requestedAt: S0 - 100, activatedAt: S0 - 50 },
      { relId: "rel-dana", delegate: { username: "dana", hostSlug: "mock-test" }, status: "active", origin: "attached", requestedAt: S0 - 90, activatedAt: S0 - 40 },
    ],
    minted: [],
    seq: 0,
  };
}

const stateOf = (call: MockCall) => call.state as DevMockState;
const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
const bodyOf = (call: MockCall): Record<string, unknown> => (isObject(call.body) ? call.body : {});
const fail = (status: number, id: string, message: string, data: unknown = null) => new ApiError(status, id, message, data);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function nextId(s: DevMockState, prefix: string): string {
  s.seq += 1;
  return `${prefix}${String(s.seq).padStart(4, "0")}`;
}

function available(s: DevMockState): void {
  if (s.mode !== "delegated") throw fail(451, "unavailable-method", "Applications registered by accounts are not available on this platform (oauth.clientRegistration.mode is not delegated).");
}

function notSuspended(s: DevMockState): void {
  if (s.publisher?.status === "suspended") throw fail(403, "publisher-suspended", "This publisher is suspended on this platform.");
}

function termsAccepted(s: DevMockState): void {
  if (s.terms != null && s.publisher?.agreement?.version !== s.terms.version) {
    throw fail(403, "developer-terms-not-accepted", `The developer terms of this platform (version ${s.terms.version}) must be accepted first (oauthPublisher.request).`, {
      url: s.terms.url,
      version: s.terms.version,
    });
  }
}

/** Some of the core's registration rules (the core checks more: the scope grammar, localized texts, key sets). */
export function registrationProblems(input: unknown, audiences: readonly string[]): string[] {
  if (!isObject(input)) return ["a registration must be an object"];
  const problems: string[] = [];
  const unknown = Object.keys(input).filter((k) => !(REGISTRATION_FIELDS as readonly string[]).includes(k));
  if (unknown.length > 0) problems.push(`not a field a developer sets: ${unknown.join(", ")}`);
  if (input.name == null || input.name === "") problems.push("name is required");
  const uris = input.redirectUris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 20) problems.push("redirectUris: 1 to 20 URIs are required");
  else {
    for (const uri of uris) {
      let u: URL | null = null;
      try {
        u = new URL(String(uri));
      } catch {
        u = null;
      }
      if (u == null || String(uri).includes("#") || u.username !== "" || !(u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname)))) {
        problems.push("redirectUris: only https (and plain http on a loopback host) redirect URIs are accepted");
        break;
      }
    }
    if (new Set(uris).size !== uris.length) problems.push("redirectUris: a URI is listed twice");
  }
  const scope = typeof input.scope === "string" ? input.scope.split(/\s+/).filter((x) => x !== "") : input.scope;
  if (!Array.isArray(scope) || scope.length === 0) problems.push("scope must be 1 to 100 scope tokens");
  const auds = Array.isArray(input.allowedAudiences) ? input.allowedAudiences : [];
  const outside = auds.filter((a) => !audiences.includes(String(a)));
  if (auds.length === 0) problems.push("allowedAudiences: at least one audience is required");
  if (outside.length > 0) problems.push(`allowedAudiences: not an audience this platform offers to developers' applications: ${outside.join(", ")}`);
  const method = input.tokenEndpointAuthMethod ?? "none";
  if (!["none", "client_secret_basic", "private_key_jwt"].includes(String(method))) problems.push("tokenEndpointAuthMethod must be one of none, client_secret_basic, private_key_jwt");
  return problems;
}

function registrationOrThrow(input: unknown, s: DevMockState, id: "invalid-registration" | "invalid-draft"): Record<string, unknown> {
  const problems = registrationProblems(input, s.audiences);
  if (problems.length > 0) throw fail(400, id, problems.join("; "), { problems });
  const reg: Record<string, unknown> = {};
  for (const k of REGISTRATION_FIELDS) if ((input as Record<string, unknown>)[k] != null) reg[k] = (input as Record<string, unknown>)[k];
  if (typeof reg.scope === "string") reg.scope = reg.scope.split(/\s+/).filter((x) => x !== "");
  reg.grantTypes ??= ["authorization_code", "refresh_token"];
  reg.tokenEndpointAuthMethod ??= "none";
  return reg;
}

function level(s: DevMockState, a: MockDevApp) {
  const validated = s.publisher?.status === "validated";
  const publisher = { validated, ...(validated && s.publisher?.displayName != null ? { name: s.publisher.displayName } : {}) };
  if (stands(a)) return { level: "appValidated", publisher, validatedAt: [...a.statusLog].reverse().find((e) => e.reason === "validate")?.at };
  return { level: validated ? "publisherValidated" : "nonValidated", publisher };
}

/** An application as `oauthApps.get` answers it (no secret, no reviewer id). */
export function appAnswer(s: DevMockState, a: MockDevApp): Record<string, unknown> {
  return {
    clientId: a.clientId,
    kind: "registry",
    ...a.registration,
    ...(a.regions != null ? { regions: a.regions } : {}),
    status: a.status,
    statusLog: a.statusLog.map(({ by: _by, ...rest }) => rest),
    testers: a.testers,
    ...(a.pending != null ? { pending: a.pending } : {}),
    hasSecret: a.hasSecret,
    ...(a.previousSecretExpiresAt != null ? { previousSecretExpiresAt: a.previousSecretExpiresAt } : {}),
    digest: digestOf(a),
    reviewStands: stands(a),
    validation: level(s, a),
    appStreamId: appStreamId(a.clientId),
    registeredAt: a.registeredAt,
    updatedAt: a.updatedAt,
  };
}

function appOr404(call: MockCall): MockDevApp {
  const a = stateOf(call).apps[call.params.clientId];
  if (a == null) throw fail(404, "unknown-resource", "Unknown application");
  return a;
}

function mint(s: DevMockState): string {
  s.seq += 1;
  const secret = `mock-secret-${s.seq}-${Math.random().toString(36).slice(2, 10)}`;
  s.minted.push(secret);
  return secret;
}

function changed(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return REGISTRATION_FIELDS.filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));
}

function streamExists(s: DevMockState, id: string): boolean {
  return s.streams.some((x) => x.id === id);
}

function publisherAnswer(s: DevMockState) {
  const p = s.publisher;
  return {
    publisher: p == null ? { status: "none", decisions: [] } : p,
    terms: s.terms,
    policy: { registration: s.mode, whoMayRegister: s.whoMayRegister },
    limits: s.limits,
    ...(s.answerAudiences ? { audiences: s.audiences } : {}),
  };
}

export default defineMock({
  seed,
  account: [
    {
      method: "GET",
      path: "oauth-apps",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        return { apps: Object.values(s.apps).map((a) => appAnswer(s, a)) };
      },
    },
    {
      method: "POST",
      path: "oauth-apps",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        notSuspended(s);
        if (s.whoMayRegister === "validatedPublishers" && s.publisher?.status !== "validated") {
          throw fail(403, "publisher-not-validated", "Only validated publishers register applications on this platform: ask for a publisher validation first.", {
            status: s.publisher?.status ?? "none",
          });
        }
        termsAccepted(s);
        const reg = registrationOrThrow(call.body, s, "invalid-registration");
        if (Object.keys(s.apps).length >= s.limits.appsPerAccount) {
          throw fail(429, "too-many-attempts", `This account holds ${s.limits.appsPerAccount} applications, the most it may hold on this platform.`, {
            id: "too-many-apps",
            limit: s.limits.appsPerAccount,
          });
        }
        if (s.creationsToday >= s.limits.creationsPerDay) {
          throw fail(429, "too-many-attempts", `This account created ${s.limits.creationsPerDay} applications in a day, the most it may.`, {
            id: "too-many-creations",
            limit: s.limits.creationsPerDay,
            retryAfterSeconds: 5400,
          });
        }
        s.creationsToday += 1;
        const now = Date.now();
        const app: MockDevApp = {
          clientId: nextId(s, "dev-mock"),
          registration: reg,
          status: "active",
          statusLog: [],
          testers: [],
          pending: null,
          hasSecret: reg.tokenEndpointAuthMethod === "client_secret_basic",
          previousSecretExpiresAt: null,
          regions: s.publisher?.regions ?? null,
          reviewedDigest: null,
          registeredAt: now,
          updatedAt: now,
        };
        s.apps[app.clientId] = app;
        return { app: appAnswer(s, app), ...(app.hasSecret ? { clientSecret: mint(s) } : {}) };
      },
    },
    {
      method: "GET",
      path: "oauth-apps/:clientId",
      handle: (call) => {
        available(stateOf(call));
        return { app: appAnswer(stateOf(call), appOr404(call)) };
      },
    },
    {
      method: "DELETE",
      path: "oauth-apps/:clientId",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        const a = appOr404(call);
        delete s.apps[a.clientId];
        return { deleted: { clientId: a.clientId, deleted: true } };
      },
    },
    {
      method: "POST",
      path: "oauth-apps/:clientId/submit",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        notSuspended(s);
        termsAccepted(s);
        const a = appOr404(call);
        const body = bodyOf(call);
        if (body.requestReview != null && typeof body.requestReview !== "boolean") throw fail(400, "invalid-parameters", "requestReview must be true or false");
        const requestReview = body.requestReview !== false;
        if (typeof body.draftEventId !== "string" || body.draftEventId === "") throw fail(400, "invalid-parameters", "draftEventId must be the id of a draft event of the application's stream");
        if (typeof body.draftModified !== "number") throw fail(400, "invalid-parameters", "draftModified must be the `modified` time of the draft event as read");
        const stream = appStreamId(a.clientId);
        const event = s.events.find((e) => e.id === body.draftEventId);
        if (event == null || event.trashed === true || !event.streamIds.includes(stream)) throw fail(404, "unknown-draft", `No draft "${body.draftEventId}" on the stream of this application (${stream}).`);
        if (event.type !== EVENT_TYPES.draft) throw fail(400, "invalid-draft", `A draft is an event of type ${EVENT_TYPES.draft}.`);
        if (event.modified !== body.draftModified) throw fail(409, "draft-changed", "The draft changed since it was read: read it again before submitting it.", { modified: event.modified });
        const reg = registrationOrThrow(event.content, s, "invalid-draft");
        const basic = (r: Record<string, unknown>) => r.tokenEndpointAuthMethod === "client_secret_basic";
        if (basic(reg) !== basic(a.registration)) throw fail(400, "invalid-draft", "A draft may not switch the application to or from client_secret_basic.", { problems: ["switch of client_secret_basic"] });
        const now = Date.now();
        const candidateDigest = mockAppDigest(reg, a.regions);
        const pending: Pending = { digest: candidateDigest, submittedAt: now, by: "id-developer", eventId: event.id, eventModified: event.modified };
        let applied = false;
        let isPending = false;
        if (stands(a)) {
          if (!requestReview) throw fail(400, "not-applicable", "requestReview: false is for an application without a standing app review.");
          if (candidateDigest === a.reviewedDigest) {
            // Nothing the review covers changed: applied; a request already waiting still waits (as the core answers).
            applied = true;
            isPending = a.pending != null;
          } else {
            a.pending = pending;
            isPending = true;
          }
        } else if (a.status === "suspended" || a.status === "review") {
          a.pending = pending;
          isPending = true;
        } else {
          applied = true;
          isPending = requestReview;
          a.pending = requestReview ? pending : null;
        }
        if (applied) {
          const fields = changed(a.registration, reg);
          a.registration = reg;
          a.statusLog.push({ at: now, by: "id-developer", from: a.status, to: a.status, reason: "developer-submit", ...(fields.length > 0 ? { fields } : {}) });
        }
        a.updatedAt = now;
        return { app: appAnswer(s, a), applied, pending: isPending };
      },
    },
    {
      method: "POST",
      path: "oauth-apps/:clientId/withdraw",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        const a = appOr404(call);
        const withdrawn = a.pending != null;
        a.pending = null;
        return { app: appAnswer(s, a), withdrawn };
      },
    },
    {
      method: "POST",
      path: "oauth-apps/:clientId/rotate-secret",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        const a = appOr404(call);
        if (a.registration.tokenEndpointAuthMethod !== "client_secret_basic") throw fail(400, "not-applicable", "This application has no client secret.");
        const keep = bodyOf(call).keepPreviousSeconds ?? 0;
        if (!Number.isInteger(keep) || (keep as number) < 0 || (keep as number) > 30 * 86400) throw fail(400, "invalid-parameters", "keepPreviousSeconds must be an integer from 0 to 2592000");
        const done = s.rotationsToday[a.clientId] ?? 0;
        if (done >= 10) {
          throw fail(429, "too-many-attempts", "The secret of this application was replaced 10 times in a day, the most it may.", {
            id: "too-many-rotations",
            limit: 10,
            retryAfterSeconds: 600,
          });
        }
        s.rotationsToday[a.clientId] = done + 1;
        a.previousSecretExpiresAt = (keep as number) > 0 ? Date.now() + (keep as number) * 1000 : null;
        a.hasSecret = true;
        a.updatedAt = Date.now();
        return { app: appAnswer(s, a), clientSecret: mint(s) };
      },
    },
    {
      method: "PUT",
      path: "oauth-apps/:clientId/testers",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        notSuspended(s);
        const a = appOr404(call);
        const testers = bodyOf(call).testers;
        if (!Array.isArray(testers) || testers.some((x) => typeof x !== "string") || testers.length > 50) throw fail(400, "invalid-parameters", "testers must be a list of at most 50 usernames");
        const list = [...new Set((testers as string[]).map((x) => x.toLowerCase()))].filter((x) => x !== call.username);
        const unknown = list.filter((x) => !s.accounts.includes(x));
        if (unknown.length > 0) throw fail(400, "unknown-testers", `Not an account of this platform: ${unknown.join(", ")}`, { usernames: unknown });
        a.testers = list;
        a.updatedAt = Date.now();
        return { app: appAnswer(s, a) };
      },
    },
    {
      method: "GET",
      path: "oauth-publisher",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        return publisherAnswer(s);
      },
    },
    {
      method: "POST",
      path: "oauth-publisher/request",
      handle: (call) => {
        const s = stateOf(call);
        available(s);
        const body = bodyOf(call);
        if (s.terms != null && body.termsVersion !== s.terms.version) {
          throw fail(400, "developer-terms-version-mismatch", `The developer terms in force are version ${s.terms.version}: read them and send that version as termsVersion.`, {
            url: s.terms.url,
            version: s.terms.version,
          });
        }
        if (body.displayName != null && (typeof body.displayName !== "string" || body.displayName.trim() === "" || body.displayName.length > 128)) {
          throw fail(400, "invalid-parameters", "displayName must be a non-empty text of at most 128 characters");
        }
        const before = s.publisher;
        if (before?.status === "suspended") throw fail(403, "publisher-suspended", "This publisher is suspended on this platform.");
        const validated = before?.status === "validated";
        const name = body.displayName as string | undefined;
        if (validated && name != null && name !== before?.displayName) throw fail(400, "publisher-name-locked", "The name of a validated publisher is changed by a reviewer only.");
        const status = validated ? "validated" : "pending";
        const newVersion = s.terms != null && before?.agreement?.version !== s.terms.version;
        const nextName = name ?? before?.displayName;
        if (before != null && before.status === status && before.displayName === nextName && !newVersion) return publisherAnswer(s);
        if (s.requestsToday >= 10) {
          throw fail(429, "too-many-attempts", "This account sent 10 publisher requests in a day, the most it may.", { id: "too-many-requests", limit: 10, retryAfterSeconds: 3600 });
        }
        s.requestsToday += 1;
        const now = Date.now();
        s.publisher = {
          ...(before ?? { decisions: [] }),
          status,
          ...(nextName != null ? { displayName: nextName } : {}),
          ...(newVersion && s.terms != null ? { agreement: { version: s.terms.version, acceptedAt: now } } : {}),
          decisions: [...(before?.decisions ?? []), { at: now, from: before?.status ?? "absent", to: status, reason: "request" }],
        };
        return publisherAnswer(s);
      },
    },
    {
      method: "GET",
      path: "events",
      handle: (call) => {
        const s = stateOf(call);
        const streams = call.query.getAll("streams[]");
        const types = call.query.getAll("types[]");
        for (const id of streams) if (!streamExists(s, id)) throw fail(400, "unknown-referenced-resource", `Unknown referenced stream "${id}"`, { streamIds: [id] });
        // A stream query includes its child streams, as the core's does.
        const within = (id: string) => streams.some((root) => id === root || id.startsWith(`${root}:`));
        const limit = Number(call.query.get("limit") ?? "20");
        const skip = Number(call.query.get("skip") ?? "0");
        const events = s.events
          .filter((e) => e.trashed !== true && (streams.length === 0 || e.streamIds.some(within)) && (types.length === 0 || types.includes(e.type)))
          .sort((a, b) => b.time - a.time)
          .slice(skip, skip + limit);
        return { events };
      },
    },
    {
      method: "GET",
      path: "events/:id",
      handle: (call) => {
        const event = stateOf(call).events.find((e) => e.id === call.params.id && e.trashed !== true);
        if (event == null) throw fail(404, "unknown-resource", "Unknown event");
        return { event };
      },
    },
    {
      // Answered by the shell's mock first; here for module tests (the harness).
      method: "GET",
      path: "access-info",
      handle: () => ({ id: MOCK_ACCESS_ID, type: "personal", name: "pryv-platform-portal" }),
    },
    {
      method: "POST",
      path: "events",
      handle: (call) => {
        const s = stateOf(call);
        const body = bodyOf(call);
        const streamIds = Array.isArray(body.streamIds) ? body.streamIds.map(String) : [];
        if (streamIds.length === 0 || typeof body.type !== "string") throw fail(400, "invalid-parameters-format", "An event needs streamIds and a type");
        for (const id of streamIds) if (!streamExists(s, id)) throw fail(400, "unknown-referenced-resource", `Unknown referenced stream "${id}"`, { streamIds: [id] });
        // As the core, which processes the revoke after answering (`revokeLater`: the access stays listed until a test drops it).
        if (body.type === "consent/revoke-cmc" && s.revokeLater !== true) {
          const accessId = isObject(body.content) ? body.content.accessId : null;
          s.accesses = s.accesses.filter((a) => a.id !== accessId);
        }
        const now = Date.now() / 1000;
        const event: MockEvent = {
          id: nextId(s, "evt-"),
          streamIds,
          type: body.type,
          content: body.content ?? null,
          time: now,
          created: now,
          createdBy: MOCK_ACCESS_ID,
          modified: now,
          modifiedBy: MOCK_ACCESS_ID,
        };
        s.events.push(event);
        return { event };
      },
    },
    {
      method: "PUT",
      path: "events/:id",
      handle: (call) => {
        const s = stateOf(call);
        const event = s.events.find((e) => e.id === call.params.id && e.trashed !== true);
        if (event == null) throw fail(404, "unknown-resource", "Unknown event");
        const body = bodyOf(call);
        if ("content" in body) event.content = body.content;
        // A time the previous `modified` never equals (two saves within one millisecond included).
        event.modified = Math.max(Date.now() / 1000, event.modified + 0.001);
        event.modifiedBy = MOCK_ACCESS_ID;
        return { event };
      },
    },
    {
      method: "GET",
      path: "streams",
      handle: (call) => {
        const s = stateOf(call);
        const parentId = call.query.get("parentId");
        if (parentId != null && !streamExists(s, parentId)) throw fail(400, "unknown-referenced-resource", `Unknown referenced stream "${parentId}"`);
        return { streams: s.streams.filter((x) => x.parentId === parentId).map((x) => ({ ...x, children: [] })) };
      },
    },
    {
      method: "POST",
      path: "streams",
      handle: (call) => {
        const s = stateOf(call);
        const body = bodyOf(call);
        const id = String(body.id ?? "");
        const parentId = typeof body.parentId === "string" ? body.parentId : null;
        if (id === "") throw fail(400, "invalid-parameters-format", "A stream needs an id");
        const name = String(body.name ?? id);
        // As the core: the id first, then the name among the siblings (`data` names the conflicting key).
        if (streamExists(s, id)) throw fail(409, "item-already-exists", `A stream with id "${id}" already exists`, { id });
        if (s.streams.some((x) => x.parentId === parentId && x.name === name)) throw fail(409, "item-already-exists", `A stream with name "${name}" already exists`, { name });
        if (parentId != null && !streamExists(s, parentId)) throw fail(400, "unknown-referenced-resource", `Unknown referenced stream "${parentId}"`);
        const stream = { id, name, parentId };
        s.streams.push(stream);
        return { stream };
      },
    },
    {
      method: "GET",
      path: "accesses",
      handle: (call) => ({ accesses: stateOf(call).accesses }),
    },
    {
      // `delegations.listDelegates`: answered to the owner's token and to a delegate's.
      method: "GET",
      path: "delegations/delegates",
      handle: (call) => ({ delegates: stateOf(call).delegates }),
    },
  ],
});
