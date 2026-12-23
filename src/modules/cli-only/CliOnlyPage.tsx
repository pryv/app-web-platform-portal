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
  /** The steps are done in this order (numbered); otherwise a list of separate commands. */
  sequence?: boolean;
  /** Each a command, or a text-only step (`null`). Text keys are relative to the procedure (`<id>.<key>`). */
  steps: Array<{ text: string; command: string | null }>;
}

const PROCEDURES: Procedure[] = [
  {
    id: "add-core",
    sequence: true,
    steps: [
      { text: "issue", command: "node bin/bootstrap.js new-core --id <core-id> --ip <public-ip> --hosting <hosting> --out <bundle-file>" },
      { text: "transfer", command: null },
      { text: "join", command: "node bin/master.js --bootstrap <bundle-file> --bootstrap-passphrase-file <passphrase-file> --bootstrap-ack-trust-system-ca" },
      { text: "tokens", command: "node bin/bootstrap.js list-tokens" },
      { text: "revoke", command: "node bin/bootstrap.js revoke-token <core-id>" },
    ],
  },
  {
    id: "backup",
    sequence: true,
    steps: [
      { text: "make", command: "node bin/backup.js --output <backup-folder>" },
      { text: "inspect", command: "node bin/backup.js --inspect <backup-folder>" },
      { text: "restore", command: "node bin/backup.js --restore <backup-folder>" },
    ],
  },
  {
    id: "migrate",
    steps: [
      { text: "status", command: "node bin/migrate.js status" },
      { text: "up", command: "node bin/migrate.js up" },
      { text: "platform", command: "node bin/migrate-platform.js --from rqlite --to postgresql --dry-run" },
    ],
  },
  {
    id: "reconcile",
    steps: [
      { text: "users", command: "node bin/reconcile-user-cores.js --dry-run" },
      { text: "extIds", command: "node bin/reconcile-user-cores.js --ext-ids --dry-run" },
      { text: "integrity", command: "node bin/integrity-check.js --platform" },
    ],
  },
  {
    id: "sso",
    steps: [
      { text: "list", command: "node bin/sso-link.js list <username>" },
      { text: "unlink", command: "node bin/sso-link.js unlink <username> <provider> <subject> --yes" },
    ],
  },
  {
    id: "admins",
    steps: [
      { text: "setupCode", command: "node bin/admin.js setup-code --new" },
      { text: "claimCode", command: "node bin/admin.js claim-code --role owner --scope platform" },
      { text: "roles", command: "node bin/admin.js roles list" },
      { text: "sessions", command: "node bin/admin.js sessions revoke <username>" },
      { text: "audit", command: "node bin/admin.js audit tail --since 1h" },
    ],
  },
  {
    id: "config",
    steps: [
      { text: "check", command: "node bin/check-config.js <config-file>" },
      { text: "list", command: "node bin/platform-config.js list" },
      { text: "seed", command: "node bin/platform-config.js seed" },
      { text: "export", command: "node bin/platform-config.js export" },
      { text: "history", command: "node bin/platform-config.js history" },
      { text: "prune", command: "node bin/platform-config.js core prune <core-id>" },
    ],
  },
  {
    id: "secrets",
    steps: [
      { text: "set", command: "node bin/platform-config.js set --secret <key> --value-file <file>" },
      { text: "coreSet", command: "node bin/platform-config.js core set --secret <key> --value-file <file>" },
      { text: "seed", command: "node bin/platform-config.js seed --with-secrets" },
      { text: "status", command: "node bin/platform-config.js secrets status" },
      { text: "keys", command: "node bin/keys.js status" },
      { text: "header", command: "node bin/observability.js set-header <name> <value>" },
      { text: "dns", command: "node bin/dns-records.js list" },
      { text: "oauth", command: "node bin/oauth-client.js show <client-id>" },
    ],
  },
];

function Command(props: { command: string }) {
  const { t } = useTranslation("cli-only");
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-1 flex items-start gap-2">
      <pre className="min-w-0 flex-1 rounded border border-divider bg-body px-2 py-1 text-sm break-all whitespace-pre-wrap">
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
      {PROCEDURES.map((p) => {
        // Numbers only for steps done in order; separate commands are a plain list.
        const List = p.sequence === true ? "ol" : "ul";
        return (
          <section key={p.id} id={`cli-${p.id}`} aria-labelledby={`cli-${p.id}-title`} className="mb-6 rounded border border-divider bg-card p-4">
            <h2 id={`cli-${p.id}-title`} className="mb-1 text-lg font-medium">
              {t(`${p.id}.title`)}
            </h2>
            <p className="mb-2 max-w-prose text-sm text-muted">{t(`${p.id}.why`)}</p>
            <List className={`space-y-2 pl-6 ${p.sequence === true ? "list-decimal" : "list-disc"}`}>
              {p.steps.map((s) => (
                <li key={s.text}>
                  {t(`${p.id}.${s.text}`)}
                  {s.command != null && <Command command={s.command} />}
                </li>
              ))}
            </List>
          </section>
        );
      })}
    </section>
  );
}
