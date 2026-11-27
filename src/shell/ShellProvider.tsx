import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { CoreRef, ModuleApi, PortalContext, PortalModule } from "../contract";
import { ApiError, type PortalApi } from "./api/types";
import { isSupportedContract, parseCoreSettings } from "./coreSettings";
import type { LocalSettings } from "./localSettings";
import { applyCoreSettings } from "./registry";
import { ADMIN_MFA_REQUIRED, readActivity, restoreSession, saveActivity, saveSession, sessionReducer } from "./session";
import { ShellContext, type BootState, type ShellValue } from "./shellContext";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A refusal that means "this account holds no admin role here" (the server answers 404 on any failure). */
function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401);
}

/** Renew the admin session when it has less than this left, while the administrator is active. */
const RENEW_BEFORE_MS = 5 * 60_000;
/** At most one renewal attempt per this interval (a refused renewal leaves the session to expire). */
const RENEW_RETRY_MS = 60_000;
/** Last activity is written to sessionStorage at most this often. */
const ACTIVITY_WRITE_MS = 5_000;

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
  // ...and its credentials are ended server side, best effort.
  useEffect(() => {
    if (restored.locked == null) return;
    const { account, admin } = restored.locked;
    if (admin != null) void api.closeAdminSession(account, admin).catch(() => {});
    void api.logout(account).catch(() => {});
  }, [api, restored]);
  const [cores, setCores] = useState<CoreRef[]>([]);
  const [coreId, setCoreId] = useState<string | null>(null);
  const [coresError, setCoresError] = useState<string | null>(null);
  // The portal context, tagged with the core it was read from.
  const [loaded, setLoaded] = useState<{ coreId: string; context?: PortalContext; error?: string } | null>(null);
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
      dispatch({ type: "signed-out", error: reason });
    },
    [api, session],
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
  useEffect(() => {
    if (opened == null || account == null) return;
    let live = true;
    api
      .listCores(account, opened)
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
  }, [api, opened, account]);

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
  }, [api, opened, core]);
  const current = core != null && loaded?.coreId === core.id ? loaded : null;
  const context = current?.context ?? null;
  const contextError = coresError ?? current?.error ?? null;

  // Idle lock, admin-session renewal while active, and expiry, client side.
  const lastActivity = useRef(now());
  const lastRenewal = useRef(0);
  useEffect(() => {
    if (account == null) return;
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
      if (at - lastActivity.current > local.idleMinutes * 60_000) signOutRef.current("idle");
      else if (current != null && current.expiresAt <= at) signOutRef.current("session-ended");
      else if (current != null && current.expiresAt - at < RENEW_BEFORE_MS && at - lastRenewal.current >= RENEW_RETRY_MS) {
        lastRenewal.current = at;
        api
          .renewAdminSession(account, current)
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
  }, [api, account, local.idleMinutes, now]);

  const openAdminFor = useCallback(
    async (acct: NonNullable<typeof account>) => {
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
        if (options.admin) await openAdminFor(result.account);
      } catch (err) {
        dispatch({ type: "failed", error: message(err) });
      }
    },
    [api, openAdminFor],
  );

  const verifyMfa = useCallback(
    async (code: string, options: { admin: boolean }) => {
      if (session.status !== "mfa") return;
      try {
        const acct = await api.verifyMfa(session.pending, code.trim());
        dispatch({ type: "signed-in", account: acct });
        if (options.admin) await openAdminFor(acct);
      } catch (err) {
        dispatch({ type: "failed", error: message(err) });
      }
    },
    [api, openAdminFor, session],
  );

  const openAdmin = useCallback(async () => {
    if (session.status === "account") await openAdminFor(session.account);
  }, [openAdminFor, session]);

  const moduleApi = useMemo<ModuleApi>(
    () => ({
      admin: <T,>(path: string, init?: RequestInit) => {
        if (opened == null || core == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        return api.adminCall<T>(opened, core, path, init);
      },
      adminOn: <T,>(target: CoreRef, path: string, init?: RequestInit) => {
        if (opened == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        // Only a core of the list, at its listed URL: a module never picks where the admin token goes.
        const listed = cores.find((c) => c.id === target.id);
        if (listed == null) return Promise.reject(new ApiError(0, "foreign-core", `not a listed core: ${target.id}`));
        return api.adminCall<T>(opened, listed, path, init);
      },
      account: <T,>(path: string, init?: RequestInit) => {
        if (account == null) return Promise.reject(new ApiError(0, "signed-out", "not signed in"));
        return api.accountCall<T>(account, path, init);
      },
    }),
    [api, opened, core, cores, account],
  );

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
    moduleApi,
  };
  return <ShellContext.Provider value={value}>{props.children}</ShellContext.Provider>;
}
