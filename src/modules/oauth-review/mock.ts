import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";
import { reasonProblem } from "./logic";
import type { ClientLogEntry, ClientRowView, Publisher, PublisherLogEntry } from "./types";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table; answers and refusals follow
 * the core's review methods: `limit` (1 to 1000) / `skip` paging, the review
 * queue, the digest-guarded approval (400 without a digest, 409 when the row
 * changed), the reason rules, publisher decisions. The region rule is not
 * mocked (every mock administrator acts at scope `platform`).
 */

const LIMIT_MAX = 1000;
const ORIGINS = ["operator", "metadata-document", "developer"];
const STATUSES = ["active", "suspended", "review"];
const LEVELS = ["nonValidated", "publisherValidated", "appValidated"];
const PUBLISHER_STATUSES = ["none", "pending", "validated", "suspended"];
/** Fields left out of the review digest (the review state itself, the submission waiting, the testers). */
const NOT_VETTED = new Set(["status", "statusLog", "validation", "pending", "testers", "updatedAt"]);
/** The fields a developer's draft sets (the core's registration fields). */
const DEVELOPER_FIELDS = [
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
];

/** A draft event of a developer's account, as its home core reads it. */
export interface MockDraft {
  eventId: string;
  /** The event's `modified` (seconds). */
  modified: number;
  content: Record<string, unknown>;
  /** Deleted, trashed, moved or retyped. */
  gone?: boolean;
}

export interface OauthMockState {
  clients: Record<string, ClientRowView>;
  publishers: Record<string, Omit<Publisher, "userId">>;
  /** Draft events of the developers' accounts, by event id. */
  drafts: Record<string, MockDraft>;
  /** The home core of each developer account (absent: the first core). */
  homeCores: Record<string, string>;
  /** `oauth.clientRegistration.audiences` of the platform. */
  audiences: string[];
  /** Answer the list as a core release without the level, region and owner filters (no `total`, no `metadataUrl`). */
  olderList?: boolean;
  /** Active delegates (account ids) of each account, as its home core reads its delegation records. */
  delegates?: Record<string, string[]>;
  /** Accounts with a delegate recorded by username only that the home core cannot resolve. */
  unverified?: string[];
  /** Active team members (account ids) of each account, as its home core reads its membership accesses. */
  members?: Record<string, string[]>;
  /** Accounts with a membership recorded without account id whose member the home core cannot resolve. */
  membershipUnverified?: string[];
  /** Accounts one of whose members (on the home core) has a delegate recorded without account id that the home core cannot resolve. */
  memberDelegationUnverified?: string[];
  /** Accounts whose home core cannot read the delegation records or memberships now (503). */
  checkUnavailable?: string[];
  [key: string]: unknown;
}

/** The row key of the seed's metadata-document client (`url~<40 hex>`, as the core keys it). */
export const METADATA_CLIENT_KEY = "url~5f0c1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b";

const T0 = 1_760_000_000_000;

/** The mock's review digest: a hash over the row's reviewed fields (the core uses SHA-256 over its own list). */
export function mockDigest(row: ClientRowView): string {
  const vetted = Object.keys(row)
    .filter((k) => !NOT_VETTED.has(k))
    .sort()
    .map((k) => [k, row[k]]);
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(vetted)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `mock-${h.toString(16).padStart(8, "0")}`;
}

/** The developer's fields of a row (what a draft holds). */
function developerFields(row: ClientRowView): Record<string, unknown> {
  return Object.fromEntries(DEVELOPER_FIELDS.filter((k) => row[k] != null).map((k) => [k, row[k]]));
}

/** The row a draft gives: every developer field from the draft, the rest from the row (never the secret, owner, origin, kind, regions). */
function applyDraft(row: ClientRowView, content: Record<string, unknown>): ClientRowView {
  const next: ClientRowView = { ...row };
  for (const k of DEVELOPER_FIELDS) delete next[k];
  for (const k of DEVELOPER_FIELDS) if (content[k] != null) next[k] = content[k];
  return next;
}

