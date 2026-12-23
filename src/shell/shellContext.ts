import { createContext, useContext } from "react";
import type { CoreRef, ModuleApi, PortalContext, PortalModule, PublisherContext, SetupSessionState, SetupState } from "../contract";
import type { ControlledAccount } from "./acting";
import type { AdminSessionInfo, CorePortalSettings, RoleGrantView, SetupAccount } from "./api/types";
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
  /** The core the portal sends `/system/*` to; null when none was found (the boot then fails). */
  systemRoot: string | null;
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
  /** The platform's account app (service info `account`), read once after boot; null when unknown. */
  accountAppUrl: string | null;
  /** The site name the portal is served under on a core's own origin, or null (its own origin). */
  servedUnder: string | null;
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
  /** The idle lock signs out within a minute (no activity): the layout offers to stay signed in. */
  idleWarning: boolean;
  /** Counts as activity now (the warning's button). */
  staySignedIn(): void;
  /** This browser does not keep the session for the tab (storage blocked): a reload signs out. */
  storageBlocked: boolean;
  /** The setup session, for the setup steps. */
  setup: SetupSessionState;
  /**
   * Setup steps: create an account with the setup session (registration may
   * be closed until the setup is finished), then sign in with it. Throws the
   * core's refusal of the registration; a refused sign-in shows on the sign-in form.
   */
  setupRegister(account: SetupAccount): Promise<void>;
  /** The admin space's and setup steps' API: `account()` is always the signed-in account. */
  moduleApi: ModuleApi;
  /** The developer space's API: `account()` is the publisher account (the one acted for, developer paths only). */
  developerApi: ModuleApi;
  /** Accounts the signed-in account may act for (active delegations), or null until read (on entry into the developer space). */
  controlled: ControlledAccount[] | null;
  /** The list could not be read (refused or unreachable): the header offers to read it again. */
  controlledFailed: boolean;
  /** The developer space's publisher account, or null when signed out. */
  publisher: PublisherContext | null;
  /** A publisher is being opened (or the tab's choice restored): developer pages wait. */
  publisherPending: boolean;
  /** The account being opened, or null. */
  selectingPublisher: string | null;
  /** The last acting outcome to tell: the delegation ended, or the account could not be opened. */
  actingNotice: ActingNotice | null;
  dismissActingNotice(): void;
  /** Read the accounts to act for, once per sign-in. */
  loadControlled(): void;
  /** Read them again. */
  refreshControlled(): Promise<void>;
  /** Act for `username` (null or the signed-in username: the signed-in account itself); `relId` picks one of two rows sharing a username. */
  selectPublisher(username: string | null, relId?: string): Promise<void>;
}

export interface ActingNotice {
  /** `ended`: the account acted for (acting ended); `gone`: an account of the list (no longer offered); `failed`: not opened. */
  kind: "ended" | "gone" | "failed";
  username: string;
  /** Why it failed, when known (never holds a token). */
  message: string | null;
}

export const ShellContext = createContext<ShellValue | null>(null);

export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (value == null) throw new Error("useShell() outside <ShellProvider>");
  return value;
}
