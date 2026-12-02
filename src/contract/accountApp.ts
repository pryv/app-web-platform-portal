/**
 * A page of the platform's account app (the service info's `account` URL):
 * `""` its account pages, `"security"` the second-factor page. `username`
 * pre-fills the account app's sign-in (a hint only: it grants nothing).
 */
export function accountAppPage(accountAppUrl: string, page: "" | "security", username?: string | null): string {
  const url = new URL(`account/${page}`, accountAppUrl);
  if (username != null && username !== "") url.searchParams.set("username", username);
  return url.href;
}
