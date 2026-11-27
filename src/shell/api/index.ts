import { HttpPortalApi } from "./http";
import type { PortalApi } from "./types";

/**
 * The API the shell uses. `VITE_PORTAL_API=mock` (`npm run dev:mock`,
 * `npm run build:mock`) swaps in the in-memory mock; the constant is replaced
 * at build time, so a regular build does not contain the mock.
 */
export async function createPortalApi(apiRoot: string): Promise<PortalApi> {
  if (import.meta.env.VITE_PORTAL_API === "mock") {
    const { MockPortalApi } = await import("./mock");
    return new MockPortalApi();
  }
  return new HttpPortalApi(apiRoot);
}

export { ApiError } from "./types";
export type { PortalApi } from "./types";
