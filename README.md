# Pryv platform portal

A modular web portal for a Pryv.io platform: setup, day-to-day administration, and a space where app
developers manage their applications. Every surface is a **module** that an implementer can add, replace or
hide; the shell does routing, navigation, sign-in, permission and capability gating, error display, i18n and
theming.

Stack: React, TypeScript, Vite, Tailwind, React Router (history routing). License: BSD-3-Clause.

> **Status: shell only.** This version is the shell and two example modules. It follows the administration
> routes of the core's current development line (see [Server contract](#server-contract)); they are not in a
> released core yet. The in-memory mock (`npm run dev:mock`) answers with the same shapes.

- [For operators](#for-operators)
- [Serving](#serving)
- [Publishing](#publishing)
- [For implementers: modules](#for-implementers-modules)
- [Server contract](#server-contract)
- [Extension points](#extension-points)
- [Develop](#develop)

## For operators

Administrators are Pryv.io accounts that hold a role on the platform: there is no separate admin password.
An administrator signs in with their account (and its second factor) on its home core; the portal then opens
a short-lived **admin session** (`admin.session.ttlMinutes` on the core, 60 by default, kept in this browser
tab only), renews it while the administrator is active, and calls the cores with it.

The portal has two spaces:

| Space | Address | Who |
|---|---|---|
| Administration | the site root (`/`) | accounts holding an administrator role |
| Developers | `developer/` | any account of the platform |

What a platform shows is decided on the **core**, without rebuilding the portal (keys under `portal.*` in the
core's configuration, published read-only at `GET /system/portal/settings`):

- which spaces exist (for example only `admin`),
- which modules are switched off,
- the order of the modules.

A core that does not publish these settings (404) gets both spaces and every module.

What each administrator sees on a core follows the roles they hold there and what that core offers
(`GET /system/admin/portal/context`). Hiding a page is a convenience only: the core refuses every act the
administrator may not do, whatever the portal shows.

The deployment's own `settings.json`, next to the build, holds defaults only (with the default set-up it comes
from the published build, not from your platform):

```json
{
  "platform": { "apiRoot": "https://reg.example.com/" },
  "session": { "idleMinutes": 15 },
  "theme": { "default": "system" },
  "debug": { "showGatedModules": false }
}
```

| Key | Meaning |
|---|---|
| `platform.apiRoot` | Where the platform's API is. Unset: derived from the portal's own address (see [Serving](#serving)). Set it for a portal hosted outside the platform. Never read from a link. |
| `session.idleMinutes` | Sign-out after this many minutes without a click or key press (1 to 60, default 15). |
| `theme.default` | `light`, `dark` or `system` (follows the device). |
| `debug.showGatedModules` | For module developers: show modules whose capability, permission or lockdown gate fails. The server still refuses the calls. |

## Serving

The portal is a static build. A core exposes it under a reserved name with its **hosted sites**
(`hostedSites` in the core's configuration): either a `proxy:` to a published build, or a `static:` folder
holding an unpacked release.

| Topology | Address of the portal | API root the portal uses |
|---|---|---|
| Without DNS (single core) | `<publicUrl>/<site>/`, for example `https://core.example.com/admin/` | `<publicUrl>/`, same origin |
| DNS | `https://<site>.<domain>/`, for example `https://admin.pryv.example.com/` | `https://reg.<domain>/` |
| Outside the platform | anywhere | `platform.apiRoot` in `settings.json` |

**One build serves every address.** Asset URLs in the build are relative, and each route is published as a
folder page (`overview/index.html`, `developer/x-example/index.html`) whose asset URLs carry the `../` prefix
of its depth. Static hosts with GitHub Pages semantics (and the core's `static:` mode) redirect `/overview` to
`/overview/`, so every page finds its assets. At run time the shell reads its own base path from the URL of
its script (the folder above `assets/`), so the same files work at `/`, under `/admin/`, under any other site
name, or in any folder of a static host. There is no separate build per base path.

The consequence for modules: **routes have no path parameters.** Identifiers go in the query string
(`users/details?id=...`), so that every route is a known page. An address that is not a page gets the static
`404.html`, which loads nothing.

The DNS-topology rule assumes the portal's host is exactly `<site>.<dns.domain>` (a `hostedSites` entry). On
any other host, set `platform.apiRoot`.

**Content Security Policy.** The build runs under the policy a core adds on the hosted site
(`portalSiteCsp()` of the core), exactly:

```
default-src 'self'; connect-src 'self' https://*.<dns.domain>; object-src 'none'; base-uri 'self'; form-action 'self'
```

(dnsLess: `connect-src 'self'`.) Scripts, styles, images and fonts fall back to `default-src 'self'`: no
inline script or style, no `data:` URL, nothing from another host. Assets are never inlined
(`build.assetsInlineLimit: 0`), and `npm run build` fails when a page, stylesheet or script needs more than
this policy grants: the check derives its rules from a copy of that string (`scripts/csp.mjs`, which names
its source in the core). Fonts and images must be files of the build.

**What the policy does not cover.** With `proxy:`, the code runs from the publishing host with the
administrator's session. The policy stops it from loading foreign code and from calling hosts outside the
platform, but **`connect-src` to the platform's own hosts does not stop exfiltration**: a tampered build can
still write a stolen token as an event into an account the attacker holds on the same platform
(`https://<attacker>.<dns.domain>/events`, or `/<attacker>/events` in dnsLess), send it in the URL of
another hosted site whose `proxy:` forwards path and query to its own upstream, or navigate the page away
with it (no `connect-src` stops navigation). Operators who cannot accept that residual risk use `static:`
with a release tarball whose checksum they verified (see [Publishing](#publishing)).

**Tokens.** The admin session token and the account token live in memory and in this tab's `sessionStorage`,
never in `localStorage`, never in a URL. No cookie is used: every call carries a bearer header, and only goes
to the platform's API root, the signed-in account's API endpoint, and the cores it lists (or the home core a
core names when it refuses to open an admin session) when they are on the platform's hosts: the API root's
origin, or `https:` under the API root's parent domain (`reg.example.com` -> `*.example.com`). Signing out,
the idle lock and an ended admin session close the admin session and end the personal session
(`auth/logout`), best effort. The last activity time is kept in `sessionStorage` too, so a reload past
`session.idleMinutes` comes back signed out. Closing the tab ends nothing server side: the admin session
lives until its expiry (it cannot be renewed without the personal token), the personal session until the
platform's session length, and some browsers restore a closed tab's `sessionStorage`. Sign out before
closing.

## Publishing

Cores proxy the published build, so whoever can change it runs code with administrator sessions on every
platform that points at it. A published version is therefore immutable, and only CI publishes.

**Layout of the Pages branch (`gh-pages`):**

| Path | What | Changes |
|---|---|---|
| `<x.y.z>/` | the build of version `x.y.z` (the core's default `hostedSites` entry pins one) | never: a publish that would change or remove a file there is refused |
| `c<contract>/` | the latest build of each contract in `SUPPORTED_CONTRACTS` | at every publish |
| `404.html` | static, asset-free page for addresses that are no page (what Pages should answer on a miss under this repository's site; to verify once Pages is on: `curl -i https://pryv.github.io/app-web-platform-portal/0.0.0/nope`) | never, once written |

**Workflows (`.github/workflows/`):**

- `ci.yml`, on every pull request and push to `main`: `npm ci`, lint, typecheck, tests, build (with the CSP
  check), `npm audit --omit=dev --audit-level=high`.
- `publish.yml`, run by hand on `main` or by pushing a tag `v<x.y.z>` equal to `package.json`'s version. It
  refuses an existing release, runs the same checks, builds, then:
  - lays the build out with `scripts/publish-pages.mjs` (refuses an existing `<x.y.z>/`),
  - stages the Pages branch and runs `scripts/check-pages-immutable.mjs`: every `<x.y.z>/` file and the root
    `404.html` of the branch's last commit must keep the same git blob (identical bytes),
  - packs `dist/` into `app-web-platform-portal-<x.y.z>.tgz` (reproducible tar, `gzip -n`), with its sha256,
  - attests the tarball's build provenance (`actions/attest-build-provenance`),
  - creates the release `v<x.y.z>` with the tarball, the `.sha256` file and the checksum in the notes,
  - pushes the Pages branch (fast-forward only).

  The job runs in the environment `pages-publish`. Every action is pinned by commit SHA. If the push fails
  after the release was created, delete that release (and its tag if the run created it) before running
  again, or publish the next version.

Operators who serve a `static:` copy verify it with `sha256sum -c app-web-platform-portal-<x.y.z>.tgz.sha256`
and `gh attestation verify app-web-platform-portal-<x.y.z>.tgz --repo pryv/app-web-platform-portal`.

**Repository settings an administrator must enable** (they are not in the files, and this repository does
not change them by itself):

1. **Protected `main`**: pull request with an approving review required, the CI workflow's `check` job required,
   no force-push, no deletion; signed commits recommended.
2. **Tags `v*`**: a tag ruleset restricting creation to maintainers, no update, no deletion; signed tags
   recommended (`git tag -s`).
3. **Environment `pages-publish`**: required reviewer(s), deployment branches and tags limited to `main` and
   `v*`.
4. **Pages branch `gh-pages`**: no force-push, no deletion, pushes only from the publish workflow (a ruleset
   whose bypass list holds GitHub Actions only).
5. **Pages source**: deploy from the branch `gh-pages`, folder `/`.
6. **Actions**: workflow permissions read-only by default (the publish job asks for what it needs), and
   "Allow GitHub Actions to create and approve pull requests" off.

## For implementers: modules

A module is one folder under `src/modules/<id>/` exporting a manifest. The shell gives it routing,
navigation, gating, a context and an API client; a module never handles a credential.

```ts
// src/modules/x-acme-billing/manifest.tsx
import { defineModule } from "../../contract";
import en from "./locales/en.json";
import Billing from "./Billing";

const billing = defineModule({
  id: "x-acme-billing",                 // implementers' modules use the x- prefix
  space: "admin",                       // "admin" or "developer"
  nav: [{ label: "x-acme-billing:nav", path: "billing", order: 50 }],
  routes: [{ path: "billing", element: <Billing /> }],
  requires: {
    capabilities: ["config"],           // all must be offered by the current core
    permissions: ["config:read"],       // all must be granted on the current core
  },
  locales: { en },                      // loaded under the namespace "x-acme-billing"
});
export default billing;
```

Inside the module:

```tsx
import { useTranslation } from "react-i18next";
import { usePortal } from "../../contract";

export default function Billing() {
  const { t } = useTranslation("x-acme-billing");
  const { api, core, readOnly } = usePortal();
  // api.admin("admin/cores")        -> GET <current core>/system/admin/cores
  // api.adminOn(otherCore, "...")   -> the same on another core (fan-out modules)
  // api.account("access-info")      -> GET <signed-in account's API endpoint>access-info
  // readOnly: the operator locked a required capability; disable your forms
  return <h1>{t("title", { core: core?.id })}</h1>;
}
```

### Add, replace or hide a module

| To | Do |
|---|---|
| **Add** a module | Create its folder, add one line to `MODULES` in `src/modules.ts`, add each route path to `pages` in `src/routes.json` (developer routes as `developer/<path>`). A test refuses a list that disagrees with the modules. |
| **Replace** a module | Point its line in `src/modules.ts` at your folder. Keep its `id` if the platforms you serve already switch it off or order it by that id. |
| **Hide** a module on one platform | On the core: list its id in `portal.modules.disabled`. No rebuild. Its pages answer "switched off on this platform". |
| **Remove** a module from your build | Delete its line in `src/modules.ts` and its paths in `src/routes.json`. |
| Contribute a **setup step** | `wizardStep: { order, optional }` with `requires.setup: "pending"` (admin space). |

The registry refuses, at boot and in the tests: an id declared twice, a malformed id or path, a path parameter,
two routes on the same address (or on a shell page: `setup`, `developer`), a nav entry pointing to no route of
its module, and, in the developer space, permission or capability requirements (that space runs on a plain
account session, without an admin portal context).

`src/modules/x-example/` is the smallest working module: copy it to start.

### Gates

| Gate | Where it comes from | Effect |
|---|---|---|
| Space switched off | core portal settings `spaces` | the space's pages say so |
| Module switched off | core portal settings `modules.disabled` | no nav entry, its pages say so |
| `requires.setup` | `GET /system/setup/status` | setup steps only while `pending`, the rest only once `ready` |
| `requires.capabilities` | portal context `capabilities` | absent from navigation, "not available" |
| `requires.permissions` | portal context `permissions` (this core, this administrator) | absent from navigation, "not available" |
| lockdown `hidden` on a required capability | portal context `lockdown` (not sent by current cores) | absent from navigation |
| lockdown `readonly` on a required capability | portal context `lockdown` (not sent by current cores) | shown with a notice, `readOnly: true` |

Capability and permission names are the server's, a fixed list that only grows: `src/shell/serverNames.ts`
copies it, and a test refuses a module of the build that requires a name outside it (such a module would be
gated on every core). A core offers some capabilities only with a configuration (`certs`, `dns`, `mail`,
`audit`, `delegation`).

The portal refuses to start on a core whose portal settings `contract` it does not know (`SUPPORTED_CONTRACTS`
in `src/shell/api/types.ts`).

## Server contract

What the shell calls, contract `1`. `<root>` is the API root (see [Serving](#serving)), `<home>` the account's
home core (`https://<username>.<domain>/` with DNS, else `<root>`), `<core>` a core's `url` as listed.

"Admin session" means the header `Authorization: AdminSession <token>`. Times are Unix milliseconds. Answers
also carry the API's `meta`; the shell maps them in `src/shell/api/wire.ts`.

| Call | Auth | Answer |
|---|---|---|
| `GET <root>service/info` | none | `{ api, ... }`: the `api` template finds an account's endpoint |
| `GET <root>system/setup/status` | none | `{ setup: { state: "pending" \| "ready", codePending, codeExpiresAt, mfaRequired, setupPageUrl, portalUrl } }` (the two URLs are not read: the shell links `<root>system/setup/`) |
| `GET <root>system/portal/settings` | none | `{ contract, spaces: ["admin", "developer"], modules: { disabled: [], order: [] } }`; 404 on a core without it (both spaces, every module) |
| `POST <apiEndpoint>auth/login` | none, body `{ username, password, appId: "pryv-platform-portal" }` | `{ token }`, or `{ mfaToken }` when the account has a second factor |
| `POST <apiEndpoint>mfa/verify` | `Authorization: <mfaToken>`, body `{ code }` | `{ token }` |
| `POST <apiEndpoint>auth/logout` | `Authorization: <personal token>` | any 2xx; sent on every sign-out, errors ignored |
| `POST <home>system/admin/session` | `Authorization: <personal token>`, body `{ username }` | 201 `{ adminSession: { token, expiresAt, userId, homeCore, mfaAt, stepUpFresh, permissions: [] } }`. 404 `unknown-resource` when the account holds no role; 403 `forbidden` with data `{ mfaRequired: true }` when administrators need a second factor the sign-in did not prove; 400 `invalid-operation` while setup is pending, or with data `{ homeCoreUrl }` from a core that is not the account's home core (the shell retries there once, same scheme, platform hosts only) |
| `GET <home>system/admin/session` | admin session | `{ adminSession: { userId, homeCore, mfaAt, createdAt, expiresAt, stepUpFresh, permissions, grants: [{ role, scope, ... }] } }` (the shell reads it only to tell "no `cores:read`" from "session ended") |
| `POST <home>system/admin/session/renew` | admin session, body `{ personalToken }` | `{ adminSession: { expiresAt, mfaAt } }`; the shell renews when less than 5 minutes are left and the administrator is active |
| `POST <home>system/admin/session/step-up` | admin session, body `{ personalToken }` | the same, with a fresh `mfaAt`; 403 `forbidden` with data `{ stepUp: true }` when the sign-in behind the token is not recent enough |
| `DELETE <home>system/admin/session` | admin session | 204 |
| `GET <home>system/admin/cores` | admin session with `cores:read` | `{ cores: [{ id, url, hosting, available, userCount }] }`; a core whose `url` is not on the platform's hosts is left out. Without `cores:read` (404) the shell works on the home core only |
| `GET <core>system/admin/portal/context` | admin session | `{ portalContext: { core: { id, url }, setup: { state }, subject: { kind, userId, permissions: [] }, capabilities: [], portal: { url, setupPageUrl }, adminSession: { ttlMinutes, stepUpMinutes, mfaRequired } } }`, mapped to the modules' `PortalContext` (`permissions` from `subject`, `hosting` from the core list, `lockdown` empty unless the answer holds one) |
| module calls `<core>system/<path>` | admin session | as the route defines |

Errors are Pryv errors `{ error: { id, message, data? } }`. Every refusal of the admin gate (unknown route,
missing permission, unknown or ended session, origin not allowed) is a 404 `unknown-resource`. A permission
that needs a recent second factor (`roles:grant`, `claimCodes:mint`, `users:delete`) is refused with 403
`forbidden` and data `{ stepUp: true }` (`ApiError.stepUpRequired`) until a step-up.

## Extension points

A fork adapts the portal by replacing a few files; each keeps a stable interface.

| File | What to replace it with | Keep stable |
|---|---|---|
| `src/modules.ts` + `src/routes.json` | your module list | `MODULES`, `pages` |
| `src/brand.tsx`, `src/brand.css` | product name, portal name, logo, fonts (bundled, never from another host) | `brand`, `Logo` |
| `src/index.css` `:root` tokens | your colours | the `--color-*` names |
| `src/shell/api/` | your own client (for example through your wrapper library) | the `PortalApi` interface |
| `public/settings.json` | your deployment's defaults | the keys above |
| `src/contract/` | nothing: it is the interface modules depend on | everything |

## Develop

```bash
npm install
npm run dev:mock    # dev server against the in-memory mock (accounts: owner, support, developer; any password; code 000000)
npm run dev         # dev server against a real platform (set platform.apiRoot in public/settings.json)
npm test            # unit and component tests
npm run lint        # oxlint
npm run typecheck   # tsc
npm run build       # production build in dist/, with per-route pages and the CSP check
```

Serve the dev server behind [backloop.dev](https://backloop.dev) when it talks to a real platform over HTTPS.

## License

[BSD-3-Clause](LICENSE)
