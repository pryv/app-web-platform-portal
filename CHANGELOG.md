# Changelog

## 0.18.0 - 2026-12-31

The after-setup checklist walks what a core's minimal configuration file leaves to the portal: sign-in pages, take
over from the files, identity, mail, this core, certificates and portal. It reads the core's setup checks, including
`sign-in-pages` from open-pryv.io 2.0.0-rc.115; on an older core, the entries whose check it does not answer are
listed without a state.

Server snapshot and key descriptions from core 2.0.0-rc.115 (open-pryv.io `master` at `1ab135ad`, the release not
tagged yet): 368 keys, newly described `versioning.deletionRecords` (retention of deletion records),
`services.email.sendAccountTransferNamed` and `services.email.accountTransferNamedTemplate` (the account transfer
mails) and `account.autoDeletion.transfer.identitySecretsKeyPrevious`, and seven descriptions updated
(`storages.contentIndexes`, `auth.keyRoot`, `auth.keyRootPrevious`, `services.email.welcomeTemplate`,
`services.email.templatesRootDir`, `account.autoDeletion.transfer.identitySecretsKey`,
`account.autoDeletion.suspension.graceDays`); the server snapshot's routes, permissions and capabilities are those of
2.0.0-rc.114. From the 2.0.0-rc.114 tag (`8a3c96cf`): 364 keys, newly described `cluster.ca.nodeCertDays`,
`cluster.ca.url` (each core renews its node certificate through the CA holder) and `letsEncrypt.atRestKeyPrevious`
(rotation of the at-rest key), and the server snapshot lists the CA holder's two routes
`POST /system/admin/cores/join` and `POST /system/admin/cores/cert` (join token).

### Added

- After setup: the checklist walks what an install leaves to the portal when open-pryv.io 2.0.0-rc.115
  `bin/init.js` writes only the files' floor (`files: floor`: the production profiles, `--files=floor`, or the
  choice of an interactive run), in this order: Sign-in pages (`access.defaultAuthUrl`, `oauth.consentUrl`,
  `service.account`, from the new setup check `sign-in-pages`, with the values the auth UI suggests for the pages
  not set), Take over from the files (the lines of this core's files that "Take over from the files" would copy to
  the platform store, from the files report: the same rule as the sections' button, so a key locked by the
  operator, pinned to the files or empty is not counted), Identity (`service.assets.definitions`, optional), Mail
  delivery (the sender and this core's mail server), This core (worker counts, trusted proxies, log levels,
  optional), Certificates and Portal (their setup checks; Portal is Done once a portal is configured). Each entry
  opens the page that sets it and shows Done, To do, To review or Optional, each as soon as its own reads answer
  (announced to screen readers once all are in). An entry whose check or report the core does not answer is listed
  without a state: on 2.0.0-rc.114 and earlier, Sign-in pages; Portal then shows To review, as those releases
  answer `info` for it either way.
- Module contract: an after-setup entry may carry `status(read)`, read on the current core when the checklist is
  shown (each path once), and `setupCheckStatus(read, ids)` maps setup checks to a state.

## 0.17.1 - 2026-12-28

The signing keys' acts wait while the keys are read again, for open-pryv.io 2.0.0-rc.113. Server snapshot and key
descriptions from the 2.0.0-rc.113 tag (`97c7b903`): 361 keys, the server snapshot unchanged, and
`platform.configStore` now describes `startWithoutStore` (a core restarted while the platform store does not answer
starts on its boot cache).

### Fixed

- Signing keys: while the keys are read again (after "Reload" on a refusal for a configuration that moved, "Read
  again", a countdown's end or a poll), the acts and their forced variants are disabled and a line says they wait for
  the keys: a quick click no longer sends the old revision to be refused a second time. The section is marked busy
  meanwhile (`aria-busy`), the last view staying on screen.
- Tests: the configuration tests act only once the page takes the click and after the page's own end of a write, so
  they no longer fail on a loaded machine (no timeout raised).

## 0.17.0 - 2026-12-23

A pass over the use of the whole portal (dark mode, phones, wording, confirmations, sign-in and setup), each core's
own change history with Revert, and a fix of the signing keys' countdowns, for open-pryv.io 2.0.0-rc.112. Server
snapshot and key descriptions from the 2.0.0-rc.112 tag (`5ab0a1de`): 361 keys, newly described
`services.mfa.methods.totp.secretsKeyPrevious`, `accesses.childClip` and `cmc.reach.maxLivePerGrant`, and
`auth.keyRoot` is required since that release.

### Added

- Per core: each core's own change history ("History of core-b" at the top of its column), with Revert on the
  changes the core marks revertible (a sensitive value is shown by its fingerprint only, never its value); the
  per-core and overview confirmations say to revert there.
- The core select shows each core's release and marks an earlier one; a notice above the admin pages says when the
  cores run different releases; the overview marks an earlier release in its cores' release column.
- The overview warns when the portal is served under a path of a core that also hosts other sites, and says to serve
  it on its own host name (README, "Serving").
- A refused setup code, a refused administrator code and an account without a role show the shell command that
  settles it and link to the administrator recovery guide. The guide's address is a setting (`help.recoveryUrl` in
  `settings.json`): an implementer's own runbook, or `null` for no link. Default: the Pryv guide.
- One minute before the idle sign-out a dialog offers "Stay signed in". A long operation (a rolling restart of the
  workers) keeps the session open between two cores, for at most 15 minutes, never while the sign-in confirmation
  waits, and not past a sign-out. A browser that keeps no session for the tab is told so.
- Navigation grouped (People, Platform, Apps, Reference); one active entry at a time; the side navigation shows from
  tablet width.
- On the command line: a "Secrets and keys" section.
- Overview: "Secrets every core must hold alike".
- The portal's pages are marked noindex.

### Changed

- Dark mode: links, the current page, danger and success texts are readable (WCAG AA); solid buttons unchanged.
- Destructive acts that open a confirmation are outlined red buttons; the solid red button is the confirmation's own.
  Every destructive confirmation ends with how to undo it, or "This cannot be undone."
- Tables stack into "column: value" blocks on phones; a table that scrolls sideways shows a shadow on its edge.
- One date format everywhere: `YYYY-MM-DD HH:mm UTC`, local time as a tooltip.
- Renamed: "Erasure ledger", "What each core runs", "Mail templates", "OAuth apps review", "Platform trail", "Team
  notes".
- Phone header: logo, spaces and account menu only (Sign out in the menu); the developer publisher picker on its own
  row. Signed out, the developer space no longer shows its navigation.
- Sign-in: the second-factor step takes the focus and offers "Use another account"; a failure that is not a refusal
  says so with "Try again"; the no-role card points to Developers. A sign-out by hand returns to the space's home.
- Setup: a refused code says how to print a new one; an accepted code opens the first step; the steps stay in view
  above the setup sign-in; check states are coloured badges.
- "Not available" names the permissions missing on the core, with links to My roles and to a page the roles open.
- A core that does not answer a page says why: "it runs 2.0.0-rc.98, an earlier release than 2.0.0-rc.112"; a core
  at the newest listed release says both causes with its release ("either this needs a later release, or your roles
  do not reach this core"), since the portal can be ahead of every core.
- A core that does not answer is "could not reach", with "Try again", instead of "refused".
- The step-up is called "confirm your sign-in" everywhere (configuration badges, sections and refusals included).
- Platform configuration: key states as badges with a tooltip and a legend; opens on its first section; Change and
  secret dialogs name the key in words and enable Save after a change; "Remove the stored value" everywhere and
  "stored value" throughout; restarts are "worker restart" or "service restart on the host", the banner button says
  how many cores.
- Signing keys: the forced act is a small link behind "Cannot wait?" during an ordinary wait; retiring a key says it
  cannot be restored; waits read "in 5 min 26 s (at 14:56 UTC)".
- A forced secret write during a key root change asks for the key name.
- DNS: saving an NS set that takes the platform's domain away asks for the domain to be typed, and is refused (with
  "read the zone again") when the zone's domain could not be read; "Remove the stored value" replaces "Back to the
  files" for the bare domain.
- Administrators: revoking an owner grant or one's own grant asks for the account name; a new administrator code has
  Copy and "I have copied it, close"; the grant expiry is typed in local time and shown in UTC.
- Accounts: each core pages on its own; storage figures labelled with units; "Release an external id" moved to
  External id namespaces; deleting a namespace asks for its name and says what happens to linked accounts; the
  namespace form's buttons on the right.
- Platform trail: readable act names, value chips, red refused badge, act suggestions.
- Observability: a new endpoint with stored headers is confirmed once and removes them in the same act.
- Developer apps: replacing a secret keeps the current one for one day by default, and says to stop the current one
  now if it may have leaked.
- OAuth review: the submission diff marks added and removed entries and names fields in words; a reviewed client
  waiting only for its submission says so.
- On the command line: steps read as sentences, numbers only for sequences.

### Fixed

- Signing keys: a countdown counted from the last tick of a running wait, not from when the view arrived, so a wait
  read longer by the idle time (up to a minute or more in a background tab) and a row could disagree with the force
  confirmation. The rows and the confirmation now count from the same time.

### Module contract

`api.holdSession()` (bounded as above), `isUnreachable` / `ApiError.unreachable`, `FanOut onRetry`, `CoreRef.release`,
`whyNotHere` / `useWhyNotHere` / `compareRelease` / `coresBehind`, `usePortal().servedUnder`, `help.recoveryUrl`; kit
`Badge`, `Checkbox`, `Time`, `formatTime`, Button variants `danger-outline` / `danger-link`, `Table stack`, `FormField
wide`; nav entry `hint` and `group` rendering; the three confirmation weights (README).

## 0.16.0 - 2026-12-22

