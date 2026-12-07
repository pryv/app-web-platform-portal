/**
 * What the editor knows about platform configuration keys: the section a key
 * is listed in and how its value is edited. The list route is the source of
 * the keys; a key this table does not know is edited after the type of its
 * current value (text, number, true / false, or JSON).
 */

/** What each item of a list is: the hint of the editor (the core checks the values). */
export type ListItem = "name" | "url" | "host" | "origin";

/** The unit a whole number counts (shown beside the value and in the form). */
export type Unit = "days" | "hours" | "mb";

export type Editor =
  /** `none`: the empty string is a value of the key, read as "none". */
  | { kind: "text"; none?: true }
  | { kind: "url"; none?: true }
  /**
   * A number; with `min` / `max`, a whole number within them (the key's
   * schema). `nullIsNone`: null (the files' "none") is shown as none and
   * cannot be written: the removal of the store value gives it back.
   */
  | {
      kind: "number";
      min?: number;
      max?: number;
      unit?: Unit;
      nullIsNone?: true;
      /** 0 means forever (shown so). */
      zeroIsForever?: true;
      /** The store value may only be lengthened (the core refuses a lower value or a removal): the form shows the value in force. */
      lengthenOnly?: true;
    }
  /** Milliseconds, edited as an amount and a unit (seconds, minutes, hours, days), within `min..max` ms. */
  | { kind: "duration"; min: number; max: number }
  /** A list of whole numbers within `min..max`, one per line; `decreasing`: strictly decreasing. */
  | { kind: "numberList"; min: number; max: number; minItems: number; maxItems: number; decreasing?: true; unit?: Unit }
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
  // Data policy.
  { id: "deletions", keys: ["user-account.delete"], prefixes: ["versioning."] },
  { id: "uploads", prefixes: ["uploads."] },
  { id: "webhooks", prefixes: ["webhooks."] },
  {
    id: "accounts",
    keys: ["account.maxEmails", "auth.usernameChangeLimit", "updates.ignoreProtectedFields", "accessTracking.isActive", "account.storageUsed.intervalHours"],
    prefixes: [],
  },
  { id: "email-verification", prefixes: ["account.emailVerification."] },
  { id: "auto-deletion", prefixes: ["account.autoDeletion."] },
  { id: "erasure", keys: ["managedStorage.onUserDelete", "managedStorage.retentionDays", "accountErasure.ledger.retentionDays"], prefixes: [] },
];

/** Sections shown from this core's effective configuration (not in the platform store). */
export const SHOWN_SECTIONS = ["registration", "account-policy", "data-files"] as const;

export type SectionId =
  | "identity"
  | "signin"
  | "apps"
  | "portal"
  | "deletions"
  | "uploads"
  | "webhooks"
  | "accounts"
  | "email-verification"
  | "auto-deletion"
  | "erasure"
  | (typeof SHOWN_SECTIONS)[number]
  | "other";

export const ALL_SECTIONS: readonly SectionId[] = [
  "identity",
  "signin",
  "registration",
  "account-policy",
  "apps",
  "portal",
  "deletions",
  "uploads",
  "webhooks",
  "accounts",
  "email-verification",
  "auto-deletion",
  "erasure",
  "data-files",
  "other",
];

/**
 * Capabilities whose keys are listed only where the core offers the
 * capability (the managed store's keys mean nothing on a core that does not
 * mount it). The core lists every key of its release.
 */
export const LISTED_WHEN_OFFERED: readonly string[] = ["managedStorage"];

/**
 * Keys the platform decided to keep in each core's files: never offered for a
 * change, even by a core build that still lists them (shown in "data-files").
 */
