import { ApiError } from "../contract";

/**
 * What a person types in the sign-in field: a Pryv username or the email of
 * their account. Read before any URL is built from it: the account's API
 * endpoint comes from the username (`https://{username}.<domain>/` or
 * `https://<host>/{username}/`), so anything else must never reach it.
 */
export type SignInIdentifier = { kind: "username"; username: string } | { kind: "email"; email: string } | { kind: "invalid" };

/** The core's username rule: 5 to 60 characters, lowercase letters, digits and dashes, a letter or digit at both ends. */
const USERNAME = /^[a-z0-9][a-z0-9-]{3,58}[a-z0-9]$/;

/** An address as people type one: one `@`, no space, a dot in the domain part. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Longest address the mail standards allow. */
const EMAIL_MAX_LENGTH = 254;

/** The identifier typed, trimmed: a username (lowercased, usernames have no capitals), an email, or neither. */
export function parseSignInIdentifier(raw: string): SignInIdentifier {
  const value = raw.trim();
  if (value.includes("@")) {
    return value.length <= EMAIL_MAX_LENGTH && EMAIL.test(value) ? { kind: "email", email: value } : { kind: "invalid" };
  }
  const username = value.toLowerCase();
  return USERNAME.test(username) ? { kind: "username", username } : { kind: "invalid" };
}

/** `ApiError` id: the value typed is neither a username nor an email. No request was made. */
export const INVALID_IDENTIFIER = "invalid-identifier";

/** `ApiError` id: the platform holds no account with this email. */
export const UNKNOWN_EMAIL = "unknown-email";

/** `ApiError` id: the platform does not resolve emails (no lookup route): sign in with the username. */
export const EMAIL_LOOKUP_UNAVAILABLE = "email-lookup-unavailable";

/** The refusals above, which the sign-in form shows as its own sentences (the session error is the id). */
export const SIGN_IN_REFUSALS: readonly string[] = [INVALID_IDENTIFIER, UNKNOWN_EMAIL, EMAIL_LOOKUP_UNAVAILABLE];

/** The session error of a failed sign-in: one of `SIGN_IN_REFUSALS`, else the error's message. */
export function signInFailure(err: unknown): string {
  if (err instanceof ApiError && err.id != null && SIGN_IN_REFUSALS.includes(err.id)) return err.id;
  return err instanceof Error ? err.message : String(err);
}

/** The refusal for a value that is neither a username nor an email. */
export function invalidIdentifier(): ApiError {
  return new ApiError(0, INVALID_IDENTIFIER, "not a username or an email address");
}
