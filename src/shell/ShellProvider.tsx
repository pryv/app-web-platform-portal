import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { CoreRef, ModuleApi, PortalContext, PortalModule, SetupSessionState } from "../contract";
import { ApiError, type AccountSession, type PortalApi, type SetupSession } from "./api/types";
import { isSupportedContract, parseCoreSettings } from "./coreSettings";
import type { LocalSettings } from "./localSettings";
import { applyCoreSettings } from "./registry";
import {
  ADMIN_MFA_REQUIRED,
  readActivity,
  restoreSession,
  restoreSetupSession,
  saveActivity,
  saveSession,
  saveSetupSession,
  sessionReducer,
} from "./session";
import { ShellContext, type BootState, type ShellValue, type StepUpPrompt } from "./shellContext";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A refusal that means "this account holds no admin role here" (the server answers 404 on any failure). */
function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401);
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

interface PendingStepUp {
  resolve: () => void;
  reject: (err: unknown) => void;
  /** The refusal that asked for it, given back when the administrator cancels. */
  cause: unknown;
}

export function ShellProvider(props: {
  api: PortalApi;
  apiRoot: string;
  local: LocalSettings;
  modules: readonly PortalModule[];
  debug?: boolean;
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

  useEffect(() => saveSession(session), [session]);

  // A step-up the shell is waiting for, shared by every call that needs it.
  const stepUpPending = useRef<Promise<void> | null>(null);
  const [prompt, setPrompt] = useState<PendingStepUp | null>(null);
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
      setCores([]);
      setCoreId(null);
      setCoresError(null);
      setLoaded(null);
      setSetupSession(null);
      prompt?.reject(new ApiError(0, "signed-out", "signed out"));
      closePrompt();
      dispatch({ type: "signed-out", error: reason });
    },
    [api, session, prompt, closePrompt],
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
      if (at - saved >= ACTIVITY_WRITE_MS) {
        saved = at;
        saveActivity(at);
      }
    };
    const events = ["pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, touch);
    const timer = setInterval(() => {
      const at = now();
      const current = adminRef.current;
      const acct = accountRef.current;
      if (at - lastActivity.current > local.idleMinutes * 60_000) signOutRef.current("idle");
      else if (current != null && current.expiresAt <= at) signOutRef.current("session-ended");
      else if (acct != null && current != null && current.expiresAt - at < RENEW_BEFORE_MS && at - lastRenewal.current >= RENEW_RETRY_MS) {
        lastRenewal.current = at;
        api
          .renewAdminSession(acct, current)
          .then((renewed) => dispatch({ type: "admin-renewed", admin: renewed }))
          .catch(() => {
            // Refused or unreachable: the session ends at its expiry.
          });
      }
    }, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      clearInterval(timer);
    };
  }, [api, accountName, local.idleMinutes, now]);

  const openAdminFor = useCallback(
    async (acct: AccountSession) => {
      try {
        const opened = await api.openAdminSession(acct);
        dispatch({ type: "admin-opened", admin: opened });
      } catch (err) {
        const error = err instanceof ApiError && err.mfaRequired ? ADMIN_MFA_REQUIRED : isRefusal(err) ? null : message(err);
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
        dispatch({ type: "failed", error: message(err) });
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
        setStepUpError(message(err));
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
          setStepUpError(message(err));
        }
      },
      submitCode: async (code: string) => {
        if (stepUpMfa == null) return;
        try {
          const acct = await api.verifyMfa(stepUpMfa, code.trim());
          await finishStepUp(acct);
        } catch (err) {
          setStepUpError(message(err));
        }
      },
      cancel: () => {
        // The modules tell a cancel from the core's refusal by this id; the refusal stays in `data.cause`.
        prompt.reject(new ApiError(0, "step-up-cancelled", "step-up cancelled", { cause: prompt.cause }));
        closePrompt();
      },
    };
  }, [api, session, prompt, stepUpMfa, stepUpError, finishStepUp, closePrompt]);

  /** One call, repeated once after a step-up when the core asks for one. */
  const withStepUp = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (err) {
        if (!(err instanceof ApiError) || !err.stepUpRequired) throw err;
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

  const moduleApi = useMemo<ModuleApi>(
    () => ({
      admin: <T,>(path: string, init?: RequestInit) => {
        if (opened == null || core == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        return withStepUp(() => api.adminCall<T>(opened, core, path, init));
      },
      adminOn: <T,>(target: CoreRef, path: string, init?: RequestInit) => {
        if (opened == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        // Only a core of the list, at its listed URL: a module never picks where the admin token goes.
        const listed = cores.find((c) => c.id === target.id);
        if (listed == null) return Promise.reject(new ApiError(0, "foreign-core", `not a listed core: ${target.id}`));
        return withStepUp(() => api.adminCall<T>(opened, listed, path, init));
      },
      account: <T,>(path: string, init?: RequestInit) => {
        if (account == null) return Promise.reject(new ApiError(0, "signed-out", "not signed in"));
        return rejecting(() => api.accountCall<T>(account, path, init));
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
    [api, opened, core, cores, account, setupSession, withStepUp],
  );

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
    allModules,
    modules,
    session,
    cores,
    core,
    context,
    contextError,
    debug,
    signIn,
    verifyMfa,
    openAdmin,
    signOut,
    selectCore: setCoreId,
    claim,
    loadSessionInfo,
    requestStepUp: () => requestStepUp(),
    stepUp,
    setup,
    moduleApi,
  };
  return <ShellContext.Provider value={value}>{props.children}</ShellContext.Provider>;
}
