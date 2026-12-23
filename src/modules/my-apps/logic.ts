import type { TFunction } from "i18next";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, selectionPath } from "../../contract";
import { STREAM_NAME_TAKEN, type PublisherAnswer } from "./devApi";

/**
 * Rules and helpers shared by the developer modules (`my-apps`, `app-team`,
 * `publisher`, `review-thread`). Their texts are in the `my-apps` catalog.
 */

export const NS = "my-apps";

/** A wait in seconds, in words. */
function waitText(t: TFunction, seconds: unknown): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return t("errors.later");
  if (seconds < 120) return t("errors.inSeconds", { count: Math.ceil(seconds) });
  if (seconds < 7200) return t("errors.inMinutes", { count: Math.ceil(seconds / 60) });
  return t("errors.inHours", { count: Math.ceil(seconds / 3600) });
}

/** Whether a refusal says the developer API is not offered on this platform. */
export function isUnavailable(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 451 || err.id === "unavailable-method");
}

/** A refused or failed call of the developer space, as the developer is told it. */
export function devErrorText(t: TFunction, err: unknown): string {
  if (!(err instanceof ApiError)) return t("errors.other", { message: err instanceof Error ? err.message : String(err) });
  const data = (err.data ?? {}) as Record<string, unknown>;
  if (isUnavailable(err)) return t("errors.unavailable");
  if (err.status === 429) {
    const limit = data.limit;
    switch (data.id) {
      case "too-many-apps":
        return t("errors.tooManyApps", { limit });
      case "too-many-creations":
        return t("errors.tooManyCreations", { limit, wait: waitText(t, data.retryAfterSeconds) });
      case "too-many-rotations":
        return t("errors.tooManyRotations", { limit, wait: waitText(t, data.retryAfterSeconds) });
      case "too-many-requests":
        return t("errors.tooManyRequests", { limit, wait: waitText(t, data.retryAfterSeconds) });
      default:
        return t("errors.tooMany", { wait: waitText(t, data.retryAfterSeconds) });
    }
  }
  const problems = Array.isArray(data.problems) ? data.problems.filter((p): p is string => typeof p === "string") : [];
  switch (err.id) {
    case "publisher-suspended":
      return t("errors.publisherSuspended");
    case "publisher-not-validated":
      return t("errors.publisherNotValidated");
    case "developer-terms-not-accepted":
      return t("errors.termsNotAccepted", { version: data.version ?? "" });
    case "developer-terms-version-mismatch":
      return t("errors.termsVersion", { version: data.version ?? "" });
    case "invalid-registration":
    case "invalid-draft":
      return t("errors.invalidRegistration", { problems: problems.length > 0 ? problems.join("; ") : err.message });
    case "unknown-draft":
      return t("errors.unknownDraft");
    case "draft-changed":
      return t("errors.draftChanged");
    case "unknown-testers":
      return t("errors.unknownTesters", { usernames: Array.isArray(data.usernames) ? data.usernames.join(", ") : "" });
    case "not-applicable":
      return t("errors.notApplicable", { message: err.message });
    case "publisher-name-locked":
      return t("errors.nameLocked");
    case "publisher-row-unreadable":
      return t("errors.publisherUnreadable");
    case "concurrent-update":
      return t("errors.concurrent");
    case "unknown-referenced-resource":
      return t("errors.noAppArea");
    case STREAM_NAME_TAKEN:
      return t("errors.streamNameTaken", { id: typeof data.id === "string" ? data.id : "" });
    case "forbidden":
      return t("errors.forbidden");
    case "delegation-grant-requires-owner":
      return t("errors.ownerOnly");
  }
  if (err.status === 404) return t("errors.notFound");
  if (err.status === 0) return t("errors.unreachable", { message: err.message });
  return t("errors.other", { message: err.message });
}

/**
 * A call's answer and a reload, keyed by what it reads. `last`: the latest
 * answer read for the same `deps`, kept while a reload runs or after it
 * failed, so a page can stay on screen (the developer pages key their views
 * by the id they show, so `last` never belongs to another item).
 */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const depsKey = JSON.stringify(deps);
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown; last?: { deps: string; data: T } } | null>(null);
  const [round, setRound] = useState(0);
  const key = `${round}|${depsKey}`;
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    let live = true;
    loadRef.current().then(
      (data) => live && setState({ key, data, last: { deps: depsKey, data } }),
      (error: unknown) => live && setState((prev) => ({ key, error, last: prev?.last })),
    );
    return () => {
      live = false;
    };
  }, [key, depsKey]);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  const current = state?.key === key ? state : null;
  const last = state?.last?.deps === depsKey ? state.last.data : undefined;
  return { data: current?.data, error: current?.error, loading: current == null, last, reload };
}

/** The portal's one time format (UTC), for the developer pages. */
export { formatTime } from "../../contract";

/** Classes of an identifier in a table cell: never broken on a wide table, broken anywhere only when the rows stack. */
export const ID_CELL = "md:whitespace-nowrap max-md:break-all";

/** Router paths of the developer pages (ids in the URL fragment, never the query string). */
export const paths = {
  apps: () => "/developer/apps",
  app: (clientId: string) => selectionPath("/developer/apps/app", { id: clientId }),
  team: (clientId?: string) => selectionPath("/developer/apps/team", { id: clientId }),
  review: (clientId?: string) => selectionPath("/developer/apps/review", { id: clientId }),
  publisher: () => "/developer/publisher",
};

/** Why this account cannot create an application now (an i18n key of `my-apps`), or null. */
export function creationBlock(p: PublisherAnswer | undefined): string | null {
  if (p == null) return null;
  if (p.publisher.status === "suspended") return "apps.blocked.suspended";
  if (p.policy.whoMayRegister === "validatedPublishers" && p.publisher.status !== "validated") return "apps.blocked.notValidated";
  if (p.terms != null && p.publisher.agreement?.version !== p.terms.version) return "apps.blocked.terms";
  return null;
}

/** Usernames of a tester proposal event (`{ usernames: [..] }`, or `{ username }`), lower-cased. */
export function proposedUsernames(content: unknown): string[] {
  if (content == null || typeof content !== "object") return [];
  const c = content as { usernames?: unknown; username?: unknown };
  const list = Array.isArray(c.usernames) ? c.usernames : typeof c.username === "string" ? [c.username] : [];
  return list.filter((u): u is string => typeof u === "string" && /^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]?$/i.test(u)).map((u) => u.toLowerCase());
}
