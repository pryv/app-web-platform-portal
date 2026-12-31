import { setupCheckStatus, type AfterSetupEntry, type AfterSetupReader, type AfterSetupStatus } from "../../contract";
import { parseList, type ConfigEntry } from "./api";
import { coreListPath, parseCoreList } from "./coreConfig";
import { MERGED_ROW_KEYS } from "./sites";

/**
 * The entries this module adds to the "after setup" checklist, in the order
 * a new platform walks them: what an install that wrote only the files'
 * floor (`bin/init.js --files=floor`, the default with a portal) leaves to
 * the portal, then the reviews every platform gets. Each opens the section of
 * the Platform configuration page that sets it, and says whether it is done
 * from the core's setup checks and configuration lists; an entry the core
 * cannot answer (an earlier release, roles that do not read it) is listed
 * without a state.
 */

const LIST_PATH = "admin/platform-config";
const FILES_PATH = "admin/config/effective";

/** The sign-in pages and the account app: apps and OAuth are broken until the first two are set (setup check `sign-in-pages`). */
export const SIGN_IN_PAGE_KEYS = ["access.defaultAuthUrl", "oauth.consentUrl", "service.account"] as const;
/** The settings of this core an install leaves to their defaults (rows of this core). */
export const THIS_CORE_KEYS = ["cluster.apiWorkers", "cluster.hfsWorkers", "cluster.previewsWorker", "http.trustedProxies", "logs.console.level", "logs.file.level"] as const;
const RESET_PAGE_KEY = "auth.passwordResetPageURL";
const RESET_SUFFIX = "/reset-password";

async function platformList(read: AfterSetupReader) {
  return parseList(await read.get(LIST_PATH));
}

const filled = (v: unknown) => v != null && v !== "" && !(Array.isArray(v) && v.length === 0);

/**
 * The values the auth UI suggests for the sign-in pages: its base is the
 * reset-password page without `/reset-password` (what the install wizard
 * wrote), or null when that page is not of that form.
 */
export function signInSuggestion(entries: readonly Pick<ConfigEntry, "key" | "effective">[]): { auth: string; consent: string; account: string } | null {
  const reset = entries.find((e) => e.key === RESET_PAGE_KEY)?.effective;
  if (typeof reset !== "string" || !reset.endsWith(RESET_SUFFIX) || !/^https?:\/\/[^/]/.test(reset)) return null;
  const base = reset.slice(0, -RESET_SUFFIX.length);
  return { auth: `${base}/auth`, consent: `${base}/oauth2-authorize`, account: base };
}

/** Sign-in pages: the core's check `sign-in-pages`, plus the values the auth UI suggests while one is missing. */
export async function signInStatus(read: AfterSetupReader): Promise<AfterSetupStatus | null> {
  const status = await setupCheckStatus(read, ["sign-in-pages"]);
  if (status == null || status.state === "done") return status;
  try {
    const suggestion = signInSuggestion((await platformList(read)).entries);
    return suggestion == null ? status : { ...status, detail: "config:afterSetup.signin.suggest", detailParams: suggestion };
  } catch {
    return status;
  }
}

/**
 * The lines of this core's files that hold a platform store key with no
 * value in the store yet (`movable` in the files report, no store value):
 * what "Take over from the files" copies (a secret and the merged keys are
 * never copied through it). Null when the core does not report its files.
 */
export function takeOverLines(files: unknown, entries: readonly ConfigEntry[]): string[] | null {
  if (files == null || typeof files !== "object" || Array.isArray(files)) return null;
  const byKey = new Map(entries.map((e) => [e.key, e]));
  return Object.entries(files as Record<string, { status?: unknown }>)
    .filter(([key, line]) => {
      if (line?.status !== "movable") return false;
      const e = byKey.get(key);
      return e != null && e.value === undefined && e.secret !== true && !MERGED_ROW_KEYS.includes(key);
    })
    .map(([key]) => key)
    .sort();
}

/** "Take over from the files": to do while the files hold such lines. */
export async function takeOverStatus(read: AfterSetupReader): Promise<AfterSetupStatus | null> {
  const [effective, list] = await Promise.all([read.get<{ files?: unknown }>(FILES_PATH), platformList(read)]);
  const lines = takeOverLines(effective?.files, list.entries);
  if (lines == null) return null;
  if (lines.length === 0) return { state: "done", detail: "config:afterSetup.takeOver.done" };
  return { state: "todo", detail: "config:afterSetup.takeOver.todo", detailParams: { count: lines.length, keys: lines.join(", ") } };
}