OpenID Connect signing keys and the OAuth extension's options from the portal, for open-pryv.io 2.0.0-rc.111. Server
snapshot and key descriptions from the 2.0.0-rc.111 tag (`064bcd67`). Against a core of an earlier release the new
parts are not offered: its list has neither key, so the section is not drawn.

### Added

- Platform configuration, section "OpenID Connect signing keys and OAuth extension": the signing keys of the platform
  (`/system/admin/oauth/signing-keys`), one stored set for every core. The stored keys by kid and thumbprint, with
  their state (signs, published, retiring until a time, may be retired since a time) and the row's fingerprint;
  whether OpenID Connect is on here. The three acts: "Generate a key" (generated on the core called, never typed,
  uploaded nor shown), "Promote" and "Retire", each confirmed and offered once its wait is over (a countdown before,
  from the key's times and the core's waits, or from the `secondsLeft` the core answered); a promote also waits until
  every core whose JWK Set was read publishes the key (a set that could not be read holds nothing back and is named
  in the confirmation). The forced acts ("Generate now...", "Promote now...", "Retire now...", owner only) sit behind
  a confirmation that says what breaks, built from what the page read as well as from the core's refusal (the wait
  left, cores behind, cores of an earlier release, cores whose JWK Set lacks the key or was not read, the keys of the
  cores' own files a first key replaces; force lifts every guard of the act), and asks for the key's id typed (the
  word "generate" for a forced generate); the answer's lifted guards and warnings are said. The first key says it
  turns OpenID Connect on on every core. Each core: what it uses (its own answer of the same route, read on each
  core) and what its public JWK Set (`<core>/oauth2/jwks`, no credential, no redirect, 10 s at most, each core
  alone) publishes, cores that pin the key to their files, cores behind the current revision, cores of an earlier
  release (generate and promote wait for them). The keys, the cores and the JWK Sets are read again when a
  countdown ends, every 15 s while a core has not followed, and on "Read again"; the outcome of an act stays and
  takes the focus. The owner acts (`config:security` and `oauthClients:write`); the others read. The answers' named
  public members only are kept, their texts checked (a kid by the core's rule, a thumbprint of 43 base64url
  characters, a text holding key material withheld, long texts cut): no private key reaches the page. While a
  change of the key root is declared (`keyRootChangeDeclared` in the core's answer), the section says that every
  act is refused unless forced (`node bin/keys.js change-root status`) and offers each act forced; an act refused
  for it (409 `platform-config-key-root-change-declared`) is offered forced too. The confirmation of any force
  during a change, a force for a wait included, adds that the row is written under this core's key root and that
  the cores still under the other root cannot open it until they are switched; the answer names the change among
  the lifted guards and says the core's warning.
- `oauth.extensionOptions`: set or replaced in a JSON editor (masked as typed, never prefilled, sent once after the
  second factor, dropped with the dialog), checked before anything is sent (an object; no member named `__proto__`,
  `constructor` or `prototype`, nor holding ":"; 8 levels; 16 KiB; no number JSON cannot carry, such as `1e999`); the
  core's refusal is shown in its words; it applies after a restart of each core's workers.
- A platform secret or the telemetry headers written while a change of the key root is declared (409
  `platform-config-key-root-change-declared`): the reason is shown (the portal's words, the core's below), and the
  owner may confirm to write it anyway (sent again with `force: true`, the core's warning said).

### Changed

- The `oauth.signingKeys` row of the platform table offers no value editor (the core refuses the whole value, 409
  `oauth-signing-keys-use-acts`): it points to the signing keys; that refusal, if it comes, says so with the link.
- A secret the core refuses without naming a place now shows the core's message.
- The confirmation of the telemetry page shows over the headers dialog.
- After a write, the platform configuration page keeps its sections drawn while it reads its list again: it no longer
  jumps to its top, and a section's own outcome stays on screen.

## 0.15.1 - 2026-12-21

Narrow windows and sign-in by email, for open-pryv.io 2.0.0-rc.110. Server snapshot and key descriptions from the
2.0.0-rc.110 tag (`ad6e2664`).

- Narrow windows (below the `lg` breakpoint, 1024 px, where the navigation used to stack above the page as a long
  list): the navigation is a "Menu" bar naming the current page, closed by default, opening the list over the page; it
  closes on a navigation, on Escape (focus back to the bar) and on a press outside. Wide windows unchanged.
- Wide tables scroll sideways in their own frame on a narrow window, at their natural width; the page no longer
  does. Module contract: `TableScroll`, the frame (the kit's `Table` already uses it); every table of the portal
  sits in one.
- Sign-in with the email of the account: the field is "Username or email". An email is first resolved to its
  username with the platform's public lookup (`GET <API root>reg/<email>/username`, the email only, a home-core
  redirect followed), then the sign-in goes to that account's endpoint, on DNS and dnsLess platforms alike. Fixes a
  raw "Failed to parse URL" error when an email was typed: a value that is neither a username nor an email is now
  refused before any request ("Enter your username or the email of your account"), an unknown email says "No
  account with this email", and a core without the lookup route says to sign in with the username.

## 0.15.0 - 2026-12-21

Third-party sign-in providers and telemetry headers from the portal, for open-pryv.io 2.0.0-rc.110. Server snapshot
and key descriptions from the release line after 2.0.0-rc.109 (`a8abed87`). Against a core of an earlier release
the new parts are not offered: its list has no sign-in rows, and its observability answer has no `headers` object
(the headers stay a shell act there).

### Added

- Per-core tab, "Third-party sign-in of <core>" (its own section, below the table; the `sso.*` rows leave the table
  and "Take over from its files"): on or off, the landing page and the callback base with where each comes from and
  "Remove the row"; "Change the sign-in settings" writes them through that core in order (the pages, then turned on;
  turned off first), each its own row, a refusal stopping the rest. The providers, one at a time
  (`/system/admin/sso/<coreId>/providers`): id, label, issuer, client id, the client secret by fingerprint, the
  callback URL to register at the provider, whether the workers run it yet; the providers of the core's files listed
  apart, with the note that stored ones replace them. Add / change / remove dialogs: the client secret in a password
  field, never prefilled, sent once after the second factor, dropped with the dialog; on a change that keeps the
  issuer it may stay empty (the stored one is kept), another issuer needs its own (checked before anything is sent,
  and the core's 409 `sso-provider-secret-bound` said). The core's `warnings` of a write (the files' providers the
  stored ones replace) are shown; the restart of the workers is said. A stored row the core cannot open (409
  `platform-config-secret-unreadable`) is said and no edit offered. Hidden, with the reason, on a platform of several
  cores, and where the core's own check of turning it on names a reason of its files (the embedded DNS, shared secrets
  off, no `sso.stateKey`).
- Observability: "Set headers" / "Replace headers" and "Remove" on the OTLP headers row (the owner,
  `config:security`, with a recent second factor): a dialog of name and password-value rows, never prefilled, the
  whole map sent once (`PUT /system/admin/observability/headers`), bound by the core to the stored endpoint. The row
  shows the count and the fingerprint, never a name nor a value, and the states "entered for another endpoint: not
  sent", "set from a core's shell, not bound", "this core cannot open them", "set in this core's files". The refusals
  `observability-endpoint-unset` and `platform-config-key-root-unset` are said in the dialog, which keeps the rows.
  Set headers once every core runs this release: the row is read by every core, and a core of an earlier release
  cannot open the form this release writes (it sends no header, and the backend then refuses its telemetry). So
  "Set headers" / "Replace headers" are offered only once every other listed core answers the `headers` object of
  this release; otherwise the row names the cores of an earlier release (or that did not answer). The dialog says it
  too. "Remove" stays offered (it writes no row an earlier core cannot open).
- The platform key form handles a destination of stored platform secrets (no key of this release is one: the core's
  guard is generic): the core's 409 `platform-config-secret-bound` leads to its dry run with `clearSecrets`, whose
  confirmation names the secrets removed with the change and the rows of other cores left (`leftSecrets`: only their
  core removes them, not applied there once the destination moves); a removal is confirmed the same way; the answer's
  `clearedSecrets`, `notClearedSecrets` and `leftSecrets` are said. The per-core tab says the platform secrets a core's
  row no longer applies there (`wouldNotApplySecrets`).

### Changed

- Overview, each core's own key: a key shared with another core may also be a former core whose core-info row is
  still listed (a tooltip says how its rows are removed once that row is gone).
- "On the command line": the single sign-on entry keeps the account links only (the providers are set in the portal).

## 0.14.0 - 2026-12-16

Secrets in the platform store, for open-pryv.io 2.0.0-rc.109. Server snapshot and key descriptions from the
2.0.0-rc.109 release line (`7f9f1fe2`). Against a core of an earlier release nothing changes: it lists no secret key.

### Added

- A secret field for the keys the core marks `secret` (written only, never answered): "Not set" or "Set" with its
  fingerprint (two groups of four, monospace, a tooltip saying it identifies the value without revealing it) and who
  set it when; Set / Replace and Remove. The value is typed in password fields (`autocomplete="new-password"`, never
  prefilled, a "show what I type" switch for the new value only, the password managers' opt-outs and field names that
  are not a sign-in's, so none offers to save the value or fills in the administrator's own), sent once in the body of
  the write (no dry run before it, and the recent second factor asked for before the write rather than after its
  refusal), never put in a URL, the page's state outside the dialog, the storage or a message, and dropped when the
  dialog closes; after the write the page shows the fingerprint the core answers. A removal is confirmed and says what
  the core then uses (the platform value, its files' value, or none). The history shows a secret's changes by
  fingerprint, never revertible; "Take over from the files" never copies a secret and names the ones a core's files
  hold (set them again, or copy them from that core's shell).
- What each core does with a secret: uses the stored one, its own row, its files' one (by fingerprint) or none; pinned
  to its files; and why a stored one does not apply there (it cannot open it: `core.secretsKey` not set, or another
  key root; sealed for another destination; damaged; the core takes no secret, `platform.configStore.secrets: false`).
  The platform tab names the other cores that keep their own value (pinned) and a core's own row by its fingerprint.
- Second factor by SMS (platform section "Second factor"): the method's switch, mode, default method, template fields,
  code length and lifetime, send limits, and the provider's endpoints as a form (per endpoint its https address
  without credentials in it, method, body template, headers, all hidden as typed, and the success rule of the code
  check with the type of the expected value: text, number, true or false, as the core compares it strictly); a core's
  own endpoints in the per-core tab.
- Per-core tab, "Mail delivery and sender": the SMTP host, port and TLS and the mail service's address (owner only, a
  recent second factor), the SMTP credential (user and password) and the mail service key as secrets sealed under that
  core's own key. "Mail delivery..." of each core writes host, port, TLS and the credential through that core in this
  order (each write with the revision the previous one answered), then sends a test mail through it to an address the
  administrator types; a step refused stops the run, says what was written and what was not, and keeps the typed
  credential in the form when it was not written. A change of the host, the port or TLS while a credential is stored
  removes it in the same write (`clearSecrets`), after a confirmation that says so (and a new credential is asked
  for); the removal of such a row is confirmed the same way; a stored credential the core could not remove
  (`notClearedSecrets`) is said, with what to do. A core that takes no secret is marked in its column.
- Overview: each core's own key (`core.secretsKey`): set, not set (its own secrets are refused), or the same as
  another core's (shown to the owner: copied files, each core opens the other's secrets).
- Module contract: `api.stepUp()` asks for a recent second factor before an act, and an admin call may be marked
  `{ once: true }` (never repeated after a step-up), for a request body that must go out once.
- The refusals of the core said in the portal's words: `platform-config-key-root-unset`, `core-secrets-key-missing`,
  `platform-config-secrets-off`, `platform-config-secret-bound`, and a secret's schema refusal by the places refused
  (the core never quotes a secret back).

### Changed

- The server snapshot's reading of the methods that ask for a second factor themselves takes a refusal's data
  (`{ stepUp: true }` alone), not a view that says a key needs one.

### Security

- Publish workflow: the release job no longer restores an npm dependency cache (`package-manager-cache: false`), so a
  cache entry written by another run cannot feed the published build.

## 0.13.0 - 2026-12-16

The platform configuration's boot cache, and the hosted sites and adapter routes as platform rows, for open-pryv.io
2.0.0-rc.108. Server snapshot from open-pryv.io `ae6f2345` (unchanged on the 2.0.0-rc.108 release line), key
descriptions from that line (`9d6e3ed5`). Every new field is optional: against a core of an earlier release nothing
changes.

### Added

- Platform configuration, section "Hosted sites and adapter routes": the `hostedSites` and `adapterRoutes` rows
  (owner only, a recent second factor, applied at a restart of each core's workers). Each row is edited alone, never
  the files' entries the cores merge it with: a site is a name, the https address it proxies to, the headers a row may
  set (`cache-control`, `content-security-policy`, `cross-origin-embedder-policy`, `cross-origin-opener-policy`,
  `cross-origin-resource-policy`, `permissions-policy`, `x-robots-tag`), its frame ancestors, HSTS (`auto` or
  `always`) and the query forwarding; a route is a name and the paths it claims. The form checks what the value alone
  says (names, counts, https address, allowed headers, frame ancestors, path prefixes); the core checks again. The
  list shows the row and this core's own sites or routes apart, the form names the latter, and a route this core has
  no upstream for is said not served there (a route the row names whose upstream the files give is listed on both
  lines). A site is said with every field it sets (HSTS, query forwarding, frame ancestors, headers), so the
  confirmation, the history and a revert show a change of any of them. Each value is checked on every core before the
  confirmation, which says where the row would not apply (a site of that core's files, no upstream for any route).
  Fields the form does not edit (a later core's) are kept as they are. "Take over from the files" is not offered for
  them (a row only adds to the files).
- The core's 409 `hosted-site-name-in-use` names each site name and what holds it (an account, a core id, a name the
  platform answers), in the form; its 400 `platform-config-cross-check` (a row naming a site of this core's files) is
  shown in its words.
- A 400 refusal of a value says where in the value each schema error is (`docs/headers: must NOT have additional
  properties (x-frame-options)`); a refusal of the key's own check shows its reason (the core now also puts it in the
  message: `The value of "<key>" is refused: <reason>.`).
- Mock: both keys merged by name with the mock cores' files (`MOCK_SITES`, `MOCK_ROUTES`), their schema and value
  checks, the cross-check of a site of the called core's files, the 409 of a held name (`siteNamesHeld`, the cores'
  ids), the routes row not applied on a core without an upstream; a value the key's own check refuses answers the
  core's 400 with its reason (`valueCheck`), the per-core log level `error` included (its row is not applied either).
- Platform configuration: a key read at boot from the core's boot cache, before the platform store answers (`early`
  in both lists), carries a "Read at boot" badge, its meaning as a tooltip, on the platform-wide tab and on the per-core
  tab. A core without a boot cache says its row is not applied there (the core's own `notApplied`).
- Per core: each column says that core's boot cache (`bootCache` of its list): the revision of its file and when it
  was written, no file yet, off, or why the file there is not usable; whether the process that answered started on it,
  and the entries it left out at its start.
- Removing the row of a key the cores' boot checks require (the service fields, the pages the mails link to, the
  trusted applications): the core's 409 `core-config-boot-required` is shown in the portal's own confirmation, in the
  core's words; confirmed, the removal is sent again with `force=true` (platform-wide tab, its history's revert, and
  the per-core tab); cancelled, nothing is removed.
