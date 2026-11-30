import { ApiError, type CoreRef } from "../../contract";

/**
 * A developer's submission lives in the owner's account (its draft event):
 * only the account's home core reads and approves it; another core answers
 * 421 `not-home-core` (with no address: the core does not name the home core
 * of an account it does not hold). The portal then asks the other cores it
 * reaches and keeps the one that answered for the acts on that submission.
 *
 * Each core asked that is not the home core records a refused read in its
 * trail, so the core that answered is remembered per client id, in memory
 * for the life of the page (never stored): a page asks each core at most once
 * per client, and asks the remembered core first next time.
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

/** Status 0, id `home-core-unreached`: every core asked answered `not-home-core`. */
export const HOME_CORE_UNREACHED = "home-core-unreached";
/** Status 0, id `home-core-unasked`: no core answered for the client, and some could not be reached (`data.cores`: their ids). */
export const HOME_CORE_UNASKED = "home-core-unasked";

/** Client id -> id of the core that answered for it (memory only, the page's lifetime). */
const homeCores = new Map<string, string>();

/** Forget the remembered home cores (tests). */
export function forgetHomeCores(): void {
  homeCores.clear();
}

/**
 * Run `run` on the home core of the account behind `clientId`: the core
 * remembered for it first, then the current core, then the other available
 * cores, the cores listed as unavailable last. A 421 moves on; a core that
 * cannot be reached (status 0 or 5xx) moves on too and is named if no core
 * answers; any other refusal is an answer about the client and ends the
 * search.
 */
export async function onHomeCore<T>(
  clientId: string,
  current: CoreRef | null,
  cores: readonly CoreRef[],
  run: (core: CoreRef) => Promise<T>,
): Promise<{ core: CoreRef; value: T }> {
  const all = [...(current != null ? [current] : []), ...cores.filter((c) => c.id !== current?.id)];
  const remembered = all.find((c) => c.id === homeCores.get(clientId));
  const rest = all.filter((c) => c !== remembered);
  const order = [...(remembered != null ? [remembered] : []), ...rest.filter((c) => c.available || c === current), ...rest.filter((c) => !c.available && c !== current)];
  const unreached: string[] = [];
  for (const core of order) {
    try {
      const value = await run(core);
      homeCores.set(clientId, core.id);
      return { core, value };
    } catch (err) {
      if (core === remembered) homeCores.delete(clientId);
      if (isNotHomeCore(err)) continue;
      if (isUnreached(err)) {
        unreached.push(core.id);
        continue;
      }
      throw err;
    }
  }
  if (unreached.length > 0) {
    throw new ApiError(0, HOME_CORE_UNASKED, `No core answered for this client; not reached: ${unreached.join(", ")}.`, { cores: unreached });
  }
  throw new ApiError(0, HOME_CORE_UNREACHED, "No core you reach holds the account that owns this application.");
}
