import { createContext, useContext } from "react";
import type { CoreRef, ModuleApi, PortalContext, PortalModule, SetupState } from "../contract";
import type { CorePortalSettings } from "./api/types";
import type { LocalSettings } from "./localSettings";
import type { SessionState } from "./session";

export type BootState =
  | { status: "loading" }
  | { status: "unreachable"; message: string }
  | { status: "unsupported"; contract: number }
  | { status: "ready"; setup: SetupState; settings: CorePortalSettings };

export interface ShellValue {
  boot: BootState;
  local: LocalSettings;
  apiRoot: string;
  /** Every module of the build (routes exist for all; disabled ones answer "not available"). */
  allModules: readonly PortalModule[];
  /** The modules this platform runs, in the operator's order. */
  modules: PortalModule[];
  session: SessionState;
  cores: CoreRef[];
  core: CoreRef | null;
  context: PortalContext | null;
  contextError: string | null;
  debug: boolean;
  signIn(username: string, password: string, options: { admin: boolean }): Promise<void>;
  verifyMfa(code: string, options: { admin: boolean }): Promise<void>;
  openAdmin(): Promise<void>;
  signOut(reason?: string | null): void;
  selectCore(coreId: string): void;
  moduleApi: ModuleApi;
}

export const ShellContext = createContext<ShellValue | null>(null);

export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (value == null) throw new Error("useShell() outside <ShellProvider>");
  return value;
}