function seed(): OauthMockState {
  const reviewed: ClientRowView = {
    clientId: "dev-step-counter",
    kind: "registry",
    origin: "developer",
    owner: { userId: "id-dev-alice" },
    name: "Step counter",
    redirectUris: ["https://steps.example/callback"],
    scope: ["read:steps"],
    regions: ["eu"],
    status: "active",
    updatedAt: T0,
  };
  reviewed.validation = { app: { v: 1, at: T0 + 1000, by: "id-owner", digest: mockDigest(reviewed) } };
  reviewed.statusLog = [{ at: T0 + 1000, by: "id-owner", from: "active", to: "active", reason: "validate" }];
  const clients: ClientRowView[] = [
    {
      clientId: "app-diary",
      kind: "registry",
      origin: "operator",
      name: "Diary",
      redirectUris: ["https://diary.example/callback"],
      scope: ["read:diary", "contribute:diary"],
      clientSecretHash: "(set)",
      status: "active",
      updatedAt: T0,
    },
    {
      clientId: "dev-sleep-tracker",
      kind: "registry",
      origin: "developer",
      owner: { userId: "id-dev-alice" },
      name: { en: "Sleep tracker", fr: "Suivi du sommeil" },
      redirectUris: ["https://sleep.example/callback"],
      scope: ["read:sleep"],
      regions: ["eu"],
      status: "active",
      updatedAt: T0 + 2000,
    },
    reviewed,
    {
      clientId: "lab-results",
      kind: "registry",
      origin: "operator",
      name: "Lab results",
      redirectUris: ["https://lab.example/new-callback"],
      scope: ["read:lab"],
      status: "review",
      updatedAt: T0 + 3000,
      statusLog: [{ at: T0 + 3000, by: "cli:operator", from: "active", to: "review", reason: "review", fields: ["redirectUris"] }],
    },
    {
      clientId: "dev-mood-diary",
      kind: "registry",
      origin: "developer",
      owner: { userId: "id-dev-bob" },
      name: "Mood diary",
      redirectUris: ["https://mood.example/callback"],
      scope: ["read:mood"],
      status: "suspended",
      updatedAt: T0 + 4000,
      statusLog: [{ at: T0 + 4000, by: "id-owner", from: "active", to: "suspended", reason: "suspend", note: "Complaint received" }],
    },
    {
      clientId: METADATA_CLIENT_KEY,
      kind: "registry",
      origin: "metadata-document",
      name: "Example agent",
      metadataUrl: "https://agent.example/client.json",
      status: "active",
      updatedAt: T0 + 5000,
    },
  ];
  // A reviewed app waiting with a submission (not applied: users keep the reviewed version).
  const heart: ClientRowView = {
    clientId: "dev-heart-log",
    kind: "registry",
    origin: "developer",
    owner: { userId: "id-dev-alice" },
    name: "Heart log",
    redirectUris: ["https://heart.example/callback"],
    scope: ["read:heart"],
    allowedAudiences: ["https://api.mock.test/"],
    grantTypes: ["authorization_code", "refresh_token"],
    tokenEndpointAuthMethod: "none",
    status: "active",
    updatedAt: T0 + 6000,
  };
  heart.validation = { app: { v: 1, at: T0 + 6000, by: "id-owner", digest: mockDigest(heart) } };
  heart.statusLog = [{ at: T0 + 6000, by: "id-owner", from: "active", to: "active", reason: "validate" }];
  const heartDraft = { ...developerFields(heart), redirectUris: ["https://heart.example/callback", "https://heart.example/v2/callback"], scope: ["read:heart", "read:steps"] };
  heart.pending = { digest: mockDigest(applyDraft(heart, heartDraft)), submittedAt: T0 + 7000, by: "id-dev-alice", eventId: "evt-heart-draft", eventModified: T0 / 1000 + 7 };
  // An app without a standing review: its submission applied at submit; its owner's account is on the second core.
  const water: ClientRowView = {
    clientId: "dev-water-log",
    kind: "registry",
    origin: "developer",
    owner: { userId: "id-dev-bob" },
    name: "Water log",
    redirectUris: ["https://water.example/callback"],
    scope: ["read:water"],
    allowedAudiences: ["https://api.mock.test/"],
    grantTypes: ["authorization_code", "refresh_token"],
    tokenEndpointAuthMethod: "none",
    status: "active",
    updatedAt: T0 + 8000,
    statusLog: [{ at: T0 + 8000, by: "id-dev-bob", from: "active", to: "active", reason: "developer-submit", fields: ["scope"] }],
  };
  water.pending = { digest: mockDigest(water), submittedAt: T0 + 8000, by: "delegate:rel-1", eventId: "evt-water-draft", eventModified: T0 / 1000 + 8 };
  clients.push(heart, water);
  return {
    drafts: {
      "evt-heart-draft": { eventId: "evt-heart-draft", modified: T0 / 1000 + 7, content: heartDraft },
      "evt-water-draft": { eventId: "evt-water-draft", modified: T0 / 1000 + 8, content: developerFields(water) },
    },
    homeCores: { "id-dev-bob": "core-b" },
    audiences: ["https://api.mock.test/"],
    clients: Object.fromEntries(clients.map((c) => [c.clientId, c])),
    publishers: {
      "id-dev-alice": {
        status: "validated",
        displayName: "Alice Health",
        updatedAt: T0,
        statusLog: [{ at: T0, by: "id-owner", from: "absent", to: "validated", reason: "Contract signed" }],
      },
      "id-dev-bob": {
        status: "pending",
        updatedAt: T0 + 100,
        statusLog: [{ at: T0 + 100, by: "id-owner", from: "absent", to: "pending", reason: "Asked by email" }],
      },
    },
  };
}

