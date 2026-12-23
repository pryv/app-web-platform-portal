import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, FormField, Notice, TextArea, usePortal, useSelection } from "../../contract";
import { appName, appStreamId, createEvent, ensureAppStream, EVENT_TYPES, getApp, streamEvents, type App } from "../my-apps/devApi";
import { devErrorText, formatTime, NS as DEV, paths, useLoad } from "../my-apps/logic";
import { AppPicker, DeveloperGate, DevError, LevelBadge, Loading, OtherPublisherHint, WindowFull } from "../my-apps/parts";
import { threadOf, type ThreadEntry as Entry } from "./thread";

/**
 * The team notes of an application (`apps/review#id=<clientId>`): the
 * reviewers' decisions and the team's messages, on the app's stream. The
 * messages are seen by the team only, never sent to the reviewers.
 *
 * A decision is shown only when the core wrote it: `createdBy` and
 * `modifiedBy` both `system`, a value no access can write. The team may
 * write events of the decision type there (and edit the core's): those are
 * not shown as decisions. The state of the application (status, level,
 * waiting submission, the reviewers' notes) is read from the developer API,
 * never from the events.
 */

const NS = "review-thread";
const MAX_MESSAGE = 2000;

export default function ReviewThreadPage() {
  const { t } = useTranslation(NS);
  const id = useSelection().get("id") ?? "";
  return (
    <DeveloperGate>
      <section>
        <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
        <p className="mb-3 text-muted" data-testid="team-notes-intro">
          {t("intro")}
        </p>
        {id === "" ? <AppPicker to={(clientId) => paths.review(clientId)} title={t("pick")} /> : <Thread key={id} id={id} />}
      </section>
    </DeveloperGate>
  );
}

function Thread(props: { id: string }) {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const app = useLoad(() => getApp(api, props.id), [props.id]);
  // One query per type: a member's many messages never crowd out the core's decisions, nor the reverse.
  const messages = useLoad(() => streamEvents(api, appStreamId(props.id), EVENT_TYPES.message), [props.id]);
  const decisions = useLoad(() => streamEvents(api, appStreamId(props.id), EVENT_TYPES.decision), [props.id]);
  if (app.loading) return <Loading />;
  if (app.error != null) {
    return (
      <>
        <DevError error={app.error} />
        <OtherPublisherHint error={app.error} />
      </>
    );
  }
  const a = app.data as App;
  const events = {
    loading: messages.loading || decisions.loading,
    error: messages.error ?? decisions.error,
    data: messages.data != null && decisions.data != null ? [...messages.data.events, ...decisions.data.events] : null,
    full: messages.data?.full === true || decisions.data?.full === true,
    reload: () => {
      messages.reload();
      decisions.reload();
    },
  };
  const thread = threadOf(events.data ?? []);
  const notes = a.statusLog.filter((e) => e.note != null);
  return (
    <>
      <p className="mb-3">
        <Link to={paths.app(a.clientId)} className="text-primary underline">
          {appName(a)}
        </Link>
      </p>
      <div className="mb-4 rounded border border-divider bg-card p-4" role="group" aria-label={t("state.title")}>
        <h2 className="mb-2 text-lg font-medium">{t("state.title")}</h2>
        <p className="mb-1">
          <LevelBadge level={a.validation.level} /> <span className="ml-2">{t(`state.status.${a.status}`, { defaultValue: a.status })}</span>
        </p>
        <p className="mb-1 text-sm">{a.pending != null ? t("state.pending", { when: formatTime(a.pending.submittedAt) }) : t("state.noPending")}</p>
        {notes.length > 0 && (
          <p className="text-sm text-muted">{t("state.lastNote", { when: formatTime(notes[notes.length - 1].at), note: notes[notes.length - 1].note })}</p>
        )}
        <p className="mt-2 text-sm text-muted">{t("state.source")}</p>
      </div>

      <h2 className="mb-2 text-lg font-medium">{t("thread.title")}</h2>
      {events.loading && <Loading />}
      {events.error != null && <DevError error={events.error} />}
      {events.data != null && thread.entries.length === 0 && <p className="text-muted">{t("thread.empty")}</p>}
      <ol className="mb-3 space-y-2">
        {thread.entries.map((entry) => (
          <ThreadEntry key={entry.event.id} entry={entry} />
        ))}
      </ol>
      <WindowFull full={events.full} />
      {thread.ignored > 0 && (
        <p className="mb-3 text-sm text-muted" data-testid="thread-ignored">
          {t("thread.ignored", { count: thread.ignored })}
        </p>
      )}
      <MessageForm app={a} onSent={events.reload} />
    </>
  );
}

function ThreadEntry(props: { entry: Entry }) {
  const { t } = useTranslation(NS);
  const { event } = props.entry;
  const c = (event.content ?? {}) as Record<string, unknown>;
  const when = formatTime(event.time * 1000);
  if (props.entry.kind === "decision") {
    return (
      <li className="rounded border border-primary p-2" data-testid="thread-decision">
        <p className="text-sm text-muted">
          {t("thread.decisionBy")} - {when}
        </p>
        <p className="font-medium">{t(`thread.acts.${String(c.act)}`, { defaultValue: String(c.act) })}</p>
        {typeof c.reason === "string" && c.reason !== "" && <p>{c.reason}</p>}
        {c.applied === true && <p className="text-sm text-muted">{t("thread.applied")}</p>}
      </li>
    );
  }
  return (
    <li className="rounded border border-divider p-2" data-testid="thread-message">
      <p className="text-sm text-muted">
        {t("thread.messageBy")} - {when}
      </p>
      <p className="whitespace-pre-wrap">{typeof c.text === "string" ? c.text : t("thread.unreadable")}</p>
    </li>
  );
}

function MessageForm(props: { app: App; onSent: () => void }) {
  const { t } = useTranslation(NS);
  const dev = useTranslation(DEV);
  const { api } = usePortal();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = text.trim();

  async function send(ev: FormEvent) {
    ev.preventDefault();
    if (trimmed === "" || trimmed.length > MAX_MESSAGE) return;
    setBusy(true);
    setError(null);
    try {
      const stream = await ensureAppStream(api, props.app.clientId);
      await createEvent(api, stream, EVENT_TYPES.message, { text: trimmed });
      setText("");
      props.onSent();
    } catch (err) {
      setError(devErrorText(dev.t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={t("form.title")} onSubmit={send} className="rounded border border-divider bg-card p-4">
      {error != null && <Notice tone="danger">{error}</Notice>}
      <FormField label={t("form.message")} hint={t("form.hint", { max: MAX_MESSAGE })} error={trimmed.length > MAX_MESSAGE ? t("form.tooLong", { max: MAX_MESSAGE }) : undefined}>
        <TextArea rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
      </FormField>
      <Button type="submit" disabled={busy || trimmed === "" || trimmed.length > MAX_MESSAGE}>
        {t("form.send")}
      </Button>
    </form>
  );
}
