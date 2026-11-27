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

- CI (`.github/workflows/ci.yml`: lint, typecheck, tests, build, runtime audit) and a publish workflow
  (`publish.yml`, manual on `main` or tag `v<x.y.z>`, environment `pages-publish`, actions pinned by commit
  SHA): new `<x.y.z>/` directory on `gh-pages` (an existing one is refused), `c<contract>/` aliases, root
  `404.html` written once, an immutability check of earlier files (`scripts/check-pages-immutable.mjs`), a
  release with the reproducible tarball, its sha256 and a build provenance attestation. README "Publishing"
  lists the repository settings an administrator must enable.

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
- The build follows the core's exact portal CSP (`scripts/csp.mjs`, copied from the core): assets are never
  inlined (`assetsInlineLimit: 0`), and the build check refuses inline script or style, `data:` URLs in pages,
  stylesheets and scripts, and anything from another host.

### Security

- Sign-out, the idle lock and an ended admin session also end the personal session (`auth/logout`), best effort.
- The idle lock survives a reload: the last activity time is kept in `sessionStorage`, and a session restored
  past `session.idleMinutes` comes back signed out (both sessions ended server side).
- The admin token only goes to the platform's hosts: the home-core retry and the listed cores are accepted
  only on the API root's origin or `https:` under its parent domain; `adminOn` only reaches a listed core.
- Module paths are resolved and must stay below their base: encoded dot segments, encoded slashes and
  backslashes are refused.
- A repeated slash in the page address no longer moves the derived API root.
- No `localStorage`, IndexedDB or cookie in application code: a source test replaces the build-output regex.
