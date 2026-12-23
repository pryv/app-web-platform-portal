import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, Checkbox, FormField, Notice, Table, TextArea, formatTimeS, useConfirm, usePortal, useSelection, type CoreRef } from "../../contract";
import {
  USERNAME_RE,
  coreAt,
  erasureRefusal,
  homeCoreUrlOf,
  isRedirect,
  isUnreachable,
  refusalReason,
  storageParts,
  type AutoDeletionReset,
  type ErasureAnswer,
  type UserInfo,
} from "./api";

type Translate = ReturnType<typeof useTranslation>["t"];

function refusal(err: unknown, t: Translate, core: CoreRef): string {
  if (isRedirect(err) || homeCoreUrlOf(err) != null) return t("account.otherCore");
  if (isUnreachable(err)) return t("account.unreachable", { core: core.id });
  if (err instanceof ApiError) {
    if (err.stepUpRequired || err.id === "step-up-cancelled") return t("stepUpNeeded");
    if (err.notHere) return t("account.notHere");
    return err.message;
  }
  return t("account.failed", { message: err instanceof Error ? err.message : String(err) });
}

function Card(props: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4 rounded border border-divider bg-card p-4" aria-label={props.title}>
      <h2 className="mb-2 text-lg font-medium">{props.title}</h2>
      {props.children}
    </section>
  );
}

/**
 * One account, on its core (`users/account#core=<id>&username=<name>`, the
 * selection in the URL fragment): its information (an audited read, on
 * request), second-factor reset, auto-deletion reset, removal of its platform
 * registration. Every act goes to that core.
 */
export default function AccountPage() {
  const { t } = useTranslation("users");
  const { cores } = usePortal();
  const selection = useSelection();
  const raw = selection.get("username") ?? "";
  // A name the core would refuse is not offered any act (the confirmations would show it).
  const username = USERNAME_RE.test(raw) ? raw : "";
  const target = cores.find((c) => c.id === selection.get("core")) ?? null;
  return (
    <section>
      <p className="mb-2">
        <Link to="/users" className="text-primary underline">
          {t("account.back")}
        </Link>
      </p>
      {target == null || username === "" ? (
        <>
          <h1 className="mb-1 text-2xl font-medium">{t("account.untitled")}</h1>
          <Notice tone="danger">{t(raw !== "" && username === "" ? "account.badName" : "account.unknownCore")}</Notice>
        </>
      ) : (
        <>
          <h1 className="mb-1 text-2xl font-medium">{t("account.title", { username })}</h1>
          <Account key={`${target.id}:${username}`} core={target} username={username} />
        </>
      )}
    </section>
  );
}

function Account(props: { core: CoreRef; username: string }) {
  const { t } = useTranslation("users");
  const { core: current, context, readOnly } = usePortal();
  const { core, username } = props;
  // The current core's context says what this administrator may do there; on another core the server decides.
  const known = current?.id === core.id && context != null ? context : null;
  const may = (permission: string, capability: string) =>
    known == null ? true : known.permissions.includes(permission) && known.capabilities.includes(capability);
  const lockedOn = (capability: string) => readOnly || known?.lockdown[capability] === "readonly";
  return (
    <>
      <p className="mb-4 text-muted">{t("account.intro", { core: core.id })}</p>
      {known == null && <Notice>{t("account.otherCoreHint")}</Notice>}
      <Information core={core} username={username} />
      {may("users:resetMfa", "users") && <ResetMfa core={core} username={username} locked={lockedOn("users")} />}
      {may("autoDeletion:clear", "autoDeletion") && <ClearAutoDeletion core={core} username={username} locked={lockedOn("autoDeletion")} />}
      {may("users:delete", "users") && <RemoveRegistration core={core} username={username} locked={lockedOn("users")} />}
      {may("users:erase", "users") && <EraseAccount core={core} username={username} locked={lockedOn("users")} />}
    </>
  );
}

