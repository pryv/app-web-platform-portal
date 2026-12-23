import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { AdminCallOptions, CoreRef, ModuleApi, PortalContext, PortalModule, PublisherContext, SetupSessionState } from "../contract";
import {
  actingBodyAllowed,
  actingPathAllowed,
  clearChoice,
  readChoice,
  saveChoice,
  verifyActing,
  withoutCredentials,
  type ActingSession,
  type ControlledAccount,
} from "./acting";
import { ApiError, type AccountSession, type PortalApi, type SetupAccount, type SetupSession } from "./api/types";
import { isSupportedContract, parseCoreSettings } from "./coreSettings";
import type { LocalSettings } from "./localSettings";
import { applyCoreSettings } from "./registry";
import {
  ADMIN_HAS_DELEGATE,
  ADMIN_MFA_REQUIRED,
  readActivity,
  restoreSession,
  restoreSetupSession,
  saveActivity,
  saveSession,
  saveSetupSession,
  sessionReducer,
  sessionStorageWorks,
  STEP_UP_WRONG_CODE,
  STEP_UP_WRONG_PASSWORD,
} from "./session";
import { signInFailure } from "./signInIdentifier";
import { ShellContext, type ActingNotice, type BootState, type ShellValue, type StepUpPrompt } from "./shellContext";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Id of the refusal `openActing` gives when the token route said the relationship is gone (410) or unknown (404). */
const DELEGATION_ENDED = "delegation-ended";

/** The token route said the relationship ended: acting for it ends. Never decided on another call's answer. */
function delegationEnded(err: unknown): boolean {
  return err instanceof ApiError && err.id === DELEGATION_ENDED;
}

/** The token issued did not pass the `access-info` check. */
function notVerified(err: unknown): boolean {
  return err instanceof ApiError && err.id === "acting-not-verified";
}

/** The core no longer knows the token (its session ended): obtained again once. */
function invalidToken(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || (err.status === 403 && err.id === "invalid-access-token"));
}

/** The acting session as the account the HTTP client calls. */
function asAccount(s: ActingSession): AccountSession {
  return { username: s.username, apiEndpoint: s.apiEndpoint, token: s.token };
}

/** An acting session, tied to the signed-in account it was opened for. */
type HeldActing = ActingSession & { signedIn: string };

/** The accounts to act for, read for one signed-in account. */
type ControlledList = { for: string; list: ControlledAccount[]; failed: boolean };

/** The key of a token renewal: one per signed-in account and account acted for. */
const renewalKey = (signedIn: string, username: string) => `${signedIn.toLowerCase()}|${username.toLowerCase()}`;

/** A refusal that means "this account holds no admin role here" (the server answers 404 on any failure). */
function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401);
}

/** A sign-in step the core refused for its credentials (a wrong password or code), not for being unreachable. */
function isCredentialRefusal(err: unknown): boolean {
  return err instanceof ApiError && !err.accountHasDelegate && (err.status === 400 || err.status === 401 || err.status === 403);
}

/** A call whose refusal is always a rejected promise, also when it is refused before any request (a path that is not relative). */
function rejecting<T>(call: () => Promise<T>): Promise<T> {
  try {
    return call();
  } catch (err) {
    return Promise.reject(err);
  }
}

/** Renew the admin session when it has less than this left, while the administrator is active. */
const RENEW_BEFORE_MS = 5 * 60_000;
/** At most one renewal attempt per this interval (a refused renewal leaves the session to expire). */
const RENEW_RETRY_MS = 60_000;
/** Last activity is written to sessionStorage at most this often. */
const ACTIVITY_WRITE_MS = 5_000;
/** How long before the idle lock the administrator is warned (at most half the idle period). */
const IDLE_WARNING_MS = 60_000;
/**
 * A long operation a module holds open (`holdSession`) counts as activity for
 * at most this long from its start, then lapses by itself: it covers a rolling
 * restart of a few cores, never an operation left hanging.
 */
const HOLD_MAX_MS = 15 * 60_000;

interface PendingStepUp {
  resolve: () => void;
  reject: (err: unknown) => void;
  /** The refusal that asked for it, given back when the administrator cancels. */
  cause: unknown;
}

