import type { PortalModule } from "./contract";
import appTeam from "./modules/app-team/manifest";
import audit from "./modules/audit/manifest";
import certs from "./modules/certs/manifest";
import cliOnly from "./modules/cli-only/manifest";
import configEffective from "./modules/config-effective/manifest";
import config from "./modules/config/manifest";
import dns from "./modules/dns/manifest";
import erasures from "./modules/erasures/manifest";
import extIdNs from "./modules/ext-id-ns/manifest";
import invitations from "./modules/invitations/manifest";
import mail from "./modules/mail/manifest";
import myApps from "./modules/my-apps/manifest";
import oauthReview from "./modules/oauth-review/manifest";
import observability from "./modules/observability/manifest";
import overview from "./modules/overview/manifest";
import publisher from "./modules/publisher/manifest";
import reviewThread from "./modules/review-thread/manifest";
import roles from "./modules/roles/manifest";
import setup from "./modules/setup/manifest";
import users from "./modules/users/manifest";
import xExample from "./modules/x-example/manifest";

/**
 * Every module of this build, in default order: the single declaration point.
 *
 * Add a module: create `src/modules/<id>/manifest.tsx` and add it here, then
 * add its route paths to `src/routes.json` (a test refuses drift between the
 * two). Remove one: delete its line. Switch one off on a platform without a
 * rebuild: `portal.modules.disabled` in the core's configuration.
 */
export const MODULES: readonly PortalModule[] = [
  // administration
  overview,
  roles,
  users,
  audit,
  erasures,
  configEffective,
  setup,
  config,
  mail,
  certs,
  extIdNs,
  cliOnly,
  invitations,
  observability,
  dns,
  oauthReview,
  // developers
  xExample,
  myApps,
  appTeam,
  publisher,
  reviewThread,
];
