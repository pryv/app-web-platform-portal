import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError, ModuleContext, type ModuleApi, type PortalContext, type PortalModuleContext, type SetupSessionState } from "../../contract";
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
}

export interface Harness {
  state: Record<string, unknown>;
  /** Every call, as `<kind> <method> <path>`. */
  calls: string[];
  /** Run a call against the mock outside the page (another administrator). */
  call(kind: "admin" | "setup", path: string, init?: RequestInit): Promise<unknown>;
}

const CORE = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };

export function renderModulePage(page: ReactNode, opts: HarnessOptions): Harness {
  const state = opts.state ?? opts.mock.seed?.() ?? {};
  const calls: string[] = [];
  const permissions =
    opts.permissions ?? [...new Set((opts.mock.admin ?? []).map((r) => r.permission).filter((p): p is string => p != null))];

  function dispatch(kind: "admin" | "setup" | "account", path: string, init?: RequestInit): Promise<unknown> {
    const [bare, query = ""] = path.split("?");
    const method = (init?.method ?? "GET").toUpperCase() as MockMethod;
    calls.push(`${kind} ${method} ${bare}`);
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
        core: kind === "admin" ? CORE : null,
        cores: [CORE],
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

  const api: ModuleApi = {
    admin: <T,>(path: string, init?: RequestInit) => dispatch("admin", path, init) as Promise<T>,
    adminOn: <T,>(_core: unknown, path: string, init?: RequestInit) => dispatch("admin", path, init) as Promise<T>,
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
    cores: opts.setup != null ? [] : [CORE],
    context: opts.setup != null ? null : context,
    readOnly: opts.readOnly ?? false,
    setup: opts.setup ?? null,
    developer: null,
    accountAppUrl: opts.accountAppUrl ?? null,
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
    call: (kind, path, init) => dispatch(kind, path, init),
  };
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
