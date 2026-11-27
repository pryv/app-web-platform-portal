import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { CoreRef, ModuleApi, PortalContext, PortalModule } from "../contract";
import { ApiError, type PortalApi } from "./api/types";
import { isSupportedContract, parseCoreSettings } from "./coreSettings";
import type { LocalSettings } from "./localSettings";
import { applyCoreSettings } from "./registry";
import { restoreSession, saveSession, sessionReducer } from "./session";
import { ShellContext, type BootState, type ShellValue } from "./shellContext";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A refusal that means "this account holds no admin role here" (the server answers 404 on any failure). */
function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401);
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
  const [session, dispatch] = useReducer(sessionReducer, undefined, () => restoreSession());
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
      if (session.status === "admin") void api.closeAdminSession(session.account, session.admin).catch(() => {});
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
  const admin = session.status === "admin" ? session.admin : null;
  const account = session.status === "account" || session.status === "admin" ? session.account : null;
  useEffect(() => {
    if (admin == null || account == null) return;
    let live = true;
    api
      .listCores(account, admin)
      .then((list) => {
        if (!live) return;
        setCores(list);
        setCoreId((current) => current ?? (list.find((c) => c.url === admin.homeCoreUrl) ?? list[0])?.id ?? null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (isRefusal(err)) signOutRef.current("session-ended");
        else setCoresError(message(err));
      });
    return () => {
      live = false;
    };
  }, [api, admin, account]);

  const core = cores.find((c) => c.id === coreId) ?? null;
  useEffect(() => {
    if (admin == null || core == null) return;
    let live = true;
    api
      .portalContext(admin, core)
      .then((ctx) => {
        if (!live) return;
        if (!isSupportedContract(ctx.contract)) setLoaded({ coreId: core.id, error: `unsupported-contract:${ctx.contract}` });
        else setLoaded({ coreId: core.id, context: ctx });
      })
      .catch((err: unknown) => {
        if (live) setLoaded({ coreId: core.id, error: message(err) });
      });
    return () => {
      live = false;
    };
  }, [api, admin, core]);
  const current = core != null && loaded?.coreId === core.id ? loaded : null;
  const context = current?.context ?? null;
  const contextError = coresError ?? current?.error ?? null;

  // Idle lock and admin-session expiry, client side.
  const lastActivity = useRef(now());
  useEffect(() => {
    if (account == null) return;
    lastActivity.current = now();
    const touch = () => {
      lastActivity.current = now();
    };
    const events = ["pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, touch);
    const timer = setInterval(() => {
      if (now() - lastActivity.current > local.idleMinutes * 60_000) signOutRef.current("idle");
      else if (admin != null && admin.expires * 1000 <= now()) signOutRef.current("session-ended");
    }, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      clearInterval(timer);
    };
  }, [account, admin, local.idleMinutes, now]);

  const openAdminFor = useCallback(
    async (acct: NonNullable<typeof account>) => {
      try {
        const opened = await api.openAdminSession(acct);
        dispatch({ type: "admin-opened", admin: opened });
      } catch (err) {
        dispatch({ type: "admin-refused", error: isRefusal(err) ? null : message(err) });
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
        if (admin == null || core == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        return api.adminCall<T>(admin, core, path, init);
      },
      adminOn: <T,>(target: CoreRef, path: string, init?: RequestInit) => {
        if (admin == null) return Promise.reject(new ApiError(0, "signed-out", "no admin session"));
        return api.adminCall<T>(admin, target, path, init);
      },
      account: <T,>(path: string, init?: RequestInit) => {
        if (account == null) return Promise.reject(new ApiError(0, "signed-out", "not signed in"));
        return api.accountCall<T>(account, path, init);
      },
    }),
    [api, admin, core, account],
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