- Editors of the keys read at boot: the integrity switches (on only: turning a check off stays a file line) and, per
  core, the console and log file levels (`warn`, `info`, `debug`; `error` stays possible in the files only).
- Mock: the integrity switches and the log levels marked `early`, each core's `bootCache` (`bootCacheByCore`, a core
  without a cache does not apply an early row), the boot-required guard on both removal routes (400 on a malformed
  `force`).

### Changed

- The "set in the files" part of the data policy no longer says the integrity checks and the content indexes stay in
  the files: a core that lists them in the platform store edits them in their own section; turning a check off and the
  checksum algorithm stay in the files.

## 0.12.0 - 2026-12-13

The values each core decides for itself (rows of one core in the platform store), for open-pryv.io 2.0.0-rc.107.
Server snapshot from open-pryv.io `ae6f2345` (unchanged on the 2.0.0-rc.107 release line), key descriptions from that
line (`36acca28`). Every new field and route is optional and the contract stays 1: against a core that does not offer the capability `coreConfig` the tab is not
shown, a core of an earlier release answers 404 in its column, and the overview keeps the hosting read-only.

### Added

- Platform configuration, tab "Per core" (`config?tab=per-core`): one row per key, grouped (placement, processes,
  limits and access requests, network and DNS, mail sender, sessions and records), one column per core, each core
  read at its own address (`GET /system/admin/core-config/<coreId>`). A cell gives the value that core reads, where it
  comes from (its own row, the platform row, its files), what its files say under a row, a row the core does not
  apply (and why, or the stricter value it keeps), and a lock where the administrator lacks the permission on that
  core (`coreConfig:write`, `coreConfig:security`, `config:security` at scope platform for the hosting), where the
  operator locks the rows there, or where the core pins the key to its files. A change goes through that core: its dry
  run, a confirmation (before, after, when it applies, where it would not apply), then the write; "Remove the row"
  says what the core reads back (the platform value or its files'). "Set on every core" checks the value on each core,
  names the ones that refuse it and the ones left out, then writes core after core and shows each result (nothing is
  undone). The core's refusals are said in words: another core answering at that address, a hosting the hierarchy
  does not list (with the ones it does), the permission it names, the lockdown, the pin, a retention shorter than the
  core's own, the second factor. `core.hosting` is chosen among the hierarchy's hostings. A cancelled or missing second
  factor, or a revision moved meanwhile, stops "Set on every core" at that core (the cores after it are not written,
  and no further prompt is asked). A cell is locked by that core's own lockdown only: a `config` lockdown of the
  current core (a read-only page) locks no column, its `coreConfig` lockdown locks its own column. The integrity check
  interval of the platform store is 1 minute to 1 day in a row (turning it off stays a file line).
- Per core: "Take over from its files" copies a core's own values to its rows (`POST .../seed`, a recent second
  factor); the core says which it skipped (its release's defaults); a hosting the hierarchy does not list is not
  offered (the core would refuse the whole copy). The restart banner names the cores whose rows
  need a restart of their workers or of their service on the host, from each core's `restartPending` /
  `hostRestartPending`, and offers "Apply on all cores" as for the platform values.
- Platform-wide tab: a key that also takes a row of a core (the mail sender) says "Overridden on <core> (<value>)" from
  each core's list (`perCore`, `coreOverride`), with a link to the per-core tab.
- Overview: "Change hosting" moves a core to another hosting of the hierarchy (a row `core.hosting` of that core,
  written through that core after its dry run; owner with `config:security` at scope platform and a recent second
  factor), or gives the hosting of its files back. The core's 409 `core-hosting-unknown`, a scope refusal and a core of
  an earlier release are said in words. The note under the table no longer says the hosting is in the files only.
  Each core's own lockdown decides (read from its list); the hosting a core already reads is not saved again as a
  row; after a revision moved the form reads the core again and a second Save goes through.

### Changed

- The value form of the configuration (`ValueField`) moved to its own file, shared by both tabs; `draftErrorText` is
  in `keys.ts`.
- Platform-wide tab: a write refused after its confirmation is said in the open form (it was shown in the page,
  behind the form); a revision that moved closes the form, so that the stale notice and its Reload button are in view.
- `writeFailure` reads `core-config-wrong-core`, `core-hosting-unknown`, the `local` of a per-core
  `platform-config-lengthen-only`, and the permission a 403 names.
- Mock: the rows of each core with the core's checks in its order (wrong core, lockdown, permissions, pin, schema,
  hosting, retention, dry run, second factor, revision), per-core restart revisions, cores of an earlier release, and
  the permissions held on each core (`GET admin/session` answers them, the per-core routes refuse with them).

