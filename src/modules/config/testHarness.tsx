import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError, ModuleContext, type AdminCallOptions, type CoreRef, type ModuleApi, type PortalContext, type PortalModuleContext, type SetupSessionState } from "../../contract";
import { matchPattern, type MockCall, type MockMethod, type MockRoute, type ModuleMock } from "../../contract/mock";

/**
 * Test helper for module pages (tests only): renders one page inside a module
 * context whose API answers from module mocks, the way the mock API of the
 * shell does (404 for a missing route permission), without the shell around
 * it. Tests reach the mock state and every call through the result.
 */

export interface HarnessOptions {
  mock: ModuleMock;
  /** The mock state (default: `mock.seed()`). */
  state?: Record<string, unknown>;
  /** Permissions of the administrator on the current core (default: every permission a route of the mock names). */
  permissions?: string[];
  context?: Partial<PortalContext>;
  readOnly?: boolean;
  username?: string | null;
  /** The platform's account app (default: none). */
  accountAppUrl?: string | null;
  setup?: SetupSessionState | null;
  /** Answer of `api.setupFirstAdmin()`. */
  firstAdmin?: () => unknown;
  /** The page address, with its query (default `/page`). */
  path?: string;
  /** Whether the administrator's second factor is recent, read at each call (default: always). */
  stepUpFresh?: () => boolean;
  /**
   * `api.stepUp()` (recorded as `stepUp` in the calls): the administrator confirms the sign-in (a test makes
   * `stepUpFresh` true here). Default: resolves when `stepUpFresh` is true, else rejects as a cancelled prompt.
   */
  onStepUp?: () => void;
  /** The cores of the platform (default: the current core only, `core-a`); `api.adminOn(core)` calls the mock as that core. */
  cores?: CoreRef[];
  /** The site name the portal is served under on a core's origin (default: none, its own origin). */
  servedUnder?: string | null;
}

export interface Harness {
  state: Record<string, unknown>;
  /** Every call, as `<kind> <method> <path>`. */
  calls: string[];
  /** The calls sent `once` (never repeated after a step-up), as in `calls`. */
  onceCalls: string[];
  /** Run a call against the mock outside the page (another administrator). */
  call(kind: "admin" | "setup", path: string, init?: RequestInit): Promise<unknown>;
}

const CORE = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };

