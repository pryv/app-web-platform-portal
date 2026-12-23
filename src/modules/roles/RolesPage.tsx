import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  Button,
  FormField,
  Notice,
  Select,
  Table,
  TextInput,
  Time,
  formatTime,
  serverNames,
  useConfirm,
  usePortal,
  type ConfirmOptions,
  type CoreRef,
} from "../../contract";
import { SCOPE_RE, grantNotHere, homeCoreUrlOf, isLastOwner, isUnreachable, type ClaimCode, type Grant, type RoleEntry } from "./api";

type Translate = ReturnType<typeof useTranslation>["t"];

/** The clock, read in event handlers only. */
const nowMs = () => Date.now();

/** The text of a refusal, with the cases this page knows. */
function refusal(err: unknown, t: Translate, core?: string): string {
  if (isLastOwner(err)) return t("lastOwner");
  if (isUnreachable(err)) return t("unreachable", { core: core ?? "" });
  if (err instanceof ApiError) {
    if (err.stepUpRequired || err.id === "step-up-cancelled") return t("stepUpNeeded");
    if (err.notHere) return t("notHere");
    if (err.accountHasDelegate) return t("hasDelegate");
    if (err.status === 429) return t("tooMany");
  }
  return err instanceof Error ? err.message : String(err);
}

interface Row {
  key: string;
  entry: RoleEntry;
  grant: Grant;
}

/**
 * Administrators: every role row of the platform (`GET /system/admin/roles`,
 * read on the current core: the rows are platform-wide), revocation of one
 * grant, a grant to an existing account, and the invitation of a new
 * administrator with a one-time administrator code.
 */
export default function RolesPage() {
  const { t } = useTranslation("roles");
  const { api, context, core, username: me } = usePortal();
  const permissions = context?.permissions ?? [];
  const canGrant = permissions.includes("roles:grant");
  const canMint = permissions.includes("claimCodes:mint") && (context?.capabilities.includes("claimCodes") ?? false);
  const [dialog, confirm] = useConfirm();
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  const [listed, setListed] = useState<{ key: string; rows?: RoleEntry[]; error?: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const key = `${core?.id ?? ""}:${round}`;

  useEffect(() => {
    let live = true;
    api
      .admin<{ roles: RoleEntry[] }>("admin/roles")
      .then((body) => live && setListed({ key, rows: body.roles }))
      .catch((err: unknown) => live && setListed({ key, error: refusal(err, t, core?.id) }));
    return () => {
      live = false;
    };
  }, [api, key, t, core?.id]);
  const current = listed?.key === key ? listed : null;

  const rows: Row[] = (current?.rows ?? []).flatMap((entry) =>
    entry.grants.map((grant) => ({ key: `${entry.userId}|${grant.role}|${grant.scope}`, entry, grant })),
  );

  async function revoke(row: Row) {
    const name = row.entry.username ?? row.entry.userId;
    const own = me != null && row.entry.username != null && row.entry.username.toLowerCase() === me.toLowerCase();
    // An owner grant, or the administrator's own grant, may lock people out: the name is typed.
    const typed = own || row.grant.role === "owner";
    const ok = await confirm({
      title: t("revoke.title", { role: row.grant.role, name }),
      message: (
        <>
          <p className="mb-2">{t("revoke.message", { role: row.grant.role, scope: row.grant.scope, name })}</p>
          {own && <p className="mb-2 font-medium">{t("revoke.own")}</p>}
          <p>{t("revoke.undo")}</p>
        </>
      ),
      confirmLabel: t("revoke.confirm"),
      tone: "danger",
      typeToConfirm: typed ? name : undefined,
    });
    if (!ok) return;
    setNotice(null);
    const query = new URLSearchParams({ role: row.grant.role, scope: row.grant.scope });
    try {
      await api.admin(`admin/roles/${encodeURIComponent(row.entry.userId)}?${query.toString()}`, { method: "DELETE" });
      setNotice({ tone: "success", text: t("revoke.done", { role: row.grant.role, scope: row.grant.scope, name }) });
      reload();
    } catch (err) {
      setNotice({ tone: "danger", text: refusal(err, t, core?.id) });
    }
  }

  return (
    <section>
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 max-w-prose text-muted">{t("intro")}</p>
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && (
        <Notice tone="danger">
          <p>{current.error}</p>
          <Button variant="secondary" className="mt-2" onClick={reload}>
            {t("retry")}
          </Button>
        </Notice>
      )}
      {current?.rows != null && (
        <Table<Row>
          caption={t("list.caption")}
          rows={rows}
          rowKey={(r) => r.key}
          empty={t("list.empty")}
          columns={[
            {
              key: "account",
              header: t("col.account"),
              render: (r) => (
                <>
                  {r.entry.username ?? <span className="text-muted">{t("list.notOnThisCore")}</span>}
                  <span className="block text-sm text-muted">{r.entry.userId}</span>
                </>
              ),
            },
            { key: "role", header: t("col.role"), render: (r) => r.grant.role },
            {
              key: "scope",
              header: t("col.scope"),
              render: (r) => (r.grant.scopeState === "orphan" ? `${r.grant.scope} (${t("list.orphan")})` : r.grant.scope),
            },
            { key: "via", header: t("col.via"), render: (r) => `${r.grant.via} (${r.grant.grantedBy})` },
            { key: "grantedAt", header: t("col.grantedAt"), render: (r) => <Time ms={r.grant.grantedAt} /> },
            { key: "expiresAt", header: t("col.expires"), render: (r) => <Time ms={r.grant.expiresAt} fallback={t("never")} /> },
            {
              key: "actions",
              header: <span className="sr-only">{t("col.actions")}</span>,
              label: t("col.actions"),
              render: (r) =>
                canGrant ? (
                  <Button
                    variant="danger-outline"
                    onClick={() => void revoke(r)}
                    aria-label={t("revoke.button", { role: r.grant.role, scope: r.grant.scope, name: r.entry.username ?? r.entry.userId })}
                  >
                    {t("revoke.short")}
                  </Button>
                ) : null,
            },
          ]}
        />
      )}
      {canMint && <InviteForm confirm={confirm} />}
      {canGrant && <GrantForm onGranted={reload} confirm={confirm} />}
    </section>
  );
}

