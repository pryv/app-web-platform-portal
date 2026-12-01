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
 * The portal then asks the other cores it reaches and keeps the one that
 * answered. Each core asked that is not the home core records a refused call
 * in its trail, so the core that answered is remembered per key (a client
 * id, or `publisher:<account id>`), in memory for the life of the page (never
 * stored): a page asks each core at most once per key, and asks the
 * remembered core first next time.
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
/** Status 0, id `home-core-unasked`: no core answered, and some could not be reached (`data.cores`: their ids). */
export const HOME_CORE_UNASKED = "home-core-unasked";

/** Key -> id of the core that answered for it (memory only, the page's lifetime). */
const homeCores = new Map<string, string>();

/** Forget the remembered home cores (tests). */
export function forgetHomeCores(): void {
  homeCores.clear();
}

/** The key of a publisher decision (a client's key is its id). */
export function publisherKey(userId: string): string {
  return `publisher:${userId}`;
}

/**
 * Run `run` on the home core of the account behind `key`: the core
 * remembered for it first, then the current core, then the other available
 * cores, the cores listed as unavailable last. A 421 moves on; a core that
 * cannot be reached (status 0 or 5xx) moves on too and is named if no core
 * answers; any other answer, a refusal included, is the answer and ends the
 * search. An act refused 421 wrote nothing, so asking the next core is safe.
 */
export async function onHomeCore<T>(
  key: string,
  current: CoreRef | null,
  cores: readonly CoreRef[],
  run: (core: CoreRef) => Promise<T>,
): Promise<{ core: CoreRef; value: T }> {
  const all = [...(current != null ? [current] : []), ...cores.filter((c) => c.id !== current?.id)];
  const remembered = all.find((c) => c.id === homeCores.get(key));
  const rest = all.filter((c) => c !== remembered);
  const order = [...(remembered != null ? [remembered] : []), ...rest.filter((c) => c.available || c === current), ...rest.filter((c) => !c.available && c !== current)];
  const unreached: string[] = [];
  for (const core of order) {
    try {
      const value = await run(core);
      homeCores.set(key, core.id);
      return { core, value };
    } catch (err) {
      if (core === remembered) homeCores.delete(key);
      if (isNotHomeCore(err)) continue;
      // The home core answered that it cannot check the conflict of interest now: its answer, to retry later.
      if (isCheckUnavailable(err)) throw err;
      if (isUnreached(err)) {
        unreached.push(core.id);
        continue;
      }
      throw err;
    }
  }
  if (unreached.length > 0) {
    throw new ApiError(0, HOME_CORE_UNASKED, `No core answered; not reached: ${unreached.join(", ")}.`, { cores: unreached });
  }
  throw new ApiError(0, HOME_CORE_UNREACHED, "No core you reach holds the account this is about.");
}
