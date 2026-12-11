import { useCallback, useEffect, useRef, useState } from "react";
import { usePortal } from "./context";
import { ApiError } from "./errors";
import type { CoreRef } from "./types";

/**
 * Fan-out modules (`fanOut: true`: users, audit, erasures, effective
 * configuration) read the same route on every core of the platform and show
 * one section per core (`FanOut`). A core whose admin gate refuses the
 * administrator (404: the roles do not reach it, or its local policy wants a
 * grant made on that core) is `not-here`, not an error; a core that has not
 * joined the platform (`joined: false`) is not called (`unavailable`). A core
 * closed to new accounts (`available: false`) still runs: it is called.
 */
export type FanOutResult<T> =
  | { core: CoreRef; status: "loading" }
  | { core: CoreRef; status: "ok"; data: T }
  | { core: CoreRef; status: "not-here" }
  | { core: CoreRef; status: "unavailable" }
  | { core: CoreRef; status: "error"; error: Error };

/**
 * `const { results, reload } = useFanOut((core) => api.adminOn(core, "admin/erasures"), [filter])`.
 * `load` runs once per listed core whenever the cores or `deps` change.
 * `only` (core ids) narrows the fan-out to those cores: the others are
 * neither called nor in `results`.
 */
export function useFanOut<T>(
  load: (core: CoreRef) => Promise<T>,
  deps: readonly unknown[] = [],
  only?: readonly string[],
): { results: FanOutResult<T>[]; reload: () => void } {
  const { cores: listed } = usePortal();
  const cores = only == null ? listed : listed.filter((c) => only.includes(c.id));
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  const [round, setRound] = useState(0);
  // Answers, tagged with the request they belong to: a newer request shows "loading" again.
  const [settled, setSettled] = useState<{ request: string; byCore: Record<string, FanOutResult<T>> }>({ request: "", byCore: {} });
  const request = `${round}:${cores.map((c) => c.id).join(",")}:${JSON.stringify(deps)}`;
  useEffect(() => {
    let live = true;
    const settle = (result: FanOutResult<T>) => {
      if (!live) return;
      setSettled((prev) => ({ request, byCore: { ...(prev.request === request ? prev.byCore : {}), [result.core.id]: result } }));
    };
    for (const core of cores) {
      if (core.joined === false) continue;
      loadRef.current(core).then(
        (data) => settle({ core, status: "ok", data }),
        (err: unknown) => {
          if (err instanceof ApiError && err.notHere) settle({ core, status: "not-here" });
          else settle({ core, status: "error", error: err instanceof Error ? err : new Error(String(err)) });
        },
      );
    }
    return () => {
      live = false;
    };
    // `request` stands for the cores, the deps and the reload round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);
  const results = cores.map((core): FanOutResult<T> => {
    if (core.joined === false) return { core, status: "unavailable" };
    return (settled.request === request ? settled.byCore[core.id] : undefined) ?? { core, status: "loading" };
  });
  const reload = useCallback(() => setRound((r) => r + 1), []);
  return { results, reload };
}