export const FILES_ONLY_KEYS: readonly string[] = ["webhooks.allowedPrivateHosts"];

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

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 36500;
const BOOL: Editor = { kind: "boolean" };
const int = (min: number, max: number, unit?: Unit): Editor => (unit == null ? { kind: "number", min, max } : { kind: "number", min, max, unit });
const days = (min: number): Editor => int(min, MAX_DAYS, "days");
const ms = (min: number, max: number): Editor => ({ kind: "duration", min, max });
/**
 * The smallest store value of the four abuse limits of email verification
 * (the two resend cooldowns, the codes per IP address and the addresses per
 * account): 0 turns a limit off, which only the files may do.
 */
export const ABUSE_MIN = { cooldownMs: 10000, count: 1 } as const;

/** The data policy keys: the bounds are the keys' schemas in the core (the core checks them again). */
const DATA_POLICY: Record<string, Editor> = {
  "versioning.forceKeepHistory": BOOL,
  "versioning.deletionMode": { kind: "enum", options: ["keep-nothing", "keep-authors", "keep-everything"] },
  "user-account.delete": { kind: "list", options: ["adminToken", "personalToken"] },
  "uploads.maxSizeMb": int(1, 1024, "mb"),
  "uploads.maxFiles": int(1, 100),
  "webhooks.minIntervalMs": ms(1000, DAY_MS),
  "webhooks.maxRetries": int(0, 100),
  "webhooks.maxPerAccess": int(0, 10000),
  "webhooks.maxPerUser": int(0, 100000),
  "webhooks.maxScopes": int(0, 1000),
  "webhooks.requestTimeoutMs": ms(1000, 120000),
  // `webhooks.allowedPrivateHosts` (where the core may call) stays in the files: shown in "data-files".
  "accessTracking.isActive": BOOL,
  "updates.ignoreProtectedFields": BOOL,
  "auth.usernameChangeLimit": int(0, 100),
  "managedStorage.onUserDelete": { kind: "enum", options: ["keep", "erase"] },
  "managedStorage.retentionDays": { kind: "number", min: 1, max: MAX_DAYS, unit: "days", nullIsNone: true },
  "accountErasure.ledger.retentionDays": { kind: "number", min: 0, max: MAX_DAYS, unit: "days", zeroIsForever: true, lengthenOnly: true },
  "account.maxEmails": int(1, 20),
  "account.emailVerification.tokenMaxAgeMs": ms(60000, 30 * DAY_MS),
  // The abuse limits cannot be 0 (off) through the store: their minimums are in `ABUSE_MIN`.
  "account.emailVerification.resendCooldownMs": ms(ABUSE_MIN.cooldownMs, DAY_MS),
  "account.emailVerification.codeMaxAttempts": int(1, 20),
  "account.emailVerification.codeFailuresPerDay": int(1, 100),
  "account.emailVerification.requireAtRegistration": BOOL,
  "account.emailVerification.registrationCodeMaxAgeMs": ms(60000, DAY_MS),
  "account.emailVerification.registrationCodeMaxAttempts": int(1, 20),
  "account.emailVerification.registrationCodeResendCooldownMs": ms(ABUSE_MIN.cooldownMs, DAY_MS),
  "account.emailVerification.registrationCodeDailyLimit": int(1, 1000),
  "account.emailVerification.registrationCodeFailuresPerDay": int(1, 1000),
  "account.emailVerification.registrationProofMaxAgeMs": ms(60000, DAY_MS),
  "account.emailVerification.registrationCodesPerIpPerHour": int(ABUSE_MIN.count, 10000),
  "account.emailVerification.addressesPerAccountPerDay": int(ABUSE_MIN.count, 1000),
  "account.storageUsed.intervalHours": int(0, 8760, "hours"),
  "account.autoDeletion.enabled": BOOL,
  "account.autoDeletion.dryRun": BOOL,
  "account.autoDeletion.inactivity.defaultDays": { kind: "number", min: 1, max: MAX_DAYS, unit: "days", nullIsNone: true },
  "account.autoDeletion.inactivity.minDays": days(1),
  "account.autoDeletion.inactivity.maxDays": days(1),
  "account.autoDeletion.inactivity.countAppUse": BOOL,
  "account.autoDeletion.userOverride": BOOL,
  "account.autoDeletion.allowUserOptOut": BOOL,
  "account.autoDeletion.date.minLeadDays": days(1),
  "account.autoDeletion.reminders.leadDays": { kind: "numberList", min: 1, max: MAX_DAYS, minItems: 1, maxItems: 20, decreasing: true, unit: "days" },
  "account.autoDeletion.reminders.minNoticeDays": days(1),
  "account.autoDeletion.sweepIntervalMs": ms(60000, 7 * DAY_MS),
  "account.autoDeletion.maxDeletionsPerPass": int(0, 100000),
  "account.autoDeletion.transfer.claimWindowDays": days(1),
};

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
  ...DATA_POLICY,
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

