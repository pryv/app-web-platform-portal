import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the overview (`npm run dev:mock`, tests), with the server's
 * shapes. `GET admin/cores` lists each core with its release, its accounts,
 * its secrets' fingerprints (to `config:security` only), whether it takes new
 * accounts and why not (`closed` by an administrator, `closedInFiles`,
 * `joined`), and its place in the hostings hierarchy (`place`, `hierarchy`).
 * `PUT admin/cores/:coreId/availability` `{ available }` closes or reopens a
 * core (`cores:write` at the gate, `cores:availability` in the method: 403
 * `{ permission }` without it; a recent second factor; 409 `core-closed-in-files` and
 * `core-not-joined` before the second factor is asked) and answers
 * `{ core: { id, available, closed, closedAt?, closedBy?, closedInFiles, joined } }`.
 *
 * The hierarchy here is the cores' files' one: a change made in the
 * platform configuration mock does not move the places shown here.
 */

export interface OverviewMockState {
  /** Cores an administrator closed, with when and by whom. */
  closed: Record<string, { at: number; by: string }>;
  /** Cores whose files say `core.available: false`. */
  closedInFiles: string[];
  /** Cores pre-registered, not joined yet. */
  notJoined: string[];
  /** The hostings hierarchy the answering core reads (null: none). */
  hostings: { regions: Record<string, { zones?: Record<string, { hostings?: Record<string, unknown> }> }> } | null;
}

export function seedOverview(): OverviewMockState {
  return {
    closed: {},
    closedInFiles: [],
    notJoined: [],
    hostings: { regions: { europe: { zones: { "eu-west": { hostings: { "eu-1": {}, "eu-2": {} } } } } } },
  };
}

function stateOf(call: MockCall): OverviewMockState {
  const s = call.state as Partial<OverviewMockState>;
  if (s.closed == null) Object.assign(s, seedOverview());
  return s as OverviewMockState;
}

function placeOf(s: OverviewMockState, hosting: string): { region: string; zone: string } | null {
  for (const [region, r] of Object.entries(s.hostings?.regions ?? {})) {
    for (const [zone, z] of Object.entries(r.zones ?? {})) if (Object.prototype.hasOwnProperty.call(z.hostings ?? {}, hosting)) return { region, zone };
  }
  return null;
}

function availabilityView(s: OverviewMockState, id: string, filesAvailable: boolean) {
  const closure = s.closed[id];
  const closedInFiles = s.closedInFiles.includes(id) || !filesAvailable;
  const joined = !s.notJoined.includes(id);
  return {
    id,
    available: joined && !closedInFiles && closure == null,
    closed: closure != null,
    ...(closure != null ? { closedAt: closure.at, closedBy: closure.by } : {}),
    closedInFiles,
    joined,
  };
}

function coreOf(call: MockCall) {
  const core = call.cores.find((c) => c.id === call.params.coreId);
  if (core == null) throw new ApiError(404, "unknown-resource", `Unknown core "${call.params.coreId}"`);
  return core;
}

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/cores",
      permission: "cores:read",
      handle(call) {
        const s = stateOf(call);
        // Each core's secrets' fingerprints to `config:security` only.
        const fingerprints = call.permissions.includes("config:security") ? { "auth.adminAccessKey": "1a2b3c4d", "cluster.peerKey": "5e6f7a8b" } : {};
        return {
          cores: call.cores.map((c, i) => ({
            ...c,
            ...availabilityView(s, c.id, c.available),
            place: placeOf(s, c.hosting ?? "default"),
            hierarchy: s.hostings != null,
            userCount: 10 * (i + 1),
            // The release the core list gives each core (the mock scenario's), else one for all.
            release: c.release !== undefined ? c.release : "2.0.0-mock",
            secretFingerprints: fingerprints,
            // Every core of the mock seals its own secrets with its own key (the owner sees no shared key).
            secretsKey: true,
            secretsKeySharedWith: [],
          })),
        };
      },
    },
    {
      method: "PUT",
      path: "admin/cores/:coreId/availability",
      permission: "cores:write",
      stepUp: true,
      // As the core: the shape, the unknown core and the refusals of an opening come before the second factor.
      check(call) {
        const s = stateOf(call);
        const body = (call.body ?? {}) as Record<string, unknown>;
        if (typeof body.available !== "boolean" || Object.keys(body).some((k) => k !== "available")) {
          throw new ApiError(400, "invalid-parameters-format", 'The body must be `{ "available": true | false }`.', { coreId: call.params.coreId });
        }
        // Besides `cores:write` (the gate): the lockable `cores:availability`.
        if (!call.permissions.includes("cores:availability")) {
          throw new ApiError(403, "forbidden", 'Opening or closing a core to new accounts also needs the permission "cores:availability" from a role granted at scope platform.', {
            permission: "cores:availability",
          });
        }
        const core = coreOf(call);
        if (body.available !== true) return;
        if (s.notJoined.includes(core.id)) throw new ApiError(409, "core-not-joined", `Core "${core.id}" did not join yet: its join acknowledgement opens it.`, { coreId: core.id });
        if (s.closedInFiles.includes(core.id) || !core.available) {
          throw new ApiError(409, "core-closed-in-files", `Core "${core.id}" is closed to new accounts in its own configuration files (core.available: false).`, { coreId: core.id });
        }
      },
      handle(call) {
        const s = stateOf(call);
        const core = coreOf(call);
        if (!call.stepUpFresh) throw new ApiError(403, "forbidden", "This act needs a recent second factor.", { stepUp: true });
        if ((call.body as { available: boolean }).available) delete s.closed[core.id];
        else s.closed[core.id] ??= { at: Date.now(), by: `id-${call.username ?? "owner"}` };
        return { core: availabilityView(s, core.id, core.available) };
      },
    },
  ],
  seed: () => seedOverview() as unknown as Record<string, unknown>,
});