## 0.11.0 - 2026-12-11

The hostings hierarchy in the platform store and the cores' availability, for open-pryv.io 2.0.0-rc.106. Server
snapshot from open-pryv.io `2009d13f` (unchanged on the 2.0.0-rc.106 release line), key descriptions from that line
(`0adedd25`). Every new field is optional and the contract stays 1: against an earlier core the `hostings` key is not
listed (the hierarchy stays shown with the registration policy) and the overview shows each core's `available` only,
without a switch.

### Added

- Platform configuration, section "Hostings (regions and zones)": the regions > zones > hostings hierarchy edited as a
  tree (keys, names, addresses, descriptions; a region, a zone or a hosting added or removed in place), owner only
  with a recent second factor. Beside each hosting, the cores whose files name it; the cores whose hosting the edited
  hierarchy leaves out are named before the save. The form checks the core's rules (keys, a zone or hosting key once
  in the whole hierarchy, 32 entries at most per node, labels, addresses); translations and the ignored
  `available` / `availableCore` fields already in the value are kept. "Take over from the files" copies a core's
  hierarchy as for the other sections.
- A hierarchy the core refuses because it would leave out what is in use (409 `platform-config-in-use`, on the check
  before the confirmation, the write, a removal or a revert) is shown as the list of the cores (with their hosting)
  and of the administrator grants (role, scope, account) it would orphan, with the totals the core gives and a link to
  the administrators page. The warnings of a write (OAuth clients or publishers restricted to a region the hierarchy
  drops) are shown before the confirmation and after the write.
- Overview: each core's place in the hierarchy (`region / zone`), or "not in the hierarchy" in red; whether it takes
  new accounts: open, closed by an administrator (with who and when, from the list's `closedAt` / `closedBy`), closed
  in its own files (no switch: changed in its files), joining the platform (no switch). A holder of `cores:write` and
  `cores:availability` closes a core to new accounts or reopens it (confirmed, with a recent second factor, from any
  core); the core's refusals (`core-closed-in-files`, `core-not-joined`, the missing `cores:availability`) are said in
  words and the answer's warnings shown. No switch when `cores:availability` is not held or the operator refuses it
  (the `gitops` lockdown profile does; the restart of workers stays offered there), nor under the lockdown of the
  cores. A link "Edit the hierarchy" opens the hostings section.
- `CoreRef.joined` (module contract, optional): whether a core joined the platform, from the core list's `joined`
  (or, from a core of an earlier release, a `release` of null for a pre-registered core). Core sections of fan-out
  pages say "not joined yet" or "closed to new accounts".

### Changed

- A core closed to new accounts (`available: false`) still runs and serves: the multi-core reads and checks no longer
  skip it. Only a core that has not joined the platform is left out: the fan-out pages (`useFanOut`, the platform
  trail, DNS), the platform configuration's checks on every core (lock-out and trusted apps, sign-in policy floors),
  the removal preview, the take-over comparison, "Apply on all cores", the account search and the OAuth home-core
  search (which asks such a core last). Before, any core listed unavailable was skipped.
- The status column of the overview is now "New accounts".
- "Registration policy" no longer lists the hierarchy's lines from a core that holds `hostings` in the platform store.
- The mock answers `GET /system/admin/cores` from the overview module's mock (closures, places, `joined`, the
  `cores:availability` check), and the platform configuration mock holds `hostings` with the core's in-use guard
  (the first row judged against every core) and warning.

## 0.10.0 - 2026-12-10

The sign-in policy keys of the platform store, for the core release that adds them (2.0.0-rc.104). Key descriptions
and server snapshot from open-pryv.io `5c2a076b`. Every new field is optional and the contract stays 1: against an
earlier core the new keys are not listed, and its sign-in policy stays shown read-only.

### Added

- Platform configuration, "Account policy" is now edited from the portal (owner only, with a recent second factor):
  sections "Password rules", "Failed sign-in attempts", "Sessions", "Trusted apps", "Administrator sessions" and
  "Second factor". The "Account policy" link shows them together, with what stays in each core's files ("Account
  policy set in the files": the legacy SMS-only selector, the authenticator and SMS settings, the pending
  second-factor sessions, the password check queue).
- Each core's own minimum: a sign-in policy key says which way is stricter; a core whose own files set a value says
  so, and a store value laxer than it is named per core ("core-b keeps its stricter value 12 characters (set in its
  files): the platform value 8 characters does not apply there"). Before a change every core is asked, and the
  confirmation lists the cores where the value would not apply.
- Editors bounded by the core's schemas: the failed password and second-factor limits from the release's default (the
  laxest value the store holds, said in the form) to their strict end, never switched off; a password expiry of 0 (no
  expiry) or 30 days at least; minutes and characters as units. The second-factor switches have no off switch: saving
  sets their strict value for every core, and the form says how a core turns one off in its files.
- Trusted apps edited one entry per row (app id, origin pattern), checked as the core reads them: an entry for every
  origin, or a wildcard over a public or hosting domain, is refused in the form. This portal's own entry is marked and
  cannot be removed while it is the only one; the cores that pin the key to their files are named. The core's
  warnings (every wildcard entry, a sign-in page no entry trusts, the removal of the store value) are shown before the
  confirmation and after the write or the take-over.
- A session whose sign-in did not pass a second factor is warned before it writes `admin.session.requireMfa` or
  `services.mfa.active` (the core refuses it, but turning the second factor on through the session's home core where
  it is off). The core's lock-out refusals of the trusted apps and of the second factor are shown with their own
  words.

### Changed

- "Configuration files": a line of a sign-in policy key is never listed as one to remove, even from a core of an
  earlier release (a store value laxer than it would apply on that core).
- The mock answers a store value a core does not apply with `source: local`, as the core does.

## 0.9.0 - 2026-12-09

The services keys of the platform store, for the core release that adds them (2.0.0-rc.103). Key descriptions and
server snapshot from open-pryv.io `8195b08c`. Every new field is optional and the contract stays 1: against an
earlier core the new keys are simply not listed.

### Added

- Platform configuration: sections "Mail" (the mail switch and one switch per mail, the hourly limit, the sender),
  "Mail templates and links" (the template of each mail, the hosts a mail carrying a secret may link to),
  "Certificates (Let's Encrypt)", "OAuth tokens" (token lifetimes and refresh graces), "OAuth client metadata
  documents", "Cross-account messaging" (pinned peers, platforms exchanges are limited to, member access limits and
  lifetimes), "Delegation", "Shared secrets" and "Platform setup"; "App registration" adds the developer terms, the
  app limits and the audiences an app may name.
- Editors: a mail template name, an email address and a sender name checked in the form as the core's schema does; a
  lifetime in seconds edited as an amount and a unit ("1 hour (3600 s)"); a size in bytes; host lists that accept a
  `*.` wildcard; the pinned peers as one `host api-address` per line; the developer terms as an address and a version
  written together. Values the files leave empty or null are shown in words ("(none)", "(the platform's)", "(no
  restriction: any platform)"); none is the removal of the store value, never a value of the store.
- The confirmation warns of what a value does beyond its key: the staging CA (untrusted certificates), certificates
  turned off, mail or the password reset mail turned off, shared secrets off, registration open during the setup,
  accounts created by a delegation outside the registration policy, member accesses that name the member only,
  metadata clients from any host.
- The core's refusals are shown in the form: a mail switched on while a core lacks the page it links to, a link host
  wildcard on a public suffix, the longest member access lifetime below the shortest, shared secrets off while a
  core's files turn single sign-on on, metadata clients accepted without the client template in the files. A store
  value of `letsEncrypt.enabled` a core does not apply (its files turn certificates on, or hold no at-rest key) is
  named per core.
- "Services set in the files": the mail transport and its credentials, the certificates' local parts and at-rest key,
  the OAuth settings read before the platform store or by other processes, the private network and retry loop of
  cross-account messaging, whether delegation is on, shown from this core's effective configuration.

### Changed

- "Registration policy" no longer shows `setup.registrationWhilePending`: it is a store key ("Platform setup").

## 0.8.0 - 2026-12-08

The data policy keys of the platform store, for the core release that adds them (2.0.0-rc.101). Key descriptions
from open-pryv.io `a991643b`. Every new field is optional and the contract stays 1: against an earlier core the new
keys are simply not listed.

### Added

- Platform configuration: sections "Deletions and history" (`versioning.*`, `user-account.delete`), "Uploads",
  "Webhooks" (limits; the private receivers stay in each core's files), "Accounts" (`account.maxEmails`,
  `auth.usernameChangeLimit`, `updates.ignoreProtectedFields`, `accessTracking.isActive`,
  `account.storageUsed.intervalHours`), "Email verification", "Account auto-deletion" and "After an erasure"
  (`accountErasure.ledger.retentionDays`; the managed store's `onUserDelete` and `retentionDays`, listed only where the
  core offers the managed store).
- Editors per kind: a check box for true / false, a whole number within the key's bounds with its unit (days, hours,
  MB), a duration as an amount and a unit (seconds to days, sent in milliseconds), a select, a set of check boxes, a
  list of day counts in decreasing order (the auto-deletion reminders). A value out of the key's bounds is refused in
  the form before any call; values are shown with their unit ("30 days", "10 seconds (10000 ms)"), and null where it
  means none as "(none)" (none is the removal of the store value, never a value of the store).
