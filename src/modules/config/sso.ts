import { ApiError } from "../../contract";

/**
 * Third-party sign-in of one core (Pryv as an OpenID Connect relying party):
 * its rows `sso.enabled`, `sso.landingPageURL`, `sso.callbackBaseURL`
 * (written as any row of the core) and its providers (`sso.providers`, one
 * sealed secret), edited one at a time through that core:
 *
 * - `GET admin/sso/<coreId>/providers`: the stored providers (id, issuer,
 *   client id, label, the client secret by fingerprint), those its workers run
 *   (`effective`), the callback URL of each, the restart state. Never a client
 *   secret.
 * - `PUT .../providers/<id>` `{ issuer, clientId, label?, clientSecret?, ifRev? }`:
 *   adds or changes one provider (owner, a recent second factor). The client
 *   secret may be left out only when the provider exists and its issuer stays
 *   (409 `sso-provider-secret-bound` otherwise). Answers the view and
 *   `warnings` (the providers of the core's files the stored ones replace).
 * - `DELETE .../providers/<id>?ifRev=`: removes one; the last removes the row.
 *
 * A row the core cannot open is never changed partly (409
 * `platform-config-secret-unreadable`, `data.reason`). Everything applies at the
 * next start of the core's workers.
 */

export const SSO_KEYS: readonly string[] = ["sso.enabled", "sso.landingPageURL", "sso.callbackBaseURL", "sso.providers"];
export const SSO_SETTING_KEYS: readonly string[] = ["sso.enabled", "sso.landingPageURL", "sso.callbackBaseURL"];
export const SSO_PROVIDERS_KEY = "sso.providers";

/** The boot's rule for a provider id: it is part of the callback path. */
export const SSO_PROVIDER_ID = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$/;
/** At most this many providers in the row (the core's schema). */
export const SSO_MAX_PROVIDERS = 10;

export interface SsoProvider {
  id: string;
  issuer: string | null;
  clientId: string | null;
  label: string | null;
}

export interface StoredProvider extends SsoProvider {
  /** The client secret: set or not, and its fingerprint (never the value). */
  clientSecret: { set: boolean; fingerprint: string | null };
}

export interface SsoView {
  /** The providers stored for this core (opened by it), or null: the row does not open here (`storedNotOpened`). */
  stored: StoredProvider[] | null;
  storedNotOpened: { reason: string; detail: string | null } | null;
  /** The providers the answering worker runs, and where they come from (`core-db`: the row; `local`: its files). */
  effective: Array<SsoProvider & { source: string }>;
  /** Third-party sign-in runs in the answering worker. */
  enabled: boolean;
  /** The callback URL of each provider as this core mounts it (null: no base, the API address is not https). */
  callbackUrls: Record<string, string | null>;
  /** The workers started before the last change of these rows: they apply at the next restart. */
  restartPending: boolean;
  /** The stored row is not applied on this core: why (`notAppliedReason`) and the core's words. */
  notApplied: { reason: string; detail: string } | null;
  rev: number;
  /** A write's non-blocking notes (the files' providers the stored ones replace). */
  warnings: string[];
}

const str = (v: unknown) => (typeof v === "string" ? v : null);

function providerOf(raw: unknown): SsoProvider | null {
  const p = raw as Record<string, unknown> | null;
  if (p == null || typeof p !== "object" || typeof p.id !== "string") return null;
  return { id: p.id, issuer: str(p.issuer), clientId: str(p.clientId), label: str(p.label) };
}

export function parseSsoView(body: unknown): SsoView {
  const b = (body ?? {}) as Record<string, unknown>;
  const stored = Array.isArray(b.stored)
    ? b.stored.flatMap((raw) => {
        const p = providerOf(raw);
        if (p == null) return [];
        const s = ((raw as { clientSecret?: unknown }).clientSecret ?? {}) as { set?: unknown; fingerprint?: unknown };
        return [{ ...p, clientSecret: { set: s.set === true, fingerprint: str(s.fingerprint) } }];
      })
    : null;
  const notOpened = b.storedNotOpened as { reason?: unknown; detail?: unknown } | null | undefined;
  const urls: Record<string, string | null> = {};
  if (b.callbackUrls != null && typeof b.callbackUrls === "object") {
    for (const [id, url] of Object.entries(b.callbackUrls as Record<string, unknown>)) urls[id] = str(url);
  }
  return {
    stored,
    storedNotOpened: stored == null && notOpened != null && typeof notOpened.reason === "string" ? { reason: notOpened.reason, detail: str(notOpened.detail) } : null,
    effective: Array.isArray(b.effective)
      ? b.effective.flatMap((raw) => {
          const p = providerOf(raw);
          return p == null ? [] : [{ ...p, source: str((raw as { source?: unknown }).source) ?? "local" }];
        })
      : [],
    enabled: b.enabled === true,
    callbackUrls: urls,
    restartPending: b.restartPending === true,
    notApplied: typeof b.notAppliedReason === "string" ? { reason: b.notAppliedReason, detail: str(b.notApplied) ?? b.notAppliedReason } : null,
    rev: typeof b.rev === "number" ? b.rev : 0,
    warnings: Array.isArray(b.warnings) ? b.warnings.filter((w): w is string => typeof w === "string") : [],
  };
}

