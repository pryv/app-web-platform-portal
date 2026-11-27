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