const stateOf = (call: MockCall) => call.state as OauthMockState;
const badParams = (message: string, data: unknown = null) => new ApiError(400, "invalid-parameters-format", message, data);
const notFound = (what: string) => new ApiError(404, "unknown-resource", `Unknown ${what}`);
const actor = (call: MockCall) => `id-${call.username ?? "admin"}`;

function unknownParams(call: MockCall, known: string[], body: Record<string, unknown> = {}) {
  const extra = [...call.query.keys(), ...Object.keys(body)].filter((k) => !known.includes(k));
  if (extra.length > 0) throw badParams(`Unknown parameter(s): ${extra.join(", ")}.`, { parameters: extra });
}

function page(call: MockCall): { limit: number | null; skip: number } {
  const int = (v: string | null) => (v != null && /^\d{1,9}$/.test(v) ? Number(v) : NaN);
  const limit = call.query.has("limit") ? int(call.query.get("limit")) : null;
  const skip = call.query.has("skip") ? int(call.query.get("skip")) : 0;
  if (limit != null && !(limit >= 1 && limit <= LIMIT_MAX)) throw badParams(`\`limit\` must be an integer from 1 to ${LIMIT_MAX}.`);
  if (!(skip >= 0)) throw badParams("`skip` must be an integer, 0 or more.");
  return { limit, skip };
}

function reviewStands(row: ClientRowView): boolean {
  return typeof row.validation?.app?.digest === "string" && row.validation.app.digest === mockDigest(row);
}

function validationOf(state: OauthMockState, row: ClientRowView) {
  if (row.origin === "metadata-document") return { level: "nonValidated" };
  if (row.origin !== "developer") return { level: "appValidated" };
  const pub = row.owner != null ? state.publishers[row.owner.userId] : undefined;
  const validated = pub?.status === "validated";
  const publisher = pub != null ? { publisher: { ...(validated && pub.displayName != null ? { name: pub.displayName } : {}), validated } } : {};
  if (reviewStands(row)) return { level: "appValidated", ...publisher, validatedAt: row.validation?.app?.at };
  return { level: validated ? "publisherValidated" : "nonValidated", ...publisher };
}

function reviewOf(state: OauthMockState, row: ClientRowView) {
  const stands = reviewStands(row);
  return {
    validation: validationOf(state, row),
    digest: mockDigest(row),
    reviewStands: stands,
    inQueue: (row.origin === "developer" && (!stands || row.pending != null)) || (row.status ?? "active") === "review",
  };
}

function answer(state: OauthMockState, row: ClientRowView) {
  return { client: row, ...reviewOf(state, row) };
}

function clientOr404(call: MockCall): ClientRowView {
  const row = stateOf(call).clients[call.params.clientId];
  if (row == null) throw notFound("oauth client");
  return row;
}

function bodyOf(call: MockCall): Record<string, unknown> {
  return call.body != null && typeof call.body === "object" && !Array.isArray(call.body) ? (call.body as Record<string, unknown>) : {};
}

function reasonOf(body: Record<string, unknown>, required: boolean): string | null {
  if (body.reason == null && !required) return null;
  const r = body.reason;
  if (typeof r !== "string" || reasonProblem(r) != null) {
    throw badParams("`reason` must be a non-empty text of at most 500 characters, no control characters.");
  }
  return r;
}