- Owner-only keys (what a deletion keeps, who may delete an account, username changes, the recording of account
  use, auto-deletion, what an erasure leaves) are
  read-only without `config:security`; the keys that need a recent second factor say so, and the keys the workers read
  when they start say "Applies after a restart" and feed the restart notice. The core's refusals are shown in the form:
  an auto-deletion setting that does not fit the others, access tracking turned off while a preset needs it, a
  registration gate while the core's mail is not configured. The retention of the erasure records may only be
  lengthened from the portal: the form shows the value in force, and the core's refusal of a lower value or a removal
  (409 `platform-config-lengthen-only`) names the command that shortens it on a core's shell
  (`node bin/platform-config.js set|unset accountErasure.ledger.retentionDays ... --shorten-ledger-retention`); a
  store value below a core's files is named as not applied on that core.
- Platform trail: an act of a tool run from a core's shell shows the OS user that ran it (`cli (<user>)`), e.g. the
  shortening of the erasure records' retention (`admin.cli.platformConfig.ledgerRetentionShortened`, its values
  before and after in the details).
- "Data policy set in the files": the audit and its fate when an account is deleted, whether erasures leave a record,
  the integrity checks, the content indexes and the private webhook receivers, shown from this core's effective
  configuration with why the platform store never holds them.

### Changed

- Key descriptions and server snapshot taken from open-pryv.io 2.0.0-rc.101.

## 0.7.0 - 2026-12-04

Sign-in pages, allow-lists and the portal's own address in the platform store, for the core release that adds them
(2.0.0-rc.100). Key descriptions from open-pryv.io `c9f9d5b0`. Every new field is optional and the contract stays 1: against an earlier core the
new keys are simply not listed, and the take-over says the core does not offer it.

### Added

- Platform configuration: a "Sign-in pages and apps" section (the account app `service.account`, the password reset
  and email verification pages, the default and other sign-in pages, the return addresses of apps, the hosts of app
  and OAuth client logos, the OAuth consent page), and the portal's own keys in "Portal" (`portal.site`,
  `portal.url`, `portal.cors.allowedOrigins`, `portal.customCapabilities`), with editors per kind: an address, a
  list of addresses, of hosts or of origins, text. An empty value of `portal.site`, `portal.url`,
  `oauth.consentUrl` or `access.returnOrigins` is shown as "(none)". These keys are owner-only (except
  `portal.customCapabilities`): read-only without `config:security`.
- Platform configuration: a change of `portal.site`, `portal.url` or `portal.cors.allowedOrigins` is checked on
  every core before the confirmation (`validateOnly`); the cores that would no longer accept the address the portal
  is opened from (409 `would-lock-out`) are named and the change is not asked, with the offer to add that origin to
  `portal.cors.allowedOrigins` first. A removal of their store value (no check ahead exists for it) shows what each
  core reads once it is removed, from its files; the core asked still refuses a removal that would lock the portal
  out. A core marked unavailable is not asked, and the confirmation says so.
- Platform configuration: "Take over from the files" per section (`POST /system/admin/platform-config/seed`): this
  core's values of the keys without a store value are copied to the platform store, for every core. Only the keys
  the administrator may write are offered (one refused key would refuse the whole request); the other cores are
  read first and a key one of them reads with another value is shown before the copy. The core's answer says what
  it copied and why it skipped the others (a default of the release, no local value, already in the store).
- Platform configuration: a store value another core does not apply (a site it does not serve) is named per core.
- Mail: a template that carries a one-time secret (the reset, verification and welcome mails, the email challenge,
  the transfer mails with their links, and any stored template naming a secret variable) is shown read-only without
  `config:security`, with the reason; the owner stores or deletes it with a recent second factor. The core's
  refusals are shown. Each stored template says whether it carries a secret, and when the core does not use it
  (refused at load), why. The `oauth-review-decision` mail and the `text` part are offered.

### Changed

- Server snapshot and configuration key descriptions taken from open-pryv.io `75f08e4d` (master): the route
  `POST /system/admin/platform-config/seed`, whose method always asks a recent second factor.
- A 409 `would-lock-out` answer is no longer read as "changed since this page was read".

## 0.6.0 - 2026-12-03

Platform configuration foundations. Which cores need a restart, with "Apply on all cores" (a rolling restart of the
workers, core after core), the history of changes with revert, the core's check of a value before the confirmation,
owner-only keys, each core's configuration files report, its release and whether the cores hold the same secrets.
On a DNS-topology platform the portal finds a core for `/system` calls by itself. For the core release that adds
restart tracking, the change history, the configuration files report and secret fingerprints (2.0.0-rc.99); every
new field is optional and the contract stays 1, so a page keeps working against 2.0.0-rc.98. Checked with the mock
API and the contract test against that core's sources. The default entry of core 2.0.0-rc.99.

### Added

- Platform configuration: "Restart needed" lists the cores whose workers started before a change of a value read
  at start (`restartPending`), with "Apply on all cores": the workers of each core are restarted one core after
  the other (`POST /system/admin/core/restart-workers`, progress from `GET` of the same path), each core checked
  out of the list before the next, and the first restart that fails stops the run. A core that cannot be reached
  (not listed, marked unavailable, or not answering) is left out and the others go on. A request whose answer does
  not come (503 with `noAnswer`) is never repeated: the core's state says whether it started, and
  `masterStartedAt` whether the service restarted meanwhile (which applies the change too). Cores whose service
  must restart on its host (`hostRestartPending`) are named. Needs `cores:write`; read-only otherwise.
- Platform configuration: "History of changes" (`GET /system/admin/platform-config/history`), newest first, with
  Revert: the value a change replaced is written back through the normal write (confirmed, with the revision
  read), or the store value removed when there was none. Sensitive changes show a fingerprint at most, the changes
  of a key the core does not know show no value; neither can be reverted.
- Platform configuration: before the confirmation the core checks the value (`validateOnly`, sent in the body so
  that a core without it refuses the parameter instead of writing): schema, cross-check and permission refusals
  are shown in the form. Owner-only keys need `config:security`.
- Effective configuration: "Configuration files" per core, from the core's files report: the lines that can be
  removed, that can move to the platform store, that stay in the files, with the reason. No value is shown; a core
  without the report (an earlier release, or a report that failed) says so.
- Overview: each core's release, and "Shared secrets" for the owner (`config:security`): whether every core holds
  the same platform-wide secrets, compared by fingerprint, and which cores differ. A secret not set or too weak is
  not published by its core.

### Changed

- Server snapshot taken from open-pryv.io (`8591059b`): the routes `GET /system/admin/platform-config/history` and
  `GET` / `POST /system/admin/core/restart-workers`, the owner-only permission `config:security`, and the methods
  that ask for a second factor. The mock routes are no longer marked planned, the mock owner holds
  `config:security`. The effective configuration's key descriptions are taken from `1f8d4417`.

### Fixed

- DNS topology without `platform.apiRoot` (the portal served as `https://<site>.<domain>/`): `/system/*` calls
  no longer go to `https://reg.<domain>/`, where a core answers 404. The portal finds a core at boot: its own
  origin when a core answers `/system/setup/status` there, else the first core of the platform's hostings
  (`GET /hostings` on the API root) that answers, never a `reg.`, `access.` or `mfa.` host. Service info and
  registration stay on the API root; an explicit `platform.apiRoot` still wins.
- Effective configuration: the "i" of a key no longer shows the end of the previous key's description (27 keys).

## 0.5.0 - 2026-12-02

Administration pages tuned for daily use, and the DNS zone. A second factor set up from the portal when
administrators need one, an account menu, the accounts list searched per core with its own columns, the effective
configuration as a tree with key descriptions, platform configuration sections that fold, editors in dialogs, the
whole window width with the navigation in view, and a DNS page that shows the platform's whole zone (the bare
domain, MX and CAA records, the configuration files' entries, where each core stands) with the core's lockdown of
`dns:zone` respected. The OAuth review words the team-member refusals of the core. Checked with the mock API and
the contract test against the core's sources of 2.0.0-rc.98. The default entry of core 2.0.0-rc.98.

### Added

- DNS records: the page shows the platform's whole zone, read through the current core.
  - The bare domain: each type with where it comes from (the platform store, the core's configuration files, or
    generated), editors for A, AAAA, MX, TXT and CAA, NS and SOA under "Advanced", "Take over from the files" and
    "Back to the files". Changing it needs the owner's permission `dns:zone`.
  - MX and CAA records in the record dialog, next to A, AAAA, CNAME and TXT.
  - "Applied on": after a write every core is asked to reload the records (`POST /system/admin/dns/refresh`) and
    each one's digest (`GET /system/admin/dns/zone`) says whether it serves the current records, still serves the
    previous ones, did not confirm or runs no DNS server, with a retry per core.
  - A CAA set that would stop the certificate renewal, or an NS set that would delegate the zone away, is
    explained and sent again only once confirmed. Cores of an earlier release grey out the bare domain, MX and CAA.
  - The static entries of each core's configuration files, with their state against the platform store, and "Move
    to the platform" (`dns:zone`); the names the platform answers itself; a core whose DNS domain differs from the
    recorded one is shown in red.

- When administrators must sign in with a second factor and the sign-in used none, the admin entry, the claim page
  (which now says the code was not used and stays valid until it expires) and the setup step "First administrator"
  link the account app's second-factor page (`<account>account/security?username=<name>`, new tab), then say to sign
  out and sign in again, with a Sign out button on the shell pages. The account app is the service info's `account`
  URL, accepted only as an absolute https URL; without one the page says to use the account settings, with no link.
  Modules get it as `usePortal().accountAppUrl` (optional) and build its pages with `accountAppPage()`.