export function renderModulePage(page: ReactNode, opts: HarnessOptions): Harness {
  const state = opts.state ?? opts.mock.seed?.() ?? {};
  const calls: string[] = [];
  const onceCalls: string[] = [];
  const permissions =
    opts.permissions ?? [...new Set((opts.mock.admin ?? []).map((r) => r.permission).filter((p): p is string => p != null))];

  const cores = opts.cores ?? [CORE];

  function dispatch(kind: "admin" | "setup" | "account", path: string, init?: RequestInit, core: CoreRef = CORE, once = false): Promise<unknown> {
    const [bare, query = ""] = path.split("?");
    const method = (init?.method ?? "GET").toUpperCase() as MockMethod;
    // A call to another core than the current one is recorded with it (`admin POST <path> @core-b`).
    const recorded = `${kind} ${method} ${bare}${core.id === CORE.id ? "" : ` @${core.id}`}`;
    calls.push(recorded);
    if (once) onceCalls.push(recorded);
    const body = typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : null;
    for (const route of (opts.mock[kind] ?? []) as MockRoute[]) {
      if (route.method !== method) continue;
      const params = matchPattern(route.path, bare);
      if (params == null) continue;
      if (kind === "admin" && route.permission != null && !permissions.includes(route.permission)) {
        return Promise.reject(new ApiError(404, "unknown-resource", "Not found"));
      }
      const call: MockCall = {
        method,
        path: bare,
        params,
        query: new URLSearchParams(query),
        body,
        core: kind === "admin" ? core : null,
        cores,
        username: opts.username ?? "owner",
        permissions,
        stepUpFresh: opts.stepUpFresh?.() ?? true,
        state,
      };
      try {
        route.check?.(call);
        return Promise.resolve(route.handle(call));
      } catch (err) {
        return Promise.reject(err);
      }
    }
    return Promise.reject(new ApiError(404, "unknown-resource", `harness: no route ${method} ${bare}`));
  }

  const stepUp = (): Promise<void> => {
    calls.push("stepUp");
    if (opts.onStepUp != null) {
      opts.onStepUp();
      return Promise.resolve();
    }
    return (opts.stepUpFresh?.() ?? true) ? Promise.resolve() : Promise.reject(new ApiError(0, "step-up-cancelled", "step-up cancelled"));
  };

  /** As the shell: a call refused for a recent second factor asks for it, then is sent again; never a call sent `once` (its refusal is thrown). */
  async function admin(path: string, init: RequestInit | undefined, core: CoreRef, options?: AdminCallOptions): Promise<unknown> {
    const once = options?.once === true;
    try {
      return await dispatch("admin", path, init, core, once);
    } catch (err) {
      if (once || !(err instanceof ApiError) || !err.stepUpRequired) throw err;
      await stepUp();
      return await dispatch("admin", path, init, core, once);
    }
  }

  const api: ModuleApi = {
    admin: <T,>(path: string, init?: RequestInit, options?: AdminCallOptions) => admin(path, init, CORE, options) as Promise<T>,
    adminOn: <T,>(core: CoreRef, path: string, init?: RequestInit, options?: AdminCallOptions) => admin(path, init, core, options) as Promise<T>,
    stepUp,
    account: <T,>(path: string, init?: RequestInit) => dispatch("account", path, init) as Promise<T>,
    setup: <T,>(path: string, init?: RequestInit) => dispatch("setup", path, init) as Promise<T>,
    setupFirstAdmin: <T,>() => {
      calls.push("setupFirstAdmin");
      try {
        return Promise.resolve((opts.firstAdmin?.() ?? {}) as T);
      } catch (err) {
        return Promise.reject(err);
      }
    },
  };

  const context: PortalContext = {
    coreId: CORE.id,
    hosting: CORE.hosting,
    setup: "ready",
    capabilities: [],
    lockdown: {},
    lockdownKeys: [],
    permissions,
    denied: [],
    localPolicy: null,
    ...opts.context,
  };
  const value: PortalModuleContext = {
    space: "admin",
    username: opts.username === undefined ? "owner" : opts.username,
    core: opts.setup != null ? null : CORE,
    cores: opts.setup != null ? [] : cores,
    context: opts.setup != null ? null : context,
    readOnly: opts.readOnly ?? false,
    setup: opts.setup ?? null,
    developer: null,
    accountAppUrl: opts.accountAppUrl ?? null,
    servedUnder: opts.servedUnder ?? null,
    api,
  };
  const path = opts.path ?? "/page";
  render(
    <MemoryRouter initialEntries={[path]}>
      <ModuleContext.Provider value={value}>
        <Routes>
          <Route path={path.split("?")[0]} element={page} />
          <Route path="*" element={<p data-testid="navigated">navigated</p>} />
        </Routes>
      </ModuleContext.Provider>
    </MemoryRouter>,
  );
  return {
    state,
    calls,
    onceCalls,
    call: (kind, path, init) => dispatch(kind, path, init),
  };
}

/**
 * A button of the page once it takes a click. The page disables its acts while it writes and while it reads its
 * list again after a write, and a click on a disabled button is dropped: a test that clicked the button as soon as
 * it was drawn then waited for a form or a dialog that never came.
 */
export function enabledButton(name: string | RegExp): Promise<HTMLButtonElement> {
  return waitFor(() => {
    const button = screen.getByRole("button", { name }) as HTMLButtonElement;
    if (button.disabled) throw new Error(`the button "${String(name)}" is disabled`);
    return button;
  });
}

/** A setup session for setup step pages. */
export function fakeSetupSession(open = true): SetupSessionState & { refreshed: number } {
  const s = {
    open,
    expiresAt: open ? Date.now() + 30 * 60_000 : null,
    refreshed: 0,
    start: async () => undefined,
    end: () => undefined,
    refresh: async () => {
      s.refreshed += 1;
    },
  };
  return s;
}