export function ShellProvider(props: {
  api: PortalApi;
  apiRoot: string;
  /** The core `/system/*` goes to (default: the API root); null when none was found. */
  systemRoot?: string | null;
  local: LocalSettings;
  modules: readonly PortalModule[];
  debug?: boolean;
  /** The site name the portal is served under on a core's own origin (`servedUnder` in platform.ts), or null. */
  servedUnder?: string | null;
  /** For tests: the clock the idle lock and expiry use. */
  now?: () => number;
  children: ReactNode;
}) {
  const { api, local, modules: allModules } = props;
  const now = props.now ?? Date.now;
  const [boot, setBoot] = useState<BootState>({ status: "loading" });
  // Restored once per mount; a session past the idle limit comes back signed out.
  const [restored] = useState(() => restoreSession(undefined, now(), local.idleMinutes * 60_000));
  const [session, dispatch] = useReducer(sessionReducer, restored.state);
  const [storageWorks] = useState(() => sessionStorageWorks());
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  // ...and its credentials are ended server side, best effort.
  useEffect(() => {
    if (restored.locked == null) return;
    const { account, admin } = restored.locked;
    if (admin != null) void api.closeAdminSession(account, admin).catch(() => {});
    void api.logout(account).catch(() => {});
  }, [api, restored]);
  const [setupSession, setSetupSession] = useState<SetupSession | null>(() => restoreSetupSession(undefined, now()));
  useEffect(() => saveSetupSession(setupSession), [setupSession]);
  const [cores, setCores] = useState<CoreRef[]>([]);
  const [coreId, setCoreId] = useState<string | null>(null);
  const [coresError, setCoresError] = useState<string | null>(null);
  // The portal context, tagged with the core it was read from.
  const [loaded, setLoaded] = useState<{ coreId: string; context?: PortalContext; error?: string } | null>(null);
  // Bumped to read the portal context again (a claimed role changes it).
  const [contextVersion, setContextVersion] = useState(0);
  const debug = props.debug ?? local.showGatedModules;

  // Boot: setup state and the platform's portal settings, both unauthenticated.
  useEffect(() => {
    let live = true;
    Promise.all([api.setupStatus(), api.portalSettings()])
      .then(([status, rawSettings]) => {
        if (!live) return;
        const settings = parseCoreSettings(rawSettings);
        if (!isSupportedContract(settings.contract)) setBoot({ status: "unsupported", contract: settings.contract });
        else setBoot({ status: "ready", setup: status.state, settings });
      })
      .catch((err: unknown) => {
        if (live) setBoot({ status: "unreachable", message: message(err) });
      });
    return () => {
      live = false;
    };
  }, [api]);

  // The account app, read once the platform answered; a failure leaves it unknown and blocks nothing.
  const [accountAppUrl, setAccountAppUrl] = useState<string | null>(null);
  const booted = boot.status === "ready";
  useEffect(() => {
    if (!booted) return;
    let live = true;
    api
      .accountAppUrl()
      .then((url) => {
        if (live) setAccountAppUrl(url);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [api, booted]);

  useEffect(() => saveSession(session), [session]);

  // Acting for a publisher account (developer space). The token is held here
  // and in a ref only: never in storage, a URL or an error. Each value is tied
  // to the signed-in account it was read for, so another account never sees it.
  // `failed`: the list could not be read (refused or unreachable): no entry, but the header offers a new read.
  const [controlledState, setControlledState] = useState<ControlledList | null>(null);
  const controlledRef = useRef<ControlledList | null>(null);
  /** The signed-in account whose list is read or being read (one read per sign-in). */
  const controlledFor = useRef<string | null>(null);
  const [actingState, setActingState] = useState<HeldActing | null>(null);
  const actingRef = useRef<HeldActing | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [actingNotice, setActingNotice] = useState<ActingNotice | null>(null);
  /** Bumped by every choice and by sign-out: an answer for an older choice is dropped. */
  const selection = useRef(0);
  const storeControlled = useCallback((value: ControlledList | null) => {
    controlledRef.current = value;
    setControlledState(value);
  }, []);
  const holdActing = useCallback((value: HeldActing | null) => {
    actingRef.current = value;
    setActingState(value);
  }, []);
  const dropActing = useCallback(() => {
    selection.current += 1;
    holdActing(null);
    storeControlled(null);
    controlledFor.current = null;
    setSelecting(null);
    setActingNotice(null);
    clearChoice();
  }, [holdActing, storeControlled]);

  // A step-up the shell is waiting for, shared by every call that needs it.
  const stepUpPending = useRef<Promise<void> | null>(null);
  const [prompt, setPrompt] = useState<PendingStepUp | null>(null);
  // Read by the idle timer: while the prompt waits for the person, nothing counts as activity but the person.
  const promptRef = useRef<PendingStepUp | null>(null);
  useEffect(() => {
    promptRef.current = prompt;
  }, [prompt]);
  // Long operations a module holds open (`holdSession`), by id, with their start: dropped at sign-out.
  const holds = useRef(new Map<number, number>());
  const [stepUpMfa, setStepUpMfa] = useState<{ username: string; apiEndpoint: string; mfaToken: string } | null>(null);
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  const closePrompt = useCallback(() => {
    setPrompt(null);
    setStepUpMfa(null);
    setStepUpError(null);
  }, []);

  const signOut = useCallback(
    (reason: string | null = null) => {
      // Every reason (button, idle, expiry, refusal) ends both server-side
      // sessions, best effort: the personal token is what opens a new admin session.
      if (session.status === "admin") void api.closeAdminSession(session.account, session.admin).catch(() => {});
      if (session.status === "admin" || session.status === "account") void api.logout(session.account).catch(() => {});
      // The delegate token is dropped, never logged out: the delegate's other clients share it.
      dropActing();
      setCores([]);
      setCoreId(null);
      setCoresError(null);
      setLoaded(null);
      setSetupSession(null);
      // A run still settling never carries its hold over to the next sign-in: its late release finds nothing.
      holds.current.clear();
      prompt?.reject(new ApiError(0, "signed-out", "signed out"));
      closePrompt();
      dispatch({ type: "signed-out", error: reason });
    },
    [api, session, prompt, closePrompt, dropActing],
  );
  const signOutRef = useRef(signOut);
  useEffect(() => {
    signOutRef.current = signOut;
  }, [signOut]);

  // Admin session: list the cores once, then this core's portal context.
  // Keyed on the session token: a renewal (same token and home core, later
  // expiry) reloads nothing and keeps the modules' `api` object.
  const admin = session.status === "admin" ? session.admin : null;
  const adminToken = admin?.token ?? null;
  // Deliberately keyed on the token alone (a renewal changes the expiry only).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const opened = useMemo(() => admin, [adminToken]);
  // The latest (renewed) session, for the expiry and renewal timer.
  const adminRef = useRef(admin);
  useEffect(() => {
    adminRef.current = admin;
  }, [admin]);
  const account = session.status === "account" || session.status === "admin" ? session.account : null;
  // The latest personal token (a step-up signs in again); keyed below on the username only.
  const accountRef = useRef(account);
  useEffect(() => {
    accountRef.current = account;
  }, [account]);
  const accountName = account?.username ?? null;
  useEffect(() => {
    const acct = accountRef.current;
    if (opened == null || acct == null) return;
    let live = true;
    api
      .listCores(acct, opened)
      .then((list) => {
        if (!live) return;
        setCores(list);
        setCoreId((selected) => selected ?? (list.find((c) => c.id === opened.homeCore) ?? list[0])?.id ?? null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (isRefusal(err)) signOutRef.current("session-ended");
        else setCoresError(message(err));
      });
    return () => {
      live = false;
    };
  }, [api, opened, accountName]);

  const core = cores.find((c) => c.id === coreId) ?? null;
  useEffect(() => {
    if (opened == null || core == null) return;
    let live = true;
    api
      .portalContext(opened, core)
      .then((ctx) => {
        if (live) setLoaded({ coreId: core.id, context: ctx });
      })
      .catch((err: unknown) => {
        if (live) setLoaded({ coreId: core.id, error: message(err) });
      });
    return () => {
      live = false;
    };
  }, [api, opened, core, contextVersion]);
  const current = core != null && loaded?.coreId === core.id ? loaded : null;
  const context = current?.context ?? null;
  const contextError = coresError ?? current?.error ?? null;

  // Idle lock, admin-session renewal while active, and expiry, client side.
  const lastActivity = useRef(now());
  const lastRenewal = useRef(0);
  // The admin session (by token) whose renewal the core refused because the account has a delegate: said at its end.
  const renewalRefusedFor = useRef<string | null>(null);
  // While a hold runs (`holds`), the clock counts as activity: never while the step-up prompt waits, never past HOLD_MAX_MS.
  const holdIds = useRef(0);
  const touchRef = useRef<() => void>(() => {});
  // Shown one minute before the idle lock, with a button to stay signed in.
  const [idleWarning, setIdleWarning] = useState(false);
  const holdSession = useCallback(() => {
    holdIds.current += 1;
    const id = holdIds.current;
    holds.current.set(id, now());
    if (promptRef.current == null) touchRef.current();
    return () => {
      // Released once; a hold that lapsed or was dropped at sign-out is gone already.
      if (!holds.current.delete(id)) return;
      if (promptRef.current == null) touchRef.current();
    };
  }, [now]);
  useEffect(() => {
    if (accountName == null) return;
    // Kept in sessionStorage too: a reload does not reset the idle clock
    // (a restored session already passed the idle check in restoreSession).
    const stored = readActivity();
    lastActivity.current = stored ?? now();
    if (stored == null) saveActivity(lastActivity.current);
    let saved = lastActivity.current;
    const touch = () => {
      const at = now();
      lastActivity.current = at;
      setIdleWarning(false);
      if (at - saved >= ACTIVITY_WRITE_MS) {
        saved = at;
        saveActivity(at);
      }
    };
    touchRef.current = touch;
    const events = ["pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, touch);
    const idleMs = local.idleMinutes * 60_000;
    const warnMs = Math.min(IDLE_WARNING_MS, idleMs / 2);
    const timer = setInterval(() => {
      for (const [id, startedAt] of holds.current) if (now() - startedAt > HOLD_MAX_MS) holds.current.delete(id);
      if (holds.current.size > 0 && promptRef.current == null) touch();
      const at = now();
      const current = adminRef.current;
      const acct = accountRef.current;
      const idleFor = at - lastActivity.current;
      if (idleFor <= idleMs && idleFor > idleMs - warnMs) setIdleWarning(true);
      if (idleFor > idleMs) signOutRef.current("idle");
      else if (current != null && current.expiresAt <= at) {
        signOutRef.current(renewalRefusedFor.current === current.token ? ADMIN_HAS_DELEGATE : "session-ended");
      } else if (
        acct != null &&
        current != null &&
        // A renewal refused because the account has a delegate is not asked again for that session (each would be a refused call).
        renewalRefusedFor.current !== current.token &&
        current.expiresAt - at < RENEW_BEFORE_MS &&
        at - lastRenewal.current >= RENEW_RETRY_MS
      ) {
        lastRenewal.current = at;
        api
          .renewAdminSession(acct, current)
          .then((renewed) => dispatch({ type: "admin-renewed", admin: renewed }))
          .catch((err: unknown) => {
            // Refused or unreachable: the session ends at its expiry (saying why when the account has a delegate).
            if (err instanceof ApiError && err.accountHasDelegate) renewalRefusedFor.current = current.token;
          });
      }
    }, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      clearInterval(timer);
      touchRef.current = () => {};
      setIdleWarning(false);
    };
  }, [api, accountName, local.idleMinutes, now]);

  const openAdminFor = useCallback(
    async (acct: AccountSession) => {
      try {
        const opened = await api.openAdminSession(acct);
        dispatch({ type: "admin-opened", admin: opened });
      } catch (err) {
        const error =
          err instanceof ApiError && err.mfaRequired
            ? ADMIN_MFA_REQUIRED
            : err instanceof ApiError && err.accountHasDelegate
              ? ADMIN_HAS_DELEGATE
              : isRefusal(err)
                ? null
                : message(err);
        dispatch({ type: "admin-refused", error });
      }
    },
    [api],
  );

  const signIn = useCallback(
    async (username: string, password: string, options: { admin: boolean }) => {
      try {
        const result = await api.login(username.trim(), password);
        if (result.kind === "mfa-required") {
          dispatch({ type: "mfa-required", pending: result });
          return;
        }
        dispatch({ type: "signed-in", account: result.account });
        if (options.admin && boot.status === "ready" && boot.setup === "ready") await openAdminFor(result.account);
      } catch (err) {
        dispatch({ type: "failed", error: signInFailure(err) });
      }
    },
    [api, openAdminFor, boot],
  );

  const verifyMfa = useCallback(
    async (code: string, options: { admin: boolean }) => {
      if (session.status !== "mfa") return;
      try {
        const acct = await api.verifyMfa(session.pending, code.trim());
        dispatch({ type: "signed-in", account: acct });
        if (options.admin && boot.status === "ready" && boot.setup === "ready") await openAdminFor(acct);
      } catch (err) {
        dispatch({ type: "failed", error: message(err) });
      }
    },
    [api, openAdminFor, session, boot],
  );

  const openAdmin = useCallback(async () => {
    if (session.status === "account") await openAdminFor(session.account);
  }, [openAdminFor, session]);

  const claim = useCallback(
    async (code: string) => {
      const s = sessionRef.current;
      if (s.status !== "account" && s.status !== "admin") throw new ApiError(0, "signed-out", "not signed in");
      const { grants } = await api.claimRole(s.account, code.trim());
      // A new role row: open the admin session; an open one gives the new permissions on its next call.
      if (s.status === "account") await openAdminFor(s.account);
      else setContextVersion((v) => v + 1);
      return grants;
    },
    [api, openAdminFor],
  );

  // --- step-up --- //

  /**
   * With a personal token whose sign-in is recent: the step-up, then the
   * state. A new sign-in replaces the personal token: the one it replaces is
   * ended (the admin session does not depend on it), and a new token whose
   * step-up failed is ended too. No personal session is left behind.
   */
  const stepUpWith = useCallback(
    async (acct: AccountSession) => {
      const s = sessionRef.current;
      const fresh = s.status !== "admin" || acct.token !== s.account.token;
      const end = (a: AccountSession) => void api.logout(a).catch(() => {});
      if (s.status !== "admin") {
        if (fresh) end(acct);
        throw new ApiError(0, "signed-out", "no admin session");
      }
      const renewed = await api.renewAdminSession(acct, s.admin, { stepUp: true }).catch((err: unknown) => {
        if (fresh) end(acct);
        throw err;
      });
      if (!fresh) {
        dispatch({ type: "admin-renewed", admin: renewed });
        return;
      }
      dispatch({ type: "stepped-up", account: acct, admin: renewed });
      // Read by the timers and the next calls before the next render.
      accountRef.current = acct;
      sessionRef.current = { ...s, account: acct, admin: renewed };
      end(s.account);
    },
    [api],
  );

  const requestStepUp = useCallback(
    (cause: unknown = null): Promise<void> => {
      if (stepUpPending.current != null) return stepUpPending.current;
      const pending = (async () => {
        const s = sessionRef.current;
        if (s.status !== "admin") throw cause ?? new ApiError(0, "signed-out", "no admin session");
        try {
          // The sign-in behind the current token may be recent enough.
          await stepUpWith(s.account);
          return;
        } catch (err) {
          if (!(err instanceof ApiError && err.stepUpRequired)) throw err;
        }
        await new Promise<void>((resolve, reject) => setPrompt({ resolve, reject, cause }));
      })().finally(() => {
        stepUpPending.current = null;
      });
      stepUpPending.current = pending;
      return pending;
    },
    [stepUpWith],
  );

  const finishStepUp = useCallback(
    async (acct: AccountSession) => {
      try {
        await stepUpWith(acct);
      } catch (err) {
        setStepUpError(err instanceof ApiError && err.accountHasDelegate ? ADMIN_HAS_DELEGATE : message(err));
        return;
      }
      prompt?.resolve();
      closePrompt();
    },
    [stepUpWith, prompt, closePrompt],
  );

  const stepUp = useMemo<StepUpPrompt | null>(() => {
    const s = session;
    if (prompt == null || s.status !== "admin") return null;
    return {
      username: s.account.username,
      mfa: stepUpMfa != null,
      error: stepUpError,
      submitPassword: async (password: string) => {
        try {
          const result = await api.login(s.account.username, password);
          setStepUpError(null);
          if (result.kind === "mfa-required") setStepUpMfa(result);
          else await finishStepUp(result.account);
        } catch (err) {
          // A refused password is said in the portal's words; anything else (unreachable, ...) as it came.
          setStepUpError(isCredentialRefusal(err) ? STEP_UP_WRONG_PASSWORD : message(err));
        }
      },
      submitCode: async (code: string) => {
        if (stepUpMfa == null) return;
        try {
          const acct = await api.verifyMfa(stepUpMfa, code.trim());
          await finishStepUp(acct);
        } catch (err) {
          setStepUpError(isCredentialRefusal(err) ? STEP_UP_WRONG_CODE : message(err));
        }
      },
      cancel: () => {
        // The modules tell a cancel from the core's refusal by this id; the refusal stays in `data.cause`.
        prompt.reject(new ApiError(0, "step-up-cancelled", "step-up cancelled", { cause: prompt.cause }));
        closePrompt();
      },
    };
  }, [api, session, prompt, stepUpMfa, stepUpError, finishStepUp, closePrompt]);

  /** One call, repeated once after a step-up when the core asks for one (never with `once`: its refusal is thrown). */
  const withStepUp = useCallback(
    async <T,>(run: () => Promise<T>, once = false): Promise<T> => {
      try {
        return await run();
      } catch (err) {
        if (once || !(err instanceof ApiError) || !err.stepUpRequired) throw err;
        await requestStepUp(err);
        return await run();
      }
    },
    [requestStepUp],
  );

  // --- setup session --- //

  const refreshSetup = useCallback(async () => {
    const status = await api.setupStatus();
    setBoot((b) => (b.status === "ready" ? { ...b, setup: status.state } : b));
    if (status.state === "ready") setSetupSession(null);
  }, [api]);

  const setup = useMemo<SetupSessionState>(
    () => ({
      open: setupSession != null,
      expiresAt: setupSession?.expiresAt ?? null,
      start: async (code: string) => {
        setSetupSession(await api.openSetupSession(code.trim()));
      },
      end: () => setSetupSession(null),
      refresh: refreshSetup,
    }),
    [api, setupSession, refreshSetup],
  );

  const setupRegister = useCallback(
    async (acct: SetupAccount) => {
      if (setupSession == null) throw new ApiError(0, "no-setup-session", "no setup session: enter the setup code first");
      const created = await api.setupRegister(setupSession, { ...acct, username: acct.username.trim().toLowerCase(), email: acct.email.trim() });
      // The account signs in as any other: its personal token comes from the sign-in, never from the registration answer.
      await signIn(created.username, acct.password, { admin: true });
    },
    [api, setupSession, signIn],
  );

  const moduleApi = useMemo<ModuleApi>(
    () => ({
      admin: <T,>(path: string, init?: RequestInit, options?: AdminCallOptions) => {
        if (opened == null || core == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        return withStepUp(() => api.adminCall<T>(opened, core, path, init), options?.once === true);
      },
      adminOn: <T,>(target: CoreRef, path: string, init?: RequestInit, options?: AdminCallOptions) => {
        if (opened == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        // Only a core of the list, at its listed URL: a module never picks where the admin token goes.
        const listed = cores.find((c) => c.id === target.id);
        if (listed == null) return Promise.reject(new ApiError(0, "foreign-core", `not a listed core: ${target.id}`));
        return withStepUp(() => api.adminCall<T>(opened, listed, path, init), options?.once === true);
      },
      stepUp: () => (opened == null ? Promise.reject(new ApiError(0, "signed-out", "no admin session")) : requestStepUp()),
      holdSession,
      account: <T,>(path: string, init?: RequestInit) => {
        if (account == null) return Promise.reject(new ApiError(0, "signed-out", "not signed in"));
        // A module never sees a token: `access-info` answers it, the shell drops it.
        return rejecting(() => api.accountCall<T>(account, path, init)).then((answer) => withoutCredentials(path, answer));
      },
      setup: <T,>(path: string, init?: RequestInit) => {
        if (setupSession == null) return Promise.reject(new ApiError(0, "no-setup-session", "no setup session: enter the setup code first"));
        return rejecting(() => api.setupCall<T>(setupSession, path, init));
      },
      setupFirstAdmin: <T,>() => {
        if (setupSession == null) return Promise.reject(new ApiError(0, "no-setup-session", "no setup session: enter the setup code first"));
        if (account == null) return Promise.reject(new ApiError(0, "signed-out", "not signed in"));
        return api.setupFirstAdmin<T>(setupSession, account);
      },
    }),
    [api, opened, core, cores, account, setupSession, withStepUp, requestStepUp, holdSession],
  );

  // --- acting for a publisher account (developer space) --- //

  const controlledHere = controlledState != null && controlledState.for === accountName ? controlledState : null;
  const controlled = controlledHere?.list ?? null;
  const acting = actingState != null && actingState.signedIn === accountName ? actingState : null;

  /**
   * A delegate token on `row`, checked with `access-info` before anything else
   * is sent with it. Only a 404 or 410 of the token route reads as "the
   * delegation ended" (`DELEGATION_ENDED`); any other failure, the check's
   * own call included, is a failure to open.
   */
  const openActing = useCallback(
    async (acct: AccountSession, row: { username: string; relId: string }): Promise<ActingSession> => {
      let creds;
      try {
        creds = await api.delegateToken(acct, row.username);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          throw new ApiError(err.status, DELEGATION_ENDED, err.message, { id: err.id });
        }
        throw err;
      }
      const opened: ActingSession = { username: row.username, relId: row.relId, apiEndpoint: creds.apiEndpoint, token: creds.token };
      let info: unknown;
      try {
        info = await api.accountCall<unknown>(asAccount(opened), "access-info");
      } catch (err) {
        // The core refuses the token it has just issued: asking again gives the same, so acting cannot go on with it.
        if (invalidToken(err)) throw new ApiError(0, "acting-not-verified", "the platform refused the token it issued for this account");
        throw err;
      }
      if (!verifyActing(info, { controlled: row.username, signedIn: acct.username, relId: row.relId })) {
        throw new ApiError(0, "acting-not-verified", "the token the platform issued is not a delegate token of this account for the signed-in account");
      }
      return opened;
    },
    [api],
  );

  /** The relationship ended: back to the signed-in account, the account left out of the list, the user told. */
  const endActing = useCallback(
    (username: string) => {
      const wasActing = actingRef.current != null && sameName(actingRef.current.username, username);
      if (wasActing) {
        selection.current += 1;
        holdActing(null);
        clearChoice();
      }
      const listed = controlledRef.current;
      if (listed != null) storeControlled({ ...listed, list: listed.list.filter((c) => !sameName(c.username, username)) });
      // "gone": only an entry of the list (the account acted for, if any, stays).
      setActingNotice({ kind: wasActing ? "ended" : "gone", username, message: null });
    },
    [holdActing, storeControlled],
  );

  /** A renewed token failed the check (a relationship made again has a new id): acting ends, the user is told. */
  const dropUnverified = useCallback(
    (username: string, err: unknown) => {
      if (actingRef.current == null || !sameName(actingRef.current.username, username)) return;
      selection.current += 1;
      holdActing(null);
      clearChoice();
      setActingNotice({ kind: "failed", username, message: message(err) });
    },
    [holdActing],
  );

  const selectPublisher = useCallback(
    async (username: string | null, relId?: string) => {
      const acct = accountRef.current;
      const seq = ++selection.current;
      setActingNotice(null);
      if (acct == null) return;
      if (username == null || sameName(username, acct.username)) {
        setSelecting(null);
        holdActing(null);
        clearChoice();
        return;
      }
      const listed = controlledRef.current?.for === acct.username ? controlledRef.current.list : [];
      // By relationship when given (two rows may share a username on different hosts), else by username.
      const row = relId != null ? listed.find((c) => c.relId === relId) : listed.find((c) => sameName(c.username, username));
      if (row == null) {
        setSelecting(null);
        setActingNotice({ kind: "failed", username, message: null });
        return;
      }
      setSelecting(row.username);
      try {
        const opened = await openActing(acct, row);
        if (seq !== selection.current || accountRef.current?.username !== acct.username) return;
        holdActing({ ...opened, signedIn: acct.username });
        saveChoice(acct.username, row.username);
      } catch (err) {
        if (seq !== selection.current) return;
        // Ended: back to the signed-in account. Anything else: told, and what was acted for stays.
        if (delegationEnded(err)) endActing(row.username);
        else setActingNotice({ kind: "failed", username: row.username, message: message(err) });
      } finally {
        if (seq === selection.current) setSelecting(null);
      }
    },
    [openActing, holdActing, endActing],
  );

  /** The list of accounts to act for, read once per sign-in (`force`: read again); the tab's choice restored after it. */
  const loadControlled = useCallback(
    async (force = false) => {
      // The rendered account (the ref follows it in an effect, after the children's).
      const acct = account;
      if (acct == null || (!force && controlledFor.current === acct.username)) return;
      controlledFor.current = acct.username;
      let list: ControlledAccount[] = [];
      let failed = false;
      try {
        list = await api.listControlled(acct);
      } catch {
        // Refused or unreachable: no account to act for (the signed-in account itself still works); the header offers a new read.
        failed = true;
      }
      if (accountRef.current != null && accountRef.current.username !== acct.username) return;
      const choice = force || actingRef.current != null ? null : readChoice(acct.username);
      const restored = choice != null ? list.find((c) => sameName(c.username, choice)) : undefined;
      // The account being restored is "opening" before the list ends the wait: no page opens on the signed-in account meanwhile.
      if (restored != null) setSelecting(restored.username);
      storeControlled({ for: acct.username, list, failed });
      if (choice == null) return;
      if (restored != null) await selectPublisher(restored.username, restored.relId);
      else if (!failed) clearChoice();
    },
    [api, account, storeControlled, selectPublisher],
  );
  const loadControlledOnce = useCallback(() => void loadControlled(), [loadControlled]);
  const refreshControlled = useCallback(() => loadControlled(true), [loadControlled]);

  /**
   * Developer-space calls with the acting token; one new token and one retry
   * when the core no longer knows it. A renewal is shared only by calls for the
   * same signed-in account and the same account acted for, and a call is
   * repeated only with a token of its own account, while that account is
   * still the one acted for by the same signed-in account.
   */
  const renewing = useRef(new Map<string, Promise<HeldActing>>());
  const stillActing = useCallback((held: HeldActing): HeldActing | null => {
    const live = actingRef.current;
    const acct = accountRef.current;
    if (live == null || acct == null || !sameName(acct.username, held.signedIn) || live.signedIn !== held.signedIn || !sameName(live.username, held.username)) {
      return null;
    }
    return live;
  }, []);
  const actingCall = useCallback(
    async <T,>(held: HeldActing, path: string, init?: RequestInit): Promise<T> => {
      try {
        return await api.accountCall<T>(asAccount(held), path, init);
      } catch (err) {
        if (!invalidToken(err)) throw err;
      }
      const changed = () => new ApiError(0, "publisher-changed", "the publisher account changed: this page was left");
      const key = renewalKey(held.signedIn, held.username);
      let pending = renewing.current.get(key);
      if (pending == null) {
        pending = (async () => {
          const acct = accountRef.current;
          if (acct == null || !sameName(acct.username, held.signedIn)) throw changed();
          try {
            const opened = await openActing(acct, held);
            if (!sameName(opened.username, held.username) || stillActing(held) == null) throw changed();
            const fresh: HeldActing = { ...opened, signedIn: held.signedIn };
            holdActing(fresh);
            return fresh;
          } catch (err) {
            if (delegationEnded(err)) endActing(held.username);
            else if (notVerified(err)) dropUnverified(held.username, err);
            throw err;
          }
        })().finally(() => {
          renewing.current.delete(key);
        });
        renewing.current.set(key, pending);
      }
      const fresh = await pending;
      // The same account, still acted for by the same signed-in account: else nothing is repeated.
      if (fresh.signedIn !== held.signedIn || !sameName(fresh.username, held.username) || stillActing(held) == null) throw changed();
      return await api.accountCall<T>(asAccount(fresh), path, init);
    },
    [api, openActing, holdActing, endActing, dropUnverified, stillActing],
  );

  /**
   * The modules of the developer space call the publisher account: the
   * signed-in account, or the account it acts for (developer paths only). A
   * page of one publisher never calls another: its calls are refused once the
   * publisher changed (its page is remounted anyway).
   */
  const developerApi = useMemo<ModuleApi>(() => {
    const bound = acting;
    return {
      ...moduleApi,
      account: <T,>(path: string, init?: RequestInit) => {
        if (account == null) return Promise.reject(new ApiError(0, "signed-out", "not signed in"));
        const live = actingRef.current != null && actingRef.current.signedIn === account.username ? actingRef.current : null;
        if ((live?.username ?? null) !== (bound?.username ?? null)) {
          return Promise.reject(new ApiError(0, "publisher-changed", "the publisher account changed: this page was left"));
        }
        // A module never sees a token: `access-info` answers it, the shell drops it.
        if (bound == null || live == null) return rejecting(() => api.accountCall<T>(account, path, init)).then((answer) => withoutCredentials(path, answer));
        if (!actingPathAllowed(init?.method, path)) {
          return Promise.reject(new ApiError(0, "acting-path-refused", "not a path of the developer space"));
        }
        if (!actingBodyAllowed(init)) {
          return Promise.reject(new ApiError(0, "acting-body-refused", "a request body is JSON only while acting for another account"));
        }
        return actingCall<T>(live, path, init).then((answer) => withoutCredentials(path, answer));
      },
    };
  }, [api, moduleApi, account, acting, actingCall]);

  const canSwitch = (controlled?.length ?? 0) > 0;
  const publisher = useMemo<PublisherContext | null>(
    () =>
      accountName == null
        ? null
        : {
            username: acting?.username ?? accountName,
            acting: acting != null ? { delegateUsername: accountName, relId: acting.relId } : null,
            canSwitch,
          },
    [accountName, acting, canSwitch],
  );
  // A stored choice waits for the list (and its token): developer pages wait too, so none opens on the wrong account.
  const restoring = accountName != null && controlled == null && readChoice(accountName) != null;
  const publisherPending = selecting != null || restoring;

  const loadSessionInfo = useCallback(() => {
    if (opened == null || core == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
    return api.sessionInfo(opened, core);
  }, [api, opened, core]);

  const modules = useMemo(
    () => (boot.status === "ready" ? applyCoreSettings(allModules, boot.settings) : []),
    [allModules, boot],
  );

  const value: ShellValue = {
    boot,
    local,
    apiRoot: props.apiRoot,
    systemRoot: props.systemRoot === undefined ? props.apiRoot : props.systemRoot,
    allModules,
    modules,
    session,
    cores,
    core,
    context,
    contextError,
    debug,
    accountAppUrl,
    servedUnder: props.servedUnder ?? null,
    signIn,
    verifyMfa,
    openAdmin,
    signOut,
    selectCore: setCoreId,
    claim,
    loadSessionInfo,
    requestStepUp: () => requestStepUp(),
    stepUp,
    idleWarning,
    staySignedIn: () => touchRef.current(),
    storageBlocked: !storageWorks,
    setup,
    setupRegister,
    moduleApi,
    developerApi,
    controlled,
    controlledFailed: controlledHere?.failed === true,
    publisher,
    publisherPending,
    selectingPublisher: selecting,
    actingNotice,
    dismissActingNotice: () => setActingNotice(null),
    loadControlled: loadControlledOnce,
    refreshControlled,
    selectPublisher,
  };
  return <ShellContext.Provider value={value}>{props.children}</ShellContext.Provider>;
}
