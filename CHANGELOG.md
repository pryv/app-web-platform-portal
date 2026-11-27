# Changelog

## Unreleased

### Added

- Portal shell: layout, navigation, two spaces (`admin` at the site root, `developer` under `developer/`),
  core switcher, sign-in on the account's home core with second factor, admin session (bearer token in memory
  and sessionStorage only), client-side idle lock, error boundary per module, theming tokens and i18n.
- Module contract (`src/contract/`): `PortalModule` manifest, `defineModule()`, `usePortal()` with the shell's
  API client; registration in `src/modules.ts`; route and nav validation (duplicate ids, route collisions, path
  parameters refused); drift test against `src/routes.json`.
- Gates: capabilities, permissions and setup state from the core's portal context; lockdown `readonly` and
  `hidden`; per-platform spaces, disabled modules and order from the core's portal settings; debug mode that
  shows gated modules.
- One relative-base build for every address (`/`, `/<site>/`, any static folder): per-route pages with the
  right relative prefix, base path found at run time, static asset-free `404.html`, build check refusing inline
  script or style and external URLs.
- HTTP client for the server contract, and an in-memory mock (`npm run dev:mock`).
- Example modules: `overview` (admin) and `x-example` (developer).
- Admin session renewal while the administrator is active (`POST /system/admin/session/renew` with the
  personal token), and `renewAdminSession(..., { stepUp: true })` for the step-up route.
- `src/shell/serverNames.ts`: the server's permission and capability names, with a test refusing a module that
  requires a name outside them.

### Changed

- The HTTP client follows the core's administration routes: admin session answer
  `{ adminSession: { token, expiresAt (ms), userId, homeCore, mfaAt, stepUpFresh, permissions } }` (no `grants`),
  setup status `{ setup: { state, ... } }`, portal context `{ portalContext: { core, setup, subject, capabilities,
  ... } }` mapped to the modules' `PortalContext` (which no longer has `contract`; the contract comes from the
  portal settings), core URLs normalised with a trailing slash. The mock answers with the same shapes.
- `ApiError` carries the error's `data`; `stepUpRequired` is a 403 `forbidden` with `{ stepUp: true }`,
  `mfaRequired` a 403 `forbidden` with `{ mfaRequired: true }` (the sign-in page then says so instead of "no
  role").
- A core without `GET /system/portal/settings` (404) gives both spaces and every module; without `cores:read`
  the administrator works on the home core only; a core naming the account's home core gets one retry there.
