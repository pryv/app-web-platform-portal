/**
 * The secrets of the platform store, as the page edits them: written only
 * (set, replace, remove), never read back. Each secret key has its own form
 * (a password, an SMTP account, the SMS provider's endpoints); a secret key
 * this release of the portal has no form for is set from a core's shell.
 */

/**
 * On every field of a secret's form (and the form): not a sign-in. The password
 * managers' opt-outs (1Password, LastPass, Bitwarden, Dashlane), so none offers
 * to save what is typed beside the administrator's own sign-in, nor fills in
 * the administrator's own user name or password.
 */
export const NOT_A_LOGIN = { "data-1p-ignore": "true", "data-lpignore": "true", "data-bwignore": "true", "data-form-type": "other" } as const;

/** How a secret is typed in: one password, an SMTP user and password, the SMS endpoints, a JSON object. */
export type SecretForm = "password" | "smtpAuth" | "smsEndpoints" | "json";

export const SECRET_FORMS: Readonly<Record<string, SecretForm>> = {
  "services.email.smtp.auth": "smtpAuth",
  "services.email.key": "password",
  "services.mfa.methods.sms.endpoints": "smsEndpoints",
  "oauth.extensionOptions": "json",
};

/** The OpenID Connect signing keys: no form, the rotation acts of their own section write them (the core refuses a write of the whole value). */
export const ROTATED_KEYS: readonly string[] = ["oauth.signingKeys"];

/** As the core's check of the OAuth extension's options: nesting, size. */
export const JSON_SECRET_MAX_DEPTH = 8;
export const JSON_SECRET_MAX_BYTES = 16 * 1024;
const FORBIDDEN_MEMBERS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Why a JSON value is not one the core takes as the extension's options, as a
 * message key of `config:secret.invalid.*` (never a member name nor a value),
 * or null. The core checks again; its refusal names the rule only.
 */
export function jsonSecretProblem(value: unknown): string | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return "secret.invalid.jsonObject";
  const walk = (v: unknown, depth: number): string | null => {
    // `1e999` parses to Infinity, which would be sent as null: refused rather than changed silently.
    if (typeof v === "number") return Number.isFinite(v) ? null : "secret.invalid.jsonNumber";
    if (v === null || typeof v === "string" || typeof v === "boolean") return null;
    if (depth > JSON_SECRET_MAX_DEPTH) return "secret.invalid.jsonDepth";
    if (Array.isArray(v)) {
      for (const item of v) {
        const p = walk(item, depth + 1);
        if (p != null) return p;
      }
      return null;
    }
    for (const name of Object.keys(v as object)) {
      if (FORBIDDEN_MEMBERS.has(name)) return "secret.invalid.jsonForbidden";
      // The configuration's path separator: the core refuses such a member name.
      if (name.includes(":")) return "secret.invalid.jsonColon";
      const p = walk((v as Record<string, unknown>)[name], depth + 1);
      if (p != null) return p;
    }
    return null;
  };
  const shape = walk(value, 1);
  if (shape != null) return shape;
  if (new TextEncoder().encode(JSON.stringify(value)).length > JSON_SECRET_MAX_BYTES) return "secret.invalid.jsonSize";
  return null;
}

/**
 * The parsed JSON text of a secret (`JSON.parse` keeps a member named
 * `__proto__` as an own member, which the check above then refuses).
 */
function parseJsonSecret(text: string): { value: unknown } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { error: "secret.invalid.json" };
  }
}

/**
 * The keys of a core's SMTP delivery, in the order they are written: where mails go (host, port, TLS: the
 * destination the stored credential is bound to), then the credential sent there.
 */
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

/**
 * The type of the value a provider confirms a code with: the core compares it
 * strictly (`true` the boolean is not `"true"` the text, `0` is not `"0"`).
 */
export const SUCCESS_TYPES = ["text", "number", "true", "false"] as const;
export type SuccessType = (typeof SUCCESS_TYPES)[number];

export interface EndpointDraft {
  use: boolean;
  url: string;
  method: "POST" | "GET";
  body: string;
  headers: HeaderDraft[];
  /** `verify` only: the answer is a success when the value at this JSON path equals the expected value, of `successType`. */
  successPath: string;
  successType: SuccessType;
  /** The expected text or number (`successType` `text` or `number`; the booleans need none). */
  successEquals: string;
}

export type SmsDraft = Record<SmsEndpointId, EndpointDraft>;

/** What is typed in a secret's form: never filled from a stored value. */
export type SecretDraft =
  | { form: "password"; value: string }
  | { form: "smtpAuth"; user: string; pass: string }
  | { form: "smsEndpoints"; endpoints: SmsDraft }
  | { form: "json"; text: string };

const emptyEndpoint = (use: boolean): EndpointDraft => ({ use, url: "", method: "POST", body: "", headers: [], successPath: "", successType: "text", successEquals: "" });

export function emptyDraft(form: SecretForm): SecretDraft {
  if (form === "smtpAuth") return { form, user: "", pass: "" };
  if (form === "smsEndpoints") return { form, endpoints: { single: emptyEndpoint(true), challenge: emptyEndpoint(false), verify: emptyEndpoint(false) } };
  if (form === "json") return { form, text: "" };
  return { form, value: "" };
}

/** A problem of a draft: a message key of `config:secret.invalid.*`, with what it names. */
export type SecretProblem = { error: string; params?: Record<string, string> };

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/**
 * https only, without a user or password in it: the request carries the provider's credentials, which go in the
 * headers (the core refuses plain http but to the core's own host, and a URL with credentials).
 */
function endpointUrlOk(url: string): boolean {
  if (!/^https:\/\/[^\s]+$/.test(url) || url.length > 2048) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
const NUMBER = /^-?\d+(\.\d+)?$/;

/** The expected value of a success rule, of its type, or why not. */
function successValue(e: EndpointDraft): { value: string | number | boolean } | SecretProblem {
  if (e.successType === "true" || e.successType === "false") return { value: e.successType === "true" };
  if (e.successType === "number") {
    const n = e.successEquals.trim();
    return NUMBER.test(n) && Number.isFinite(Number(n)) ? { value: Number(n) } : { error: "secret.invalid.successNumber" };
  }
  return e.successEquals.length > 1000 ? { error: "secret.invalid.successText" } : { value: e.successEquals };
}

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
  if (d.form === "json") {
    if (d.text.trim() === "") return { error: "secret.invalid.empty" };
    const parsed = parseJsonSecret(d.text);
    if ("error" in parsed) return parsed;
    const problem = jsonSecretProblem(parsed.value);
    return problem != null ? { error: problem } : parsed;
  }
  const out: Record<string, unknown> = {};
  for (const id of SMS_ENDPOINTS) {
    const e = d.endpoints[id];
    if (!e.use) continue;
    const url = e.url.trim();
    if (!endpointUrlOk(url)) return { error: "secret.invalid.endpointUrl", params: { endpoint: id } };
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
    if (id === "verify" && (e.successPath.trim() !== "" || e.successEquals !== "" || e.successType !== "text")) {
      if (e.successPath.trim() === "") return { error: "secret.invalid.successPath" };
      const equals = successValue(e);
      if ("error" in equals) return equals;
      value.success = { jsonPath: e.successPath.trim(), equals: equals.value };
    }
    out[id] = value;
  }
  if (Object.keys(out).length === 0) return { error: "secret.invalid.noEndpoint" };
  // As the core's check of the SMS mode: `single` uses the single endpoint, `challenge-verify` needs both of the
  // others; a challenge without its verify (or the reverse) serves no mode.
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
