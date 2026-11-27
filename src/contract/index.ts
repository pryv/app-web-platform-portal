/**
 * Public entry of the module contract: what a module (here, in a fork, or
 * embedded in another Pryv web app) imports. Keep it small and stable.
 */
export type {
  CoreRef,
  LockdownState,
  ModuleApi,
  ModuleNavEntry,
  ModuleRequirements,
  ModuleRoute,
  PortalContext,
  PortalModule,
  PortalModuleContext,
  SetupState,
  SpaceId,
} from "./types";
export { defineModule } from "./types";
export { ModuleContext, usePortal } from "./context";
