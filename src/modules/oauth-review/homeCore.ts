import { ApiError, type CoreRef } from "../../contract";

/**
 * Some reviews are served by the home core of the account they are about,
 * and another core answers 421 `not-home-core` (with no address: the core
 * does not name the home core of an account it does not hold):
 *
 * - a developer's submission lives in the owner's account (its draft event):
 *   only that account's home core reads and approves it;
 * - the review acts of an administrator session on a client (approve,
 *   unvalidate, resume, submission approve and reject) and every publisher
 *   decision are checked for a conflict of interest (the administrator's own
 *   account, or an account it acts for as a delegate) on the owner's home
 *   core only, where the delegation records are: every other core answers
 *   421 with `data.check: 'review-conflict'`, and a home core that cannot
 *   check answers 503 `review-conflict-unavailable` (retry; never a pass).
 *
 * The portal then asks the other cores it reaches. Each core asked that is
 * not the home core records a refused call in its trail, so, per key (a
 * client id, or `publisher:<account id>`), in memory for the life of the page
 * (never stored):
 * - a core that answered 421 is not asked again for that key;
 * - the home core is remembered once an answer proves it (a success, a
 *   conflict of interest other than `own-account`, which any core decides, a
 *   stale row, a 503 `review-conflict-unavailable`), and asked first next
 *   time; it is forgotten only when it answers 421 or cannot be reached.
 */

export function isNotHomeCore(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 421 || err.id === "not-home-core");
}

/**
 * A core that could not answer (network, or a server error): asking the next
 * one is still worth it. Other status-0 refusals (signed out, a cancelled
 * step-up, a redirect, a core off the platform) end the search.
 */
function isUnreached(err: unknown): boolean {
  return err instanceof ApiError && ((err.status === 0 && err.id === "unreachable") || err.status >= 500);
}

/**
 * The owner's home core could not check the conflict of interest (503
 * `review-conflict-unavailable`): nothing was done, the act can be retried.
 * Never read as "no conflict".
 */
export function isCheckUnavailable(err: unknown): boolean {
  return err instanceof ApiError && err.id === "review-conflict-unavailable";
}

/** Status 0, id `home-core-unreached`: every core asked answered `not-home-core`. */
export const HOME_CORE_UNREACHED = "home-core-unreached";
/**
 * Status 0, id `home-core-unasked`: no core answered for the account, and
 * some could not be reached (`data.cores`: their ids; a server error or a
 * network failure, so an act sent there may have been done) or refused this
 * administrator (`data.refused`: a core other than the current one answering
 * 404, where the roles do not reach; nothing done there).
 */
export const HOME_CORE_UNASKED = "home-core-unasked";

/** Key -> id of the core that proved to be the home core (memory only, the page's lifetime). */
const homeCores = new Map<string, string>();
/** Key -> ids of the cores that answered 421 for it (memory only, the page's lifetime). */
const notHome = new Map<string, Set<string>>();

/** Forget the remembered cores (tests). */
export function forgetHomeCores(): void {
  homeCores.clear();
  notHome.clear();
}

/** An answer only the home core gives: it read the owner's account. */
function provesHome(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.id === "review-conflict-of-interest") return (err.data as { reason?: unknown } | null)?.reason !== "own-account";
  return err.id === "review-conflict-unavailable" || err.status === 409;
}

/** The key of a publisher decision (a client's key is its id). */
export function publisherKey(userId: string): string {
  return `publisher:${userId}`;
}

/**
 * Run `run` on the home core of the account behind `key`: the core
 * remembered for it first, then the current core, then the other joined
 * cores, the cores listed as not joined last, leaving out the cores that
 * answered 421 for it before. A 421 moves on; a core that cannot be reached
 * (status 0 or 5xx) moves on too, and so does a 404 from a core other than
 * the current one (the administrator's roles do not reach it): both are named
 * if no core answers. Any other answer, a refusal included, is the answer and
 * ends the search. An act refused 421 or 404 wrote nothing, so asking the
 * next core is safe.
 */
export async function onHomeCore<T>(
  key: string,
  current: CoreRef | null,
  cores: readonly CoreRef[],
  run: (core: CoreRef) => Promise<T>,
): Promise<{ core: CoreRef; value: T }> {
  const skipped = notHome.get(key) ?? new Set<string>();
  const all = [...(current != null ? [current] : []), ...cores.filter((c) => c.id !== current?.id)].filter((c) => !skipped.has(c.id));
  const remembered = all.find((c) => c.id === homeCores.get(key));
  const rest = all.filter((c) => c !== remembered);
  // A core closed to new accounts still holds accounts: only a core that has not joined comes last.
  const joined = (c: CoreRef) => c.joined !== false;
  const order = [...(remembered != null ? [remembered] : []), ...rest.filter((c) => joined(c) || c === current), ...rest.filter((c) => !joined(c) && c !== current)];
  const unreached: string[] = [];
  const refused: string[] = [];
  for (const core of order) {
    try {
      const value = await run(core);
      homeCores.set(key, core.id);
      return { core, value };
    } catch (err) {
      if (isNotHomeCore(err)) {
        if (core === remembered) homeCores.delete(key);
        notHome.set(key, skipped.add(core.id));
        continue;
      }
      // The home core answered that it cannot check the conflict of interest now: its answer, to retry later.
      if (isCheckUnavailable(err)) {
        homeCores.set(key, core.id);
        throw err;
      }
      if (isUnreached(err)) {
        if (core === remembered) homeCores.delete(key);
        unreached.push(core.id);
        continue;
      }
      // The admin gate of a core other than the current one: the roles do not reach it there.
      if (err instanceof ApiError && err.status === 404 && core.id !== current?.id) {
        if (core === remembered) homeCores.delete(key);
        refused.push(core.id);
        continue;
      }
      if (provesHome(err)) homeCores.set(key, core.id);
      throw err;
    }
  }
  if (unreached.length > 0 || refused.length > 0) {
    const parts = [...(unreached.length > 0 ? [`not reached: ${unreached.join(", ")}`] : []), ...(refused.length > 0 ? [`not within your roles: ${refused.join(", ")}`] : [])];
    throw new ApiError(0, HOME_CORE_UNASKED, `No core answered; ${parts.join("; ")}.`, { cores: unreached, refused });
  }
  throw new ApiError(0, HOME_CORE_UNREACHED, "No core you reach holds the account this is about.");
}