function Information(props: { core: CoreRef; username: string }) {
  const { t } = useTranslation("users");
  const { api } = usePortal();
  const [state, setState] = useState<{ info?: UserInfo; error?: string; busy?: boolean } | null>(null);
  const read = () => {
    setState({ busy: true });
    api
      .adminOn<{ userInfo: UserInfo }>(props.core, `user-info/${encodeURIComponent(props.username)}`)
      .then((body) => setState({ info: body.userInfo }))
      .catch((err: unknown) => setState({ error: refusal(err, t, props.core) }));
  };
  const info = state?.info;
  const storage = info?.storageUsed;
  const parts = storageParts(storage);
  return (
    <Card title={t("info.title")}>
      <p className="mb-2 max-w-prose text-muted">{t("info.recorded")}</p>
      {state?.error != null && <Notice tone="danger">{state.error}</Notice>}
      {info == null ? (
        <Button variant="secondary" onClick={read} disabled={state?.busy === true}>
          {t("info.read")}
        </Button>
      ) : (
        <>
          <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="font-medium">{t("info.lastAccess")}</dt>
            <dd>{formatTimeS(info.lastAccess, { fallback: t("info.never") })}</dd>
            <dt className="font-medium">{t("info.callsTotal")}</dt>
            <dd>{info.callsTotal}</dd>
            {parts.length > 0 ? (
              parts.map((p) => (
                <div key={p.name} className="contents">
                  <dt className="font-medium">{t("info.storagePart", { what: p.part == null ? p.name : t(`storage.${p.part}`) })}</dt>
                  <dd>{p.text}</dd>
                </div>
              ))
            ) : (
              <>
                <dt className="font-medium">{t("info.storage")}</dt>
                <dd>{String(storage ?? "-")}</dd>
              </>
            )}
          </dl>
          <Table<[string, number]>
            caption={t("info.perAccess")}
            rows={Object.entries(info.callsPerAccess)}
            rowKey={([name]) => name}
            columns={[
              { key: "access", header: t("info.access"), render: ([name]) => name || "-" },
              { key: "calls", header: t("info.calls"), render: ([, n]) => String(n) },
            ]}
          />
        </>
      )}
    </Card>
  );
}

function ResetMfa(props: { core: CoreRef; username: string; locked: boolean }) {
  const { t } = useTranslation("users");
  const { api } = usePortal();
  const [dialog, confirm] = useConfirm();
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  async function reset() {
    const ok = await confirm({
      title: t("mfa.confirmTitle", { username: props.username }),
      message: (
        <>
          <p className="mb-2">{t("mfa.confirmMessage", { username: props.username })}</p>
          <p>{t("mfa.undo")}</p>
        </>
      ),
      confirmLabel: t("mfa.submit"),
      tone: "danger",
    });
    if (!ok) return;
    setNotice(null);
    try {
      await api.adminOn(props.core, `users/${encodeURIComponent(props.username)}/mfa`, { method: "DELETE" });
      setNotice({ tone: "success", text: t("mfa.done", { username: props.username }) });
    } catch (err) {
      setNotice({ tone: "danger", text: refusal(err, t, props.core) });
    }
  }
  return (
    <Card title={t("mfa.title")}>
      {dialog}
      <p className="mb-2 max-w-prose text-muted">{t("mfa.intro")}</p>
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <Button variant="danger-outline" onClick={() => void reset()} disabled={props.locked}>
        {t("mfa.submit")}
      </Button>
    </Card>
  );
}

function ClearAutoDeletion(props: { core: CoreRef; username: string; locked: boolean }) {
  const { t } = useTranslation("users");
  const { api } = usePortal();
  const [dialog, confirm] = useConfirm();
  const [reason, setReason] = useState("");
  const [removeSetting, setRemoveSetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AutoDeletionReset | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await confirm({
      title: t(removeSetting ? "autoDeletion.confirmRemoveTitle" : "autoDeletion.confirmTitle", { username: props.username }),
      message: t(removeSetting ? "autoDeletion.confirmRemoveMessage" : "autoDeletion.confirmMessage"),
      confirmLabel: t("autoDeletion.submit"),
      tone: removeSetting ? "danger" : "primary",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const body: Record<string, unknown> = { username: props.username, reason: reason.trim() };
      if (removeSetting) body.removeSetting = true;
      setResult(
        await api.adminOn<AutoDeletionReset>(props.core, "admin/auto-deletion/clear", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          redirect: "manual",
        }),
      );
    } catch (err) {
      const why = refusalReason(err);
      if (why === "date-schedule" || why === "erasure-in-progress") setError(t(`autoDeletion.${why}`));
      else if (err instanceof ApiError && err.status === 409) setError(t("autoDeletion.claimed"));
      else setError(refusal(err, t, props.core));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t("autoDeletion.title")}>
      {dialog}
      <form onSubmit={submit}>
        <p className="mb-2 max-w-prose text-muted">{t("autoDeletion.intro")}</p>
        {error != null && <Notice tone="danger">{error}</Notice>}
        {result != null && (
          <Notice tone="success">
            <p>{t(result.cleared ? "autoDeletion.cleared" : "autoDeletion.unchanged")}</p>
            <p className="text-sm">
              {t("autoDeletion.was", { mode: result.was.mode, action: result.was.action, at: formatTimeS(result.was.deleteAt) })}
            </p>
            <p className="text-sm">
              {t("autoDeletion.now", { mode: result.autoDeletion.mode, action: result.autoDeletion.action, at: formatTimeS(result.autoDeletion.deleteAt) })}
            </p>
            <p className="text-sm">{t(`autoDeletion.notified.${result.notified}`)}</p>
          </Notice>
        )}
        <FormField label={t("autoDeletion.reason")} hint={t("autoDeletion.reasonHint")}>
          <TextArea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} disabled={props.locked} />
        </FormField>
        <Checkbox className="mb-3 max-w-prose" label={t("autoDeletion.removeSetting")} checked={removeSetting} onChange={(e) => setRemoveSetting(e.target.checked)} disabled={props.locked} />
        <Button type="submit" disabled={busy || props.locked || reason.trim() === ""}>
          {t("autoDeletion.submit")}
        </Button>
      </form>
    </Card>
  );
}

