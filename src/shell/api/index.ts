import { findSystemRoot } from "../coreRoot";
import type { PlatformLocation } from "../platform";
import { HttpPortalApi } from "./http";
import type { PortalApi } from "./types";

/**
 * The API the shell uses, and the core it sends `/system/*` to (null: none
 * found). `VITE_PORTAL_API=mock` (`npm run dev:mock`, `npm run build:mock`)
 * swaps in the in-memory mock; the constant is replaced at build time, so a
 * regular build does not contain the mock.
 */
export async function createPortalApi(platform: PlatformLocation, ownOrigin: string): Promise<{ api: PortalApi; systemRoot: string | null }> {
  if (import.meta.env.VITE_PORTAL_API === "mock") {
    const { MockPortalApi } = await import("./mock");
    return { api: new MockPortalApi(), systemRoot: platform.apiRoot };
  }
  const systemRoot = await findSystemRoot(platform, ownOrigin);
  return { api: new HttpPortalApi(platform.apiRoot, undefined, { systemRoot }), systemRoot };
}

export { ApiError } from "./types";
export type { PortalApi } from "./types";
