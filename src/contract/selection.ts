import { useMemo } from "react";
import { useLocation } from "react-router-dom";

/**
 * What a page is about (an account, a client, a publisher, a core) rides in
 * the URL fragment of the portal's own page: `users/account#core=core-a&username=alice`.
 * A browser never sends a fragment: it is not in the request for the page,
 * so not in a proxy's, a static host's or a core's access log, and not in a
 * `Referer`. It stays in this browser's history, and a reload or a pasted
 * link keeps the selection. Filters and page numbers may stay in the query
 * string; names and ids of persons or records never go there.
 */

/** A page address with its selection in the fragment. Empty values are left out. */
export function selectionPath(path: string, selection: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(selection)) if (v != null && v !== "") params.set(k, v);
  const fragment = params.toString();
  return fragment === "" ? path : `${path}#${fragment}`;
}

/** The selection of the current page, as `selectionPath` wrote it (the URL fragment). */
export function useSelection(): URLSearchParams {
  const { hash } = useLocation();
  return useMemo(() => new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash), [hash]);
}
