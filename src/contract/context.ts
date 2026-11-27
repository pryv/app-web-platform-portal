import { createContext, useContext } from "react";
import type { PortalModuleContext } from "./types";

/** Provided by the shell around every module route. */
export const ModuleContext = createContext<PortalModuleContext | null>(null);

/** The shell's context for the module being rendered. Throws outside a module route. */
export function usePortal(): PortalModuleContext {
  const value = useContext(ModuleContext);
  if (value == null) throw new Error("usePortal() is only available inside a module route");
  return value;
}