/** Whether null (the files' value) of the key reads as "none". */
export function nullIsNone(key: string): boolean {
  const e = KNOWN[key];
  return e != null && e.kind === "number" && e.nullIsNone === true;
}

/** The text of `config:hint.*` for an editor. */
export function hintKey(editor: Editor): string {
  if (editor.kind === "list") return editor.item != null && editor.item !== "name" ? `hint.list-${editor.item}` : "hint.list";
  if ((editor.kind === "text" || editor.kind === "url") && editor.none === true) return `hint.${editor.kind}-none`;
  if (editor.kind === "number" && editor.min != null && editor.max != null) return editor.nullIsNone === true ? "hint.int-none" : "hint.int";
  if (editor.kind === "numberList" && editor.decreasing === true) return "hint.numberList-decreasing";
  return `hint.${editor.kind}`;
}

/** The translation function the value texts take (`config` namespace). */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The units of a duration, largest first, in milliseconds. */
export const DURATION_UNITS: ReadonlyArray<{ id: "d" | "h" | "min" | "s"; ms: number }> = [
  { id: "d", ms: 24 * 60 * 60 * 1000 },
  { id: "h", ms: 60 * 60 * 1000 },
  { id: "min", ms: 60 * 1000 },
  { id: "s", ms: 1000 },
];

/** The largest unit a duration is a whole number of (seconds when none; `min` for an empty form). */
function durationUnit(value: number | null): (typeof DURATION_UNITS)[number] {
  if (value == null) return DURATION_UNITS[2];
  if (value === 0) return DURATION_UNITS[3];
  return DURATION_UNITS.find((u) => value % u.ms === 0) ?? DURATION_UNITS[3];
}

/** A duration in words: "10 minutes", "1 day", "1.5 seconds". */
export function durationText(value: number, t: Translate): string {
  const u = durationUnit(value);
  return t(`unit.${u.id}`, { count: value / u.ms });
}

/** A bound of an editor as the form says it: "1 day", "30 days", "1024 MB", "100". */
export function boundText(editor: Editor, n: number, t: Translate): string {
  if (editor.kind === "duration") return durationText(n, t);
  if ((editor.kind === "number" || editor.kind === "numberList") && editor.unit != null) return t(`unit.${editor.unit}`, { count: n });
  return String(n);
}

/** The values of the hint of an editor. */
export function hintParams(editor: Editor, t: Translate): Record<string, unknown> {
  if (editor.kind === "duration" || ((editor.kind === "number" || editor.kind === "numberList") && editor.min != null && editor.max != null)) {
    const params: Record<string, unknown> = { min: boundText(editor, editor.min as number, t), max: boundText(editor, editor.max as number, t) };
    if (editor.kind === "numberList") params.maxItems = editor.maxItems;
    return params;
  }
  return {};
}

