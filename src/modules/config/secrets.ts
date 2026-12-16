/**
 * The secrets of the platform store, as the page edits them: written only
 * (set, replace, remove), never read back. Each secret key has its own form
 * (a password, an SMTP account, the SMS provider's endpoints); a secret key
 * this release of the portal has no form for is set from a core's shell.
 */

/** How a secret is typed in: one password, an SMTP user and password, the SMS endpoints. */
export type SecretForm = "password" | "smtpAuth" | "smsEndpoints";

export const SECRET_FORMS: Readonly<Record<string, SecretForm>> = {
  "services.email.smtp.auth": "smtpAuth",
  "services.email.key": "password",
  "services.mfa.methods.sms.endpoints": "smsEndpoints",
};

/** The keys of a core's SMTP delivery, in the order they are written: where mails go, then the credential sent there. */
export const MAIL_DELIVERY_KEYS: readonly string[] = ["services.email.smtp.host", "services.email.smtp.port", "services.email.smtp.secure", "services.email.smtp.auth"];

/** The form of a secret key, or null: the portal does not set it (from a core's shell only). */
export const secretFormOf = (key: string): SecretForm | null => SECRET_FORMS[key] ?? null;

/** The SMS endpoints a value may hold: one request (`single`), or a challenge then a check of the code (`challenge`, `verify`). */
export const SMS_ENDPOINTS = ["single", "challenge", "verify"] as const;
export type SmsEndpointId = (typeof SMS_ENDPOINTS)[number];

export interface HeaderDraft {
  name: string;
  value: string;
}

export interface EndpointDraft {
  use: boolean;
  url: string;
  method: "POST" | "GET";
  body: string;
  headers: HeaderDraft[];
  /** `verify` only: the answer is a success when the value at this JSON path equals `successEquals`. */
  successPath: string;
  successEquals: string;
}

export type SmsDraft = Record<SmsEndpointId, EndpointDraft>;

/** What is typed in a secret's form: never filled from a stored value. */
export type SecretDraft =
  | { form: "password"; value: string }
  | { form: "smtpAuth"; user: string; pass: string }
  | { form: "smsEndpoints"; endpoints: SmsDraft };

const emptyEndpoint = (use: boolean): EndpointDraft => ({ use, url: "", method: "POST", body: "", headers: [], successPath: "", successEquals: "" });

export function emptyDraft(form: SecretForm): SecretDraft {
  if (form === "smtpAuth") return { form, user: "", pass: "" };
  if (form === "smsEndpoints") return { form, endpoints: { single: emptyEndpoint(true), challenge: emptyEndpoint(false), verify: emptyEndpoint(false) } };
  return { form, value: "" };
}

/** A problem of a draft: a message key of `config:secret.invalid.*`, with what it names. */
export type SecretProblem = { error: string; params?: Record<string, string> };

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/** https only: the request carries the provider's credentials (the core refuses plain http too). */
const ENDPOINT_URL = /^https:\/\/[^\s]+$/;
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/**
 * The value to send, or why the form refuses it (the core checks it again,
 * against the key's schema, and names the places it refuses, never the value).
 */
export function secretValue(d: SecretDraft): { value: unknown } | SecretProblem {
  if (d.form === "password") return d.value === "" ? { error: "secret.invalid.empty" } : { value: d.value };
  if (d.form === "smtpAuth") {
    const user = d.user.trim();
    if (user === "" || d.pass === "") return { error: "secret.invalid.smtpAuth" };
    return { value: { user, pass: d.pass } };
  }
  const out: Record<string, unknown> = {};
  for (const id of SMS_ENDPOINTS) {
    const e = d.endpoints[id];
    if (!e.use) continue;
    const url = e.url.trim();
    if (!ENDPOINT_URL.test(url) || url.length > 2048) return { error: "secret.invalid.endpointUrl", params: { endpoint: id } };
    const value: Record<string, unknown> = { url, method: e.method };
    if (e.body !== "") value.body = e.body;
    const headers: Record<string, string> = {};
    for (const h of e.headers) {
      const name = h.name.trim();
      if (name === "" && h.value === "") continue;
      if (!HEADER_NAME.test(name)) return { error: "secret.invalid.headerName", params: { endpoint: id, name } };
      if (Object.keys(headers).some((n) => n.toLowerCase() === name.toLowerCase())) return { error: "secret.invalid.headerTwice", params: { endpoint: id, name } };
      // A line break in a header value would start another header.
      if (hasControl(h.value)) return { error: "secret.invalid.headerValue", params: { endpoint: id, name } };
      headers[name] = h.value;
    }
    if (Object.keys(headers).length > 0) value.headers = headers;
    if (id === "verify" && (e.successPath.trim() !== "" || e.successEquals !== "")) {
      if (e.successPath.trim() === "") return { error: "secret.invalid.successPath" };
      value.success = { jsonPath: e.successPath.trim(), equals: e.successEquals };
    }
    out[id] = value;
  }
  if (Object.keys(out).length === 0) return { error: "secret.invalid.noEndpoint" };
  if ((out.challenge == null) !== (out.verify == null)) return { error: "secret.invalid.challengeVerify" };
  return { value: out };
}

/**
 * The message keys of why a secret row is not applied on a core
 * (`notAppliedReason`), by the row's family: the platform rows are sealed
 * under the key root every core holds, a core's rows under its own
 * `core.secretsKey`.
 */
export function secretReasonKey(reason: string, family: "platform" | "core"): string | null {
  if (reason === "secret-key") return family === "core" ? "secret.reason.secretKeyCore" : "secret.reason.secretKeyPlatform";
  if (reason === "secret-destination" || reason === "secret-damaged" || reason === "secrets-off") return `secret.reason.${reason}`;
  return null;
}