/** Invite an administrator: a one-time code for a role at a scope (`POST /system/admin/claim-codes`). */
function InviteForm(props: { confirm: (options: ConfirmOptions) => Promise<boolean> }) {
  const { t } = useTranslation("roles");
  const { api, core } = usePortal();
  const [role, setRole] = useState("viewer");
  const [scope, setScope] = useState("platform");
  const [ttl, setTtl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minted, setMinted] = useState<ClaimCode | null>(null);
  const scopeOk = SCOPE_RE.test(scope.trim());
  const ttlMinutes = ttl.trim() === "" ? null : Number(ttl);
  const ttlOk = ttlMinutes == null || (Number.isInteger(ttlMinutes) && ttlMinutes >= 1 && ttlMinutes <= 1440);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // Whoever enters the code gets the role: confirmed first, as a danger for the owner role.
    const ok = await props.confirm({
      title: t("invite.confirmTitle", { role, scope: scope.trim() }),
      message: t(role === "owner" ? "invite.confirmOwner" : "invite.confirmMessage", { role, scope: scope.trim() }),
      confirmLabel: t("invite.submit"),
      tone: role === "owner" ? "danger" : "primary",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setMinted(null);
    try {
      const body: Record<string, unknown> = { role, scope: scope.trim() };
      if (ttlMinutes != null) body.ttlMinutes = ttlMinutes;
      const answer = await api.admin<{ claimCode: ClaimCode }>("admin/claim-codes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setMinted(answer.claimCode);
    } catch (err) {
      setError(refusal(err, t, core?.id));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded border border-divider bg-card p-4" aria-labelledby="roles-invite">
      <h2 id="roles-invite" className="mb-2 text-lg font-medium">
        {t("invite.title")}
      </h2>
      <p className="mb-3 max-w-prose text-muted">{t("invite.intro")}</p>
      {error != null && <Notice tone="danger">{error}</Notice>}
      {minted != null && <OneTimeCode code={minted} onClose={() => setMinted(null)} />}
      <FormField label={t("field.role")}>
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          {serverNames.roles.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label={t("field.scope")} hint={t("field.scopeHint")} error={scopeOk ? null : t("field.scopeInvalid")}>
        <TextInput value={scope} onChange={(e) => setScope(e.target.value)} autoComplete="off" />
      </FormField>
      <FormField label={t("field.ttl")} hint={t("field.ttlHint")} error={ttlOk ? null : t("field.ttlInvalid")}>
        <TextInput value={ttl} onChange={(e) => setTtl(e.target.value)} inputMode="numeric" autoComplete="off" />
      </FormField>
      <Button type="submit" disabled={busy || !scopeOk || !ttlOk || minted != null}>
        {t("invite.submit")}
      </Button>
    </form>
  );
}

/** The administrator code just made: shown once, with a copy action; gone when closed or when the page is left. */
function OneTimeCode(props: { code: ClaimCode; onClose: () => void }) {
  const { t } = useTranslation("roles");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const { code } = props;
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return (
    <div role="region" aria-label={t("invite.panel")} className="mb-4 rounded border border-danger bg-card p-4">
      <p>{t("invite.done", { role: code.role, scope: code.scope, at: formatTime(code.expiresAt) })}</p>
      <p className="mt-1 font-mono text-lg break-all" data-testid="claim-code">
        {code.code}
      </p>
      <Notice tone="warning">{t("invite.once")}</Notice>
      {copy === "copied" && <p role="status" className="mb-2 text-sm">{t("invite.copied")}</p>}
      {copy === "failed" && <p role="status" className="mb-2 text-sm">{t("invite.copyFailed")}</p>}
      <div className="flex flex-wrap gap-2">
        {clipboard != null && (
          <Button
            onClick={() => {
              clipboard.writeText(code.code).then(
                () => setCopy("copied"),
                () => setCopy("failed"),
              );
            }}
          >
            {t("invite.copy")}
          </Button>
        )}
        <Button variant="secondary" onClick={props.onClose}>
          {t("invite.close")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Grant a role to an existing account: its id is read on its home core
 * (`GET /system/admin/roles/by-username/:username`, which names the home
 * core when asked elsewhere), then `PUT /system/admin/roles/:userId`.
 */
function GrantForm(props: { onGranted: () => void; confirm: (options: ConfirmOptions) => Promise<boolean> }) {
  const { t } = useTranslation("roles");
  const { api, core, cores } = usePortal();
  const [username, setUsername] = useState("");
  const [role, setRole] = useState("viewer");
  const [scope, setScope] = useState("platform");
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const scopeOk = SCOPE_RE.test(scope.trim());
  const expiresAt = expires === "" ? null : new Date(expires).getTime();
  // In the future: checked at submit (and by the core).
  const expiresOk = expiresAt == null || Number.isFinite(expiresAt);

  /** The account's role row, read on its home core, and that core. */
  async function lookUp(name: string): Promise<{ entry: RoleEntry; home: CoreRef }> {
    const path = `admin/roles/by-username/${encodeURIComponent(name)}`;
    if (core == null) throw new ApiError(0, "signed-out", "no core");
    try {
      return { entry: (await api.adminOn<{ role: RoleEntry }>(core, path)).role, home: core };
    } catch (err) {
      const url = homeCoreUrlOf(err);
      if (url == null) throw err;
      const home: CoreRef | undefined = cores.find((c) => c.url.replace(/\/?$/, "/") === url.replace(/\/?$/, "/"));
      if (home == null) throw new ApiError(0, "foreign-core", t("grant.homeNotListed"));
      return { entry: (await api.adminOn<{ role: RoleEntry }>(home, path)).role, home };
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    if (expiresAt != null && expiresAt <= nowMs()) {
      setNotice({ tone: "danger", text: t("field.expiresInvalid") });
      return;
    }
    const name = username.trim().toLowerCase();
    const ok = await props.confirm({
      title: t("grant.confirmTitle", { role, name }),
      message: t("grant.confirmMessage", { role, scope: scope.trim(), name, at: formatTime(expiresAt, { fallback: t("never") }) }),
      confirmLabel: t("grant.submit"),
    });
    if (!ok) return;
    setBusy(true);
    let looked: { entry: RoleEntry; home: CoreRef } | null = null;
    try {
      looked = await lookUp(name);
      // The core writing a grant must hold the account: the one that answered the lookup.
      await api.adminOn<{ role: RoleEntry }>(looked.home, `admin/roles/${encodeURIComponent(looked.entry.userId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role, scope: scope.trim(), expiresAt }),
      });
      setNotice({ tone: "success", text: t("grant.done", { role, scope: scope.trim(), name }) });
      props.onGranted();
    } catch (err) {
      let text: string;
      if (err instanceof ApiError && err.notHere) {
        if (looked == null) text = t("grant.unknown", { name });
        else {
          // The core's 404 says which: the account is not one of its own, or its admin gate refused (no `roles:grant` there).
          const why = grantNotHere(err);
          text = t(why === "account" ? "grant.notOnCore" : why === "gate" ? "grant.notAllowedOn" : "grant.notOnCoreOrNotAllowed", { name, core: looked.home.id });
        }
      } else text = refusal(err, t, looked?.home.id ?? core?.id);
      setNotice({ tone: "danger", text });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded border border-divider bg-card p-4" aria-labelledby="roles-grant">
      <h2 id="roles-grant" className="mb-2 text-lg font-medium">
        {t("grant.title")}
      </h2>
      <p className="mb-3 max-w-prose text-muted">{t("grant.intro")}</p>
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <FormField label={t("field.username")}>
        <TextInput value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" required />
      </FormField>
      <FormField label={t("field.grantRole")}>
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          {serverNames.roles.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label={t("field.grantScope")} hint={t("field.scopeHint")} error={scopeOk ? null : t("field.scopeInvalid")}>
        <TextInput value={scope} onChange={(e) => setScope(e.target.value)} autoComplete="off" />
      </FormField>
      <FormField
        label={t("field.expires")}
        hint={
          <>
            {expiresAt != null && Number.isFinite(expiresAt) && <span className="block" data-testid="expires-utc">{t("field.expiresUtc", { at: formatTime(expiresAt) })}</span>}
            {t("field.expiresHint")}
          </>
        }
        error={expiresOk ? null : t("field.expiresInvalid")}
      >
        <TextInput type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
      </FormField>
      <Button type="submit" disabled={busy || username.trim() === "" || !scopeOk || !expiresOk}>
        {t("grant.submit")}
      </Button>
    </form>
  );
}