function unapproved(row: ClientRowView): boolean {
  const log = row.statusLog ?? [];
  const last = log.map((e) => e.reason).lastIndexOf("approve");
  return log.slice(last + 1).some((e) => e.reason === "review");
}

function holdsChanges(row: ClientRowView): boolean {
  if (row.kind !== "registry") return false;
  const status = row.status ?? "active";
  return status === "review" || (status === "suspended" && unapproved(row));
}

function withEntry(row: ClientRowView, entry: Omit<ClientLogEntry, "at" | "by">, call: MockCall, note: string | null): ClientRowView {
  const log = [...(row.statusLog ?? []), { at: Date.now(), by: actor(call), ...entry, ...(note != null ? { note } : {}) }];
  return { ...row, statusLog: log.slice(-50) };
}

/** The home core of an account (absent from `homeCores`: the first core). */
function homeOf(call: MockCall, userId: string): string | undefined {
  return stateOf(call).homeCores[userId] ?? call.cores[0]?.id;
}

/** The core's wording of each conflict reason (in its message). */
const CONFLICT_TEXT: Record<string, string> = {
  "own-account": "the reviewing administrator's account is the owner",
  "delegate-of-owner": "the reviewing administrator's account is an active delegate of the owner",
  "delegation-unverified": "a delegate of the owner could not be told apart from the reviewing administrator's account",
  "member-of-owner": "the reviewing administrator's account is a member of the owner's account",
  "membership-unverified": "a member of the owner's account could not be told apart from the reviewing administrator's account",
  "delegate-of-member": "the reviewing administrator's account is an active delegate of a member of the owner's account",
  "member-delegation-unverified": "a delegate of a member of the owner's account could not be told apart from the reviewing administrator's account",
};

/**
 * Separation of duties, as the core checks it for an administrator session
 * (every caller of the mock is one): the reviewer's own account (decided on
 * any core), then, on the owner's home core only, the owner's delegates, its
 * team members (memberships), and the active delegates of the members whose
 * account is on that core (a member on another core is not read).
 * Every other core answers 421 `not-home-core` (`data.check:
 * 'review-conflict'`), having written nothing; a home core that cannot read
 * the delegation records answers 503 `review-conflict-unavailable`.
 */
function reviewConflict(call: MockCall, ownerId: string | undefined, data: Record<string, string>, subject: string, developer = false): void {
  if (call.username == null) return;
  const s = stateOf(call);
  const reviewer = `id-${call.username}`;
  const refuse = (reason: string): never => {
    throw new ApiError(403, "review-conflict-of-interest", `This review act is refused: ${CONFLICT_TEXT[reason] ?? reason} (reason ${reason}). Another reviewer decides.`, { ...data, reason });
  };
  // A developer's client always names its owner: one that does not is never cleared.
  if (ownerId == null || ownerId === "") {
    if (developer) refuse("delegation-unverified");
    return;
  }
  if (reviewer === ownerId) refuse("own-account");
  if (call.core?.id !== homeOf(call, ownerId)) {
    throw new ApiError(421, "not-home-core", `The account that owns ${subject} is not on this core: its home core serves this request.`, { ...data, check: "review-conflict" });
  }
  if ((s.checkUnavailable ?? []).includes(ownerId)) {
    throw new ApiError(503, "review-conflict-unavailable", `Whether the reviewing administrator is related to the owner of ${subject} could not be checked: nothing was done, retry later.`, { ...data, check: "review-conflict" });
  }
  if ((s.delegates?.[ownerId] ?? []).includes(reviewer)) refuse("delegate-of-owner");
  if ((s.unverified ?? []).includes(ownerId)) refuse("delegation-unverified");
  // Then the owner's team members (any team, any level), after the delegates.
  if ((s.members?.[ownerId] ?? []).includes(reviewer)) refuse("member-of-owner");
  if ((s.membershipUnverified ?? []).includes(ownerId)) refuse("membership-unverified");
  // Last, the active delegates of the members on the owner's home core; a match decides first.
  const home = homeOf(call, ownerId);
  const localMembers = (s.members?.[ownerId] ?? []).filter((m) => m !== ownerId && homeOf(call, m) === home);
  if (localMembers.some((m) => (s.delegates?.[m] ?? []).includes(reviewer))) refuse("delegate-of-member");
  if ((s.memberDelegationUnverified ?? []).includes(ownerId)) refuse("member-delegation-unverified");
}