- The signed-in username in the header opens an account menu when the platform names an account app: "My roles"
  (with an admin session), "Open account management" (`<account>account/`, new tab) and "Sign out" (the header's
  Sign out button stays). Keyboard: Enter, Space or ArrowDown open it on its first item, the arrows, Home and End
  move, Escape closes it and gives the focus back, Tab or a press outside closes it. Without an account app the
  username stays as before.
- Accounts: the search bar picks the cores to search (all by default; a core left out is not called), the page size
  (25 to 1000, the core's maximum) and, when a single core is selected, "List all" lists every matching account of
  that core (pages of 1000 until its total). A "Columns" chooser adds or removes columns among the fields the cores'
  lists carry (username, email, language, account id, core, and any other field a core sends); the username column
  stays. Fan-out modules can narrow `useFanOut` to some cores with its new optional third argument (core ids).
- Effective configuration: the keys are a tree of their dotted groups (closed by default, "Expand all" / "Collapse
  all", a group shows its key count). "Filter" matches key names and what they do (a key's description or a group's
  above it); "Only keys" matches names only; a filter opens the groups holding a match. An "i" column opens what a
  group or key does (its description under its name, and as the button's tooltip). The descriptions are the
  comments of the core's `config/default-config.yml`, collected by `node scripts/config-docs.mjs <open-pryv.io
  checkout> [--ref <commit>] [--check]` into `src/modules/config-effective/config-docs.json` (loaded with the keys, as
  a chunk of its own).
- `Column.className` (contract table): classes of a column's header and cells.
- A core's lockdown may refuse a permission's own acts whatever the roles (`lockdown.permissions.refused` in the
  portal context, from open-pryv.io 2.0.0-rc.98): modules get it as `PortalContext.refusedPermissions`
  (optional). When it refuses `dns:zone`, the DNS page shows the bare domain and the configuration files' entries
  read-only, even for an owner, and says why; a write the core refuses with `admin-lockdown-permission` is told
  the same way.

### Changed

- Effective configuration: the key and value columns share the width (long keys and values wrap anywhere), "From"
  and "Scope" do not wrap.
- Mail and Platform configuration: a template or a key opens in a dialog over the list (it opened below a long
  list, out of sight, so "Edit" seemed to do nothing); its confirmation shows over it. `Modal` takes `wide` (an
  editor: wider, scrolls inside).
- Platform configuration: each section is the root of its keys and folds away; an "i" column opens what a key does
  (the portal's own text for the platform-store keys, the core's configuration comment for the others, also in the
  Registration and Account policy sections); key names never break, the value takes the rest of the width.
- DNS records: the record form opens in a dialog; each type is a row with a "Type" list of the types the core serves
  for runtime records (A, AAAA, CNAME, TXT, and MX and CAA) and its values field after it (hint and example adapted to the type);
  "Add a type" adds another (each type once per name), "Remove" takes one off.
- The page uses the whole window width (`--layout-max: none`; a theme may set a cap). Effective configuration: key
  names never break inside, the value takes the rest of the width.
- The navigation menu stays in view while the page scrolls (wide screens) and scrolls on its own when taller than the
  window.
- Server snapshot taken from open-pryv.io 2.0.0-rc.98 (`3647be2d`): the DNS zone routes (`GET
  /system/admin/dns/zone` and `POST /system/admin/dns/refresh`, permission `dns:read`) and the `dns:zone`
  permission (the owner's only, a platform-wide write), which the DNS page uses; their mock routes are no longer
  marked planned, and the mock owner holds `dns:zone`. The effective configuration's key descriptions are taken
  from the same commit.
- Server snapshot taken from open-pryv.io 2.0.0-rc.97 (`57b61fe5`): the managed storage routes
  (`/system/admin/managed-storage/...`, accounts and retained data), the `managedStorage:read`, `managedStorage:write`
  and `managedStorage:delete` permissions (write and delete ask for a recent second factor) and the `managedStorage`
  capability, offered only when the core's managed storage is active. No route the portal calls changed. No module
  uses them yet.
- OAuth review: the refusals for a team member of the account the act is about, which the core gives from
  open-pryv.io 2.0.0-rc.98 (`member-of-owner`, `membership-unverified`), are worded like the other conflict
  reasons instead of the generic text; the mock API refuses them too.
- OAuth review: the refusals for an active delegate of a team member of the account the act is about, which the
  core gives from open-pryv.io 2.0.0-rc.98 (`delegate-of-member`, `member-delegation-unverified`), are worded the
  same way; the mock API refuses them for the members on the owner's home core, as the core does.
- `scripts/server-snapshot.mjs` reads every route list an area file exports, and a list made of other lists
  (`...OTHER_ROUTES`), as the core's managed storage file does.

## 0.4.0 - 2026-12-01

Publishing for a group account as its delegate, and the administration follow-ups of 0.3.0: an account erasure
card, the review acts decided on the home core of the account they are about (with the separation of duties the
core enforces), the client list filtered and counted by the core, the first administrator's account created from
the setup step, the refusals of an account that has a delegate, and a server snapshot that fails instead of
guessing. Checked against the core's default branch with the mock API and the contract test; the two-core
home-core search and the delegate refusals were not exercised against a live core (the core refuses an
account with a delegate since 2.0.0-rc.95). The default entry of core 2.0.0-rc.96.

### Added

- Developer space: act for a publisher account as its delegate. When the signed-in account is an active delegate
  of other accounts (a group account, for example), the header offers a "Publisher" choice
  (`GET <apiEndpoint>delegations/controlled`, read on the first entry into the developer space; a core that
  answers 404 shows no choice). Picking an account asks the core for a delegate token on it
  (`POST <apiEndpoint>delegations/controlled/<username>/token`); the developer pages then work on that account.
  - The token is owner-equivalent on the account acted for and shared with the delegate's other clients: it is
    held in memory only (never `sessionStorage`, `localStorage`, a URL, a log line or an error message), obtained
    again after a reload, and never logged out (sign-out, the idle lock and an ended session drop it; the
    personal token is logged out as before). Only the choice (the signed-in and acted-for usernames) is kept in
    this tab's `sessionStorage`, restored for the same signed-in account only, removed at sign-out.
  - The answer's endpoint is parsed, its user-info part dropped, and refused unless it is a host of the platform;
    the token used is the answer's `token` only. Before anything else is sent with it, `access-info` must answer a
    personal access whose `delegation` names the account picked and the signed-in account as its delegate, and
    whose marker (`clientData.delegation`) is a `delegate-pat` of the relationship listed; anything missing fails.
  - While acting, the developer modules' `api.account()` sends only the paths the developer pages use, each with
    its methods: the developer API (`oauth-apps...`, `oauth-publisher`, `oauth-publisher/request`), `access-info`,
    `delegations/delegates` read, and the account's whole `events`, `streams` and `accesses` (read) API. A path
    with whitespace or a control character (refused by every API call of the shell too), a body that is not JSON,
    and any other path are refused before a request (`acting-path-refused`, `acting-body-refused`). The admin
    space and the setup steps always call the signed-in account.
  - No module sees a token: the `access-info` answer (which holds the token it was called with) loses `token` and
    any `apiEndpoint` before a module gets it, for the personal token too.
  - A banner on every developer page names the account acted for and the delegate, with "Back to my account".
    A switch remounts the developer pages (a secret shown once, a loaded draft or a form never crosses accounts),
    pages wait while a publisher opens, and a page left can no longer call (`publisher-changed`).
  - A call the core answers 401 or 403 `invalid-access-token` gets one new token and one retry, for the same
    signed-in account and the same account only (a renewal is never shared with, nor repeated on, another
    account); a renewed token that fails the check, or that the core refuses as well, ends acting, told (no
    loop of new tokens). Only a 404 or 410 of the token route ends acting ("your delegation for X ended"); any
    other failure, the `access-info` check included, is told and changes nothing. A list that cannot be read says so and offers to read it again. Two relationships with one
    username (on two hosts) are told apart.
  - Picking another publisher replaces the developer page at once (what was typed and not saved is lost).
  - Confirmations (withdraw, replace the secret, testers, submit, delete, end membership) name the account
    acted for and the delegate; the publisher page says the validation request and the terms acceptance are made
    for that account and recorded in the delegate's name, and, when not acting, how to let another account manage
    the publisher (make it a delegate). A waiting submission says who submitted it (you, you as a delegate,
    another delegate by name from `GET delegations/delegates`, a delegate, the account's owner). An application
    the core does not know says it may belong to another publisher account when the header offers one.
  - A delegate ends a team member's membership as the owner does (the core accepts the revoke). An act the core
    keeps to the owner (`delegation-grant-requires-owner`) is told as such.
- Contract: `usePortal().publisher` (`{ username, acting: { delegateUsername, relId } | null, canSwitch }`,
  developer space only, optional and additive; the contract version is unchanged).
- Mock API: the default scenario's `developer` is a delegate of the group account `acme`; delegate tokens act as
  the controlled account on its endpoint only, with the core's `access-info` shape; the account's delegates route.
- Setup: the first administrator's account can be created from the portal. With registration closed while setup
  is pending (the default), the step's sign-in offers to create the account with the setup session
  (`POST <root>users`, `Authorization: SetupSession`), then signs it in; the token in the registration answer is
  never read.
- Accounts: an "Erase account" card for holders of `users:erase` (`POST /system/admin/users/erase`): a dry run
  names the account (canonical name and id), the erasure needs that name typed and carries the dry run's `userId`; step-up through the shell, home core named by the core asked once,
  deletion guard objections said with how to lift them, administrator deletions switched off said as such.
- Apps review: the client list sends the `level`, `region` and `owner` filters to the core and shows its `total`;
  an older core refusing them is filtered in the browser as before. A metadata-document client is listed, opened
  and suspended by its row key, its document URL shown as text (a link only for `http(s)`, `noopener
  noreferrer`). A publisher's page lists its apps through the `owner` filter, each with a confirmed suspend.
- Apps review: the registration policy line links to the configuration's Apps section for an administrator who
  may read it.
- Server snapshot: `methodStepUp`, the methods that ask for a recent second factor themselves; the contract test
  takes it from there instead of a hand list. Regenerated from the core's default branch: the account erasure
  route, `users:erase` (owner only) and its method step-up are served, no mock route is planned any more.
- An account with a delegate (or a pending delegation request) is not used for administration: the core refuses
  it the administrator session, its renewal and step-up, a role claim, the first-administrator step and a role
  grant (400 `data.id: account-has-delegate`). The sign-in page, the step-up prompt and "my roles", the claim
  page (the code is not used), the setup step and the administrators page say so and how to lift it; a session
  whose renewal was refused so says why when it ends. Contract: `ApiError.accountHasDelegate` and
  `ApiError.accountHoldsAdminRole` (additive). Mock API: `withDelegate` (the default scenario's `acme`).

### Changed

- Apps review: approve, withdraw, resume, submission approve and reject and publisher decisions are sent to the
  home core of the account they are about. A core answering 421 `not-home-core` is not asked again for that
  client or publisher while the page is open; the home core is remembered once an answer proves it (a success,
  a stale row, a conflict refusal other than `own-account`, a 503 `review-conflict-unavailable`) and forgotten
  only when it answers 421 or cannot be reached. A 404 from a core other than the current one (the roles do not
  reach it) moves the search on and is named at the end, instead of "gone". 403 `review-conflict-of-interest`
  says why (own account, delegate of the owner, unverified delegate); 503 `review-conflict-unavailable` is a
  retryable error, never a pass. Suspend stays on the current core.
- Apps review: an act whose core failed (a server error, a network failure) says that its outcome is not known
  and to reload and check, never "nothing was changed".
- Administrators: a role grant is written by the core that answered the account lookup (the account's home
  core). Its 404 is read from the answer: the account is not on that core, or the administrator's roles do not
  allow granting there; an answer that says neither names both.
- Accounts: the erasure itself is sent only to the core the check named; a core that now names another home core
  asks for a new check, and a 2xx that does not confirm the erasure says it may be done.
- Setup: once the first administrator's account is created, its form closes and says so (a sign-in that then
  fails is told in the sign-in form above).
- An administrator session whose renewal was refused because the account has a delegate is not renewed again.
- Configuration: a write always carries the revision read (`ifRev`); the retry without it for an older core is
  gone. A key the core marks `sensitive` is never shown (table, summary, form).
- Invitation tokens: while new tokens are shown, a portal link asks first (as closing the tab already did).
- Accounts: the external-id release reads the 404's `data.id` (`unknown-external-id`) and moves on past a core
  answering 400 with `data.homeCoreUrl`, keeping the older answers' handling.
- Wording: acting for another publisher account, the texts name that account instead of "you" / "your".

### Fixed

- The icon link no longer 404s after a route change (it was resolved against the new address).
- Claim page: the "sign in with your second factor" refusal no longer stays after signing in again with it.
- App team: an ended membership leaves the list at once (the core removes it a moment after the revoke).
- Apps review: characters a reviewer cannot see in a client's fields (redirect URIs, names, the registration
  list, a submission's diff) are shown as `<U+...>`: controls, every format character (direction marks and
  overrides, zero-width space and joiners, word joiner, byte order mark, soft hyphen, tag characters), the line
  and paragraph separators and the filler letters, so a reordered or padded URL cannot pass for another; the
  registration list says that an approval covers the review digest fields only. A linked URL whose host the text
  does not show (an international name) shows the link's host next to it. "1 client matches."
- Audit: the hint about searched names no longer says the core redacts them only "from its next release".
- Server snapshot: every source is read without its comments (as the language reads them: a `//` or `/*` in a
  string or a regular expression is text), so a comment in a list, the route table or an accept list is never read
  as names; the snapshot now fails when a name does not have its kind's shape (permission, capability, role,
  method id, path, accepted credential), when a permission used is not listed, and when a method file refuses with
  `{ stepUp: true }` but none of its methods is found asking for it.
