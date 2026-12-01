import type { ModuleApi } from "../../contract";
import { hasNewerFilter, LOCAL_FILTER_MAX_ROWS, matchesLocal, PAGE_SIZE, pageQuery, refusesNewerFilters, SERVER_LIMIT_MAX, type ClientFilters } from "./logic";
import type { ClientListItem, Publisher } from "./types";

export interface ListPage<T> {
  rows: T[];
  hasNext: boolean;
  /** Rows every filter keeps, as the core counts them (null: an older core, which does not say). */
  total: number | null;
  /** A filter ran here on the first rows only (more than `LOCAL_FILTER_MAX_ROWS`, an older core). */
  truncated: boolean;
}

interface ClientList {
  clients: ClientListItem[];
  total?: unknown;
}

/**
 * The cores (by id) that refused the newer filters (`level`, `region`,
 * `owner`) as unknown parameters: an older core release. Their lists are read
 * whole and filtered here, without asking again (memory only, the page's
 * lifetime).
 */
const olderCores = new Set<string>();

/** Forget which cores are older (tests). */
export function forgetOlderCores(): void {
  olderCores.clear();
}

function query(f: ClientFilters, limit: number, skip: number, withNewer: boolean): string {
  const text = (v: string | undefined) => (v ?? "").trim();
  return pageQuery({
    queue: f.queue === true ? "true" : null,
    origin: f.origin,
    status: f.status,
    ...(withNewer ? { level: text(f.level), region: text(f.region), owner: text(f.owner) } : {}),
    limit,
    skip,
  });
}

/** Every client the core lists with these filters (in pages of the core's largest limit), up to `max` rows. */
async function allClients(api: ModuleApi, f: ClientFilters, withNewer: boolean, max = LOCAL_FILTER_MAX_ROWS): Promise<{ rows: ClientListItem[]; truncated: boolean }> {
  const rows: ClientListItem[] = [];
  for (let skip = 0; skip < max; skip += SERVER_LIMIT_MAX) {
    const body = await api.admin<ClientList>(`admin/oauth/clients${query(f, SERVER_LIMIT_MAX, skip, withNewer)}`);
    rows.push(...body.clients);
    if (body.clients.length < SERVER_LIMIT_MAX) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/**
 * Run `newer` with the newer filters sent to the core; when the core refuses
 * them as unknown parameters (an older release), remember it and run `older`.
 */
async function withNewerFilters<T>(f: ClientFilters, coreId: string, newer: () => Promise<T>, older: () => Promise<T>): Promise<T> {
  if (!hasNewerFilter(f) || !olderCores.has(coreId)) {
    try {
      return await newer();
    } catch (err) {
      if (!hasNewerFilter(f) || !refusesNewerFilters(err)) throw err;
      olderCores.add(coreId);
    }
  }
  return await older();
}

/**
 * One page of clients, filtered and paged by the core (`limit` / `skip`,
 * `total`). On an older core the level, region and owner filters run here,
 * on every row it lists (up to `LOCAL_FILTER_MAX_ROWS`).
 */
export async function clientsPageOf(api: ModuleApi, f: ClientFilters, page: number, coreId: string): Promise<ListPage<ClientListItem>> {
  const skip = (page - 1) * PAGE_SIZE;
  return await withNewerFilters<ListPage<ClientListItem>>(
    f,
    coreId,
    async () => {
      // One more row than shown says whether a next page exists, also on a core that does not count.
      const body = await api.admin<ClientList>(`admin/oauth/clients${query(f, PAGE_SIZE + 1, skip, true)}`);
      return {
        rows: body.clients.slice(0, PAGE_SIZE),
        hasNext: body.clients.length > PAGE_SIZE,
        total: typeof body.total === "number" ? body.total : null,
        truncated: false,
      };
    },
    async () => {
      const all = await allClients(api, f, false);
      const matched = all.rows.filter((c) => matchesLocal(c, f));
      return { rows: matched.slice(skip, skip + PAGE_SIZE), hasNext: matched.length > skip + PAGE_SIZE, total: null, truncated: all.truncated };
    },
  );
}

/** Every client these filters keep (the owner's clients of a publisher page), the same way. */
export async function allClientsOf(api: ModuleApi, f: ClientFilters, coreId: string): Promise<{ rows: ClientListItem[]; truncated: boolean }> {
  return await withNewerFilters(
    f,
    coreId,
    () => allClients(api, f, true),
    async () => {
      const all = await allClients(api, f, false);
      return { rows: all.rows.filter((c) => matchesLocal(c, f)), truncated: all.truncated };
    },
  );
}

export async function publishersPageOf(api: ModuleApi, status: string, page: number): Promise<ListPage<Publisher>> {
  const query = pageQuery({ status, limit: PAGE_SIZE + 1, skip: (page - 1) * PAGE_SIZE });
  const body = await api.admin<{ publishers: Publisher[] }>(`admin/oauth/publishers${query}`);
  return { rows: body.publishers.slice(0, PAGE_SIZE), hasNext: body.publishers.length > PAGE_SIZE, total: null, truncated: false };
}
