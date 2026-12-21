import "../i18n";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { registerModuleLocales } from "../i18n";
import { MODULES } from "../modules";

registerModuleLocales(MODULES);
configure({ asyncUtilTimeout: 10000 });

// The cores of the module mocks (`*.mock.test`) are not on the network: a page that reads one directly (a core's
// public JWK Set) gets no answer, and the tests never send a request out. Pages in the browser environment only.
if (typeof window !== "undefined" && typeof globalThis.fetch === "function") {
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(url, "http://localhost/").hostname.endsWith(".mock.test")) return Promise.reject(new TypeError("no network in the tests"));
    return realFetch(input, init);
  }) as typeof fetch;
}

afterEach(() => {
  cleanup();
  // Absent in tests that run in the node environment (serving tests).
  if (typeof sessionStorage !== "undefined") sessionStorage.clear();
  if (typeof localStorage !== "undefined") localStorage.clear();
});
