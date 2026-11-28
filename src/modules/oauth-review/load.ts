import type { ModuleApi } from "../../contract";
import { hasLocalFilter, LOCAL_FILTER_MAX_ROWS, matchesLocal, PAGE_SIZE, pageQuery, SERVER_LIMIT_MAX, type LocalFilters } from "./logic";
import type { ClientListItem, Publisher } from "./types";

/** Filters the core applies to the client list. */
export interface ServerFilters {
  queue?: boolean;
  origin?: string;
  status?: string;
}

export interface ListPage<T> {
  rows: T[];
  hasNext: boolean;
  /** A local filter ran on the first rows only (more than `LOCAL_FILTER_MAX_ROWS`). */
  truncated: boolean;
}

function serverQuery(f: ServerFilters, limit: number, skip: number): string {
  return pageQuery({ queue: f.queue === true ? "true" : null, origin: f.origin, status: f.status, limit, skip });
}

/** Every client the core lists with these filters (in pages of the core's largest limit), up to `max` rows. */
export async function allClients(api: ModuleApi, f: ServerFilters, max = LOCAL_FILTER_MAX_ROWS): Promise<{ rows: ClientListItem[]; truncated: boolean }> {
  const rows: ClientListItem[] = [];
  for (let skip = 0; skip < max; skip += SERVER_LIMIT_MAX) {
    const body = await api.admin<{ clients: ClientListItem[] }>(`admin/oauth/clients${serverQuery(f, SERVER_LIMIT_MAX, skip)}`);
    rows.push(...body.clients);
    if (body.clients.length < SERVER_LIMIT_MAX) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/**
 * One page of clients. The core pages with `limit` / `skip` after its own
 * filters; level and region are filtered here, on every row the core lists.
 */
export async function clientsPageOf(api: ModuleApi, f: ServerFilters, local: LocalFilters, page: number): Promise<ListPage<ClientListItem>> {
  const skip = (page - 1) * PAGE_SIZE;
  if (!hasLocalFilter(local)) {
    // One more row than shown says whether a next page exists.
    const body = await api.admin<{ clients: ClientListItem[] }>(`admin/oauth/clients${serverQuery(f, PAGE_SIZE + 1, skip)}`);
    return { rows: body.clients.slice(0, PAGE_SIZE), hasNext: body.clients.length > PAGE_SIZE, truncated: false };
  }
  const all = await allClients(api, f);
  const matched = all.rows.filter((c) => matchesLocal(c, local));
  return { rows: matched.slice(skip, skip + PAGE_SIZE), hasNext: matched.length > skip + PAGE_SIZE, truncated: all.truncated };
}

export async function publishersPageOf(api: ModuleApi, status: string, page: number): Promise<ListPage<Publisher>> {
  const query = pageQuery({ status, limit: PAGE_SIZE + 1, skip: (page - 1) * PAGE_SIZE });
  const body = await api.admin<{ publishers: Publisher[] }>(`admin/oauth/publishers${query}`);
  return { rows: body.publishers.slice(0, PAGE_SIZE), hasNext: body.publishers.length > PAGE_SIZE, truncated: false };
}
