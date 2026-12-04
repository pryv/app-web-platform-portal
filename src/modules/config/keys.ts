/**
 * What the editor knows about platform configuration keys: the section a key
 * is listed in and how its value is edited. The list route is the source of
 * the keys; a key this table does not know is edited after the type of its
 * current value (text, number, true / false, or JSON).
 */

/** What each item of a list is: the hint of the editor (the core checks the values). */
export type ListItem = "name" | "url" | "host" | "origin";

export type Editor =
  /** `none`: the empty string is a value of the key, read as "none". */
  | { kind: "text"; none?: true }
  | { kind: "url"; none?: true }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "enum"; options: string[] }
  /** A list; `options`: the only names allowed (shown as check boxes); `item`: what each line is. */
  | { kind: "list"; options?: string[]; item?: ListItem }
  | { kind: "json" };

/**
 * Sections of the editor: keys of the platform store, by exact key first,
 * then by prefix.
 */
export const STORE_SECTIONS: ReadonlyArray<{ id: string; keys?: readonly string[]; prefixes: readonly string[] }> = [
  {
    id: "signin",
    keys: ["service.account", "auth.passwordResetPageURL", "auth.emailVerificationPageURL", "oauth.consentUrl", "oauth.logoHosts"],
    prefixes: ["access."],
  },
  { id: "identity", prefixes: ["service."] },
  { id: "apps", prefixes: ["oauth.clientRegistration."] },
  { id: "portal", prefixes: ["portal."] },
];

/** Sections shown from this core's effective configuration (not in the platform store). */
export const SHOWN_SECTIONS = ["registration", "account-policy"] as const;

export type SectionId = "identity" | "signin" | "apps" | "portal" | (typeof SHOWN_SECTIONS)[number] | "other";

export const ALL_SECTIONS: readonly SectionId[] = ["identity", "signin", "registration", "account-policy", "apps", "portal", "other"];

export function sectionOf(key: string): SectionId {
  const exact = STORE_SECTIONS.find((s) => s.keys?.includes(key));
  if (exact != null) return exact.id as SectionId;
  return (STORE_SECTIONS.find((s) => s.prefixes.some((p) => key.startsWith(p)))?.id ?? "other") as SectionId;
}

/**
 * The keys that decide which addresses this portal may call the cores from
 * (`portalOrigin` in the core): a write or a removal is refused 409
 * `would-lock-out` by a core that would then refuse the request's own origin.
 */
export const PORTAL_ORIGIN_KEYS: readonly string[] = ["portal.site", "portal.url", "portal.cors.allowedOrigins"];
export const PORTAL_CORS_KEY = "portal.cors.allowedOrigins";

const KNOWN: Record<string, Editor> = {
  "service.name": { kind: "text" },
  "service.home": { kind: "url" },
  "service.support": { kind: "url" },
  "service.terms": { kind: "url" },
  "service.eventTypes": { kind: "url" },
  "service.assets.definitions": { kind: "url" },
  "service.account": { kind: "url" },
  "auth.passwordResetPageURL": { kind: "url" },
  "auth.emailVerificationPageURL": { kind: "url" },
  "access.defaultAuthUrl": { kind: "url" },
  "access.trustedAuthUrls": { kind: "list", item: "url" },
  "access.returnOrigins": { kind: "text", none: true },
  "access.logoHosts": { kind: "list", item: "host" },
  "oauth.consentUrl": { kind: "url", none: true },
  "oauth.logoHosts": { kind: "list", item: "host" },
  "oauth.clientRegistration.mode": { kind: "enum", options: ["curated", "delegated"] },
  "oauth.clientRegistration.whoMayRegister": { kind: "enum", options: ["anyAccount", "validatedPublishers"] },
  "portal.spaces": { kind: "list", options: ["admin", "developer"] },
  "portal.modules.disabled": { kind: "list" },
  "portal.modules.order": { kind: "list" },
  "portal.site": { kind: "text", none: true },
  "portal.url": { kind: "url", none: true },
  "portal.cors.allowedOrigins": { kind: "list", item: "origin" },
  "portal.customCapabilities": { kind: "list" },
};