/** Identity: optional branding (`service.assets.definitions`): done once the store holds it, else the default set applies. */
export async function identityStatus(read: AfterSetupReader): Promise<AfterSetupStatus | null> {
  const e = (await platformList(read)).entries.find((x) => x.key === "service.assets.definitions");
  if (e == null) return null;
  return e.value !== undefined ? { state: "done" } : { state: "optional", detail: "config:afterSetup.identity.optional" };
}

/**
 * Mail: off (optional), or the sender address and this core's mail server
 * (an SMTP host, or the mail service's address, rows of this core).
 */
export async function mailStatus(read: AfterSetupReader): Promise<AfterSetupStatus | null> {
  const core = read.core;
  if (core == null) return null;
  const [list, here] = await Promise.all([platformList(read), read.get(coreListPath(core.id)).then(parseCoreList)]);
  const enabled = list.entries.find((e) => e.key === "services.email.enabled");
  if (enabled?.effective === false) return { state: "optional", detail: "config:afterSetup.mailDelivery.off" };
  const host = here.entries.find((e) => e.key === "services.email.smtp.host");
  const url = here.entries.find((e) => e.key === "services.email.url");
  if (host == null && url == null) return null;
  const from = list.entries.find((e) => e.key === "services.email.from.address") ?? here.entries.find((e) => e.key === "services.email.from.address");
  const noServer = !filled(host?.effective) && !filled(url?.effective);
  const noSender = from != null && !filled(from.effective);
  if (!noServer && !noSender) return { state: "done" };
  const which = noServer && noSender ? "both" : noServer ? "server" : "sender";
  return { state: "todo", detail: `config:afterSetup.mailDelivery.todo.${which}`, detailParams: { core: core.id } };
}

/** This core: optional (defaults apply); done once this core holds a row of one of its settings. */
export async function thisCoreStatus(read: AfterSetupReader): Promise<AfterSetupStatus | null> {
  const core = read.core;
  if (core == null) return null;
  const here = parseCoreList(await read.get(coreListPath(core.id)));
  const rows = here.entries.filter((e) => (THIS_CORE_KEYS as readonly string[]).includes(e.key));
  if (rows.length === 0) return null;
  const own = rows.filter((e) => e.source === "core-db").map((e) => e.key);
  return own.length > 0
    ? { state: "done", detail: "config:afterSetup.thisCore.done", detailParams: { core: core.id, keys: own.join(", ") } }
    : { state: "optional", detail: "config:afterSetup.thisCore.optional", detailParams: { core: core.id } };
}

/** The checklist entries of the Platform configuration page. */
export const CONFIG_AFTER_SETUP: AfterSetupEntry[] = [
  { label: "config:afterSetup.signin.label", hint: "config:afterSetup.signin.hint", path: "config?section=signin", order: 2, status: signInStatus },
  { label: "config:afterSetup.takeOver.label", hint: "config:afterSetup.takeOver.hint", path: "config?section=all", order: 4, status: takeOverStatus },
  { label: "config:afterSetup.identity.label", hint: "config:afterSetup.identity.hint", path: "config?section=identity", order: 10, status: identityStatus },
  { label: "config:afterSetup.registration.label", hint: "config:afterSetup.registration.hint", path: "config?section=registration", order: 20 },
  { label: "config:afterSetup.mailDelivery.label", hint: "config:afterSetup.mailDelivery.hint", path: "config?section=mail", order: 25, status: mailStatus },
  { label: "config:afterSetup.thisCore.label", hint: "config:afterSetup.thisCore.hint", path: "config?tab=per-core", order: 32, status: thisCoreStatus },
  {
    label: "config:afterSetup.certificates.label",
    hint: "config:afterSetup.certificates.hint",
    path: "config?section=certificates",
    order: 34,
    status: (read) => setupCheckStatus(read, ["certificates", "certificates-key"]),
  },
  { label: "config:afterSetup.portal.label", hint: "config:afterSetup.portal.hint", path: "config?section=portal", order: 36, status: (read) => setupCheckStatus(read, ["portal"]) },
  { label: "config:afterSetup.accountPolicy.label", hint: "config:afterSetup.accountPolicy.hint", path: "config?section=account-policy", order: 40 },
];
