# Changelog

## Unreleased

### Added

- Step-up prompt: an admin call refused with 403 `{ stepUp: true }` first tries the step-up with the current
  sign-in, else asks for the password (and the second-factor code) in a built-in dialog, signs in again,
  confirms the step-up on the home core and repeats the call once; cancelling gives the refusal back.
- Shell pages `claim` (redeem an administrator code, `POST /system/admin/roles/claim`, then open the admin
  session), `my-roles` (grants, what they give on the current core and why not, local policy, step-up state,
  from `GET /system/admin/session`) and `after-setup` (checklist built from the modules' `afterSetup` entries).
- Setup session in the shell: the `setup` page takes the setup code (`POST /system/setup/session`); setup steps
  call `api.setup()` and `api.setupFirstAdmin()`, use `usePortal().setup`, and mark the routes that need a
  signed-in account with `signIn: true`; they need no admin session and declare no permission.
- UI kit in the contract: `Button`, `FormField`, `TextInput`, `Select`, `TextArea`, `Notice`, `Table`, `Modal`,
  `ConfirmDialog`, `useConfirm()` (with `typeToConfirm`), `CoreSection`, `ModulePlaceholder`; a test refuses
  `window.confirm`, `alert` and `prompt` in application code.
- Fan-out helper `useFanOut()` and `FanOut`: one call and one section per listed core; a core answering 404
  says the administrator's roles do not reach it.
- `ApiError` exported by the contract, with `notHere` (404 from the admin gate); `serverNames` (roles and
  their permissions, permissions, capabilities, step-up and platform-only permissions).
- Module mocks: `src/modules/<id>/mock.ts` with `defineMock()`, found by the mock API on its own, checked by a
  test against the core's route table (method, path, permission; `planned` for routes the core does not serve
  yet), never in a regular build. The mock covers claim codes, the setup session, step-up freshness, local
  policy and denied permissions.
- `scripts/server-snapshot.mjs`: snapshot of the core's administration contract (route table, permission,
  capability and role names, step-up and platform-only permissions) in `src/shell/server-snapshot.json`;
  `src/shell/serverNames.ts` reads it, and tests check the modules, the shell's calls and the mocks against it.
- Registered stubs (routes, requirements, nav, mock routes; placeholder pages) for the administration modules
  `roles`, `users`, `audit`, `erasures`, `config-effective`, `setup`, `config`, `mail`, `certs`, `ext-id-ns`,
  `cli-only`, `invitations`, `observability`, `dns`, `oauth-review`, and the developer modules `my-apps`,
  `app-team`, `publisher`, `review-thread`.
- Core portal settings may carry `developer: { registration, whoMayRegister }`; modules read it as
  `usePortal().developer`.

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

- The portal context follows a core's lockdown: `lockdown` comes from `lockdown.capabilities` (the top-level
  entries were read before, so a real core's lockdown was ignored), and `PortalContext` gains `lockdownKeys`
  (`lockdown.platformConfig.readonly`), `denied` (from `subject.denied`) and `localPolicy`. Additive: contract 1.
- Gates: a capability locked `hidden` says so although the core leaves it out of `capabilities`; a permission
  this core's local policy refuses says so.
- The Pages layout (`scripts/pages-layout.mjs`) refuses a build whose `404.html` is not the static page; a
  test serves the laid-out tree with Pages semantics and checks that an unknown path, also under a version
  directory, answers 404 with the root `404.html`.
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