/**
 * `DELETE /system/users/:username?onlyReg=true`: removes the account's
 * platform-side fields (unique and indexed fields). The account and its data
 * stay on its core; the full erasure is the "Erase account" card below
 * (`users:erase`).
 */
function RemoveRegistration(props: { core: CoreRef; username: string; locked: boolean }) {
  const { t } = useTranslation("users");
  const { api } = usePortal();
  const [dialog, confirm] = useConfirm();
  const [previewed, setPreviewed] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger" | "info"; text: string } | null>(null);
  const path = (dryRun: boolean) =>
    `users/${encodeURIComponent(props.username)}?${new URLSearchParams({ onlyReg: "true", ...(dryRun ? { dryRun: "true" } : {}) }).toString()}`;

  async function preview() {
    setNotice(null);
    try {
      await api.adminOn(props.core, path(true), { method: "DELETE" });
      setPreviewed(true);
      setNotice({ tone: "info", text: t("registration.previewed", { username: props.username }) });
    } catch (err) {
      setNotice({ tone: "danger", text: refusal(err, t, props.core) });
    }
  }

  async function remove() {
    const ok = await confirm({
      title: t("registration.confirmTitle", { username: props.username }),
      message: t("registration.confirmMessage"),
      confirmLabel: t("registration.submit"),
      tone: "danger",
      typeToConfirm: props.username,
    });
    if (!ok) return;
    try {
      await api.adminOn(props.core, path(false), { method: "DELETE" });
      setNotice({ tone: "success", text: t("registration.done", { username: props.username }) });
      setPreviewed(false);
    } catch (err) {
      setNotice({ tone: "danger", text: refusal(err, t, props.core) });
    }
  }

  return (
    <Card title={t("registration.title")}>
      {dialog}
      <p className="mb-2 max-w-prose text-muted">{t("registration.intro")}</p>
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void preview()} disabled={props.locked}>
          {t("registration.preview")}
        </Button>
        <Button variant="danger-outline" onClick={() => void remove()} disabled={props.locked || !previewed}>
          {t("registration.submit")}
        </Button>
      </div>
    </Card>
  );
}

/** The account a dry run resolved the name to, on the core that answered it. */
interface CheckedErasure {
  core: CoreRef;
  userId: string;
  username: string;
  roleGrants: Array<{ role: string; scope: string }>;
}

/**
 * `POST /system/admin/users/erase` (`users:erase`, owners): erases the account
 * for good, on its home core. A dry run comes first: it runs every check
 * (second factor, home core, the account, the deletion guards) and answers the
 * account the name resolves to (canonical name and id), which the page shows.
 * The erasure then needs that name typed, and is sent with the dry run's
 * `userId`: if the name came to name another account meanwhile, the core
 * refuses it. A recent second factor is asked by the core (the shell's
 * step-up); a core that does not hold the account names its home core, where
 * the request goes once.
 */
