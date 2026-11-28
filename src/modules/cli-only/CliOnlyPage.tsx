import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../contract";

/**
 * What stays on a core's command line, by design or because no route exists
 * for it, with the exact commands (run from the core's install folder; in the
 * Docker image, prefixed with `docker exec <container>`). Placeholders are in
 * angle brackets. Static: this page calls no route.
 */

interface Procedure {
  id: string;
  /** Ordered steps: each a command, or a text-only step (`null`). */
  steps: Array<{ text: string; command: string | null }>;
}

const PROCEDURES: Procedure[] = [
  {
    id: "add-core",
    steps: [
      { text: "addCore.issue", command: "node bin/bootstrap.js new-core --id <core-id> --ip <public-ip> --hosting <hosting> --out <bundle-file>" },
      { text: "addCore.transfer", command: null },
      { text: "addCore.join", command: "node bin/master.js --bootstrap <bundle-file> --bootstrap-passphrase-file <passphrase-file> --bootstrap-ack-trust-system-ca" },
      { text: "addCore.tokens", command: "node bin/bootstrap.js list-tokens" },
      { text: "addCore.revoke", command: "node bin/bootstrap.js revoke-token <core-id>" },
    ],
  },
  {
    id: "backup",
    steps: [
      { text: "backup.make", command: "node bin/backup.js --output <backup-folder>" },
      { text: "backup.inspect", command: "node bin/backup.js --inspect <backup-folder>" },
      { text: "backup.restore", command: "node bin/backup.js --restore <backup-folder>" },
    ],
  },
  {
    id: "migrate",
    steps: [
      { text: "migrate.status", command: "node bin/migrate.js status" },
      { text: "migrate.up", command: "node bin/migrate.js up" },
      { text: "migrate.platform", command: "node bin/migrate-platform.js --from rqlite --to postgresql --dry-run" },
    ],
  },
  {
    id: "reconcile",
    steps: [
      { text: "reconcile.users", command: "node bin/reconcile-user-cores.js --dry-run" },
      { text: "reconcile.extIds", command: "node bin/reconcile-user-cores.js --ext-ids --dry-run" },
      { text: "reconcile.integrity", command: "node bin/integrity-check.js --platform" },
    ],
  },
  {
    id: "sso",
    steps: [
      { text: "sso.list", command: "node bin/sso-link.js list <username>" },
      { text: "sso.unlink", command: "node bin/sso-link.js unlink <username> <provider> <subject> --yes" },
    ],
  },
  {
    id: "admins",
    steps: [
      { text: "admins.setupCode", command: "node bin/admin.js setup-code --new" },
      { text: "admins.claimCode", command: "node bin/admin.js claim-code --role owner --scope platform" },
      { text: "admins.roles", command: "node bin/admin.js roles list" },
      { text: "admins.sessions", command: "node bin/admin.js sessions revoke <username>" },
      { text: "admins.audit", command: "node bin/admin.js audit tail --since 1h" },
    ],
  },
  {
    id: "config",
    steps: [
      { text: "config.check", command: "node bin/check-config.js <config-file>" },
      { text: "config.list", command: "node bin/platform-config.js list" },
      { text: "config.seed", command: "node bin/platform-config.js seed" },
      { text: "config.export", command: "node bin/platform-config.js export" },
    ],
  },
];

function Command(props: { command: string }) {
  const { t } = useTranslation("cli-only");
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-1 flex items-start gap-2">
      <pre className="flex-1 overflow-x-auto rounded border border-divider bg-body px-2 py-1 text-sm">
        <code>{props.command}</code>
      </pre>
      <Button
        variant="secondary"
        aria-label={t("copy", { command: props.command })}
        onClick={() => {
          navigator.clipboard?.writeText(props.command).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? t("copied") : t("copyShort")}
      </Button>
    </div>
  );
}

export default function CliOnlyPage() {
  const { t } = useTranslation("cli-only");
  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 text-muted">{t("intro")}</p>
      <p className="mb-4 text-sm text-muted">
        {t("docker")} <code>docker exec &lt;container&gt; node bin/admin.js roles list</code>
      </p>
      {PROCEDURES.map((p) => (
        <section key={p.id} aria-labelledby={`cli-${p.id}`} className="mb-6 rounded border border-divider bg-card p-4">
          <h2 id={`cli-${p.id}`} className="mb-1 text-lg font-medium">
            {t(`${p.id}.title`)}
          </h2>
          <p className="mb-2 text-sm text-muted">{t(`${p.id}.why`)}</p>
          <ol className="list-decimal space-y-2 pl-6">
            {p.steps.map((s) => (
              <li key={s.text}>
                {t(s.text)}
                {s.command != null && <Command command={s.command} />}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </section>
  );
}
