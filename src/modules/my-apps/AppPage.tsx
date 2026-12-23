import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Button, Checkbox, FormField, Modal, Notice, Select, Table, TextArea, useConfirm, usePortal, useSelection, type Column } from "../../contract";
import {
  appName,
  appStreamId,
  createEvent,
  deleteApp,
  ensureAppStream,
  EVENT_TYPES,
  getApp,
  getEvent,
  getPublisher,
  ownAccessId,
  registrationOf,
  rotateSecret,
  setTesters,
  streamEvents,
  submitApp,
  updateEventContent,
  withdrawApp,
  type App,
  type AppLogEntry,
  type DevEvent,
  type Registration,
} from "./devApi";
import { devErrorText, formatTime, NS, paths, proposedUsernames, useLoad } from "./logic";
import { ActingNote, DeveloperGate, DevError, LevelBadge, Loading, OtherPublisherHint, SecretPanel, ShownValue, SubmittedBy, WindowFull } from "./parts";
import { AUTH_METHODS, changedFields, formOf, formProblems, registrationFromForm } from "./registration";
import RegistrationFields from "./RegistrationFields";

/**
 * One application (`apps/app#id=<clientId>`): what users see at consent, its
 * review state, its credentials, its draft (edit, save, submit), its testers
 * and its trail.
 *
 * A draft is an `oauth-app/draft` event of the app's stream in this account
 * (team members may write it too): it changes nothing until the owner (or a
 * delegate) submits it, and what is submitted is the version this page read
 * (`draftModified`): a draft changed since is refused (409 `draft-changed`).
 */
export default function AppPage() {
  const { t } = useTranslation(NS);
  const id = useSelection().get("id") ?? "";
  return (
    <DeveloperGate>
      <section>
        <p className="mb-2">
          <Link to={paths.apps()} className="text-primary underline">
            {t("app.back")}
          </Link>
        </p>
        {/* Keyed by the id: a fragment change to another app starts afresh (a shown secret is never carried over). */}
        {id === "" ? <Notice tone="warning">{t("app.noId")}</Notice> : <AppView key={id} id={id} />}
      </section>
    </DeveloperGate>
  );
}

type Outcome = { tone: "success" | "warning" | "danger"; text: string };

