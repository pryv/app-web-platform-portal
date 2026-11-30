import { REGISTRATION_FIELDS, textOf, type Registration } from "./devApi";

/**
 * The registration form of an application (creation and drafts): the fields
 * a developer edits as text, to and from the registration the core reads.
 * Fields the form does not edit (a localized name left as it was, `jwks`,
 * `softwareId`, `subjectType`, signing algorithms) are kept from the base
 * registration. The checks here follow the core's rules for a developer's
 * client, so the form says what the core would refuse; the core judges again.
 */

export const AUTH_METHODS = ["none", "client_secret_basic", "private_key_jwt"] as const;
export const APPLICATION_TYPES = ["", "web", "native"] as const;
export const MAX_REDIRECT_URIS = 20;
export const MAX_AUDIENCES = 20;
export const MAX_CONTACTS = 10;
export const MAX_CONTACT_LENGTH = 256;
export const MAX_SCOPE_TOKENS = 100;
const MAX_URI = 2048;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface RegistrationForm {
  name: string;
  description: string;
  clientUri: string;
  logoUri: string;
  policyUri: string;
  tosUri: string;
  /** One per line. */
  redirectUris: string;
  /** Scope tokens, separated by spaces or lines. */
  scope: string;
  /** One per line. */
  audiences: string;
  /** One per line. */
  contacts: string;
  refreshToken: boolean;
  authMethod: string;
  applicationType: string;
  jwksUri: string;
}

const lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s !== "");

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

export function emptyForm(): RegistrationForm {
  return {
    name: "",
    description: "",
    clientUri: "",
    logoUri: "",
    policyUri: "",
    tosUri: "",
    redirectUris: "",
    scope: "",
    audiences: "",
    contacts: "",
    refreshToken: true,
    authMethod: "none",
    applicationType: "",
    jwksUri: "",
  };
}

/** The form showing a registration. */
export function formOf(reg: Registration): RegistrationForm {
  const grants = list(reg.grantTypes);
  return {
    name: textOf(reg.name),
    description: textOf(reg.description),
    clientUri: text(reg.clientUri),
    logoUri: text(reg.logoUri),
    policyUri: text(reg.policyUri),
    tosUri: text(reg.tosUri),
    redirectUris: list(reg.redirectUris).join("\n"),
    scope: typeof reg.scope === "string" ? reg.scope : list(reg.scope).join(" "),
    audiences: list(reg.allowedAudiences).join("\n"),
    contacts: list(reg.contacts).join("\n"),
    refreshToken: reg.grantTypes == null ? true : grants.includes("refresh_token"),
    authMethod: typeof reg.tokenEndpointAuthMethod === "string" ? reg.tokenEndpointAuthMethod : "none",
    applicationType: text(reg.applicationType),
    jwksUri: text(reg.jwksUri),
  };
}

/** A localized text the form shows as one string: kept as it was when the text was not changed. */
function localized(base: unknown, edited: string): unknown {
  if (base != null && typeof base === "object" && textOf(base) === edited) return base;
  return edited;
}

/** The registration the form gives over `base` (the registration it was opened on). */
export function registrationFromForm(form: RegistrationForm, base: Registration = {}): Registration {
  const reg: Registration = {};
  for (const k of REGISTRATION_FIELDS) if (base[k] != null) reg[k] = base[k];
  const set = (k: (typeof REGISTRATION_FIELDS)[number], v: unknown) => {
    if (v == null || v === "" || (Array.isArray(v) && v.length === 0)) delete reg[k];
    else reg[k] = v;
  };
  set("name", form.name.trim() === "" ? "" : localized(base.name, form.name.trim()));
  set("description", form.description.trim() === "" ? "" : localized(base.description, form.description.trim()));
  set("clientUri", form.clientUri.trim());
  set("logoUri", form.logoUri.trim());
  set("policyUri", form.policyUri.trim());
  set("tosUri", form.tosUri.trim());
  set("redirectUris", lines(form.redirectUris));
  set("scope", form.scope.split(/\s+/).filter((s) => s !== ""));
  set("allowedAudiences", lines(form.audiences));
  set("contacts", lines(form.contacts));
  set("grantTypes", form.refreshToken ? ["authorization_code", "refresh_token"] : ["authorization_code"]);
  set("tokenEndpointAuthMethod", form.authMethod);
  set("applicationType", form.applicationType);
  if (form.authMethod === "private_key_jwt") {
    set("jwksUri", form.jwksUri.trim());
  } else {
    delete reg.jwks;
    delete reg.jwksUri;
    delete reg.tokenEndpointAuthSigningAlgs;
  }
  return reg;
}

