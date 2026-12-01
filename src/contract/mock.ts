import { ApiError } from "./errors";
import type { CoreRef } from "./types";

/**
 * Mock routes of a module, for the in-memory mock API (`npm run dev:mock` and
 * the tests). A module ships them as `src/modules/<id>/mock.ts` with a default
 * export from `defineMock()`: the mock finds every such file by itself, and a
 * regular build never contains them.
 *
 * The mock refuses the way a core does: an admin route whose `permission` the
 * caller does not hold on that core answers 404, a step-up permission without a
 * recent second factor answers 403 with data `{ stepUp: true }`. A test checks
 * each admin route against the server's route table (method, path, permission),
 * except routes marked `planned` (the server does not serve them yet).
 */

export type MockMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface MockCall {
  method: MockMethod;
  /** The called path without its query, relative to `<core>/system/` (admin, setup) or the account's API endpoint. */
  path: string;
  /** Values of the route's `:name` segments. */
  params: Record<string, string>;
  query: URLSearchParams;
  /** The JSON body, or null. */
  body: unknown;
  /** Admin routes: the core called. */
  core: CoreRef | null;
  /** Every core of the mock platform. */
  cores: CoreRef[];
  /** The signed-in account, or null (setup routes). */
  username: string | null;
  /** Admin routes: the caller's permissions on that core. */
  permissions: string[];
  /**
   * Admin routes: the caller's second factor is recent enough for a step-up
   * act. For a route whose method asks for it on some calls only (per key of
   * the platform configuration): refuse 403 with data `{ stepUp: true }`
   * when it is false.
   */
  stepUpFresh: boolean;
  /** This module's mock state, shared by every call of one mock API (starts as `seed()`). */
  state: Record<string, unknown>;
}

export interface MockRoute {
  method: MockMethod;
  /** Path pattern, relative like `MockCall.path`, `:name` for a variable segment: `admin/roles/:userId`. */
  path: string;
  /**
   * Admin routes: the permission the server's route table names for this
   * route (null: any administrator session). Must match the table.
   */
  permission?: string | null;
  /** The server does not serve this route yet: kept out of the route-table check. */
  planned?: boolean;
  /**
   * The act needs a recent second factor although its permission is not one
   * of the server's step-up permissions: a planned route, or a served route
   * whose method asks for it (DNS records, observability). Served routes whose
   * permission is a step-up permission take it from there.
   */
  stepUp?: boolean;
  /**
   * The checks the server's method runs before it asks for the step-up (the
   * shape of the body, the parameters): throw an `ApiError` to refuse. Run
   * after the permission check and before the step-up check, as the core does.
   */
  check?(call: MockCall): void;
  /** Answer the body, or throw an `ApiError` to refuse. */
  handle(call: MockCall): unknown;
}

export interface ModuleMock {
  /** Routes under `<core>/system/`, called with `api.admin()` / `api.adminOn()`. */
  admin?: MockRoute[];
  /** Routes on the signed-in account's API endpoint, called with `api.account()`. */
  account?: MockRoute[];
  /** Routes under `<root>/system/` with the setup session, called with `api.setup()`. */
  setup?: MockRoute[];
  /** The module's initial mock state. */
  seed?(): Record<string, unknown>;
}

/** Handler of a route a module has declared but not mocked yet: answers 501 `not-mocked`. */
export function notMocked(call: MockCall): never {
  throw new ApiError(501, "not-mocked", `mock: ${call.method} ${call.path} is declared but not mocked yet`);
}

/** Identity helper, so a module's mock is type-checked where it is written. */
export function defineMock(mock: ModuleMock): ModuleMock {
  return mock;
}

/** The `:name` values of `path` when `pattern` matches it, else null. */
export function matchPattern(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) {
      if (b[i] === "") return null;
      params[a[i].slice(1)] = decodeURIComponent(b[i]);
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}
