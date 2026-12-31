# Pryv platform portal

A modular web portal for a Pryv.io platform: setup, day-to-day administration, and a space where app
developers manage their applications. Every surface is a **module** that an implementer can add, replace or
hide; the shell does routing, navigation, sign-in, permission and capability gating, error display, i18n and
theming.

Stack: React, TypeScript, Vite, Tailwind, React Router (history routing). License: BSD-3-Clause.

> **Status: administration and developer spaces written.** The shell and the administration modules are
> written: setup steps and the after-setup checklist, overview, administrators (roles and administrator codes),
> accounts, platform trail, erasure ledger, effective configuration, platform configuration, mail templates,
> certificates, external-id namespaces, what stays on the command line, the OAuth review (clients, review queue,
> developers' submissions with their diff, publishers), invitation tokens, observability and DNS records. The
> developer space is written too: my apps, publisher, app team, review thread. Its modules work when the core's
> portal settings say app registration is `delegated`; otherwise they stay in the navigation and each page says
> "not available on this platform" without calling anything. They act on the signed-in account, or on an account
> it is an active delegate of (a group account, picked in the header: see "Acting for a publisher account"
> below): **a group account's delegates can act for it from the portal; its team members cannot yet** (the core
> refuses a membership access the developer API, so they draft with the events API on the group's account). The
> audiences an application may list are offered as choices when the
> core answers them (`oauthPublisher.get` `audiences`); a core that does not answer them gets a free-text field,
> and the developer asks the platform's operator for the list. It follows the administration routes of the
> core's current development line (see [Server contract](#server-contract)); some are not in a released core
> yet. The in-memory mock (`npm run dev:mock`) answers with the same shapes.
>
> The OTLP headers of observability (the telemetry backend's credential) are set by the owner in a dialog,
> whole and never prefilled, bound by the core to the stored endpoint (a core whose endpoint is another one
> does not send them), and shown by count and fingerprint only; a core of an earlier release takes them from
> its shell (`bin/observability.js set-header`). A stored endpoint change that would carry stored headers to a
> new backend removes them in the same act, after a confirmation. The third-party sign-in of a core (its
> settings and its providers, one at a time, the client secret written only) is in the per-core tab of the
> platform configuration. The OpenID Connect signing keys are rotated in their section of the platform
> configuration (generate, promote, retire, each when its wait is over; force behind a confirmation): a key is
> generated on a core and never typed nor shown; adopting the keys of a core's files stays a shell act
> (`bin/platform-config.js signing-keys adopt`). The OAuth extension's options are a secret written whole in a
> JSON editor.
>
> What the operations pages leave to a core's shell: for DNS records, the ACME challenge records (`_acme-challenge`, written by the
> certificate renewal: listed without an act) and new records under a name the platform answers itself (a
> core, a service, a hosted site, a static entry, the OAuth issuer), both changed with `bin/dns-records.js` or
> the admin key. An invitation token seeded from `invitationTokens` on a core without a key to list it is shown
> without an id and cannot be deleted from the portal.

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

Pages of the shell itself:

| Page | What |
|---|---|
| `setup` | While setup is pending: the setup code (from the core's boot log) opens a setup session, then the setup steps; the core's built-in setup page stays linked |
| `after-setup` | Once ready: what a new owner reviews next, starting with what an install that wrote only the files' floor leaves to the portal: sign-in pages (setup check `sign-in-pages`), "Take over from the files" (lines of the files the platform store does not hold yet, from the files report), identity, mail delivery, this core's own settings, certificates and portal (their setup checks). Each entry opens a module and, when the core answers, shows Done, To do, To review or Optional (an entry whose check or report the core does not answer has no state: on 2.0.0-rc.114 and earlier, Sign-in pages; Portal then shows To review, as those releases answer `info` for it); an entry whose module is switched off or not available on this core is greyed with the reason. Opening or skipping an entry ticks it, kept in this browser's `localStorage` per platform (the only thing the portal keeps there: no credential); nothing waits on the list |
| `claim` | Enter an administrator code an owner gave you: the signed-in account gets the code's role |
| `my-roles` | Your grants, what they give on the current core and what they do not (and why), the core's local policy, your second-factor state |

**Step-up.** Some acts need a confirmed sign-in, a recent password and second-factor code when the account has one (`roles:grant`, `claimCodes:mint`, `users:delete` on current
cores). When a core refuses one (403 with data `{ stepUp: true }`), the portal first tries the step-up with the
current sign-in; when that sign-in is too old it asks for the password (and the second-factor code), signs in
again, confirms the step-up on the home core and repeats the refused call once. Cancelling gives the refusal
back to the page. A write that carries a secret asks for the step-up first and is never repeated, so the value is
sent once.

The deployment's own `settings.json`, next to the build, holds defaults only (with the default set-up it comes
from the published build, not from your platform):

```json
{
  "platform": { "apiRoot": "https://core-1.example.com/" },
  "session": { "idleMinutes": 15 },
  "theme": { "default": "system" },
  "help": { "recoveryUrl": "https://pryv.github.io/customer-resources/admin-recovery/" },
  "debug": { "showGatedModules": false }
}
```

| Key | Meaning |
|---|---|
| `platform.apiRoot` | Where the platform's API is. Unset: derived from the portal's own address, and on a DNS-topology platform the portal finds a core for `/system/*` itself (see [Serving](#serving)). Set it for a portal hosted outside the platform, or to pin one core. On a DNS-topology platform it is a core's URL (`https://<core id>.<domain>/`, the core's `publicUrl`), never `https://reg.<domain>/`: a core answers `/system/*` on its own host only (on `reg.` the path is read as `/reg/system/...` and answers 404, so the portal says "The platform cannot be reached"). Never read from a link. |
| `session.idleMinutes` | Sign-out after this many minutes without a click or key press (1 to 60, default 15). |
| `theme.default` | `light`, `dark` or `system` (follows the device). |
| `help.recoveryUrl` | The guide of the shell commands that recover administration, linked (in a new tab) from the states only a core's shell settles: a refused setup or administrator code, an account without a role, a refused admin sign-in. Default: Pryv's guide, `https://pryv.github.io/customer-resources/admin-recovery/`. An `https` address of your own runbook replaces it; `null` hides the link (the command stays shown); any other value keeps the default. |
| `debug.showGatedModules` | For module developers: show modules whose capability, permission or lockdown gate fails. The server still refuses the calls. |

## Serving

The portal is a static build. A core exposes it under a reserved name with its **hosted sites**
(`hostedSites` in the core's configuration): either a `proxy:` to a published build, or a `static:` folder
holding an unpacked release.

| Topology | Address of the portal | API root the portal uses |
|---|---|---|
| Without DNS (single core) | `<publicUrl>/<site>/`, for example `https://core.example.com/admin/` | `<publicUrl>/`, same origin |
| DNS | `https://<site>.<domain>/`, for example `https://admin.pryv.example.com/` | `https://reg.<domain>/`, and a core found at boot for `/system/*` (below) |
| Outside the platform | anywhere | `platform.apiRoot` in `settings.json` |

**Serve the portal on its own origin when the core hosts other sites.** Without DNS, every hosted site of a
core lives under a path of the same origin (`<publicUrl>/admin/`, `<publicUrl>/docs/`, ...). The browser
draws no line between paths: a page of another site on that origin, opened in the same tab, can read what the
portal keeps for the tab (the administrator's sessions live in this tab's `sessionStorage`), and a page of
that origin that opens a portal page in a window reaches into it as into its own (same-origin access). On a
core that hosts sites other than the portal, give the portal a host name of its own: a platform with DNS
(`https://admin.<domain>/`), or a reverse proxy on its own name in front of the core, with `platform.apiRoot`
set in `settings.json`. The overview says so when it finds the portal served under a path of a core's origin
and that core's `hostedSites` (read with `config:read`) lists other sites; an administrator without
`config:read` gets no such warning.

**One build serves every address.** Asset URLs in the build are relative, and each route is published as a
folder page (`overview/index.html`, `developer/x-example/index.html`) whose asset URLs carry the `../` prefix
of its depth. Static hosts with GitHub Pages semantics (and the core's `static:` mode) redirect `/overview` to
`/overview/`, so every page finds its assets. At run time the shell reads its own base path from the URL of
its script (the folder above `assets/`), so the same files work at `/`, under `/admin/`, under any other site
name, or in any folder of a static host. There is no separate build per base path.

The consequence for modules: **routes have no path parameters**, so that every route is a known page. An
address that is not a page gets the static `404.html`, which loads nothing. What a page is about (an account,
a client, a core) goes in the **URL fragment**, never in the query string: `selectionPath("/users/account",
{ core, username })` gives `users/account#core=...&username=...`, and the page reads it with `useSelection()`
(both from `src/contract`). A browser never sends a fragment, so the name of a person or a record id stays
out of the request for the page, out of the access logs of a proxy, a static host or a core (with `proxy:`
the query string of a page request reaches the publishing host), and out of the `Referer`. A reload or a
pasted link keeps the selection; it stays in the browser's own history. Filters and page numbers may use
the query string.

The DNS-topology rule assumes the portal's host is exactly `<site>.<dns.domain>` (a `hostedSites` entry). On
any other host, set `platform.apiRoot` to a core's URL. The derived `https://reg.<domain>/` serves the service
info and the registration, but a core does not answer `/system/*` there (see `platform.apiRoot` above). So,
without `platform.apiRoot`, the portal finds a core at boot and sends every `/system/*` call to it:

1. its own origin (`https:`), when a core answers `GET /system/setup/status` there (a proxy in front of the
   portal that routes `/system/` to a core; a hosted site answers that path with its own 404 and is not taken
   for a core);
2. else the first core of the platform's hostings (`GET https://reg.<domain>/hostings`, public, each hosting's
   `availableCore`) that answers `GET /system/setup/status`: an `https:` host of the platform only, never a
   `reg.`, `access.` or `mfa.` host;
3. else none: the portal says "The platform cannot be reached" and names `platform.apiRoot`.

An explicit `platform.apiRoot` always wins and turns the search off (a portal outside the platform, or one core
pinned).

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
to the platform's API root, the core found for `/system/*` (above), the signed-in account's API endpoint (or that of an account it acts for as a
delegate, see below), and the cores it lists (or the home core a
core names when it refuses to open an admin session) when they are on the platform's hosts: the API root's
origin, or `https:` under the API root's parent domain (`reg.example.com` -> `*.example.com`). Signing out,
the idle lock and an ended admin session close the admin session and end the personal session
(`auth/logout`), best effort. The last activity time is kept in `sessionStorage` too, so a reload past
`session.idleMinutes` comes back signed out. Closing the tab ends nothing server side: the admin session
lives until its expiry (it cannot be renewed without the personal token), the personal session until the
platform's session length, and some browsers restore a closed tab's `sessionStorage`. Sign out before
closing.

**Acting for a publisher account.** In the developer space, an account that is an active delegate of other
accounts (made a delegate in the account settings of the other account, for example a group account) picks the
publisher in the header. The portal then asks the account's core for a **delegate token** on the account picked
(`delegations.getToken`, with the personal token), and the developer pages work on that account; a banner on
every developer page names it. What is held where:

| What | Where |
|---|---|
| The delegate token | memory only (never `sessionStorage`, `localStorage`, a URL, a log line or an error); obtained again after a reload |
| The choice (signed-in username, account acted for) | this tab's `sessionStorage` (`platform-portal.publisher`), no credential; restored only for the same signed-in account; removed at sign-out |

The delegate token is **owner-equivalent** on the account acted for (the delegation model has no narrower token),
and it is the same token every client of that delegate holds (the account app's "act as" included). So the
portal never logs it out: signing out, the idle lock and an ended session drop it from memory and log out the
personal token only. It is sent only to a host of the platform (the endpoint the core answers is checked, its
user-info part dropped), and checked with `access-info` before any other use (a personal access whose `delegation`
names the account picked and the signed-in account as its delegate, and whose marker `clientData.delegation` is a
`delegate-pat` of the relationship listed; anything missing fails). While acting, a developer module's call is
sent only for the paths the developer pages use, each with its methods: the developer API (`oauth-apps...`,
`oauth-publisher`, `oauth-publisher/request`), `access-info`, `delegations/delegates` (read), and **the account's
whole events, streams and accesses API** (`events`, `streams`, `accesses` read: any stream of the account by query,
not only the developer space's). A path holding whitespace or a control character, a body that is not JSON (a core
reads a urlencoded body as another method), and any other path are refused before a request. No module sees the
token: the shell drops it from the `access-info` answer (the core answers it there; it does not show a delegate the
other accesses' tokens in `accesses`). The admin space and the setup steps always use the signed-in account. A
token the core no longer knows (another client of the delegate logged it out) is obtained again once, for the same
signed-in account and the same account only. When the relationship ends (the account's owner detaches the
delegate), the next call fails, the token route answers 404 or 410, and the portal goes back to the signed-in
account with a notice; any other failure (the `access-info` check included) is told without ending anything.
Picking another publisher replaces the developer page at once: what was typed and not saved is lost. Every act is
recorded on the account acted for in the delegate's name (its trail, and `delegate:<relationship id>` in the
platform's client and publisher rows). A group account's team members (membership accesses) cannot act from the
portal: the core refuses them the developer API.

## Publishing

Cores proxy the published build, so whoever can change it runs code with administrator sessions on every
platform that points at it. A published version is therefore immutable, and only CI publishes.

**Layout of the Pages branch (`gh-pages`):**

| Path | What | Changes |
|---|---|---|
| `<x.y.z>/` | the build of version `x.y.z` (the core's default `hostedSites` entry pins one) | never: a publish that would change or remove a file there is refused |
| `c<contract>/` | the latest build of each contract in `SUPPORTED_CONTRACTS` | at every publish |
| `404.html` | the same static, asset-free page as each build's: Pages answers every miss under this repository's site with the root one, so through a core's `proxy:` an unknown path (even under `<x.y.z>/`) shows this page, never a page of another repository (to verify once Pages is on: `curl -i https://pryv.github.io/app-web-platform-portal/0.0.0/nope`) | never, once written |

**Workflows (`.github/workflows/`):**

- `ci.yml`, on every pull request and push to `main`: `npm ci`, lint, typecheck, tests, build (with the CSP
  check), `npm audit --omit=dev --audit-level=high`.
- `publish.yml`, run by hand on `main` or by pushing a tag `v<x.y.z>` equal to `package.json`'s version. It
  refuses an existing release, runs the same checks, builds, then:
  - lays the build out with `scripts/publish-pages.mjs` (`scripts/pages-layout.mjs`: refuses an existing
    `<x.y.z>/` and a build whose `404.html` is not the static page; a test serves the laid-out tree with Pages
    semantics, `scripts/pages-stub.mjs`, and checks the answer to unknown paths),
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
| Add an **after-setup** entry | `afterSetup: [{ label, hint, path, order, status? }]` (admin space, `path` one of the module's routes, a query string allowed). `status(read)` says whether the entry is done (`done`, `todo`, `review`, `optional`, with an optional line), from GET calls on the current core (`read.get(path)`, each path read once per showing of the list; `setupCheckStatus(read, ids)` maps setup checks). Null or a rejection lists the entry without a state (a core that does not answer that check or route). |
| Mock its routes | `src/modules/<id>/mock.ts`, default export `defineMock({ admin, account, setup, seed })` from `src/contract/mock.ts`. Found by the mock API on its own; never in a regular build. |

The registry refuses, at boot and in the tests: an id declared twice, a malformed id or path, a path parameter,
two routes on the same address (or on a shell page: `setup`, `developer`, `claim`, `my-roles`,
`after-setup`), a nav or after-setup entry pointing to no route of its module, permission or capability
requirements in the developer space (that space runs on a plain account session, without an admin portal
context) and on setup steps, and `signIn` on a route that is not a setup step.

A module agent working on one module edits its own folder only: `src/modules.ts`, `src/routes.json`, the shell,
the contract and the shell catalogs are shared, so a module that needs another route or a shell change asks
for it rather than editing them.

`src/modules/x-example/` is the smallest working module: copy it to start.

### What the contract gives a module

Everything a module imports comes from `src/contract/` (`import { ... } from "../../contract"`):

| Export | What |
|---|---|
| `usePortal()` | `space`, `username` (the signed-in account), `core`, `cores` (`CoreRef`: `id`, `url`, `hosting`, `available`, `joined?`, `release?`, as the core list gives them), `context` (see below), `readOnly`, `setup` (setup steps), `developer` (the platform's app-registration policy, or null), `publisher` (developer space: `{ username, acting, canSwitch }`, the account `api.account()` goes to; `acting` is `{ delegateUsername, relId }` while the signed-in account acts for it as its delegate, else null), `accountAppUrl` (the platform's account app from the service info `account`, an https URL, or null/absent when the platform names none), `servedUnder` (the site name when the portal is served under a path of a core's own origin, see [Serving](#serving); null on an origin of its own), `api` |
| `accountAppPage(accountAppUrl, page, username)` | a page of the account app: `""` its account pages, `"security"` the second-factor page; `username` pre-fills its sign-in |
| `api.admin(path, init, options?)`, `api.adminOn(core, path, init, options?)` | admin calls on `<core>/system/<path>`; step-up handled by the shell (the refused call repeated once). `options.once`: never repeated, the refusal is thrown (a body that must go out once, such as a secret) |
| `api.stepUp()` | admin space: asks the administrator to confirm their sign-in before an act (silent when the sign-in is recent enough, else the shell's prompt; rejects with id `step-up-cancelled`), so a call marked `once` is not refused for it |
| `api.holdSession()` | admin space: a long operation the administrator started and watches (a rolling restart of the cores) counts as activity for the idle lock while it runs; call the function it returns when the run ends, whatever the outcome. Not for a page that only waits (a countdown): the idle lock still applies there. A hold counts for at most 15 minutes from its start, never while the step-up prompt waits for the administrator, and every hold ends at sign-out. One minute before the idle lock, the shell warns with a "Stay signed in" dialog |
| `api.account(path, init)` | call on an account's API endpoint: the signed-in account, except in the developer space, where it is the publisher account (`usePortal().publisher`). While acting, only the paths the developer pages use are sent, with a JSON body only; any other is refused before a request (`ApiError` id `acting-path-refused` or `acting-body-refused`), and a page left after a switch of publisher is refused too (`publisher-changed`). An `access-info` answer comes without its `token` |
| `api.setup(path, init)`, `api.setupFirstAdmin()` | setup steps: calls with the setup session; the first administrator is the signed-in account |
| `ApiError`, `isUnreachable(err)` | `status`, `id`, `data`, `stepUpRequired`, `mfaRequired`, `notHere` (404: the admin gate refuses this administrator on that core), `unreachable` (no answer at all: say "could not reach", not "refused", and offer to try again); status 0 with id `redirected` when the server answered a redirect (never followed unless the call sets `redirect` itself) |
| `selectionPath(path, selection)`, `useSelection()` | what a page is about, in the URL fragment of the portal's own page (never its query string): see [Serving](#serving) |
| `Button`, `FormField`, `TextInput`, `Select`, `TextArea`, `Checkbox`, `Badge`, `Notice`, `Table`, `TableScroll`, `Modal`, `ConfirmDialog`, `useConfirm()`, `CoreSection`, `ModulePlaceholder` | the UI kit: theme tokens, no inline style. Confirm with `ConfirmDialog` or `useConfirm()`, never `window.confirm`, `alert` or `prompt` (a test refuses them); see the confirmation rule below. `Button` variants: `primary` (the act of the page), `secondary` (other acts, Cancel), `danger-outline` (a destructive act that opens a confirmation), `danger` (the confirming button inside it), `danger-link` (a forced act under the normal one). Dialog footers: Cancel left, the act right, disabled until the value changed. `Notice` tones `info`, `success`, `warning`, `danger`. `Table` stacks its rows below `md` (`stack={false}` keeps the sideways scroll). A hand-written `<table>` sits directly in `TableScroll` (it scrolls sideways on a narrow window, never the page, with a shadow on the edge that hides more; a test checks the portal's own sources) |
| `formatTime(ms)`, `formatTimeS(s)`, `Time` | the one way to show a time: `2026-11-28 10:00 UTC`, the viewer's local time as the tooltip of `Time` |
| `useFanOut(load, deps)`, `FanOut` | fan-out modules: one call per listed core, one `CoreSection` per core; a core that answers 404 says why with `useWhyNotHere`, a core that does not answer says "could not reach"; `FanOut onRetry={reload}` offers "Try again" |
| `whyNotHere(core, needs)`, `useWhyNotHere()`, `compareRelease`, `coresBehind`, `newestRelease`, `releaseOf` | why a core answered 404: `release` (it runs an earlier release than the newest of `needs.cores`, or than `needs.since` when the page knows the first release that has it: named), `roles` (only with `needs.since`: it runs a release that has it, so the roles do not reach it), `newest` (it runs the newest listed release, which may not have it yet, since the portal can be ahead of every core: both causes are said, the release named), `unknown` (the core list does not say its release: both causes are said). `useWhyNotHere()` gives it as a clause of the shell's catalog, from `usePortal().cores`; use it wherever a page says a core did not answer |
| `serverNames` | the server's roles (and what each gives), permissions, capabilities, step-up permissions, platform-only writes |

`context` (`PortalContext`) on the current core: `capabilities`, `lockdown` (capability to `readonly` or
`hidden`), `lockdownKeys` (platform configuration keys that cannot be changed through this core),
`refusedPermissions` (optional: permissions whose own acts this core refuses whatever the roles, for example
`dns:zone`; the DNS page then shows the bare domain and the files' entries read-only), `permissions`, `denied` (permissions of the caller's roles not held here, with `scope` or `local-policy`),
`localPolicy` (or null).

**Confirmations: three weights.** A destructive act asks in proportion to what it costs:

- **typed** (`typeToConfirm`, `tone: "danger"`): it destroys something that cannot be made again, or locks
  people out (erase an account, remove the last signing key, revoke an owner's or one's own grant, a forced
  act on the signing keys or during a key root change, an NS set that delegates the zone away: the domain is
  typed);
- **danger** (`tone: "danger"`): it removes something that can be made again (a secret, a template, a token),
  or passes a guard knowingly where the harm is bounded (a CAA set without the certificates' issuer, OTLP
  headers written during a key root change);
- **primary**: the platform configuration's "History of changes" can revert it, or (a row of one core) that
  core's own history ("History of core-b" at the top of its column in the "Per core" tab) can; a sensitive value,
  whose history keeps a fingerprint only, is set back by hand.

Every danger or typed confirmation ends with one line that says how to undo it ("Undo: ...") or "This cannot
be undone." So does every confirmation of a row of one core, which says where to revert it. The button that opens it is `danger-outline`, never the most prominent control of the page.

**Navigation entries** take an optional `group` (a heading the entry is listed under, entries of a group
together by `order`) and `hint` (one line under the entry on the space's home page).

**Setup steps** (`requires.setup: "pending"`) run before any administrator exists: no portal context, no
permission or capability requirement (the registry refuses one). The shell's `setup` page takes the setup code
and holds the setup session; a step's route that needs a signed-in account (the first administrator) says
`signIn: true`, the others run with the setup session alone. After `setup/finish`, `setup.refresh()` switches
the portal to the ready platform.

### Gates

| Gate | Where it comes from | Effect |
|---|---|---|
| Space switched off | core portal settings `spaces` | the space's pages say so |
| Module switched off | core portal settings `modules.disabled` | no nav entry, its pages say so |
| `requires.setup` | `GET /system/setup/status` | setup steps only while `pending`, the rest only once `ready` |
| `requires.capabilities` | portal context `capabilities` | absent from navigation, "not available" |
| `requires.permissions` | portal context `permissions` (this core, this administrator) | absent from navigation, "not available" (says so when this core's local policy is the reason) |
| lockdown `hidden` on a required capability | portal context `lockdown` | absent from navigation |
| lockdown `readonly` on a required capability | portal context `lockdown` | shown with a notice, `readOnly: true` |

Capability and permission names are the server's, a fixed list that only grows. `src/shell/server-snapshot.json`
holds a snapshot of the core's administration contract (the `/system` route table with each route's
permission and accepted credentials, the permission, capability and role names, the step-up and
platform-only permissions, and the methods that ask for a recent second factor themselves), written by
`node scripts/server-snapshot.mjs <open-pryv.io checkout> [--ref <commit>]` from the core's sources (`--check`
compares without writing). The script reads each source without its comments and fails, rather than writing a
snapshot, when a name does not have its kind's shape, when a permission used is not listed, or when a method file
refuses with `{ stepUp: true }` but none of its methods is found asking for it. The tests refuse a module that requires a name outside it (it would be gated on
every core), a call of the shell that is not a route of the core, a mock admin route whose method, path or
permission differs from the core's table (mock routes the core does not serve yet say `planned: true`, and a
permission they need that the snapshot lacks is listed as planned in the test), and a mock route whose step-up
differs from its method's. A core offers some capabilities only with a configuration (`certs`, `dns`,
`mail`, `audit`, `delegation`, `managedStorage`).

The portal refuses to start on a core whose portal settings `contract` it does not know (`SUPPORTED_CONTRACTS`
in `src/shell/api/types.ts`).

## Server contract

What the shell calls, contract `1`. `<root>` is the API root (see [Serving](#serving)), `<home>` the account's
home core (`https://<username>.<domain>/` with DNS, else `<root>`), `<core>` a core's `url` as listed.

"Admin session" means the header `Authorization: AdminSession <token>`. Times are Unix milliseconds. Answers
also carry the API's `meta`; the shell maps them in `src/shell/api/wire.ts`.

| Call | Auth | Answer |
|---|---|---|
| `GET <root>service/info`, on a 404 `GET <root>reg/service/info` | none | `{ api, ... }`: the `api` template finds an account's endpoint (a core without DNS serves it at `reg/service/info` only) |
| `GET <root>system/setup/status` | none | `{ setup: { state: "pending" \| "ready", codePending, codeExpiresAt, mfaRequired, setupPageUrl, portalUrl } }` (the two URLs are not read: the shell links `<root>system/setup/`) |
| `GET <root>system/portal/settings` | none | `{ contract, spaces: ["admin", "developer"], modules: { disabled: [], order: [] }, developer?: { registration: "curated" \| "delegated", whoMayRegister } }`; 404 on a core without it (both spaces, every module). Without `developer`, app registration counts as `curated` |
| `GET <root>reg/<email>/username` | none, the email only (percent-encoded), redirects followed | a sign-in typed with an email: `{ username }` (or the older `{ uid }`), then the sign-in goes to that username's endpoint; a hashed multi-core platform answers 307 to the account's home core. 404 `unknown-email`: "No account with this email"; any other 404 (a core without the route): sign in with the username; 429 past the platform's lookup budget, told as is. A value that is neither a username (`^[a-z0-9][a-z0-9-]{3,58}[a-z0-9]$`, lowercased) nor an email is refused before any request |
| `POST <apiEndpoint>auth/login` | none, body `{ username, password, appId: "pryv-platform-portal" }` | `{ token }`, or `{ mfaToken }` when the account has a second factor |
| `POST <apiEndpoint>mfa/verify` | `Authorization: <mfaToken>`, body `{ code }` | `{ token }` |
| `POST <apiEndpoint>auth/logout` | `Authorization: <personal token>` | any 2xx; sent on every sign-out, errors ignored |
| `POST <home>system/admin/session` | `Authorization: <personal token>`, body `{ username }` | 201 `{ adminSession: { token, expiresAt, userId, homeCore, mfaAt, stepUpFresh, permissions: [] } }`. 404 `unknown-resource` when the account holds no role; 403 `forbidden` with data `{ mfaRequired: true }` when administrators need a second factor the sign-in did not prove; 400 `invalid-operation` while setup is pending, or with data `{ homeCoreUrl }` from a core that is not the account's home core (the shell retries there once, same scheme, platform hosts only) |
| `GET <core>system/admin/session` | admin session | `{ adminSession: { userId, homeCore, mfaAt, createdAt, expiresAt, stepUpFresh, permissions, denied: [{ permission, reason }], grants: [{ role, scope, grantedAt, grantedBy, via, expiresAt?, scopeState }], localPolicy? } }`, on that core: the "my roles" page; on the home core also to tell "no `cores:read`" from "session ended"; the configuration's "Per core" tab reads `permissions` on each core (what may be changed there; without an answer the core decides) |
| `POST <home>system/admin/roles/claim` | `Authorization: <personal token>`, body `{ username, code }` | `{ role: { userId, grants, updatedAt } }`; 404 for an unknown, expired or used code, 429 past the attempt limit, 403 `{ mfaRequired: true }`; same home-core retry as the session |
| `POST <root>system/setup/session` | none, body `{ code }` (the setup code) | 201 `{ setupSession: { token, expiresAt } }`; 404 for an unknown code, 429 past the attempt limit |
| `<root>system/setup/<path>` (`checks`, `finish`) | `Authorization: SetupSession <token>` | as the route defines |
| `POST <root>system/setup/first-admin` | setup session, body `{ username, personalToken }` | `{ role: { userId, grants, updatedAt } }`: the signed-in account becomes the first owner |
| `POST <root>users` | setup session, body `{ appId: "pryv-platform-portal", username, password, email, language: "en" }` | 201 `{ username, apiEndpoint }`: the first administrator's account created while registration is closed until the setup is finished (the setup session lets it through); the answer's `apiEndpoint` holds a token and is never read: the account then signs in. 409 for a taken name, 400 / 403 for a platform asking for more (extra fields, an invitation token, a proved email). On a platform whose registration is open during setup, or once setup is no longer pending, the core ignores the setup session and the same call is a plain public registration (no privilege comes from the portal) |
| `POST <home>system/admin/session/renew` | admin session, body `{ personalToken }` | `{ adminSession: { expiresAt, mfaAt } }`; the shell renews when less than 5 minutes are left and the administrator is active |
| `POST <home>system/admin/session/step-up` | admin session, body `{ personalToken }` | the same, with a fresh `mfaAt`; 403 `forbidden` with data `{ stepUp: true }` when the sign-in behind the token is not recent enough |
| `DELETE <home>system/admin/session` | admin session | 204 |
| `GET <home>system/admin/cores` | admin session with `cores:read` | `{ cores: [{ id, url, hosting, available, userCount, release?, secretFingerprints? }] }`; a core whose `url` is not on the platform's hosts is left out. Without `cores:read` (404) the shell works on the home core only. `release` is mapped to `CoreRef.release` (the shell's notice when the cores run different releases, the core select, `whyNotHere`); `secretFingerprints` (`{ <secret key>: <8 hex> }`, to `config:security` only) is read by the overview page alone; both may be absent; so are `closed` (an administrator closed the core to new accounts) with `closedAt` / `closedBy`, `closedInFiles`, `joined` (mapped to `CoreRef.joined`: only a core that has not joined is skipped by the multi-core reads and checks, never one closed to new accounts), `place` (`{ region, zone }` in the hostings hierarchy, or null) and `hierarchy` (whether there is one), absent from a core of an earlier release: the page then shows `available` only, without a switch. `secretsKey` (the core's files set `core.secretsKey`: it can seal its own secrets) and `secretsKeySharedWith` (the other cores holding the same key, to `config:security` only, `[]` for others) are shown by the overview, "not said" when absent |
| `PUT <core>system/admin/cores/<coreId>/availability` `{ available }` | admin session with `cores:write` (the gate) and `cores:availability` (the method; both at platform scope) | closes a core to new accounts or reopens it, from any core; a recent second factor (403 `{ stepUp: true }`, the shell's step-up). `{ core: { id, available, closed, closedAt?, closedBy?, closedInFiles, joined }, warnings? }`, the warnings shown after the act. 403 `{ permission: "cores:availability" }` without it; 409 `core-closed-in-files` (its files say `core.available: false`) and `core-not-joined` when opening, before the second factor is asked: the page offers no switch in those states. Refused by the lockdown of `cores` or of the permission `cores:availability` (`admin.lockdown.permissions.refused`, the `gitops` profile): the page shows no switch |
| `GET <core>system/admin/core-config/<coreId>` | admin session with `config:read` | the rows of one core, asked of that core at its own address (the configuration's "Per core" tab reads every core, the overview reads one core before changing its hosting): `{ coreId, rev, entries: [{ key, family: "core" \| "platform", effective, source: "core-db" \| "platform-db" \| "local", value?, updatedAt?, updatedBy?, appliesAt, sensitive, stepUp, capability, ownerOnly, platformScope, early?, locked, pinnedLocal, notApplied?, clampedBy?, localOverride?, platformRow? }], restartPending, hostRestartPending, configStore, bootCache? }` (the two restart flags are this core's booleans; `early`: read at boot from the core's boot cache, badged; `bootCache: { enabled, present, rev, writtenAt, problem, usedAtBoot, bootRev, dropped }`, shown in the core's column, absent from a core of an earlier release). Another `coreId` answers 409 `core-config-wrong-core` with `data.coreId` (the core that answered: said in words, nothing retried); a core of an earlier release answers 404 (its column says so). The capability `coreConfig` in the portal context offers the tab |
| `GET <core>system/admin/core-config/<coreId>/history` | admin session with `config:read` | the last changes of that core's rows (the core keeps its last 100), newest first, asked of that core: `{ coreId, entries: [{ rev, at, updatedBy, coreId, changes: [{ key, before, after, revertible, notRevertible? }] }] }`, a value `{ value }`, `{ set: true, fingerprint? }` (a secret or sensitive value: its fingerprint only, never shown otherwise) or null (no row). The "Per core" tab's "History of core-b" lists them; Revert, offered on a change the core marks `revertible`, writes `before` back through the `PUT` below after that core's dry run (or the `DELETE` when it is null, with its `force` / `clearSecrets` confirmations), with the same confirmation weight and second factor as any change of that row. 404: a core of an earlier release |
| `PUT <core>system/admin/core-config/<coreId>/<key>` `{ value, ifRev, validateOnly? }`, `DELETE ...?ifRev=[&force=true]`, `POST <core>system/admin/core-config/<coreId>/seed` `{ keys }` | admin session with `coreConfig:write` | a row of that core, written through that core after its dry run (`validateOnly: true`, nothing written, no second factor: `{ valid, wouldApplyHere, notApplied?, appliesAt, stepUp }`); "Set on every core" writes core after core with the revision each write answers, each result shown, nothing undone. Refusals said in words: 403 `{ permission }` (`coreConfig:security` for an owner-only key; `config:security` from a role at scope platform for `core.hosting`), 403 `{ stepUp: true }` (the shell's step-up; always for `core.hosting` and the seed), 403 `admin-lockdown-*`, 403 `platform-config-pinned`, 409 `core-hosting-unknown` (`data.hostings`: the hostings of the hierarchy), 409 `platform-config-lengthen-only` (`data.local`: the core's own retention), 409 `platform-config-rev-moved`. A removal the core refuses with 409 `core-config-boot-required` (`data.key`: a key the boot checks require) shows the core's message in the portal's confirmation and, confirmed, is sent again with `force=true` (the platform-wide removal `DELETE admin/platform-config/<key>?ifRev=` does the same). The overview's "Change hosting" writes `core.hosting` this way, among the hostings of `GET admin/platform-config/hostings` |
| `GET <core>system/admin/portal/context` | admin session | `{ portalContext: { core: { id, url }, setup: { state }, subject: { kind, userId, permissions: [], denied: [{ permission, reason }] }, capabilities: [], portal: { url, setupPageUrl }, adminSession: { ttlMinutes, stepUpMinutes, mfaRequired }, lockdown?: { capabilities: { <name>: "readonly" \| "hidden" }, platformConfig: { readonly: [keys] }, permissions?: { refused: [names] } }, localPolicy?: { acceptReplicatedGrants, requireLocalScope, localRoles } } }`, mapped to the modules' `PortalContext` (`permissions` and `denied` from `subject`, `hosting` from the core list, `lockdown` from `lockdown.capabilities`, `lockdownKeys` from `lockdown.platformConfig.readonly`, `refusedPermissions` from `lockdown.permissions.refused`, sent from 2.0.0-rc.98; `lockdown` and `localPolicy` are absent when the core locks nothing and has the default policy) |
| module calls `<core>system/<path>` | admin session | as the route defines |
| `GET <apiEndpoint>delegations/controlled` | personal token | `{ controlled: [{ relId, controlled: { username, hostSlug }, status, origin, requestedAt, activatedAt }] }`: the accounts the signed-in account is a delegate of; the `active` ones are offered in the developer space's header. 404 (delegation switched off, or a core without it): no choice |
| `POST <apiEndpoint>delegations/controlled/<username>/token` | personal token | `{ token, apiEndpoint }`: a delegate token on that account (owner-equivalent, shared with the delegate's other clients, never logged out by the portal). The endpoint's user-info part is dropped and the endpoint refused unless it is a host of the platform; the token is the `token` field only. 404 `delegation-not-found`, 410 `delegation-not-active` (acting ends), 503 `delegation-delivery-failed` (told, acting unchanged) |
| `GET <apiEndpoint>access-info` | personal token, or the delegate token | `{ id, type, name, ... }`: the developer pages compare a draft's `modifiedBy` with `id` to say who last saved it. With a delegate token the shell first requires `type: "personal"` and `delegation: { isDelegatedAccess: true, controlledUsername: <account picked>, delegate: { username: <signed-in account> } }` and `clientData.delegation: { kind: "delegate-pat", relId: <the relId listed> }`. The core's answer holds the token itself: the shell drops `token` (and any `apiEndpoint`) before a module gets the answer, for every token |
| `GET \| POST <apiEndpoint>oauth-apps`, `GET \| DELETE <apiEndpoint>oauth-apps/<clientId>`, `POST .../submit` `{ draftEventId, draftModified, requestReview }`, `POST .../withdraw`, `POST .../rotate-secret` `{ keepPreviousSeconds }`, `PUT .../testers` `{ testers }` | personal token, or the delegate token of the account acted for | `{ apps }` or `{ app }`, plus `clientSecret` (answered once) on a creation and a rotation, `applied` / `pending` on a submit (`pending.by`: an account id, or `delegate:<relId>` for a delegate's), `withdrawn` on a withdrawal; 451 `unavailable-method` unless registration is `delegated`; 403 for a membership or app access |
| `GET <apiEndpoint>oauth-publisher`, `POST <apiEndpoint>oauth-publisher/request` `{ displayName?, termsVersion? }` | personal token, or the delegate token | `{ publisher, terms, policy, limits, audiences? }`; without `audiences` (an older core) the form takes them as free text. A delegate's acceptance of the terms is recorded as the delegate's |
| `GET <apiEndpoint>events?streams[]=<id>&types[]=<type>&limit=200&skip=<n>`, `GET <apiEndpoint>events/<id>`, `POST <apiEndpoint>events`, `PUT <apiEndpoint>events/<id>` | personal token, or the delegate token | the developer space's events (`oauth-app/draft`, `oauth-app/tester-proposal`, `oauth-app/message`, the core's `oauth-app/decision` and `oauth-publisher/decision` notices), one type per query, at most five pages |
| `GET <apiEndpoint>streams?parentId=<id>`, `POST <apiEndpoint>streams` `{ id, name, parentId }` | personal token, or the delegate token | the developer space stream `:_cmc:apps:pryv-platform-portal` and one stream per app below it, named by the client id; 409 `item-already-exists` with `data.id` (the stream is there) or `data.name` (a sibling holds the name: tried again under another name) |
| `GET <apiEndpoint>accesses` | personal token, or the delegate token | the account's accesses: the app team's members are the ones with `clientData.cmc.role: member`; `clientData.cmc.membership.approvedBy` is null when the owner approved, `{ delegate: { username, hostSlug? }, relId }` when a delegate did |
| `GET <apiEndpoint>delegations/delegates` | personal token, or the delegate token | `{ delegates: [{ relId, delegate: { username, hostSlug }, status, ... }] }`: names the delegate behind a `delegate:<relId>` submission; any refusal: "a delegate" |
| `GET <core>system/admin/oauth/clients/<clientId>/submission`, `POST .../submission/approve` `{ digest, reason? }`, `POST .../submission/reject` `{ digest, reason }` | admin session with `oauthClients:read` / `oauthClients:review` | served by the owner's home core only; another core answers 421 `not-home-core` without naming it, so the page asks the cores it reaches (the one that answered before for that client first, remembered in memory for the life of the page, never stored). **A core that is not the home core records each such read as a refused read in its platform trail**: a `not-home-core` refusal of a submission read there is the portal looking for the owner's core, not a probe |
| `GET <core>system/admin/oauth/clients?queue=&origin=&status=&level=&region=&owner=&limit=&skip=` | admin session with `oauthClients:read` | `{ clients: [{ clientId, kind, origin, metadataUrl?, owner?, name, status, regions?, pending?, validation, digest, reviewStands, inQueue }], total }`: the core filters (after its region rule), pages and counts. A metadata-document client's `clientId` is its row key `url~<digest>` (the address every `clients/<clientId>` route takes) and `metadataUrl` its URL, shown as text (a link only for `http(s)`, `rel="noopener noreferrer"`). A core release without `level`, `region` and `owner` answers 400 `invalid-parameters-format` with `data.parameters` naming them: the page remembers that core for its lifetime and filters there itself (up to 10 000 rows, no `total`) |
| `POST <core>system/admin/oauth/clients/<clientId>/{approve,unvalidate,resume}`, `POST .../submission/{approve,reject}`, `PUT <core>system/admin/oauth/publishers/<userId>` | admin session with `oauthClients:review` / `publishers:review` | decided on the home core of the account the act is about only (its delegation records are there): any other core answers 421 `not-home-core` with `data.check: "review-conflict"`, having written nothing, and the page sends the act through the same home-core search as a submission (a publisher by its account id). A core that answered 421 is not asked again for that client or publisher while the page is open; the home core is remembered once an answer proves it (a success, a 409, a conflict refusal other than `own-account`, which any core decides, a 503 `review-conflict-unavailable`) and forgotten only when it answers 421 or cannot be reached. A 404 from a core other than the current one (the roles do not reach it) moves the search on and is named if no core answers. 403 `review-conflict-of-interest` with `data.reason` `own-account`, `delegate-of-owner` or `delegation-unverified`: shown as such, nothing done. 503 `review-conflict-unavailable` (the home core cannot check now): a retryable error that ends the search, never a pass. A core that failed (5xx, network) during an act leaves its outcome unknown: the page says so, never "nothing was changed". `suspend` is decided by any core |
| `GET <core>system/admin/roles/by-username/<username>`, then `PUT <home core>system/admin/roles/<userId>` | admin session with `roles:read` / `roles:grant` | the account's id is read on its home core (another core answers 400 `invalid-operation` with `data.homeCoreUrl`, asked once more there), and the grant is sent to that same core: a core writes grants for its own accounts only. Its 404 is read from the answer: `Unknown account "<id>"` (the account is not on that core), a bare `Unknown resource` (the admin gate: no `roles:grant` there), anything else told as either. 400 `invalid-operation` with `data.id: account-has-delegate`: the account has a delegate (or a pending delegation request) and gets no role, said so |
| `POST <core>system/admin/users/erase` `{ username, userId?, dryRun? }` | admin session with `users:erase` (owners) | the account's home core only (elsewhere 400 `invalid-operation` with `data.homeCoreUrl`: the check is asked once there; the erasure itself goes only to the core the check named, and a `homeCoreUrl` then means a new check). A dry run first answers `{ erasure: { userId, username, dryRun: true, roleGrants } }`; the erasure needs the canonical name typed and is sent with that `userId` (`data.id: account-changed` when the name names another account now). Refusals: 403 `{ stepUp: true }` on every call (the shell's step-up), 400 with a deletion guard's `data` (`id`, `guard`, `unavailable`), `data.id: administrator-account`, an erasure already running (`data.userId`), 403 `data.setting: user-account.delete` (administrator deletions switched off). The deletion guards run strict: a guard that cannot decide refuses (`data.unavailable: true`, no `id`) |
| `POST <core>system/admin/ext-id/release` | admin session with `extId:release` | a core that does not hold the id answers 400 `invalid-operation` with `data.homeCoreUrl` (an older release: a redirect, reported as `redirected`): the next listed core is asked. 404 with `data.id: unknown-external-id` (an older release: the message `Unknown external id`) is the platform-wide "no account holds it" |

**An account with a delegate is not used for administration.** An account that has a delegate, or a pending
delegation request, is refused the administrator session (`session`, `session/renew`, `session/step-up`), a role
claim (`roles/claim`, the code is not used) and the first-administrator step (`setup/first-admin`) with 400
`invalid-operation` and `data.id: account-has-delegate` (`ApiError.accountHasDelegate`): the sign-in page, the
step-up prompt, the claim page and the setup step say so (detach the delegates from a sign-in of the account),
and a session whose renewal was refused so says why when it ends. A delegate token is never accepted as the
account's own credential (404, as an unknown token). The other way round, a delegation request of an account
holding an administrator role is refused 400 `data.id: account-holds-admin-role`
(`ApiError.accountHoldsAdminRole`); the portal sends no delegation request itself.

Errors are Pryv errors `{ error: { id, message, data? } }`. Every refusal of the admin gate (unknown route,
missing permission, unknown or ended session, origin not allowed) is a 404 `unknown-resource`. A permission
that needs a recent second factor (`roles:grant`, `claimCodes:mint`, `users:delete`) is refused with 403
`forbidden` and data `{ stepUp: true }` (`ApiError.stepUpRequired`) until a step-up; the shell handles it
(see [For operators](#for-operators), "Step-up"). Some methods ask for it themselves (the snapshot's
`methodStepUp`: DNS records, observability, a sensitive or step-up configuration key, account erasure), with
the same answer and the same handling.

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
npm run dev:mock    # dev server against the in-memory mock (accounts: owner, support, developer; any password;
                    # second factor 000000; setup code MOCK-SETUP; administrator code MOCK-CODE;
                    # developer is a delegate of the group account acme)
npm run dev         # dev server against a real platform (set platform.apiRoot in public/settings.json)
npm test            # unit and component tests
npm run lint        # oxlint
npm run typecheck   # tsc
npm run build       # production build in dist/, with per-route pages and the CSP check
node scripts/server-snapshot.mjs ../open-pryv.io --check   # the server snapshot still matches a core checkout
node scripts/config-docs.mjs ../open-pryv.io --check       # the configuration key descriptions still match it
```

Serve the dev server behind [backloop.dev](https://backloop.dev) when it talks to a real platform over HTTPS.

## License

[BSD-3-Clause](LICENSE)