/**
 * Why a redirect URI is refused, as an i18n key of `my-apps`, or null: an
 * absolute `https` URL, or plain `http` on a loopback host, without fragment
 * nor user information (a consent screen hands the browser to it).
 */
export function redirectUriProblem(uri: string): string | null {
  if (uri.length > MAX_URI) return "form.problem.uriTooLong";
  if ([...uri].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return "form.problem.control";
  if (uri.includes("#")) return "form.problem.redirectFragment";
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return "form.problem.notUrl";
  }
  if (u.username !== "" || u.password !== "") return "form.problem.userInfo";
  if (u.protocol === "https:") return null;
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return null;
  return "form.problem.redirectScheme";
}

function httpsProblem(uri: string, noFragment = false): string | null {
  if (uri === "") return null;
  if (uri.length > MAX_URI) return "form.problem.uriTooLong";
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return "form.problem.notUrl";
  }
  if (u.protocol !== "https:") return "form.problem.https";
  if (u.username !== "" || u.password !== "") return "form.problem.userInfo";
  if (noFragment && u.hash !== "") return "form.problem.fragment";
  return null;
}

export type FormProblems = Partial<Record<keyof RegistrationForm, { key: string; params?: Record<string, unknown> }>>;

/** What the core would refuse in the form, by field (empty: none found here). */
export function formProblems(form: RegistrationForm): FormProblems {
  const problems: FormProblems = {};
  if (form.name.trim() === "") problems.name = { key: "form.problem.required" };
  else if (form.name.trim().length > 128) problems.name = { key: "form.problem.tooLong", params: { max: 128 } };
  if (form.description.trim().length > 1024) problems.description = { key: "form.problem.tooLong", params: { max: 1024 } };
  for (const k of ["clientUri", "policyUri", "tosUri", "logoUri"] as const) {
    // The core refuses a fragment in a logo URL.
    const p = httpsProblem(form[k].trim(), k === "logoUri");
    if (p != null) problems[k] = { key: p };
  }
  const uris = lines(form.redirectUris);
  if (uris.length === 0 || uris.length > MAX_REDIRECT_URIS) problems.redirectUris = { key: "form.problem.redirectCount", params: { max: MAX_REDIRECT_URIS } };
  else if (new Set(uris).size !== uris.length) problems.redirectUris = { key: "form.problem.duplicate" };
  else {
    for (const uri of uris) {
      const p = redirectUriProblem(uri);
      if (p != null) {
        problems.redirectUris = { key: p, params: { uri } };
        break;
      }
    }
  }
  const scope = form.scope.split(/\s+/).filter((s) => s !== "");
  if (scope.length === 0) problems.scope = { key: "form.problem.scopeRequired" };
  else if (scope.length > MAX_SCOPE_TOKENS) problems.scope = { key: "form.problem.scopeCount", params: { max: MAX_SCOPE_TOKENS } };
  else if (scope.some((s) => s.startsWith("cmc:"))) problems.scope = { key: "form.problem.scopeCmc" };
  const audiences = lines(form.audiences);
  if (audiences.length === 0 || audiences.length > MAX_AUDIENCES) problems.audiences = { key: "form.problem.audienceCount", params: { max: MAX_AUDIENCES } };
  const contacts = lines(form.contacts);
  if (contacts.length > MAX_CONTACTS) problems.contacts = { key: "form.problem.contactCount", params: { max: MAX_CONTACTS } };
  else if (contacts.some((c) => c.length > MAX_CONTACT_LENGTH)) problems.contacts = { key: "form.problem.contactLength", params: { max: MAX_CONTACT_LENGTH } };
  if (form.authMethod === "private_key_jwt" && form.jwksUri.trim() !== "") {
    const p = httpsProblem(form.jwksUri.trim());
    if (p != null) problems.jwksUri = { key: p };
  }
  return problems;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v != null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** The registration fields that differ between two registrations. */
export function changedFields(a: Registration, b: Registration): string[] {
  return REGISTRATION_FIELDS.filter((k) => canonical(a[k]) !== canonical(b[k]));
}
