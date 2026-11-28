import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the certificates (`npm run dev:mock`, tests), with the
 * server's shapes: the list answers `{ certs: [{ hostname, issuedAt,
 * expiresAt, daysUntilExpiry }] }` (metadata only, never key material); a
 * renewal answers `{ ok, hostname, issuedAt, expiresAt }`, or 400 with a
 * plain `{ ok: false, error }` (not the renewer core, Let's Encrypt off, ACME
 * failure).
 */

const DAY = 24 * 3600 * 1000;

export interface CertsMockState {
  certs: Array<{ hostname: string; issuedAt: number; expiresAt: number }>;
  /** The error the renewer answers, or null. */
  renewError: string | null;
}

export function seedCerts(now = Date.now()): CertsMockState {
  return {
    certs: [
      { hostname: "*.mock.test", issuedAt: now - 80 * DAY, expiresAt: now + 10 * DAY },
      { hostname: "admin.mock.test", issuedAt: now - 86 * DAY, expiresAt: now + 4 * DAY },
    ],
    renewError: null,
  };
}

function stateOf(call: MockCall): CertsMockState {
  const s = call.state as Partial<CertsMockState>;
  if (s.certs == null) Object.assign(s, seedCerts());
  return s as CertsMockState;
}

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/certs",
      permission: "certs:read",
      handle: (call) => ({
        certs: stateOf(call).certs.map((c) => ({ ...c, daysUntilExpiry: Math.round((c.expiresAt - Date.now()) / DAY) })),
      }),
    },
    {
      method: "POST",
      path: "admin/certs/force-renew",
      permission: "certs:write",
      handle(call) {
        const s = stateOf(call);
        if (s.renewError != null) throw new ApiError(400, null, s.renewError);
        const hostname = (call.body as { hostname?: unknown } | null)?.hostname ?? s.certs[0]?.hostname;
        const cert = s.certs.find((c) => c.hostname === hostname);
        if (cert == null) throw new ApiError(400, null, `no certificate for ${String(hostname)}`);
        cert.issuedAt = Date.now();
        cert.expiresAt = Date.now() + 90 * DAY;
        return { ok: true, hostname: cert.hostname, issuedAt: cert.issuedAt, expiresAt: cert.expiresAt };
      },
    },
  ],
  seed: () => seedCerts() as unknown as Record<string, unknown>,
});
