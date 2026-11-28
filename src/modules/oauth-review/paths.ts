import { pageQuery } from "./logic";

/**
 * Addresses of the module's pages (router paths of the admin space) and of
 * the core's routes (relative to `<core>/system/`).
 */

export function clientsPage(params: Record<string, string | number | null | undefined> = {}): string {
  return `/oauth-review${pageQuery(params)}`;
}

export function clientPage(clientId: string): string {
  return `/oauth-review/client${pageQuery({ id: clientId })}`;
}

export function publishersPage(params: Record<string, string | number | null | undefined> = {}): string {
  return `/oauth-review/publishers${pageQuery(params)}`;
}

export function publisherPage(userId: string): string {
  return publishersPage({ id: userId });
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

export function publisherRoute(userId: string): string {
  return `admin/oauth/publishers/${encodeURIComponent(userId)}`;
}
