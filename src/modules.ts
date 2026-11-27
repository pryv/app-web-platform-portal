import type { PortalModule } from "./contract";
import overview from "./modules/overview/manifest";
import xExample from "./modules/x-example/manifest";

/**
 * Every module of this build, in default order: the single declaration point.
 *
 * Add a module: create `src/modules/<id>/manifest.tsx` and add it here, then
 * add its route paths to `src/routes.json` (a test refuses drift between the
 * two). Remove one: delete its line. Switch one off on a platform without a
 * rebuild: `portal.modules.disabled` in the core's configuration.
 */
export const MODULES: readonly PortalModule[] = [overview, xExample];
