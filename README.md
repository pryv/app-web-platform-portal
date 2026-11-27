# Pryv platform portal

A modular web portal for a Pryv.io platform: setup, day-to-day administration, and a space where app
developers manage their applications. Every surface is a **module** that an implementer can add, replace or
hide; the shell does routing, navigation, sign-in, permission and capability gating, error display, i18n and
theming.

Stack: React, TypeScript, Vite, Tailwind, React Router (history routing). License: BSD-3-Clause.

> **Status: shell only.** This version is the shell and two example modules, developed against an in-memory
> mock of the server contract below. The administration routes it calls are not in a released core yet.

- [For operators](#for-operators)
- [Serving](#serving)
- [For implementers: modules](#for-implementers-modules)
- [Server contract](#server-contract)
- [Extension points](#extension-points)
- [Develop](#develop)

## For operators

Administrators are Pryv.io accounts that hold a role on the platform: there is no separate admin password.
An administrator signs in with their account (and its second factor) on its home core; the portal then opens
a short-lived **admin session** (60 minutes, kept in this browser tab only) and calls the cores with it.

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

**Content Security Policy.** The build runs under the policy a core adds on the hosted site:

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self';
connect-src 'self' <platform origins>; object-src 'none'; base-uri 'self'; form-action 'self'
```

No inline script, no inline style, no font or script from another host: `npm run build` fails when a page
breaks one of these rules. Fonts and images must be part of the build.

**What the policy does not cover.** With `proxy:`, the code runs from the publishing host with the
administrator's session. The policy stops it from loading foreign code or sending data to a foreign host by
`fetch`, but a tampered build could still misuse a live session inside the platform. Operators who cannot
accept that residual risk use `static:` with a release tarball whose checksum they verified.

**Tokens.** The admin session token and the account token live in memory and in this tab's `sessionStorage`,
never in `localStorage`, never in a URL. No cookie is used: every call carries a bearer header, and only goes
to the platform's API root, the cores it lists, or the signed-in account's API endpoint.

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
    capabilities: ["x-acme-billing"],   // declared by the operator on the core (portal.customCapabilities)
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
| lockdown `hidden` on a required capability | portal context `lockdown` | absent from navigation |
| lockdown `readonly` on a required capability | portal context `lockdown` | shown with a notice, `readOnly: true` |

The portal refuses to start on a core whose `contract` it does not know (`SUPPORTED_CONTRACTS` in
`src/shell/api/types.ts`).

## Server contract

What the shell calls, contract `1`. `<root>` is the API root (see [Serving](#serving)), `<home>` the account's
home core (`https://<username>.<domain>/` with DNS, else `<root>`), `<core>` a core's `url` as listed.

| Call | Auth | Answer |
|---|---|---|
| `GET <root>service/info` | none | `{ api, ... }`: the `api` template finds an account's endpoint |
| `GET <root>system/setup/status` | none | `{ state: "pending" \| "ready" }` |
| `GET <root>system/portal/settings` | none | `{ contract, spaces: ["admin", "developer"], modules: { disabled: [], order: [] } }` |
| `POST <apiEndpoint>auth/login` | none, body `{ username, password, appId: "pryv-platform-portal" }` | `{ token }`, or `{ mfaToken }` when the account has a second factor |
| `POST <apiEndpoint>mfa/verify` | `Authorization: <mfaToken>`, body `{ code }` | `{ token }` |
| `POST <home>system/admin/session` | `Authorization: <personal token>`, body `{ username }` | `{ token, expires, userId, grants: [{ role, scope }] }`; 404 when the account holds no role |
| `DELETE <home>system/admin/session` | `Authorization: AdminSession <token>` | any 2xx |
| `GET <home>system/admin/cores` | admin session | `{ cores: [{ id, url, hosting, available }] }` |
| `GET <core>system/admin/portal/context` | admin session | `{ contract, coreId, hosting, setup, capabilities: [], lockdown: { <capability>: "readonly" \| "hidden" }, permissions: [] }` |
| module calls `<core>system/<path>` | admin session | as the route defines |

Errors are Pryv errors `{ error: { id, message } }`; `id: "step-up-required"` asks for a fresh second factor.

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
