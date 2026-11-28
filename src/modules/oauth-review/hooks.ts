import { useCallback, useEffect, useRef, useState } from "react";
import { usePortal } from "../../contract";

/** The module's i18n namespace (its id). */
export const NS = "oauth-review";

/**
 * A call's answer tagged with the core it was read from, so a core switch
 * shows "loading" again instead of the other core's answer.
 */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const { core } = usePortal();
  const coreId = core?.id;
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown } | null>(null);
  const [round, setRound] = useState(0);
  const key = `${coreId ?? ""}|${round}|${JSON.stringify(deps)}`;
  // `load` is a new function at each render; `key` names what it reads.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    let live = true;
    loadRef.current().then(
      (data) => live && setState({ key, data }),
      (error: unknown) => live && setState({ key, error }),
    );
    return () => {
      live = false;
    };
  }, [key]);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  const current = state?.key === key ? state : null;
  return { data: current?.data, error: current?.error, loading: current == null, reload };
}

/** Whether this administrator may read publishers on this core (capability offered, permission held). */
export function usePublishersReadable(): boolean {
  const { context } = usePortal();
  return context != null && context.capabilities.includes("publishers") && context.permissions.includes("publishers:read");
}