/** The value as the form starts with it (a duration: its amount and unit). */
export function toDraft(editor: Editor, value: unknown): string | string[] {
  if (editor.kind === "list" || editor.kind === "numberList") return Array.isArray(value) ? value.map(String) : [];
  if (editor.kind === "json") return value === undefined ? "" : JSON.stringify(value, null, 2);
  if (editor.kind === "duration") {
    const n = typeof value === "number" ? value : null;
    const u = durationUnit(n);
    return [n == null ? "" : String(n / u.ms), u.id];
  }
  if (value == null) return "";
  return String(value);
}

export type DraftError = { error: string; bounds?: { min: number; max: number }; count?: number };

/** A whole number of `draft`, within the bounds, or why not. */
function wholeNumber(text: string, min: number, max: number): { value: number } | DraftError {
  if (!/^-?\d+$/.test(text)) return { error: "invalid.integer" };
  const n = Number(text);
  return n < min || n > max ? { error: "invalid.range", bounds: { min, max } } : { value: n };
}

/** The value to send, or an error message key (`config:invalid.<kind>`, with the bounds it names). */
export function fromDraft(editor: Editor, draft: string | string[]): { value: unknown } | DraftError {
  switch (editor.kind) {
    case "list": {
      const items = Array.isArray(draft) ? draft : draft.split(/[\n,]/);
      return { value: items.map((s) => s.trim()).filter((s) => s !== "") };
    }
    case "numberList": {
      const items = (Array.isArray(draft) ? draft : draft.split(/[\n,]/)).map((s) => s.trim()).filter((s) => s !== "");
      if (items.length < editor.minItems || items.length > editor.maxItems) return { error: "invalid.listSize", bounds: { min: editor.minItems, max: editor.maxItems } };
      const values: number[] = [];
      for (const item of items) {
        const n = wholeNumber(item, editor.min, editor.max);
        if ("error" in n) return n;
        values.push(n.value);
      }
      if (editor.decreasing === true && values.some((v, i) => i > 0 && v >= values[i - 1])) return { error: "invalid.decreasing" };
      return { value: values };
    }
    case "duration": {
      const [amount = "", unitId = "s"] = Array.isArray(draft) ? draft : [draft, "s"];
      const unit = DURATION_UNITS.find((u) => u.id === unitId) ?? DURATION_UNITS[3];
      const text = amount.trim();
      if (!/^\d+(\.\d+)?$/.test(text)) return { error: "invalid.duration" };
      const value = Number(text) * unit.ms;
      if (!Number.isInteger(value)) return { error: "invalid.duration" };
      return value < editor.min || value > editor.max ? { error: "invalid.range", bounds: { min: editor.min, max: editor.max } } : { value };
    }
    case "number": {
      const text = String(draft).trim();
      if (editor.min != null && editor.max != null) {
        if (text === "" && editor.nullIsNone === true) return { error: "invalid.noneByRemoval" };
        return wholeNumber(text, editor.min, editor.max);
      }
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

/** A value of a store key: `none` for the empty string (or null) of a key where it means none. */
export function showKeyValue(key: string, value: unknown, none: string): string {
  return (value === "" && noneAllowed(key)) || (value === null && nullIsNone(key)) ? none : showValue(value);
}

/**
 * A value of a store key with its unit: "30 days", "50 MB", "10 seconds
 * (10000 ms)", "60, 30, 7, 1 days"; else as `showKeyValue`.
 */
export function keyValueText(key: string, value: unknown, t: Translate): string {
  const plain = showKeyValue(key, value, t("value.none"));
  const e = KNOWN[key];
  if (e == null) return plain;
  if (e.kind === "duration" && typeof value === "number") return t("unit.duration", { text: durationText(value, t), ms: value });
  if (e.kind === "number" && e.zeroIsForever === true && value === 0) return t("value.forever");
  if (e.kind === "number" && e.unit != null && typeof value === "number") return t(`unit.${e.unit}`, { count: value });
  if (e.kind === "numberList" && e.unit != null && Array.isArray(value) && value.length > 0) return t(`unit.${e.unit}List`, { list: value.join(", ") });
  return plain;
}