- Mocks follow the core's final shapes: the erasure's `userId` bounds, guard objections (a guard that cannot
  decide has no `id`) and an erasure already running; the review conflict's messages, the 503's
  `data.check`, and a developer's client naming no owner refused as `delegation-unverified`.

### Known limits

- A group account's team members (a membership access) still cannot act for it from the portal: the core refuses
  them the developer API (403), and they draft with the events API on the group's account.
- The header choice is a plain list (no search past a few dozen accounts).
- A core release that lists a metadata-document client by its URL (before the list answered `metadataUrl`):
  such a client still cannot be opened from the portal there.
- The erase card, the review acts' home-core routing and the list filters need a core release that serves them:
  an older core answers as before (the card is not offered without `users:erase`, the acts are decided by the
  current core, the filters run in the browser). The delegate refusals come with a later core release; an older
  core does not refuse an account with a delegate.

## 0.3.1 - 2026-12-01

### Fixed

- Roles: granting a role to an account of another core. The grant form read the account on its home core but sent
  the grant to the core serving the portal, which now writes a grant for its own accounts only and answers 404
  for any other. The grant is now sent to the core that answered the lookup, and a 404 there says the account is
  not on that core. Single-core platforms are unchanged. Needs open-pryv.io 2.0.0-rc.95 or later for the server
  side of the rule; works with earlier cores as before.

## 0.3.0 - 2026-11-30

The developer space (apps, team, publisher, review thread) and the review of developers' submissions, with
everything from 0.2.0 (tagged, never published). Checked against a real core in delegated mode; the two-core
home-core search (a submission read on another core) was not exercised.

### Added