/** One act: params checked, the row read, `decide` answers the next row (or null: unchanged). `separation`: checked for a conflict of interest. */
function act(
  known: string[],
  required: boolean,
  decide: (row: ClientRowView, call: MockCall, note: string | null, body: Record<string, unknown>) => ClientRowView | null,
  separation = true,
) {
  return (call: MockCall) => {
    const body = bodyOf(call);
    unknownParams(call, ["reason", ...known], body);
    const row = clientOr404(call);
    if (separation) reviewConflict(call, row.owner?.userId, { clientId: row.clientId }, "this application", row.origin === "developer");
    const note = reasonOf(body, required);
    const next = decide(row, call, note, body);
    const state = stateOf(call);
    if (next != null) state.clients[row.clientId] = next;
    return { ...answer(state, next ?? row), changed: next != null };
  };
}

/** The 421 of a submission act on a core that does not hold the owner's account. */
function homeCoreOnly(call: MockCall, row: ClientRowView): void {
  if (call.core?.id !== homeOf(call, row.owner?.userId ?? "")) {
    throw new ApiError(421, "not-home-core", "The account that owns this application is not on this core: its home core serves this request.", { clientId: row.clientId });
  }
}

/** The submission of a developer's client read again on the live row (the core's `readSubmission`). */
function readSubmission(state: OauthMockState, row: ClientRowView) {
  const pending = row.pending;
  if (pending == null) throw new ApiError(409, "no-submission", `The client "${row.clientId}" has no submission waiting for a reviewer.`, { clientId: row.clientId });
  const draft = state.drafts[pending.eventId];
  if (draft == null || draft.gone === true) {
    throw new ApiError(409, "submission-gone", `The client "${row.clientId}" its submitted draft is no longer a draft of the application's stream.`, { clientId: row.clientId });
  }
  const problems = Array.isArray(draft.content.redirectUris) && draft.content.redirectUris.length > 0 ? [] : ["redirectUris: 1 to 20 URIs are required"];
  if (problems.length > 0) {
    throw new ApiError(400, "invalid-submission", `The client "${row.clientId}" its submitted draft is refused by the registration rules (${problems.join("; ")}).`, { clientId: row.clientId, problems });
  }
  const candidate = applyDraft(row, draft.content);
  const digest = mockDigest(candidate);
  const fields = [...DEVELOPER_FIELDS, "regions"].filter((k) => JSON.stringify(row[k] ?? null) !== JSON.stringify(candidate[k] ?? null));
  const audiences = Array.isArray(candidate.allowedAudiences) ? (candidate.allowedAudiences as unknown[]).map(String) : [];
  return {
    pending,
    candidate,
    digest,
    matches: digest === pending.digest,
    changedSinceSubmit: draft.modified !== pending.eventModified,
    applied: mockDigest(row) === pending.digest,
    fields,
    audiencesOutsideBound: audiences.filter((a) => !state.audiences.includes(a)),
  };
}

const notApplicable = (row: ClientRowView) =>
  new ApiError(400, "invalid-operation", `The client "${row.clientId}" ${row.origin === "metadata-document" ? "is a metadata-document client" : "was registered by the operator: it is appValidated by rule"}.`, {
    clientId: row.clientId,
  });

