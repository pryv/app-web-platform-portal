import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  ApiError,
  ModuleContext,
  type CoreRef,
  type DeveloperPolicy,
  type ModuleApi,
  type PortalContext,
  type PortalModuleContext,
  type PublisherContext,
} from "../../contract";
import { matchPattern, type MockCall, type MockMethod, type MockRoute, type ModuleMock } from "../../contract/mock";

/**
 * Test helper for the developer pages and the submission page of the review
 * (tests only): renders pages inside a module context whose API answers from
 * module mocks, as the shell's mock API does. Account routes answer the
 * signed-in account; admin routes take the core they are sent to (`adminOn`),
 * so a test can make a core refuse what only another core serves.
 */

export const CORE_A: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
export const CORE_B: CoreRef = { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true };
export const DELEGATED: DeveloperPolicy = { registration: "delegated", whoMayRegister: "anyAccount" };

export interface DevHarnessOptions {
  mock: ModuleMock;
  state?: Record<string, unknown>;
  space?: "admin" | "developer";
  /** Default: delegated, any account. */
  developer?: DeveloperPolicy | null;
  username?: string;
  /**
   * Developer space: the publisher account (`usePortal().publisher`). With
   * `acting`, account routes answer as that account (the account acted for).
   * Default: none (the signed-in account itself).
   */
  publisher?: PublisherContext | null;
  /** Admin space: the administrator's permissions on every core. */
  permissions?: string[];
  cores?: CoreRef[];
  readOnly?: boolean;
  /** Pages by route path (the first is the one opened, unless `path`). */
  routes: Array<{ path: string; element: ReactNode }>;
  /** The address opened, with its fragment. */
  path?: string;
  /** Throw this instead of answering (after the call is recorded). */
  refuse?: (kind: string, method: string, path: string, core: CoreRef | null) => ApiError | null;
}

export interface DevHarness {
  state: Record<string, unknown>;
  /** Every call, as `<kind> <METHOD> <path>` (admin calls: `admin <core id> <METHOD> <path>`). */
  calls: string[];
  /** Bodies of the calls that had one, in order. */
  bodies: unknown[];
}

export function renderDevPages(opts: DevHarnessOptions): DevHarness {
  const state = opts.state ?? opts.mock.seed?.() ?? {};
  const cores = opts.cores ?? [CORE_A];
  const permissions = opts.permissions ?? [];
  const username = opts.username ?? "developer";
  const h: DevHarness = { state, calls: [], bodies: [] };

  async function dispatch(kind: "admin" | "account", core: CoreRef | null, path: string, init?: RequestInit): Promise<unknown> {
    const [bare, query = ""] = path.split("?");
    const method = (init?.method ?? "GET").toUpperCase() as MockMethod;
    h.calls.push(kind === "admin" ? `admin ${core?.id} ${method} ${bare}` : `account ${method} ${bare}`);
    const body = typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : null;
    if (body != null) h.bodies.push(body);
    const refusal = opts.refuse?.(kind, method, bare, core);
    if (refusal != null) throw refusal;
    for (const route of (opts.mock[kind] ?? []) as MockRoute[]) {
      if (route.method !== method) continue;
      const params = matchPattern(route.path, bare);
      if (params == null) continue;
      if (kind === "admin" && route.permission != null && !permissions.includes(route.permission)) throw new ApiError(404, "unknown-resource", "Not found");
      const caller = kind === "account" && opts.publisher?.acting != null ? opts.publisher.username : username;
      const call: MockCall = { method, path: bare, params, query: new URLSearchParams(query), body, core, cores, username: caller, permissions, stepUpFresh: true, state };
      route.check?.(call);
      return await route.handle(call);
    }
    throw new ApiError(404, "unknown-resource", `harness: no route ${method} ${bare}`);
  }

  const api: ModuleApi = {
    admin: <T,>(path: string, init?: RequestInit) => dispatch("admin", cores[0], path, init) as Promise<T>,
    adminOn: <T,>(core: CoreRef, path: string, init?: RequestInit) => {
      if (!cores.some((c) => c.id === core.id)) return Promise.reject(new ApiError(0, "foreign-core", "not a listed core"));
      return dispatch("admin", core, path, init) as Promise<T>;
    },
    account: <T,>(path: string, init?: RequestInit) => dispatch("account", null, path, init) as Promise<T>,
    setup: () => Promise.reject(new Error("not used")),
    setupFirstAdmin: () => Promise.reject(new Error("not used")),
  };
  const space = opts.space ?? "developer";
  const context: PortalContext | null =
    space === "admin"
      ? {
          coreId: cores[0].id,
          hosting: cores[0].hosting,
          setup: "ready",
          capabilities: ["oauthClients", "publishers"],
          lockdown: {},
          lockdownKeys: [],
          permissions,
          denied: [],
          localPolicy: null,
        }
      : null;
  const value: PortalModuleContext = {
    space,
    username,
    core: space === "admin" ? cores[0] : null,
    cores: space === "admin" ? cores : [],
    context,
    readOnly: opts.readOnly ?? false,
    setup: null,
    developer: opts.developer === undefined ? DELEGATED : opts.developer,
    publisher: opts.publisher ?? null,
    api,
  };
  render(
    <MemoryRouter initialEntries={[opts.path ?? opts.routes[0].path]}>
      <ModuleContext.Provider value={value}>
        <Routes>
          {opts.routes.map((r) => (
            <Route key={r.path} path={r.path} element={r.element} />
          ))}
          <Route path="*" element={<p data-testid="elsewhere">elsewhere</p>} />
        </Routes>
      </ModuleContext.Provider>
    </MemoryRouter>,
  );
  return h;
}
