import { selectionPath } from "../../contract";
import { pageQuery } from "./logic";

/**
 * Addresses of the module's pages (router paths of the admin space) and of
 * the core's routes (relative to `<core>/system/`). A client id or an account
 * id rides in the URL fragment of the portal's page (`selectionPath`), never
 * in its query string; filters and page numbers stay in the query string.
 */

export function clientsPage(params: Record<string, string | number | null | undefined> = {}): string {
  return `/oauth-review${pageQuery(params)}`;
}

export function clientPage(clientId: string): string {
  return selectionPath("/oauth-review/client", { id: clientId });
}

export function submissionPage(clientId: string): string {
  return selectionPath("/oauth-review/submission", { id: clientId });
}

export function publishersPage(params: Record<string, string | number | null | undefined> = {}): string {
  return `/oauth-review/publishers${pageQuery(params)}`;
}

export function publisherPage(userId: string): string {
  return selectionPath("/oauth-review/publishers", { id: userId });
}

/**
 * Whether the portal's API client can address this client by id: it refuses
 * an encoded `/` or `\` in a path (a metadata-document client's id is its URL).
 */
export function addressable(id: string): boolean {
  return id !== "" && id !== "." && id !== ".." && !/[/\\]/.test(id);
}

export function clientRoute(clientId: string, act?: string): string {
  return `admin/oauth/clients/${encodeURIComponent(clientId)}${act != null ? `/${act}` : ""}`;
}

/** A developer's submission (`act`: `approve` or `reject`); read and approved on the owner's home core only. */
export function submissionRoute(clientId: string, act?: "approve" | "reject"): string {
  return `${clientRoute(clientId, "submission")}${act != null ? `/${act}` : ""}`;
}

export function publisherRoute(userId: string): string {
  return `admin/oauth/publishers/${encodeURIComponent(userId)}`;
}
