import { createContext, useContext } from "react";
import type { CoreRef, ModuleApi, PortalContext, PortalModule, SetupSessionState, SetupState } from "../contract";
import type { AdminSessionInfo, CorePortalSettings, RoleGrantView } from "./api/types";
import type { LocalSettings } from "./localSettings";
import type { SessionState } from "./session";

export type BootState =
  | { status: "loading" }
  | { status: "unreachable"; message: string }
  | { status: "unsupported"; contract: number }
  | { status: "ready"; setup: SetupState; settings: CorePortalSettings };

/**
 * A step-up the shell is asking for: a core refused an act until the
 * administrator proves a recent sign-in. The dialog signs in again with the
 * password (and the second factor when the account has one).
 */
export interface StepUpPrompt {
  username: string;
  /** The second factor is asked for (after the password). */
  mfa: boolean;
  /** Last refusal, to show in the dialog. */
  error: string | null;
  submitPassword(password: string): Promise<void>;
  submitCode(code: string): Promise<void>;
  cancel(): void;
}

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
  /** Redeem an administrator code for the signed-in account, then open (or refresh) the admin session. */
  claim(code: string): Promise<RoleGrantView[]>;
  /** The admin session's grants and what they give on the current core. */
  loadSessionInfo(): Promise<AdminSessionInfo>;
  /** Ask for a recent second factor now (silently when the last sign-in is recent enough). */
  requestStepUp(): Promise<void>;
  /** The step-up the shell is asking for, or null. */
  stepUp: StepUpPrompt | null;
  /** The setup session, for the setup steps. */
  setup: SetupSessionState;
  moduleApi: ModuleApi;
}

export const ShellContext = createContext<ShellValue | null>(null);

export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (value == null) throw new Error("useShell() outside <ShellProvider>");
  return value;
}