export default defineMock({
  seed,
  admin: [
    {
      method: "GET",
      path: "admin/oauth/clients",
      permission: "oauthClients:read",
      handle: (call) => {
        const state = stateOf(call);
        const older = state.olderList === true;
        unknownParams(call, ["queue", "pending", "origin", "status", ...(older ? [] : ["level", "region", "owner"]), "limit", "skip"]);
        const { limit, skip } = page(call);
        const queue = call.query.get("queue");
        const origin = call.query.get("origin");
        const status = call.query.get("status");
        const level = call.query.get("level");
        const region = call.query.get("region");
        const owner = call.query.get("owner");
        if (queue != null && !["true", "false"].includes(queue)) throw badParams("`queue` must be true or false.", { queue });
        if (origin != null && !ORIGINS.includes(origin)) throw badParams(`\`origin\` must be one of: ${ORIGINS.join(", ")}.`, { origin });
        if (status != null && !STATUSES.includes(status)) throw badParams(`\`status\` must be one of: ${STATUSES.join(", ")}.`, { status });
        if (level != null && !LEVELS.includes(level)) throw badParams(`\`level\` must be one of: ${LEVELS.join(", ")}.`, { level });
        if (region != null && !(region === "-" || /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(region))) {
          throw badParams("`region` must be a region key, or `-` for the clients listing no region.", { region });
        }
        if (owner != null && !/^[A-Za-z0-9.~-]{1,64}$/.test(owner)) throw badParams("`owner` must be an account id.", { owner });
        const rows = Object.values(state.clients)
          .filter((c) => origin == null || (c.origin ?? "operator") === origin)
          .filter((c) => status == null || (c.status ?? "active") === status)
          .filter((c) => owner == null || c.owner?.userId === owner)
          .filter((c) => region == null || (region === "-" ? (c.regions ?? []).length === 0 : (c.regions ?? []).includes(region)))
          .map((c) => ({
            // An older core listed a metadata-document client by its URL.
            clientId: older && c.origin === "metadata-document" && typeof c.metadataUrl === "string" ? c.metadataUrl : c.clientId,
            kind: c.kind ?? "app-account",
            origin: c.origin ?? "operator",
            ...(!older && c.origin === "metadata-document" && typeof c.metadataUrl === "string" ? { metadataUrl: c.metadataUrl } : {}),
            ...(c.owner != null ? { owner: c.owner } : {}),
            name: c.name ?? c.clientName ?? null,
            status: c.status ?? "active",
            ...(c.regions?.length ? { regions: c.regions } : {}),
            ...(c.pending != null ? { pending: { digest: c.pending.digest, submittedAt: c.pending.submittedAt, by: c.pending.by } } : {}),
            updatedAt: c.updatedAt,
            ...reviewOf(state, c),
          }))
          .filter((c) => level == null || c.validation.level === level)
          .filter((c) => queue !== "true" || c.inQueue);
        const clients = rows.slice(skip, limit == null ? undefined : skip + limit);
        return older ? { clients } : { clients, total: rows.length };
      },
    },
    {
      method: "GET",
      path: "admin/oauth/clients/:clientId",
      permission: "oauthClients:read",
      handle: (call) => answer(stateOf(call), clientOr404(call)),
    },
    {
      method: "POST",
      path: "admin/oauth/clients/:clientId/approve",
      permission: "oauthClients:review",
      handle: act(["digest"], false, (row, call, note, body) => {
        const approves = holdsChanges(row);
        if (row.origin !== "developer" && !approves) throw notApplicable(row);
        if (typeof body.digest !== "string" || body.digest === "") {
          throw badParams("`digest` (the review digest shown for the client) is required.", { clientId: row.clientId });
        }
        if (body.digest !== mockDigest(row)) {
          throw new ApiError(409, "stale-resource", "Stale oauth client reference: refetch and retry with the current head id.", { clientId: row.clientId });
        }
        let next: ClientRowView = { ...row };
        if (approves) {
          const from = row.status ?? "active";
          const to = from === "suspended" ? "suspended" : "active";
          next = withEntry({ ...next, status: to }, { from, to, reason: "approve" }, call, note);
        }
        if (row.origin === "developer") {
          const status = next.status ?? "active";
          next = withEntry({ ...next, validation: { app: { v: 1, at: Date.now(), by: actor(call), digest: mockDigest(row) } } }, { from: status, to: status, reason: "validate" }, call, note);
          // A submission whose content is the row's is approved with it.
          if (row.pending?.digest === mockDigest(row)) delete next.pending;
        }
        return next;
      }),
    },
    {
      method: "POST",
      path: "admin/oauth/clients/:clientId/unvalidate",
      permission: "oauthClients:review",
      handle: act([], true, (row, call, note) => {
        if (row.origin !== "developer") throw notApplicable(row);
        if (row.validation?.app == null) return null;
        const next = { ...row };
        delete next.validation;
        const status = row.status ?? "active";
        return withEntry(next, { from: status, to: status, reason: "unvalidate" }, call, note);
      }),
    },
    {
      method: "POST",
      path: "admin/oauth/clients/:clientId/suspend",
      permission: "oauthClients:review",
      handle: act([], true, (row, call, note) => {
        const from = row.status ?? "active";
        if (from === "suspended") return null;
        return withEntry({ ...row, status: "suspended", updatedAt: Date.now() }, { from, to: "suspended", reason: "suspend" }, call, note);
        // Suspending only stops a client: open to any reviewer, on any core.
      }, false),
    },
    {
      method: "POST",
      path: "admin/oauth/clients/:clientId/resume",
      permission: "oauthClients:review",
      handle: act([], false, (row, call, note) => {
        const from = row.status ?? "active";
        if (from === "review") {
          throw new ApiError(400, "invalid-operation", `The client "${row.clientId}" is under review: approve it first.`, { clientId: row.clientId, status: "review" });
        }
        if (from === "suspended" && row.kind === "registry" && unapproved(row)) {
          throw new ApiError(400, "invalid-operation", `The client "${row.clientId}" changes made while the client was suspended are not approved: approve them first.`, {
            clientId: row.clientId,
            status: "suspended",
          });
        }
        if (from === "active") return null;
        return withEntry({ ...row, status: "active", updatedAt: Date.now() }, { from, to: "active", reason: "resume" }, call, note);
      }),
    },
    {
      method: "GET",
      path: "admin/oauth/clients/:clientId/submission",
      permission: "oauthClients:read",
      handle: (call) => {
        const state = stateOf(call);
        const row = clientOr404(call);
        if (row.origin !== "developer" || row.pending == null) throw notFound("submission");
        homeCoreOnly(call, row);
        const s = readSubmission(state, row);
        return {
          ...answer(state, row),
          submission: {
            pending: s.pending,
            digest: s.digest,
            matches: s.matches,
            changedSinceSubmit: s.changedSinceSubmit,
            applied: s.applied,
            fields: s.fields,
            audiencesOutsideBound: s.audiencesOutsideBound,
            diff: Object.fromEntries(s.fields.map((f) => [f, { from: row[f] ?? null, to: s.candidate[f] ?? null }])),
            candidate: s.candidate,
          },
        };
      },
    },
    {
      method: "POST",
      path: "admin/oauth/clients/:clientId/submission/approve",
      permission: "oauthClients:review",
      handle: act(["digest"], false, (row, call, note, body) => {
        if (row.origin !== "developer") throw notApplicable(row);
        if (row.pending == null) throw new ApiError(409, "no-submission", `The client "${row.clientId}" has no submission waiting for a reviewer.`, { clientId: row.clientId });
        homeCoreOnly(call, row);
        if (typeof body.digest !== "string" || body.digest === "") throw badParams("`digest` (the review digest shown for the client) is required.", { clientId: row.clientId });
        if (body.digest !== row.pending.digest) throw new ApiError(409, "stale-resource", "Stale oauth client reference: refetch and retry with the current head id.", { clientId: row.clientId });
        const s = readSubmission(stateOf(call), row);
        if (!s.matches || s.changedSinceSubmit) {
          throw new ApiError(409, "submission-changed", `The client "${row.clientId}" its submitted draft was changed after the submission.`, { clientId: row.clientId });
        }
        if (s.audiencesOutsideBound.length > 0) {
          throw new ApiError(400, "invalid-submission", `The client "${row.clientId}" its submitted draft lists audiences the platform no longer offers.`, {
            clientId: row.clientId,
            audiences: s.audiencesOutsideBound,
          });
        }
        let next: ClientRowView = { ...s.candidate };
        delete next.pending;
        if (holdsChanges(row)) {
          const from = row.status ?? "active";
          const to = from === "suspended" ? "suspended" : "active";
          next = withEntry({ ...next, status: to }, { from, to, reason: "approve" }, call, note);
        }
        const status = next.status ?? "active";
        return withEntry(
          { ...next, validation: { app: { v: 1, at: Date.now(), by: actor(call), digest: mockDigest(next) } }, updatedAt: Date.now() },
          { from: status, to: status, reason: "validate", ...(s.fields.length > 0 ? { fields: s.fields } : {}) },
          call,
          note,
        );
      }),
    },
    {
      method: "POST",
      path: "admin/oauth/clients/:clientId/submission/reject",
      permission: "oauthClients:review",
      handle: (call) => {
        const body = bodyOf(call);
        unknownParams(call, ["reason", "digest"], body);
        const row = clientOr404(call);
        reviewConflict(call, row.owner?.userId, { clientId: row.clientId }, "this application", row.origin === "developer");
        const note = reasonOf(body, true);
        if (row.origin !== "developer") throw notApplicable(row);
        if (row.pending == null) throw new ApiError(409, "no-submission", `The client "${row.clientId}" has no submission waiting for a reviewer.`, { clientId: row.clientId });
        if (typeof body.digest !== "string" || body.digest === "") throw badParams("`digest` (the review digest shown for the client) is required.", { clientId: row.clientId });
        if (body.digest !== row.pending.digest) throw new ApiError(409, "stale-resource", "Stale oauth client reference: refetch and retry with the current head id.", { clientId: row.clientId });
        const state = stateOf(call);
        const applied = mockDigest(row) === row.pending.digest;
        const next: ClientRowView = { ...row, updatedAt: Date.now() };
        delete next.pending;
        const status = row.status ?? "active";
        state.clients[row.clientId] = withEntry(next, { from: status, to: status, reason: "reject" }, call, note);
        return { ...answer(state, state.clients[row.clientId]), changed: true, applied };
      },
    },
    {
      method: "GET",
      path: "admin/oauth/publishers",
      permission: "publishers:read",
      handle: (call) => {
        unknownParams(call, ["status", "limit", "skip"]);
        const { limit, skip } = page(call);
        const status = call.query.get("status");
        if (status != null && !PUBLISHER_STATUSES.includes(status)) throw badParams(`\`status\` must be one of: ${PUBLISHER_STATUSES.join(", ")}.`);
        const rows = Object.entries(stateOf(call).publishers)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .filter(([, p]) => status == null || p.status === status)
          .map(([userId, p]) => ({
            userId,
            status: p.status,
            ...(p.displayName != null ? { displayName: p.displayName } : {}),
            ...(p.regions != null ? { regions: p.regions } : {}),
            ...(p.updatedAt != null ? { updatedAt: p.updatedAt } : {}),
          }));
        return { publishers: rows.slice(skip, limit == null ? undefined : skip + limit) };
      },
    },
    {
      method: "GET",
      path: "admin/oauth/publishers/:userId",
      permission: "publishers:read",
      handle: (call) => {
        const row = stateOf(call).publishers[call.params.userId];
        if (row == null) throw notFound("publisher");
        return { publisher: { userId: call.params.userId, ...row, statusLog: row.statusLog ?? [] } };
      },
    },
    {
      method: "PUT",
      path: "admin/oauth/publishers/:userId",
      permission: "publishers:review",
      handle: (call) => {
        const body = bodyOf(call);
        unknownParams(call, ["status", "displayName", "regions", "reason"], body);
        const userId = call.params.userId;
        if (!/^[A-Za-z0-9.~-]{1,64}$/.test(userId)) throw badParams("The publisher id (an account id) must be 1 to 64 of A-Z a-z 0-9 . ~ -.");
        reviewConflict(call, userId, { publisherUserId: userId }, "the publisher row");
        if (!PUBLISHER_STATUSES.includes(body.status as string)) throw badParams(`\`status\` must be one of: ${PUBLISHER_STATUSES.join(", ")}.`);
        if (body.displayName != null && (typeof body.displayName !== "string" || body.displayName.trim() === "" || body.displayName.length > 128)) {
          throw badParams("displayName must be a non-empty text of at most 128 characters.");
        }
        if (body.regions != null && (!Array.isArray(body.regions) || body.regions.length === 0 || body.regions.some((r) => typeof r !== "string" || r === ""))) {
          throw badParams("`regions` must be a list of 1 to 32 region keys.");
        }
        const reason = reasonOf(body, true) as string;
        const state = stateOf(call);
        const before = state.publishers[userId];
        const next: Omit<Publisher, "userId"> = { status: body.status as Publisher["status"] };
        const displayName = body.displayName === undefined ? before?.displayName : (body.displayName as string | null);
        if (displayName != null) next.displayName = displayName;
        const regions = body.regions === undefined ? before?.regions : (body.regions as string[] | null);
        if (regions != null) next.regions = regions;
        const entry: PublisherLogEntry = { at: Date.now(), by: actor(call), from: before?.status ?? "absent", to: next.status, reason };
        next.statusLog = [...(before?.statusLog ?? []), entry].slice(-50);
        next.updatedAt = entry.at;
        state.publishers[userId] = next;
        return { publisher: { userId, ...next } };
      },
    },
  ],
});
