import { useEffect, useState } from "react";
import type { KeyDocs } from "./api";

/**
 * What configuration keys do: the core's configuration comments
 * (`config-docs.json`), loaded once as a chunk of its own; null until loaded,
 * `{}` when it cannot be.
 */
let loaded: Promise<KeyDocs> | null = null;

export function useKeyDocs(): KeyDocs | null {
  const [docs, setDocs] = useState<KeyDocs | null>(null);
  useEffect(() => {
    let live = true;
    loaded ??= import("./config-docs.json").then(
      (m) => (m.default as { keys: KeyDocs }).keys,
      () => ({}),
    );
    void loaded.then((d) => live && setDocs(d));
    return () => {
      live = false;
    };
  }, []);
  return docs;
}