function AppView(props: { id: string }) {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const navigate = useNavigate();
  const loaded = useLoad(() => getApp(api, props.id), [props.id]);
  const drafts = useLoad(() => streamEvents(api, appStreamId(props.id), EVENT_TYPES.draft), [props.id]);
  const proposals = useLoad(() => streamEvents(api, appStreamId(props.id), EVENT_TYPES.testerProposal), [props.id]);
  const publisher = useLoad(() => getPublisher(api), []);
  const own = useLoad(() => ownAccessId(api).catch(() => null), []);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [dialog, confirm] = useConfirm();

  // The secret panel comes first and stays while the app is read again, or
  // when that read fails: a secret just answered is never dropped by a reload.
  const panel = secret != null ? <SecretPanel clientId={props.id} secret={secret} onClose={() => setSecret(null)} /> : null;
  const read = loaded.data ?? loaded.last;
  if (read == null) {
    return (
      <>
        {panel}
        {outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
        {loaded.error != null ? (
          <>
            <DevError error={loaded.error} />
            <OtherPublisherHint error={loaded.error} />
          </>
        ) : (
          <Loading />
        )}
      </>
    );
  }
  const app: App = read;
  const name = appName(app);
  const secretBasic = app.registration.tokenEndpointAuthMethod === "client_secret_basic";

  async function run(act: () => Promise<Outcome | null>) {
    setBusy(true);
    setOutcome(null);
    try {
      const done = await act();
      if (done != null) setOutcome(done);
    } catch (err) {
      setOutcome({ tone: "danger", text: devErrorText(t, err) });
    } finally {
      setBusy(false);
      loaded.reload();
      drafts.reload();
      proposals.reload();
    }
  }

  async function withdraw() {
    const message = (
      <>
        <p>{t("pending.withdrawBody")}</p>
        <ActingNote />
      </>
    );
    if (!(await confirm({ title: t("pending.withdrawTitle", { name }), message, confirmLabel: t("pending.withdraw") }))) return;
    await run(async () => {
      const r = await withdrawApp(api, app.clientId);
      return { tone: r.withdrawn ? "success" : "warning", text: t(r.withdrawn ? "pending.withdrawn" : "pending.nothing") };
    });
  }

  async function remove() {
    const ok = await confirm({
      title: t("delete.title", { name }),
      message: (
        <>
          <p>{t("delete.body")}</p>
          <ActingNote />
        </>
      ),
      confirmLabel: t("delete.confirm"),
      tone: "danger",
      typeToConfirm: app.clientId,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteApp(api, app.clientId);
      navigate(paths.apps());
    } catch (err) {
      setOutcome({ tone: "danger", text: devErrorText(t, err) });
      setBusy(false);
    }
  }

  return (
    <>
      {panel}
      {outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {loaded.error != null && <Notice tone="warning">{t("app.reloadFailed")}</Notice>}
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{name}</h1>
      <p className="mb-3 text-muted">
        <code className="break-all">{app.clientId}</code>
      </p>
      <nav aria-label={t("app.links")} className="mb-4 flex flex-wrap gap-4">
        <Link to={paths.team(app.clientId)} className="text-primary underline">
          {t("app.team")}
        </Link>
        <Link to={paths.review(app.clientId)} className="text-primary underline">
          {t("app.thread")}
        </Link>
      </nav>

      <ConsentPreview app={app} />

      <h2 className="mb-2 mt-4 text-lg font-medium">{t("pending.title")}</h2>
      {app.pending != null ? (
        <div className="mb-3">
          <p className="mb-2">{t("pending.waiting", { when: formatTime(app.pending.submittedAt) })}</p>
          <SubmittedBy by={app.pending.by} />
          <p className="mb-2 text-sm text-muted">{t(app.reviewStands ? "pending.heldHint" : "pending.appliedHint")}</p>
          <Button variant="secondary" disabled={busy} onClick={withdraw}>
            {t("pending.withdraw")}
          </Button>
        </div>
      ) : (
        <p className="mb-3 text-muted">{t(app.reviewStands ? "pending.noneReviewed" : "pending.none")}</p>
      )}

      <h2 className="mb-2 mt-4 text-lg font-medium">{t("credentials.title")}</h2>
      <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="font-medium">{t("credentials.clientId")}</dt>
        <dd className="break-all">
          <code>{app.clientId}</code>
        </dd>
        <dt className="font-medium">{t("credentials.method")}</dt>
        <dd>{t(`form.authMethods.${String(app.registration.tokenEndpointAuthMethod ?? "none")}`, { defaultValue: String(app.registration.tokenEndpointAuthMethod) })}</dd>
        {secretBasic && (
          <>
            <dt className="font-medium">{t("credentials.secret")}</dt>
            <dd>{t(app.hasSecret ? "credentials.secretSet" : "credentials.secretNone")}</dd>
          </>
        )}
        {app.previousSecretExpiresAt != null && (
          <>
            <dt className="font-medium">{t("credentials.previous")}</dt>
            <dd>{t("credentials.previousUntil", { when: formatTime(app.previousSecretExpiresAt) })}</dd>
          </>
        )}
      </dl>
      {secretBasic && (
        <Button variant="secondary" disabled={busy || secret != null} onClick={() => setRotating(true)}>
          {t("credentials.rotate")}
        </Button>
      )}
      {rotating && (
        <RotateDialog
          name={name}
          onClose={() => setRotating(false)}
          onRotate={(keep) =>
            run(async () => {
              setRotating(false);
              const r = await rotateSecret(api, app.clientId, keep);
              setSecret(r.clientSecret);
              return { tone: "success", text: t("credentials.rotated") };
            })
          }
        />
      )}

      <h2 className="mb-2 mt-6 text-lg font-medium">{t("draft.title")}</h2>
      <p className="mb-2 text-sm text-muted">{t("draft.intro")}</p>
      {drafts.error != null && <DevError error={drafts.error} />}
      {drafts.data != null && <WindowFull full={drafts.data.full} />}
      {drafts.data != null && !own.loading && (
        <DraftEditor
          key={draftKey(drafts.data.events[0], app)}
          app={app}
          draft={drafts.data.events[0] ?? null}
          ownAccess={own.data ?? null}
          audienceChoices={publisher.data?.audiences ?? null}
          busy={busy}
          run={run}
          confirm={confirm}
        />
      )}

      <Testers app={app} proposals={proposals.data?.events ?? []} full={proposals.data?.full === true} busy={busy} run={run} confirm={confirm} />

      <History log={app.statusLog} />

      <h2 className="mb-2 mt-6 text-lg font-medium">{t("delete.section")}</h2>
      <p className="mb-2 text-sm text-muted">{t("delete.hint")}</p>
      <Button variant="danger-outline" disabled={busy} onClick={remove}>
        {t("delete.button")}
      </Button>
    </>
  );
}

/** What a user sees at consent: the level, and the publisher's name once validated. */
function ConsentPreview(props: { app: App }) {
  const { t } = useTranslation(NS);
  const v = props.app.validation;
  return (
    <div className="mb-4 rounded border border-divider bg-card p-4" aria-label={t("preview.title")} role="group">
      <h2 className="mb-2 text-lg font-medium">{t("preview.title")}</h2>
      <p className="mb-1">
        {t("preview.shownAs")} <LevelBadge level={v.level} />
        {v.publisher != null && <span className="ml-2">{v.publisher.name != null ? t("preview.by", { name: v.publisher.name }) : t("preview.byUnnamed")}</span>}
      </p>
      <p className="mb-1 text-sm text-muted">{t(`preview.level.${v.level}`)}</p>
      <p className="text-sm text-muted">
        {t("preview.state", { status: t(`status.${props.app.status}`, { defaultValue: props.app.status }) })}
        {v.validatedAt != null && ` ${t("preview.validatedAt", { when: formatTime(v.validatedAt) })}`}
      </p>
    </div>
  );
}

/**
 * How long the current secret stays accepted after a replacement, in seconds.
 * One day by default: a live application keeps signing users in while it is
 * redeployed with the new secret. "Now" comes last and is warned about.
 */
const KEEP_CHOICES = [3600, 86400, 604800, 0] as const;
const KEEP_DEFAULT = 86400;

function RotateDialog(props: { name: string; onClose: () => void; onRotate: (keepPreviousSeconds: number) => void }) {
  const { t } = useTranslation(NS);
  const [keep, setKeep] = useState(String(KEEP_DEFAULT));
  const now = keep === "0";
  return (
    <Modal
      open
      title={t("credentials.rotateTitle", { name: props.name })}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t("credentials.cancel")}
          </Button>
          <Button variant={now ? "danger" : "primary"} onClick={() => props.onRotate(Number(keep))}>
            {t("credentials.rotateConfirm")}
          </Button>
        </>
      }
    >
      <p className="mb-3">{t("credentials.rotateBody")}</p>
      <ActingNote />
      <FormField label={t("credentials.keep")}>
        <Select value={keep} onChange={(e) => setKeep(e.target.value)}>
          {KEEP_CHOICES.map((s) => (
            <option key={s} value={String(s)}>
              {t(`credentials.keepOptions.${s}`)}
            </option>
          ))}
        </Select>
      </FormField>
      {!now && <p className="-mt-2 mb-3 text-sm text-muted">{t("credentials.keepLeak")}</p>}
      {now && (
        <Notice tone="warning">
          <span data-testid="rotate-now-warning">{t("credentials.keepNowWarning")}</span>
        </Notice>
      )}
    </Modal>
  );
}

type Run = (act: () => Promise<Outcome | null>) => Promise<void>;
type Confirm = ReturnType<typeof useConfirm>[1];

/** The draft editor starts afresh when the draft read changes (another version, or none). */
function draftKey(draft: DevEvent | undefined, app: App): string {
  return draft != null ? `${draft.id}:${draft.modified}` : `live:${app.updatedAt}`;
}

/**
 * Every field the draft changes, the live value then the draft's, in full:
 * also the fields the form does not show (`jwks`, `softwareId`, a localized
 * name's other languages...). What is submitted is this, not the form.
 */
function DraftChanges(props: { live: Registration; draft: Registration; fields: string[] }) {
  const { t } = useTranslation(NS);
  const rows = props.fields.map((field) => ({ field }));
  const value = (reg: Registration, field: string) => (reg as Record<string, unknown>)[field];
  const columns: Column<{ field: string }>[] = [
    { key: "field", header: t("draft.diff.field"), render: (r) => <code>{r.field}</code> },
    { key: "live", header: t("draft.diff.live"), render: (r) => <ShownValue value={value(props.live, r.field)} /> },
    { key: "draft", header: t("draft.diff.draft"), render: (r) => <ShownValue value={value(props.draft, r.field)} /> },
  ];
  return <Table caption={t("draft.diff.caption")} columns={columns} rows={rows} rowKey={(r) => r.field} />;
}

/** Who last saved the draft: this portal's access, or another one (a team member). */
function DraftAuthor(props: { draft: DevEvent; ownAccess: string | null }) {
  const { t } = useTranslation(NS);
  const by = props.draft.modifiedBy ?? "?";
  if (props.ownAccess != null && by === props.ownAccess) return <p className="mb-2 text-sm text-muted">{t("draft.byYou")}</p>;
  return <Notice tone="warning">{t(props.ownAccess != null ? "draft.byOther" : "draft.byUnknown", { access: by })}</Notice>;
}

/** The latest draft of the app's stream (or the live registration when none): edit, save, submit. */
function DraftEditor(props: {
  app: App;
  draft: DevEvent | null;
  ownAccess: string | null;
  audienceChoices: readonly string[] | null;
  busy: boolean;
  run: Run;
  confirm: Confirm;
}) {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const { app, draft } = props;
  const draftRegistration: Registration | null =
    draft != null && draft.content != null && typeof draft.content === "object" && !Array.isArray(draft.content) ? registrationOf(draft.content as Record<string, unknown>) : null;
  const base = draftRegistration ?? app.registration;
  const [form, setForm] = useState(() => formOf(base));
  const [shown, setShown] = useState(false);
  const [requestReview, setRequestReview] = useState(true);
  const edited = registrationFromForm(form, base);
  const dirty = changedFields(base, edited).length > 0;
  const problems = formProblems(form);
  const changes = draftRegistration != null ? changedFields(app.registration, draftRegistration) : [];
  const live = app.registration.tokenEndpointAuthMethod === "client_secret_basic";
  const methods = live ? ["client_secret_basic"] : AUTH_METHODS.filter((m) => m !== "client_secret_basic");

  const save = () =>
    props.run(async () => {
      const content = registrationFromForm(form, base);
      if (draft != null && draftRegistration != null) {
        // Not over a version saved since this page read it (a team member's): the page reads it again instead.
        const now = await getEvent(api, draft.id);
        if (now == null || now.modified !== draft.modified) return { tone: "warning", text: t("draft.changedMeanwhile") };
        await updateEventContent(api, draft.id, content);
      } else await createEvent(api, await ensureAppStream(api, app.clientId), EVENT_TYPES.draft, content);
      return { tone: "success", text: t("draft.saved") };
    });

  async function submit() {
    if (draft == null || draft.modified == null || draftRegistration == null) return;
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    const ask = app.reviewStands ? true : requestReview;
    const ok = await props.confirm({
      title: t("draft.submitTitle", { name: appName(app) }),
      message: (
        <>
          <p className="mb-2">{t(app.reviewStands ? "draft.submitHeld" : ask ? "draft.submitApplyReview" : "draft.submitApply")}</p>
          <DraftAuthor draft={draft} ownAccess={props.ownAccess} />
          {changes.length > 0 ? <DraftChanges live={app.registration} draft={draftRegistration} fields={changes} /> : <p className="text-sm">{t("draft.same")}</p>}
          <ActingNote />
        </>
      ),
      confirmLabel: t("draft.submit"),
    });
    if (!ok) return;
    const read = { eventId: draft.id, modified: draft.modified };
    await props.run(async () => {
      const r = await submitApp(api, app.clientId, read, ask);
      const key = r.applied && r.pending ? "draft.doneAppliedPending" : r.applied ? "draft.doneApplied" : "draft.donePending";
      return { tone: "success", text: t(key) };
    });
  }

  return (
    <div className="mb-4 rounded border border-divider bg-card p-4">
      {draft == null ? (
        <p className="mb-2 text-sm">{t("draft.none")}</p>
      ) : draftRegistration == null ? (
        <Notice tone="warning">{t("draft.unreadable")}</Notice>
      ) : (
        <>
          <p className="mb-2 text-sm">
            {t("draft.savedAt", { when: formatTime(draft.modified != null ? draft.modified * 1000 : null) })}{" "}
            {changes.length > 0 ? t("draft.changes", { fields: changes.join(", ") }) : t("draft.same")}
          </p>
          <DraftAuthor draft={draft} ownAccess={props.ownAccess} />
          {changes.length > 0 && (
            <div className="mb-3" data-testid="draft-changes">
              <DraftChanges live={app.registration} draft={draftRegistration} fields={changes} />
            </div>
          )}
        </>
      )}
      <RegistrationFields
        form={form}
        onChange={setForm}
        problems={problems}
        shown={shown}
        authMethods={methods}
        disabled={props.busy}
        audienceChoices={props.audienceChoices}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={props.busy || (!dirty && draftRegistration != null)} onClick={save}>
          {t("draft.save")}
        </Button>
        {!app.reviewStands && <Checkbox className="text-sm" checked={requestReview} onChange={(e) => setRequestReview(e.target.checked)} label={t("draft.requestReview")} />}
        <Button disabled={props.busy || dirty || draftRegistration == null} onClick={submit}>
          {t("draft.submit")}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted">{dirty ? t("draft.saveFirst") : t(app.reviewStands ? "draft.heldHint" : "draft.applyHint")}</p>
    </div>
  );
}

function Testers(props: { app: App; proposals: DevEvent[]; full: boolean; busy: boolean; run: Run; confirm: Confirm }) {
  const { t } = useTranslation(NS);
  const { api, publisher } = usePortal();
  const [text, setText] = useState(props.app.testers.join("\n"));
  const names = [...new Set(text.split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter((s) => s !== ""))];
  const changed = names.join(",") !== props.app.testers.join(",");
  const add = (more: string[]) => setText([...new Set([...names, ...more])].join("\n"));

  async function save() {
    const ok = await props.confirm({
      title: t("testers.confirmTitle"),
      message: (
        <>
          <p>{names.length > 0 ? t("testers.confirmBody", { names: names.join(", ") }) : t("testers.confirmEmpty")}</p>
          <ActingNote />
        </>
      ),
      confirmLabel: t("testers.save"),
    });
    if (!ok) return;
    await props.run(async () => {
      const app = await setTesters(api, props.app.clientId, names);
      setText(app.testers.join("\n"));
      return { tone: "success", text: t("testers.saved") };
    });
  }

  return (
    <div className="mb-4">
      <h2 className="mb-2 mt-6 text-lg font-medium">{t("testers.title")}</h2>
      {/* The publisher account is always a tester; acting for it, the delegate is not: name the account. */}
      <p className="mb-2 text-sm text-muted">{publisher?.acting != null ? t("testers.introFor", { account: publisher.username }) : t("testers.intro")}</p>
      <FormField label={t("testers.list")} hint={t("testers.listHint")}>
        <TextArea rows={3} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} disabled={props.busy} />
      </FormField>
      <Button variant="secondary" disabled={props.busy || !changed} onClick={save}>
        {t("testers.save")}
      </Button>
      {props.proposals.length > 0 && (
        <div className="mt-3">
          <h3 className="mb-1 font-medium">{t("testers.proposals")}</h3>
          <ul className="space-y-1">
            {props.proposals.map((p) => {
              const proposed = proposedUsernames(p.content);
              const missing = proposed.filter((u) => !names.includes(u));
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{proposed.length > 0 ? proposed.join(", ") : t("testers.proposalEmpty")}</span>
                  <span className="text-muted">{formatTime(p.time * 1000)}</span>
                  {missing.length > 0 && (
                    <Button variant="secondary" disabled={props.busy} onClick={() => add(missing)}>
                      {t("testers.add")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-sm text-muted">{t("testers.proposalsHint")}</p>
        </div>
      )}
      <WindowFull full={props.full} />
    </div>
  );
}

function History(props: { log: AppLogEntry[] }) {
  const { t } = useTranslation(NS);
  const rows = [...props.log].reverse().map((e, i) => ({ ...e, key: String(i) }));
  const columns: Column<AppLogEntry & { key: string }>[] = [
    { key: "at", header: t("history.at"), render: (e) => formatTime(e.at) },
    { key: "act", header: t("history.act"), render: (e) => t(`history.acts.${e.reason}`, { defaultValue: e.reason }) },
    { key: "change", header: t("history.change"), render: (e) => (e.from === e.to ? e.to : t("history.changeTo", { from: e.from, to: e.to })) },
    {
      key: "note",
      header: t("history.note"),
      render: (e): ReactNode => [e.note, e.fields?.length ? t("history.fields", { fields: e.fields.join(", ") }) : null].filter(Boolean).join(" ") || "-",
    },
  ];
  return (
    <>
      <h2 className="mb-2 mt-6 text-lg font-medium">{t("history.title")}</h2>
      <Table columns={columns} rows={rows} rowKey={(e) => e.key} empty={t("history.empty")} />
    </>
  );
}
