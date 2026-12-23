import { ApiError } from "../../contract/errors";

/**
 * The core answered with a redirect to another core (`307`): the API client
 * never follows one (the admin token stays where it was sent) and reports it
 * with the id `redirected`.
 */
export function isRedirect(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id === "redirected";
}

/** No answer from the core at all (a network failure, status 0): not a refusal. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id === "unreachable";
}

/**
 * The release method's own refusal: no account of the platform holds this
 * id (404, `data.id: unknown-external-id`; a core release before it said so
 * in its message only, `Unknown external id`). The admin gate of a core
 * answers a 404 too (`Unknown resource`): that one only says "not with your
 * grants on this core".
 */
export function isUnknownExtId(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 404) return false;
  if ((err.data as { id?: unknown } | null)?.id === "unknown-external-id") return true;
  return err.id === "unknown-resource" && /external id/i.test(err.message);
}

/**
 * The core that holds the id is another one: a core answers 400
 * `invalid-operation` with `data.homeCoreUrl` (an older release answered a
 * redirect, reported as `redirected`).
 */
export function homeCoreUrlOf(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.id !== "invalid-operation") return null;
  const url = (err.data as { homeCoreUrl?: unknown } | null)?.homeCoreUrl;
  return typeof url === "string" && url !== "" ? url : null;
}
