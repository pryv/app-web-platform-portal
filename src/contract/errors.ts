/**
 * A refused or failed call. `id` is the Pryv error id when the server sent
 * one, `data` the error's `data` (`{ error: { id, message, data } }` on the wire).
 * Status 0: no HTTP answer the portal reads (`unreachable`, `invalid-answer`,
 * `foreign-core`, `signed-out`, `no-setup-session`, `step-up-cancelled` (the
 * administrator cancelled the step-up prompt; data `{ cause }`: the core's 403), and
 * `redirected`: the server answered a redirect, which the portal never
 * follows unless the call sets `redirect` itself).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly id: string | null;
  readonly data: unknown;
  constructor(status: number, id: string | null, message: string, data: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.id = id;
    this.data = data;
  }

  private flag(name: string): boolean {
    const data = this.data as Record<string, unknown> | null;
    return this.status === 403 && typeof data === "object" && data !== null && data[name] === true;
  }

  /** The server asks for a fresh second factor before this act (403 `forbidden`, data `{ stepUp: true }`). */
  get stepUpRequired(): boolean {
    return this.flag("stepUp");
  }

  /** Administrators sign in with their second factor on this platform (403 `forbidden`, data `{ mfaRequired: true }`). */
  get mfaRequired(): boolean {
    return this.flag("mfaRequired");
  }

  private operation(id: string): boolean {
    const data = this.data as Record<string, unknown> | null;
    return this.status === 400 && typeof data === "object" && data !== null && data.id === id;
  }

  /**
   * The account has a delegate, or a pending delegation request (400
   * `invalid-operation`, data `{ id: "account-has-delegate" }`): it opens,
   * renews or confirms no administrator session, claims no role, does not
   * become the first administrator and is granted no role, until it detaches
   * its delegates with a sign-in of its own.
   */
  get accountHasDelegate(): boolean {
    return this.operation("account-has-delegate");
  }

  /**
   * The account holds an administrator role, so it asks for no delegate (400
   * `invalid-operation`, data `{ id: "account-holds-admin-role" }`, on a
   * delegation request): its roles are revoked first.
   */
  get accountHoldsAdminRole(): boolean {
    return this.operation("account-holds-admin-role");
  }

  /**
   * The core refuses this administrator here: no such route, permission not
   * held on this core, session not valid there (the admin gate answers 404
   * for all of them). On a fan-out, "this core needs a local grant".
   */
  get notHere(): boolean {
    return this.status === 404;
  }

  /** No answer at all (a network failure, the core down): not a refusal, so a page says "could not reach" and offers to try again. */
  get unreachable(): boolean {
    return this.status === 0 && this.id === "unreachable";
  }
}

/** `err` is an `ApiError` whose core could not be reached (see `ApiError.unreachable`). */
export function isUnreachable(err: unknown): boolean {
  return err instanceof ApiError && err.unreachable;
}
