import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, Notice, Table, useConfirm, usePortal, useSelection, type Column } from "../../contract";
import { appName, appStreamId, ensureAppStream, getApp, type App } from "../my-apps/devApi";
import { devErrorText, formatTime, ID_CELL, NS as DEV, paths, useLoad } from "../my-apps/logic";
import { ActingNote, AppPicker, DeveloperGate, DevError, Loading, OtherPublisherHint } from "../my-apps/parts";
import { appStreamExists, endMembership, listMembers, memberLabel, type TeamMember } from "./team";

/**
 * The team of an application (`apps/team#id=<clientId>`). A team is the
 * app's stream in a group account: its members hold a group membership with
 * `read` or `contribute` on that stream, so they read and write drafts,
 * tester proposals and thread messages there with the events API. Only the
 * account's owner (or a delegate) creates, submits, deletes, replaces a
 * secret or sets testers. A member joins through the group-membership flow
 * (the member's request, approved by an owner or a delegate); this page lists
 * the members, ends a membership, and says how to add one.
 */

const NS = "app-team";

export default function AppTeamPage() {
  const { t } = useTranslation(NS);
  const id = useSelection().get("id") ?? "";
  return (
    <DeveloperGate>
      <section>
        <h1 className="mb-2 text-2xl font-medium">{t("title")}</h1>
        {id === "" ? <AppPicker to={(clientId) => paths.team(clientId)} title={t("pick")} /> : <Team key={id} id={id} />}
      </section>
    </DeveloperGate>
  );
}

function Team(props: { id: string }) {
  const { t } = useTranslation(NS);
  const dev = useTranslation(DEV);
  const { api, username, publisher } = usePortal();
  // The group account the team belongs to: the one acted for, else the signed-in account.
  const account = publisher?.username ?? username ?? "";
  const streamId = appStreamId(props.id);
  const app = useLoad(() => getApp(api, props.id), [props.id]);
  const exists = useLoad(() => appStreamExists(api, streamId), [streamId]);
  const members = useLoad(() => listMembers(api, streamId), [streamId]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [dialog, confirm] = useConfirm();
  /** Memberships ended from this page (the access id): never listed again here. */
  const [ended, setEnded] = useState<string[]>([]);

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

  async function act(run: () => Promise<void>, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      await run();
      setMessage({ tone: "success", text: done });
    } catch (err) {
      setMessage({ tone: "danger", text: devErrorText(dev.t, err) });
    } finally {
      setBusy(false);
      exists.reload();
      members.reload();
    }
  }

  async function end(m: TeamMember) {
    const who = memberLabel(m, t("members.unknown"));
    const ok = await confirm({
      title: t("members.endTitle", { member: who }),
      message: (
        <>
          <p>{m.teams.length > 1 ? t("members.endBodyTeams", { count: m.teams.length }) : t("members.endBody")}</p>
          <ActingNote />
          <p className="mt-2">{t("members.endUndo")}</p>
        </>
      ),
      confirmLabel: t("members.end"),
      tone: "danger",
    });
    if (!ok) return;
    await act(async () => {
      await endMembership(api, m);
      // The core removes the membership a moment after the revoke: it leaves the list now, not at the next read.
      setEnded((list) => [...list, m.accessId]);
    }, t("members.ended", { member: who }));
  }

  const columns: Column<TeamMember>[] = [
    {
      key: "member",
      header: t("members.col.member"),
      render: (m) => (
        <>
          <span className={ID_CELL}>{memberLabel(m, t("members.unknown"))}</span>
          {m.displayName != null && <span className="ml-2 text-muted">{m.displayName}</span>}
        </>
      ),
    },
    { key: "level", header: t("members.col.level"), render: (m) => t(`members.level.${m.level}`, { defaultValue: m.level }) },
    {
      key: "approvedBy",
      header: t("members.col.approvedBy"),
      render: (m) =>
        m.approvedBy == null ? "-" : m.approvedBy.kind === "owner" ? t("members.byOwner") : t("members.byDelegate", { username: m.approvedBy.username ?? "?" }),
    },
    { key: "since", header: t("members.col.since"), render: (m) => formatTime(m.created != null ? m.created * 1000 : null) },
    {
      key: "actions",
      header: t("members.col.actions"),
      render: (m) =>
        m.scopeStreamId == null ? (
          <span className="text-sm text-muted">{t("members.noScope")}</span>
        ) : (
          <Button variant="danger-outline" disabled={busy} onClick={() => end(m)} aria-label={t("members.endFor", { member: memberLabel(m, t("members.unknown")) })}>
            {t("members.end")}
          </Button>
        ),
    },
  ];

  return (
    <>
      {dialog}
      <p className="mb-3">
        <Link to={paths.app(a.clientId)} className="text-primary underline">
          {appName(a)}
        </Link>
      </p>
      <p className="mb-3 text-muted">{t("intro")}</p>
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}

      <h2 className="mb-2 text-lg font-medium">{t("stream.title")}</h2>
      <p className="mb-1">
        <code className="break-all" data-testid="team-stream">
          {streamId}
        </code>
      </p>
      {exists.error != null && <DevError error={exists.error} />}
      {exists.data === false && (
        <div className="mb-3">
          <p className="mb-2 text-sm">{t("stream.missing")}</p>
          <Button disabled={busy} onClick={() => act(async () => void (await ensureAppStream(api, a.clientId)), t("stream.created"))}>
            {t("stream.create")}
          </Button>
        </div>
      )}

      <h2 className="mb-2 mt-4 text-lg font-medium">{t("members.title")}</h2>
      {members.loading && <Loading />}
      {members.error != null && <DevError error={members.error} />}
      {members.data != null && (
        <Table columns={columns} rows={members.data.filter((m) => !ended.includes(m.accessId))} rowKey={(m) => m.accessId} empty={t("members.none")} />
      )}

      <h2 className="mb-2 mt-4 text-lg font-medium">{t("join.title")}</h2>
      <ol className="mb-3 list-decimal pl-6">
        <li>{t("join.step1", { account, team: streamId })}</li>
        <li>{t("join.step2")}</li>
        <li>{t("join.step3")}</li>
      </ol>
      <p className="text-sm text-muted">{t("join.rights")}</p>
    </>
  );
}