const LEVEL_KEY = /^oauth\.clientRegistration\.levels\.[A-Za-z][A-Za-z0-9-]*\.(consent|scopeTemplate|maxGrants)$/;

export function editorFor(key: string, current: unknown): Editor {
  const known = KNOWN[key];
  if (known != null) return known;
  const level = LEVEL_KEY.exec(key);
  if (level != null) {
    if (level[1] === "consent") return { kind: "enum", options: ["allow", "testers", "refuse"] };
    if (level[1] === "maxGrants") return { kind: "number" };
    return { kind: "text" };
  }
  if (typeof current === "string" || current == null) return { kind: "text" };
  if (typeof current === "number") return { kind: "number" };
  if (typeof current === "boolean") return { kind: "boolean" };
  return { kind: "json" };
}

/** Whether the empty string of the key reads as "none". */
export function noneAllowed(key: string): boolean {
  const e = KNOWN[key];
  return e != null && (e.kind === "text" || e.kind === "url") && e.none === true;
}

/** The text of `config:hint.*` for an editor. */
export function hintKey(editor: Editor): string {
  if (editor.kind === "list") return editor.item != null && editor.item !== "name" ? `hint.list-${editor.item}` : "hint.list";
  if ((editor.kind === "text" || editor.kind === "url") && editor.none === true) return `hint.${editor.kind}-none`;
  return `hint.${editor.kind}`;
}

/** The value as the form starts with it. */
export function toDraft(editor: Editor, value: unknown): string | string[] {
  if (editor.kind === "list") return Array.isArray(value) ? value.map(String) : [];
  if (editor.kind === "json") return value === undefined ? "" : JSON.stringify(value, null, 2);
  if (value == null) return "";
  return String(value);
}

/** The value to send, or an error message key (`config:invalid.<kind>`). */
export function fromDraft(editor: Editor, draft: string | string[]): { value: unknown } | { error: string } {
  switch (editor.kind) {
    case "list": {
      const items = Array.isArray(draft) ? draft : draft.split(/[\n,]/);
      return { value: items.map((s) => s.trim()).filter((s) => s !== "") };
    }
    case "number": {
      const text = String(draft).trim();
      if (!/^-?\d+(\.\d+)?$/.test(text)) return { error: "invalid.number" };
      return { value: Number(text) };
    }
    case "boolean":
      return { value: draft === "true" };
    case "json":
      try {
        return { value: JSON.parse(String(draft)) as unknown };
      } catch {
        return { error: "invalid.json" };
      }
    default:
      return { value: String(draft).trim() };
  }
}

/** One key of the effective configuration (`GET /system/admin/config/effective` `keys`). */
export interface EffectiveEntry {
  value?: unknown;
  redacted?: true;
  set?: boolean;
  type?: string;
  /** Redacted lists: how many items (given for `invitationTokens`). */
  size?: number;
  source?: string;
}

/**
 * `invitationTokens` as the effective configuration answers it (redacted:
 * `set` and, for a list, `size`): null opens registration, an empty list
 * closes it, a list asks for one of its tokens. The tokens are never shown.
 */
export function registrationMode(entry: EffectiveEntry | undefined): "open" | "closed" | "invitation" | "unknown" {
  if (entry == null) return "unknown";
  if (entry.redacted !== true) {
    if (entry.value === null) return "open";
    if (Array.isArray(entry.value)) return entry.value.length === 0 ? "closed" : "invitation";
    return "unknown";
  }
  if (typeof entry.size === "number") return entry.size === 0 ? "closed" : "invitation";
  if (entry.set === false) return "open";
  return "unknown";
}

/** A value shown in a table cell. */
export function showValue(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value.length === 0 ? "[]" : value.join(", ");
  return JSON.stringify(value);
}

/** A value of a store key: `none` for the empty string of a key where it means none. */
export function showKeyValue(key: string, value: unknown, none: string): string {
  return value === "" && noneAllowed(key) ? none : showValue(value);
}
