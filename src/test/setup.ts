import "../i18n";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { registerModuleLocales } from "../i18n";
import { MODULES } from "../modules";

registerModuleLocales(MODULES);
configure({ asyncUtilTimeout: 10000 });

afterEach(() => {
  cleanup();
  // Absent in tests that run in the node environment (serving tests).
  if (typeof sessionStorage !== "undefined") sessionStorage.clear();
  if (typeof localStorage !== "undefined") localStorage.clear();
});