function EraseAccount(props: { core: CoreRef; username: string; locked: boolean }) {
  const { t } = useTranslation("users");
  const { api, cores } = usePortal();
  const [dialog, confirm] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<CheckedErasure | null>(null);
  const [erased, setErased] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "danger" | "warning"; text: ReactNode } | null>(null);

  /** The call on `core`, or once on the home core it names when it is a listed core. */
  async function send(core: CoreRef, body: Record<string, unknown>): Promise<{ core: CoreRef; answer: ErasureAnswer }> {
    const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    try {
      return { core, answer: await api.adminOn<ErasureAnswer>(core, "admin/users/erase", init) };
    } catch (err) {
      const url = homeCoreUrlOf(err);
      if (url == null) throw err;
      const home = coreAt(cores, url);
      if (home == null || home.id === core.id) throw new ApiError(0, "home-core-not-listed", t("erase.homeNotListed"));
      return { core: home, answer: await api.adminOn<ErasureAnswer>(home, "admin/users/erase", init) };
    }
  }

  function told(err: unknown): { tone: "danger" | "warning"; text: ReactNode } {
    const why = erasureRefusal(err);
    if (why?.kind === "guard") {
      return {
        tone: "warning",
        text: (
          <>
            <p>{t(why.unavailable ? "erase.guardUnavailable" : "erase.guard", { guard: why.guard ?? why.id ?? "?" })}</p>
            <p className="text-sm">{why.message}</p>
            <p className="text-sm">{t(why.id === "last-owner" ? "erase.lift.lastOwner" : why.unavailable ? "erase.lift.retry" : "erase.lift.other")}</p>
          </>
        ),
      };
    }
    if (why != null) return { tone: "danger", text: t(`erase.refused.${why.kind}`) };
    if (err instanceof ApiError && err.id === "home-core-not-listed") return { tone: "danger", text: err.message };
    if (err instanceof ApiError && err.status === 403 && err.id?.startsWith("admin-lockdown")) return { tone: "danger", text: t("readOnly") };
    if (err instanceof ApiError && err.notHere) return { tone: "danger", text: t("erase.notHere") };
    return { tone: "danger", text: refusal(err, t, props.core) };
  }

  async function check() {
    setBusy(true);
    setNotice(null);
    setChecked(null);
    try {
      const { core, answer } = await send(props.core, { username: props.username, dryRun: true });
      const e = answer?.erasure;
      if (typeof e?.userId !== "string" || e.userId === "" || e.dryRun !== true) throw new ApiError(0, "invalid-answer", t("erase.badAnswer"));
      setChecked({ core, userId: e.userId, username: typeof e.username === "string" && e.username !== "" ? e.username : props.username, roleGrants: Array.isArray(e.roleGrants) ? e.roleGrants : [] });
    } catch (err) {
      setNotice(told(err));
    } finally {
      setBusy(false);
    }
  }

  async function erase() {
    if (checked == null) return;
    const ok = await confirm({
      title: t("erase.confirmTitle", { username: checked.username }),
      message: t("erase.confirmMessage", { username: checked.username, userId: checked.userId, core: checked.core.id }),
      confirmLabel: t("erase.submit"),
      tone: "danger",
      typeToConfirm: checked.username,
    });
    if (!ok) return;
    setBusy(true);
    setNotice(null);
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      // The dry run's account id: the core refuses if the name now names another account.
      body: JSON.stringify({ username: checked.username, userId: checked.userId }),
    };
    try {
      // Only to the core the check named (the dialog said so): a core naming another home core now means a new check.
      const answer = await api.adminOn<ErasureAnswer>(checked.core, "admin/users/erase", init);
      setChecked(null);
      if (answer?.erasure?.dryRun !== false) {
        // A 2xx that does not confirm: the account may be erased.
        setNotice({ tone: "warning", text: t("erase.unconfirmed", { username: checked.username, core: checked.core.id }) });
        return;
      }
      setErased(answer.userDeletion?.username ?? checked.username);
    } catch (err) {
      // Whatever the refusal, the next erasure starts from a new dry run.
      setChecked(null);
      setNotice(homeCoreUrlOf(err) != null ? { tone: "danger", text: t("erase.movedRecheck", { core: checked.core.id }) } : told(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t("erase.title")}>
      {dialog}
      <p className="mb-2 max-w-prose text-muted">{t("erase.intro")}</p>
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {erased != null ? (
        <Notice tone="success">{t("erase.done", { username: erased })}</Notice>
      ) : (
        <>
          {checked != null && (
            <Notice tone="warning">
              <p>{t("erase.checked", { username: checked.username, userId: checked.userId, core: checked.core.id })}</p>
              {checked.roleGrants.length > 0 && (
                <p className="text-sm">{t("erase.roles", { roles: checked.roleGrants.map((g) => `${g.role} @ ${g.scope}`).join(", ") })}</p>
              )}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void check()} disabled={props.locked || busy}>
              {t("erase.check")}
            </Button>
            <Button variant="danger-outline" onClick={() => void erase()} disabled={props.locked || busy || checked == null}>
              {t("erase.submit")}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
