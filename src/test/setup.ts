import "../i18n";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { registerModuleLocales } from "../i18n";
import { MODULES } from "../modules";

registerModuleLocales(MODULES);
configure({ asyncUtilTimeout: 10000 });

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});
