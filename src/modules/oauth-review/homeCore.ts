import { ApiError, type CoreRef } from "../../contract";

/**
 * A developer's submission lives in the owner's account (its draft event):
 * only the account's home core reads and approves it; another core answers
 * 421 `not-home-core` (with no address: the core does not name the home core
 * of an account it does not hold). The portal then asks the other cores it
 * reaches, the current one first, and keeps the one that answered for the
 * acts on that submission.
 */

export function isNotHomeCore(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 421 || err.id === "not-home-core");
}

/** Status 0, id `home-core-unreached`: every core asked answered `not-home-core`. */
export const HOME_CORE_UNREACHED = "home-core-unreached";

export async function onHomeCore<T>(current: CoreRef | null, cores: readonly CoreRef[], run: (core: CoreRef) => Promise<T>): Promise<{ core: CoreRef; value: T }> {
  const order = [...(current != null ? [current] : []), ...cores.filter((c) => c.id !== current?.id)];
  for (const core of order) {
    try {
      return { core, value: await run(core) };
    } catch (err) {
      if (!isNotHomeCore(err)) throw err;
    }
  }
  throw new ApiError(0, HOME_CORE_UNREACHED, "No core you reach holds the account that owns this application.");
}