- Developer space modules (they were registered stubs in 0.2.0). They work on the signed-in account (its personal
  token), and say "not available on this platform" without calling anything unless the core's portal settings
  say `developer.registration: delegated` (a core answering 451 `unavailable-method` is told the same way):
  - `my-apps`: the account's applications (level, status, review state, limits); creation of a registry client
    (name, redirect URIs: https or plain http on a loopback host only, scope, audiences, client authentication,
    refresh tokens, application type, links, contacts), checked as the core checks them before the call; a
    client secret answered by the core is shown once, in the page's state only (never in storage, the address or
    a log line; a warning before leaving the tab), and gone when closed or when the page is left. An
    application's page: what users see at consent (level, publisher name), the review request (withdraw), the
    credentials (secret replaced with an overlap of none, one hour, one day or seven days, shown once), the
    latest draft of the app's stream (`oauth-app/draft`, edited, saved as an event, its changes against the live
    app, submitted as read: event id and `modified` time, so a draft changed since is refused), the testers
    (the whole list replaced, the team's tester proposals added only by the owner), the trail, deletion typed to
    confirm. Refusals of the core told by id: suspended or not validated publisher, terms not accepted,
    registration refused (the core's problems), draft changed or gone, unknown testers, limits with the wait.
  - `publisher`: the publisher row (validation, name, regions, developer terms accepted), the platform's policy
    and limits, the request for a validation with the name asked for and the current terms version (accepted
    first), the acceptance of new terms by a validated publisher, the decisions, and the decision notices the
    core wrote in the account.
  - `review-thread`: an application's review state (from the developer API) and its thread: the reviewers'
    decisions and the team's messages (`oauth-app/message`, written as plain events of the app's stream).
  - `app-team`: the app's team stream (created when absent), the members whose group membership reaches it
    (level, who approved, since), ending a membership (a confirmed `consent/revoke-cmc`), and how a member joins.
  - Decision notices (`oauth-app/decision`, `oauth-publisher/decision`) are shown only when the core wrote them
    (`createdBy` and `modifiedBy` both `system`): events of these types written or edited by an access (a team
    member) are left out and counted.
  - A draft is shown before it is submitted value by value: every field it changes, the live value then the
    draft's, in full (also the fields the form does not edit, such as `jwks`, `softwareId` or a localized name's
    other languages), on the page and in the confirmation, with who last saved it (this portal, or another access
    of the account). Saving over a draft a team member saved since the page read it is refused, and the new
    version is shown.
  - The app's stream is named by its client id, as the core names it: two applications with one display name,
    or a sibling stream holding the name, no longer stop a draft, a message or a team stream from being written
    (a stream is taken as "already there" only when the core's conflict names its id).
  - Events are read one type per query, in pages (at most 1000 per type): many events of one type (a team
    member's tester proposals, look-alike notices on an app stream) no longer hide another type's; the page says
    when older events were not read.
  - A client secret stays shown when reading the application again fails after a replacement; a secret answered
    next to an application the page cannot read is still shown; a link of the portal clicked while a secret is
    shown asks first; a change of the address to another application never carries a shown secret over.
  - The audiences an application may list are offered as choices from the platform's list when the core answers
    it (`oauthPublisher.get` `audiences`); an audience the platform no longer offers stays shown, marked. A core
    that does not answer them gets a free-text field, and the hint says to ask the platform's operator.
  - The form checks a few more of the core's rules before any call: no control character in a redirect URI, no
    fragment in a logo URL, at most 100 scope tokens, contacts of at most 256 characters. The developer terms
    are linked only when their address is an https URL.
- `oauth-review`: a developer's submission (`oauth-review/submission#id=<clientId>`), read on the owner's home
  core: the page asks the cores it reaches, the current one first, when a core answers 421 `not-home-core`, and
  sends the acts to the core that answered. A core that cannot be reached (network, server error) does not end
  the search (the page names the cores it could not ask), cores listed as unavailable are asked last, and the
  core that answered is remembered per client in memory for the life of the page (never stored), so each view
  asks the others at most once. Each core asked that is not the home core records a refused read in its trail.
  The reviewed fields it changes (live, then submitted), whether it is
  already live, the client approving it would leave; approval with the submitted digest, offered only while the
  draft still gives it, is the version submitted and lists only audiences still offered; rejection with a
  reason (an applied submission rejected stays live: the page says to suspend the client); a submission whose
  draft is gone or refused is rejected with the digest the client row holds. The queue marks clients waiting
  with a submission and the client page links to it.
- Mock API: the developer space's account routes (developer API, events, streams, accesses) and the
  submission routes; the default mock platform delegates app registration. The mock's `access-info` answers an
  `id`, its streams refuse a sibling's name as the core does, its events answer `skip` and one event by id, and
  its publisher answer lists `audiences`.

### Known limits

- The developer space acts on the signed-in account only: a group account's delegates and members cannot act for
  it from the portal yet (sign in as the group account itself).
- On a core that does not answer the audiences (`oauthPublisher.get` without `audiences`), the developer types
  them and asks the platform's operator for the list; the core still refuses any audience it does not offer.
- The browser's back and forward buttons are not held while a client secret is shown (closing or reloading the
  tab, and the portal's own links, are): the panel says to close it first.

### Changed

- Server snapshot taken from open-pryv.io `cb079b1f` (the submission routes).

### Fixed

- Sign-in works on a core without DNS: the service info is read at `reg/service/info` when `service/info` answers
  404 (a dnsLess core serves it there only); before, every sign-in failed with "Unknown user "service"".
- App team: "Approved by" shows the owner or the delegate as the core records them (`approvedBy` null for the
  owner, the delegation marker for a delegate), and a membership's teams no longer count the core's collector
  stream below the app stream.

## 0.2.0 - 2026-11-30

### Added

- Administration modules (they were registered stubs in 0.1.0):
  - `roles` (Administrators): every administrator grant of the platform, revocation of one grant, a role
    granted at a scope to an existing account, and the invitation of a new administrator with a one-time
    administrator code (confirmed first, as a danger for the owner role).
  - `users` (Accounts), one section per core: accounts with a username prefix search and pages; an account's
    page on its core (selection in the URL fragment, name checked): information (read on request, recorded),
    second-factor reset, pending auto-deletion reset, removal of the platform registration; release of an
    external id claimed by the wrong account, tried on each listed core, telling an admin-gate refusal ("needs a
    grant made on that core") from "no account holds this id".
  - `audit` (Administration trail), one section per core: filters (time, act, who, what, account name for
    administrators who may read accounts), pages, continuation of a stopped search.
  - `erasures`: the erasure ledger per core, with pages, and the lookup of one account by id or name.
  - `config-effective` (Effective configuration): each core's digests compared, a core's keys on request, JSON
    download.
  - `setup`: the setup steps on the setup session (checks, first administrator, finish), then the after-setup
    checklist.
  - `config` (Platform configuration): editor of the keys the platform store holds (source, lock, pin, not
    applied here, step-up, when a change applies, cores still on an older revision, keys read at boot), every
    write confirmed and sent with the revision read; registration and account policy shown read-only.
  - `mail` (templates and a test mail), `certs` (validity and a forced renewal), `ext-id-ns` (external id
    namespaces), `cli-only` (what stays on the command line, with the exact commands, adding a core included).
  - `oauth-review`: review queue (clients waiting for a reviewer, pending publishers), every client with filters
    (level, status, origin, region) and pages, one client with its current level, review digest, held changes
    and trail, and the acts approve (with the digest shown; a changed client is refused and read again), withdraw
    the review, suspend, resume; publishers with their apps, trail and decisions. Every act is confirmed in a
    built-in dialog with its reason. The after-setup checklist's "Apps" entry opens the queue.
  - `invitations`: the platform's invitation tokens by id with their consumed state (a usable token seeded from
    the configuration on a core without a key to list it is shown without an id and is not deletable; the
    account that used a token only for a platform-wide reader); create 1 to 100 tokens (optional description),
    shown once with a copy action and a "not shown again" notice, a warning when the answer could not be read
    in full and before leaving the tab; delete by id; the core's refusal to delete the last token is explained.
  - `observability`: the telemetry settings (enabled, endpoint, reporting interval, app name, log level) with
    where each value comes from, the OTLP headers as set or not set only; changes confirmed value by value,
    applied at each core's restart, a recent second factor asked by the core; a value this core's files
    override is said to apply to the other cores; the two header refusals explained, the stored headers
    removed with an endpoint change only behind a confirmation that restates the change; this core's
    event-types and audit status.
  - `dns`: the runtime DNS records of the platform's zone; add, replace and delete with a confirmation and a
    recent second factor; ACME challenge records listed without an act, and the core's refusals (a name an
    account holds, a reserved name: an ACME challenge record or a name the platform answers itself) explained.
- Still registered stubs (routes, requirements, nav, mock routes; placeholder pages): the developer modules
  `my-apps`, `app-team`, `publisher`, `review-thread`, and the submission page of `oauth-review`.
- Step-up prompt: an admin call refused with 403 `{ stepUp: true }` first tries the step-up with the current
  sign-in, else asks for the password (and the second-factor code) in a built-in dialog, signs in again,
  confirms the step-up on the home core and repeats the call once; cancelling rejects the call with
  `ApiError` id `step-up-cancelled` (the core's refusal in `data.cause`).
- Shell pages `claim` (redeem an administrator code, `POST /system/admin/roles/claim`, then open the admin
  session), `my-roles` (grants, what they give on the current core and why not, local policy, step-up state,
  from `GET /system/admin/session`) and `after-setup` (checklist built from the modules' `afterSetup` entries;
  an entry whose module is switched off or not available on this core is greyed with the reason; opening or
  skipping an entry ticks it, kept in this browser per platform, the only use of `localStorage`).
- Setup session in the shell: the `setup` page takes the setup code (`POST /system/setup/session`); setup steps
  call `api.setup()` and `api.setupFirstAdmin()`, use `usePortal().setup`, and mark the routes that need a
  signed-in account with `signIn: true`; they need no admin session and declare no permission.
- UI kit in the contract: `Button`, `FormField`, `TextInput`, `Select`, `TextArea`, `Notice`, `Table`, `Modal`,
  `ConfirmDialog`, `useConfirm()` (with `typeToConfirm`), `CoreSection`, `ModulePlaceholder`; a test refuses
  `window.confirm`, `alert` and `prompt` in application code. The modal keeps the focus inside (Tab cycles,
  Escape closes, the focus returns); with a dialog over another, only the top one handles keys.
- Fan-out helper `useFanOut()` and `FanOut`: one call and one section per listed core; a core answering 404
  says the administrator's roles do not reach it.
- `ApiError` exported by the contract, with `notHere` (404 from the admin gate); `serverNames` (roles and
  their permissions, permissions, capabilities, step-up and platform-only permissions).
- `selectionPath(path, selection)` and `useSelection()` in the contract: what a page is about goes in the URL
  fragment of the portal's own page.
- Module mocks: `src/modules/<id>/mock.ts` with `defineMock()`, found by the mock API on its own, checked by a
  test against the core's route table (method, path, permission; `planned` for routes the core does not serve
  yet), never in a regular build. The mock covers claim codes, the setup session, step-up freshness, local
  policy and denied permissions. A mock route may declare `stepUp` when the core's method asks for a recent
  second factor (a test ties it to the core's methods), and `check()`, the method's own checks, run before the
  step-up as the core does.
- `scripts/server-snapshot.mjs`: snapshot of the core's administration contract (route table, permission,
  capability and role names, step-up and platform-only permissions) in `src/shell/server-snapshot.json`;
  `src/shell/serverNames.ts` reads it, and tests check the modules, the shell's calls and the mocks against it.
- Modules may require a platform's own capability names (`x-<name>`, `portal.customCapabilities`).
- Core portal settings may carry `developer: { registration, whoMayRegister }`; modules read it as
  `usePortal().developer`.

### Changed

- The portal context follows a core's lockdown: `lockdown` comes from `lockdown.capabilities` (the top-level
  entries were read before, so a real core's lockdown was ignored), and `PortalContext` gains `lockdownKeys`
  (`lockdown.platformConfig.readonly`), `denied` (from `subject.denied`) and `localPolicy`. Additive: contract 1.
- Gates: a capability locked `hidden` says so although the core leaves it out of `capabilities`; a permission
  this core's local policy refuses says so.
- The Pages layout (`scripts/pages-layout.mjs`) refuses a build whose `404.html` is not the static page; a
  test serves the laid-out tree with Pages semantics and checks that an unknown path, also under a version
  directory, answers 404 with the root `404.html`.
- HTTP client: a 2xx `text/plain` answer that is not a JSON object is given as its text (an empty one as an
  empty text), and an error answer whose `error` is a string keeps it as the message.
- `api.account()` and `api.setup()` return a rejected promise for a call refused before any request, as
  `api.admin()` does, instead of throwing.

### Security

- A page's selection (account name, core, client id, publisher id) is in the URL fragment of the portal's own
  address, never in its query string, so it is not sent with page requests (hosted-site proxy, static host,
  access logs) nor in a Referer.
- The API client never follows a redirect unless the call sets `redirect` itself, so a credential header never
  travels where an answer points; a redirect answer is `ApiError` status 0 with the id `redirected`.
- A step-up after a new sign-in ends the personal token it replaces, and a new token whose step-up failed is
  ended too.

## 0.1.0 - 2026-11-27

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