export const ssoPath = (coreId: string) => `admin/sso/${encodeURIComponent(coreId)}/providers`;
export const providerPath = (coreId: string, id: string) => `${ssoPath(coreId)}/${encodeURIComponent(id)}`;

/** What is typed in a provider's dialog. The client secret is never filled from a stored value (none is answered). */
export interface ProviderDraft {
  id: string;
  label: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
}

/** A problem of a draft: a message key of `config:sso.invalid.*`. */
export type ProviderProblem = { error: string };

const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/** An https URL without a user or a password in it (the core's rule for an issuer). */
export function httpsUrlOk(url: string): boolean {
  if (!/^https:\/\/\S+$/.test(url) || url.length > 2048) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/**
 * The body of the provider's write, or why the dialog refuses it (the core checks it again). `existing`: the
 * stored provider an edit changes (null: a new one). The client secret may be left empty only when the issuer stays:
 * a client secret is bound to its issuer, never sent to another one.
 */
export function providerBody(d: ProviderDraft, existing: SsoProvider | null): { body: Record<string, unknown> } | ProviderProblem {
  const id = d.id.trim();
  if (existing == null && !SSO_PROVIDER_ID.test(id)) return { error: "sso.invalid.id" };
  const issuer = d.issuer.trim();
  if (!httpsUrlOk(issuer)) return { error: "sso.invalid.issuer" };
  const clientId = d.clientId.trim();
  if (clientId === "" || clientId.length > 256) return { error: "sso.invalid.clientId" };
  const label = d.label.trim();
  if (label.length > 100 || hasControl(label)) return { error: "sso.invalid.label" };
  const keepsSecret = existing != null && existing.issuer === issuer;
  if (d.clientSecret === "" && !keepsSecret) return { error: existing == null ? "sso.invalid.secret" : "sso.invalid.secretIssuer" };
  if (d.clientSecret.length > 1024) return { error: "sso.invalid.secretLong" };
  return {
    body: {
      issuer,
      clientId,
      ...(label !== "" ? { label } : {}),
      ...(d.clientSecret !== "" ? { clientSecret: d.clientSecret } : {}),
    },
  };
}

/** The settings form: the URL rules of the core (https or empty; the landing page without a fragment). */
export function settingProblem(key: string, value: string): string | null {
  if (value === "") return null;
  if (!httpsUrlOk(value)) return "sso.invalid.url";
  if (key === "sso.landingPageURL" && value.includes("#")) return "sso.invalid.fragment";
  return null;
}

/**
 * The problems of the core's check of `sso.enabled: true` that the portal cannot solve from this section (the
 * embedded DNS of a multi-core platform, shared secrets off, no `sso.stateKey` in the core's files): sign-in cannot
 * run on that core, the section says why instead of offering it. Matched on the configuration keys they name.
 */
const CANNOT_RUN = ["dns.active", "sharedSecrets.enabled", "sso.stateKey"];
export const cannotRunProblems = (problems: string[]): string[] => problems.filter((p) => CANNOT_RUN.some((k) => p.includes(k)));

/** A refusal of a provider's write the generic failures do not name, as a message key of `config:sso.error.*` and its values, or null. */
export function providerRefusal(err: unknown): { key: string; values?: Record<string, string> } | null {
  if (!(err instanceof ApiError)) return null;
  if (err.status === 409 && err.id === "sso-provider-secret-bound") return { key: "sso.error.secretBound" };
  if (err.status === 409 && err.id === "platform-config-secret-unreadable") {
    const reason = (err.data as { reason?: unknown } | null)?.reason;
    return { key: reason === "secret-key" ? "sso.error.unreadableKey" : "sso.error.unreadable" };
  }
  if (err.status === 404 && err.id === "unknown-resource") return { key: "sso.error.notStored" };
  return null;
}
